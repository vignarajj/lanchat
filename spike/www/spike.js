// Phase 0 spike client — disposable by design.
//
// Proves on the real LAN, per the plan:
//   0.2 two-device trusted HTTPS/WSS + text/file DataChannels;
//   0.3 host-only ICE with WAN off, bounded transfer buffers, signaling loss
//       independent of live DataChannels, 5-peer host relay;
//   and produces JSON evidence: ICE pair types, latency histograms,
//   SHA-256 file integrity. One active run at a time.
//
// Channel frames (JSON) and binary chunk payloads:
//   t:{seq,i,w}   text payload            a:{seq,i,w}  text ack (echoes w)
//   r:{seq,i,w}   host relay payload      a:{seq,i,w}  same ack shape
//   file:{seq,sha,size}   header          file-ack:{seq,ok,shaLocal,recvMs}
//   [ArrayBuffer]  16 KiB chunk, attributed to the sender's inbound file

const $ = (id) => document.getElementById(id);

const CHUNK = 16 * 1024;
const HIGH_WATER = 8 * 1024 * 1024;
const LOW_WATER = 1 * 1024 * 1024;
const OFFER_TTL_MS = 60_000;

const state = {
  sig: null,
  room: "",
  nick: "",
  selfId: "",
  peers: new Map(), // id -> {nick, pc, dc, wasOfferer, firstMs, pairType, candidateTypes:Set}
  run: null, // { seq:int, type:'text'|'file'|'relay', rows: Map(key->row) }
  seq: 0,
  results: [], // every row ever created, for export
};

const ackWaiters = new Map(); // `${seq}:${peerId}` -> row
const filesInbound = new Map(); // peerId -> {seq, sha, size, parts, got, t0}
const filesSent = new Map(); // `${seq}:${peerId}` -> row

const iceMode = () => $("iceMode").value;
const openPeers = () => [...state.peers.values()].filter((p) => p.dc?.readyState === "open");

function log(kind, message) {
  const li = document.createElement("li");
  if (kind === "ok") li.className = "ok";
  else if (kind === "bad") li.className = "bad";
  else li.classList.add("dim");
  li.textContent = `${new Date().toLocaleTimeString()} ${message}`;
  $("log").prepend(li);
}
log.info = (m) => log("info", m);
log.ok = (m) => log("ok", m);
log.bad = (m) => log("bad", m);

// --- signaling ---------------------------------------------------------------

const defaultSignalUrl = () => `wss://${location.host}`;

function connectSig() {
  state.room = $("room").value.trim().toUpperCase();
  state.nick = $("nick").value.trim() || "op";
  if (state.room.length !== 6) return log.bad("room code must be 6 characters");
  const url = $("sigUrl").value || defaultSignalUrl();
  log.info(`signaling ${url} room ${state.room} as ${state.nick}`);

  const sig = new WebSocket(url);
  state.sig = sig;
  sig.onopen = () => {
    log.ok("signaling connected");
    sig.send(JSON.stringify({ type: "join", room: state.room, nick: state.nick, pv: 2 }));
  };
  sig.onmessage = (ev) => onSignal(JSON.parse(ev.data));
  sig.onerror = () => log.bad("signaling error (server unreachable / TLS untrusted)");
  sig.onclose = () => log(state.peers.size ? "bad" : "info", "signaling closed — open DataChannels are independent");
  $("btnJoin").disabled = true;
  $("btnLeave").disabled = false;
}

function send(msg) {
  if (state.sig?.readyState === 1) state.sig.send(JSON.stringify(msg));
  else log.bad(`signaling down, dropped ${msg.type}`);
}

function onSignal(msg) {
  switch (msg.type) {
    case "joined": {
      state.selfId = msg.id;
      log.ok(`joined as ${msg.id}`);
      ensureRoster(msg.peers);
      break;
    }
    case "peers": {
      ensureRoster(msg.peers);
      const ids = new Set(msg.peers.map((p) => p.id));
      for (const [id, peer] of [...state.peers]) {
        if (ids.has(id)) continue;
        log.info(`peer left: ${peer.nick}`);
        try { peer.pc.close(); } catch {}
        state.peers.delete(id);
        dcRow(id)?.remove();
      }
      break;
    }
    case "relay": {
      const peer = ensurePeer(msg.from.id, msg.from.nick);
      if (msg.kind === "sdp") acceptDescription(peer, msg.payload);
      else if (msg.kind === "ice" && msg.payload) {
        peer.pc.addIceCandidate(msg.payload).catch((e) => log.bad(`ice: ${e.message}`));
      }
      break;
    }
    case "error":
      log.bad(`server: ${msg.code} — ${msg.message}`);
      if (["bad-code", "nick-taken", "room-full"].includes(msg.code)) $("btnJoin").disabled = false;
      break;
    default:
      log.bad(`unknown frame ${msg.type}`);
  }
  updateButtons();
}

function ensureRoster(peers) {
  const ids = new Set(peers.map((p) => p.id));
  for (const p of peers) if (p.id !== state.selfId) ensurePeer(p.id, p.nick);
  for (const id of [...state.peers.keys()]) {
    if (!ids.has(id)) { state.peers.delete(id); dcRow(id)?.remove(); }
  }
  $("peers").innerHTML =
    `<span class="ok">me: ${state.nick}</span>` +
    peers.filter((p) => p.id !== state.selfId).map((p) => `<span>${p.nick}</span>`).join("");
  updateButtons();
}

// --- webRTC ------------------------------------------------------------------

const ICE_CONFIGS = {
  // Plan mode: host candidates only, no public infrastructure.
  "host-only": { iceServers: [], iceCandidatePoolSize: 0 },
  // Contrast mode for diagnosis; not part of the plan's runtime.
  public: { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] },
};

function candidateType(c) {
  if (c.includes("typ host")) return c.endsWith(".local") ? "mdns-host" : "host";
  if (c.includes("typ srflx")) return "srflx";
  if (c.includes("typ prflx")) return "prflx";
  if (c.includes("typ relay")) return "relay";
  return "?";
}

function ensurePeer(id, nick) {
  if (state.peers.has(id)) return state.peers.get(id);
  const pc = new RTCPeerConnection(ICE_CONFIGS[iceMode()]);
  const peer = { id, nick, pc, dc: null, wasOfferer: false, firstMs: null,
    pairType: "(pending)", candidateTypes: new Set() };
  state.peers.set(id, peer);

  pc.onicecandidate = (ev) => {
    if (!ev.candidate) return;
    const type = candidateType(ev.candidate.candidate || "");
    peer.candidateTypes.add(type);
    if (iceMode() === "host-only" && !type.includes("host")) {
      log.bad(`non-host candidate filtered: ${type}`);
      return;
    }
    send({ type: "relay", to: id, kind: "ice", payload: ev.candidate.toJSON() });
  };

  pc.ondatachannel = (ev) => {
    wireChannel(peer, ev.channel);
    log.ok(`channel open from ${nick}`);
  };

  pc.onconnectionstatechange = () => {
    const cell = dcRow(id)?.querySelector(".state");
    if (cell) cell.textContent = `${pc.connectionState} / ${pc.iceConnectionState}`;
    if (pc.connectionState === "failed") log.bad(`connection failed → ${nick}`);
    updateButtons();
  };

  const tr = document.createElement("tr");
  tr.dataset.id = id;
  tr.innerHTML = `<td>${nick}</td><td class="state dim">new</td><td class="pair dim">—</td><td class="first dim">—</td>`;
  $("dcTable").querySelector("tbody").appendChild(tr);
  log.info(`peer in roster: ${nick}`);
  return peer;
}

const dcRow = (id) => document.querySelector(`#dcTable tbody tr[data-id="${id}"]`);

function acceptDescription(peer, desc) {
  const pc = peer.pc;
  if (desc.type === "offer") {
    pc.setRemoteDescription(desc)
      .then(() => pc.createAnswer())
      .then((answer) => pc.setLocalDescription(answer))
      .then(() => send({ type: "relay", to: peer.id, kind: "sdp", payload: pc.localDescription }))
      .catch((e) => log.bad(`answer ${peer.nick}: ${e.message}`));
  } else if (desc.type === "answer") {
    pc.setRemoteDescription(desc).catch((e) => log.bad(`remote desc: ${e.message}`));
  }
}

$("btnOffer").onclick = async () => {
  let offered = 0;
  for (const peer of state.peers.values()) {
    if (peer.dc && peer.dc.readyState !== "closed") continue;
    peer.wasOfferer = true;
    wireChannel(peer, peer.pc.createDataChannel("spike", { ordered: true }));
    await peer.pc.setLocalDescription(await peer.pc.createOffer());
    send({ type: "relay", to: peer.id, kind: "sdp", payload: peer.pc.localDescription });
    log.info(`offer → ${peer.nick} (expires in 60s)`);
    offered++;
  }
  if (offered) log.info("host mode: this tab relays for the group (Approach A)");
  // Offer expiry per plan §Bounds.
  for (const peer of state.peers.values()) {
    if (peer.wasOfferer && peer.dc?.readyState !== "open") {
      setTimeout(() => {
        if (peer.dc?.readyState !== "open") {
          log.bad(`offer to ${peer.nick} expired after 60s → closing`);
          try { peer.pc.close(); } catch {}
          updateButtons();
        }
      }, OFFER_TTL_MS);
    }
  }
};

function wireChannel(peer, dc) {
  peer.dc = dc;
  dc.binaryType = "arraybuffer";
  dc.bufferedAmountLowThreshold = LOW_WATER;
  const t0 = performance.now();
  dc.onopen = () => {
    peer.firstMs = Math.round(performance.now() - t0);
    const cell = dcRow(peer.id)?.querySelector(".first");
    if (cell) cell.textContent = String(peer.firstMs);
    log.ok(`channel open → ${peer.nick} (firstMs ${peer.firstMs})`);
    inspectPair(peer.id);
    updateButtons();
  };
  dc.onbufferedamountlow = () => pump(peer.id);
  dc.onclose = () => {
    const cell = dcRow(peer.id)?.querySelector(".state");
    if (cell) cell.textContent = "channel closed";
    log.info(`channel closed → ${peer.nick}`);
    updateButtons();
  };
  dc.onmessage = (ev) => onChannelMessage(peer, ev.data);
}

async function inspectPair(id) {
  const peer = state.peers.get(id);
  if (!peer) return;
  const report = await peer.pc.getStats();
  report.forEach((s) => {
    if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded") {
      const local = report.get(s.localCandidateId);
      const remote = report.get(s.remoteCandidateId);
      peer.pairType = `${local?.candidateType} ↔ ${remote?.candidateType}`;
      const cell = dcRow(id)?.querySelector(".pair");
      if (cell) cell.textContent = peer.pairType;
      log.ok(`pair with ${peer.nick}: ${peer.pairType}`);
      if (iceMode() === "host-only" && !peer.pairType.startsWith("host")) {
        log.bad(`EVIDENCE: pair is not host↔host (${peer.pairType})`);
      }
    }
  });
}

// --- bounded outgoing queue ------------------------------------------------------

const pendings = new Map(); // peerId -> [{body, onSent}]
let flushing = false;

function pump(id) {
  if (flushing) return;
  flushing = true;
  try {
    while (true) {
      const q = pendings.get(id);
      const peer = state.peers.get(id);
      if (!q?.length) break;
      if (!peer?.dc || peer.dc.readyState !== "open") break;
      if (peer.dc.bufferedAmount > HIGH_WATER) break;
      try { peer.dc.send(q[0].body); } catch (e) { log.bad(`send → ${peer.nick}: ${e.message}`); break; }
      q.shift().onSent?.();
    }
  } finally {
    flushing = false;
  }
}

function enqueue(id, body, onSent) {
  if (!pendings.has(id)) pendings.set(id, []);
  pendings.get(id).push({ body, onSent });
  pump(id);
}

// --- runs & result table ----------------------------------------------------------

function beginRun(type) {
  state.seq += 1;
  state.run = { seq: state.seq, type, rows: new Map() };
  return state.run;
}

function peerRow(run, peer, total, notes) {
  const key = `${run.seq}:${peer.id}`;
  let row = run.rows.get(key);
  if (!row) {
    row = { key, test: run.type, to: peer.nick, sent: 0, total, acked: 0, seenI: new Set(),
      dupes: 0, times: [], sha: "", notes: notes || "", recvMs: null, sentMs: null };
    run.rows.set(key, row);
    const tr = document.createElement("tr");
    tr.dataset.key = key;
    tr.innerHTML = `<td>${row.test}</td><td>${row.to}</td><td class="sent">0/${total}</td>` +
      `<td class="acked">0/${total}</td><td class="dupes">0</td><td class="times">—</td>` +
      `<td class="sha"></td><td class="notes dim"></td>`;
    $("resTable").querySelector("tbody").appendChild(tr);
    state.results.push(row);
  }
  return row;
}

function drawRow(row) {
  const tr = document.querySelector(`#resTable tbody tr[data-key="${CSS.escape(row.key)}"]`);
  if (!tr) return;
  tr.querySelector(".sent").textContent = `${row.sent}/${row.total}`;
  tr.querySelector(".acked").textContent = `${row.acked}/${row.total}`;
  tr.querySelector(".dupes").textContent = String(row.dupes);
  tr.querySelector(".times").textContent = row.times.length
    ? `${Math.min(...row.times)}/${Math.round(row.times.reduce((a, b) => a + b, 0) / row.times.length)}/${Math.max(...row.times)}`
    : "—";
  tr.querySelector(".sha").textContent = row.sha === "" ? (row.key && filesSent.has(row.key) ? "hashing…" : "") : row.sha;
  tr.querySelector(".notes").textContent = row.notes || "";
}

// --- tests ------------------------------------------------------------------------

$("btnText").onclick = () => {
  const n = Number($("n").value);
  const cap = Number($("payloadCap").value);
  const run = beginRun("text");
  log.info(`text: ${n} × ${cap}B → each open peer, per-message ack`);
  for (const peer of openPeers()) {
    const row = peerRow(run, peer, n, "in flight");
    ackWaiters.set(`${run.seq}:${peer.id}`, row);
    for (let i = 0; i < n; i++) {
      enqueue(peer.id, JSON.stringify({ k: "t", seq: run.seq, i, w: performance.now() }),
        () => { row.sent += 1; if (i % 20 === 0) drawRow(row); });
    }
    drawRow(row);
  }
};

$("btnRelay").onclick = () => {
  if (![...state.peers.values()].some((p) => p.wasOfferer && p.dc?.readyState === "open")) {
    return log.bad("relay runs only from the tab that created the offers (host, Approach A)");
  }
  const n = Number($("n").value);
  const run = beginRun("relay");
  log.info(`relay: ${n} creator payloads → every joiner, per-recipient ack`);
  for (const peer of openPeers()) {
    const row = peerRow(run, peer, n, "host relay");
    ackWaiters.set(`${run.seq}:${peer.id}`, row);
    for (let i = 0; i < n; i++) {
      enqueue(peer.id, JSON.stringify({ k: "r", seq: run.seq, i, w: performance.now() }),
        () => { row.sent += 1; if (i % 20 === 0) drawRow(row); });
    }
    drawRow(row);
  }
};

$("btnFile").onclick = async () => {
  const mib = Number($("fileSize").value);
  const run = beginRun("file");
  const bytes = new Uint8Array(Math.round(mib * 1024 * 1024));
  // crypto.getRandomValues caps a single call at 65536 bytes — fill in segments.
  for (let o = 0; o < bytes.length; o += 65536) {
    crypto.getRandomValues(bytes.subarray(o, Math.min(o + 65536, bytes.length)));
  }
  const sha = hex(await crypto.subtle.digest("SHA-256", bytes));
  log.info(`file: ${mib} MiB → ${openPeers().length} peers (sha ${sha.slice(0, 12)}…)`);
  for (const peer of openPeers()) {
    const row = peerRow(run, peer, 1, "streaming");
    row.notes = `sha ${sha.slice(0, 12)}…`;
    filesSent.set(`${run.seq}:${peer.id}`, row);
    enqueue(peer.id, JSON.stringify({ k: "file", seq: run.seq, sha, size: bytes.length }));
    const t0 = performance.now();
    for (let offset = 0; offset < bytes.length; offset += CHUNK) {
      const end = Math.min(offset + CHUNK, bytes.length);
      const slice = bytes.subarray(offset, end).slice().buffer;
      enqueue(peer.id, slice, () => {
        row.notes = `${end}/${bytes.length} B queued`;
        if (end % (CHUNK * 128) === 0 || end === bytes.length) drawRow(row);
      });
    }
    enqueue(peer.id, JSON.stringify({ k: "file-end", seq: run.seq, sentMs: Math.round(performance.now() - t0) }),
      () => { row.sent = 1; row.sentMs = Math.round(performance.now() - t0); drawRow(row); });
  }
};

// --- incoming channel traffic -----------------------------------------------------

function onChannelMessage(peer, data) {
  if (typeof data !== "string") return onChunk(peer, data);
  let msg;
  try { msg = JSON.parse(data); } catch { return log.bad(`bad json from ${peer.nick}`); }
  switch (msg.k) {
    case "t": case "r": // payload → ack echoing w for RTT measurement
      peer.dc.send(JSON.stringify({ k: "a", seq: msg.seq, i: msg.i, w: msg.w }));
      break;
    case "a": {
      const row = ackWaiters.get(`${msg.seq}:${peer.id}`);
      if (!row) return;
      if (row.seenI.has(msg.i)) { row.dupes += 1; drawRow(row); return; }
      row.seenI.add(msg.i);
      row.acked += 1;
      if (msg.w !== undefined) row.times.push(Math.round(performance.now() - msg.w));
      drawRow(row);
      break;
    }
    case "file": { // header of one inbound transfer from this peer
      filesInbound.set(peer.id, { seq: msg.seq, sha: msg.sha, size: msg.size, parts: [], got: 0, t0: performance.now() });
      log.info(`incoming ${Math.round(msg.size / 1048576)} MiB from ${peer.nick}`);
      break;
    }
    case "file-end": {
      const inbound = filesInbound.get(peer.id);
      if (!inbound || inbound.seq !== msg.seq || inbound.got < inbound.size) {
        return log.bad(`file-end from ${peer.nick} but transfer incomplete`);
      }
      const recvMs = Math.round(performance.now() - inbound.t0);
      new Blob(inbound.parts).arrayBuffer().then((buffer) =>
        crypto.subtle.digest("SHA-256", buffer).then((digest) => {
          const local = hex(digest);
          const ok = local === inbound.sha && buffer.byteLength === inbound.size;
          log[ok ? "ok" : "bad"](`file from ${peer.nick}: ${ok ? "SHA verified" : `MISMATCH ${local.slice(0, 12)}`} (${Math.round(buffer.byteLength / 1048576 * 100) / 100} MiB, recv ${recvMs} ms)`);
          peer.dc.send(JSON.stringify({ k: "file-ack", seq: msg.seq, ok, shaLocal: local, recvMs }));
        }));
      filesInbound.delete(peer.id);
      break;
    }
    case "file-ack": {
      const row = filesSent.get(`${msg.seq}:${peer.id}`);
      if (!row) return;
      row.sha = msg.ok ? "match" : "MISMATCH";
      row.notes = `recv ok=${msg.ok} local sha ${msg.shaLocal.slice(0, 12)}…`;
      drawRow(row);
      filesSent.delete(`${msg.seq}:${peer.id}`);
      break;
    }
    default:
      log.bad(`channel kind ${msg.k ?? "?"} from ${peer.nick}`);
  }
}

function onChunk(peer, buffer) {
  const inbound = filesInbound.get(peer.id);
  if (!inbound) return log.bad(`chunk from ${peer.nick} with no file header`);
  inbound.parts.push(buffer);
  inbound.got += buffer.byteLength;
}

// --- wiring -------------------------------------------------------------------------

$("btnJoin").onclick = connectSig;

$("btnExport").onclick = () => {
  const payload = {
    exportedAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    platform: `${navigator.platform} · ${navigator.hardwareConcurrency} cores · dpr${devicePixelRatio}`,
    network: navigator.connection ? { effectiveType: navigator.connection.effectiveType } : "unknown",
    room: state.room,
    nick: state.nick,
    selfId: state.selfId,
    iceMode: iceMode(),
    peers: [...state.peers.values()].map((p) => ({
      nick: p.nick, pairType: p.pairType, candidateTypes: [...p.candidateTypes], firstMs: p.firstMs,
    })),
    results: state.results.map(({ seenI, ...rest }) => ({ ...rest, uniqueAcked: seenI?.size })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `phase0-evidence-${state.nick}-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  log.ok("evidence JSON exported");
};

function updateButtons() {
  const needsOffer = [...state.peers.values()].some((p) => !p.dc || p.dc.readyState === "closed");
  $("btnOffer").disabled = !needsOffer;
  const anyOpen = openPeers().length > 0;
  $("btnText").disabled = !anyOpen;
  $("btnFile").disabled = !anyOpen;
  $("btnRelay").disabled = !anyOpen;
  $("btnExport").disabled = state.results.length === 0;
}

$("btnLeave").onclick = () => {
  send({ type: "leave" });
  for (const [, peer] of state.peers) { try { peer.pc.close(); } catch {} }
  state.peers.clear();
  $("dcTable").querySelector("tbody").replaceChildren();
  pendings.clear();
  ackWaiters.clear();
  filesInbound.clear();
  filesSent.clear();
  state.run = null;
  state.results.length = 0;
  state.sig?.close();
  state.sig = null;
  $("btnJoin").disabled = false;
  $("btnLeave").disabled = true;
  updateButtons();
  log.info("left room; results cleared");
};

const hex = (buffer) =>
  [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");

$("sigUrl").value = defaultSignalUrl();
$("nick").value = "op" + (10 + Math.floor(Math.random() * 90));
updateButtons();

// --- debug/evidence export for CDP driver (harmless read handle) -------------
window.__spike = state;
