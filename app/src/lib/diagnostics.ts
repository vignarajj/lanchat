// A problem report for whoever looks after this LAN Chat: connections and errors, in fixed words.
// It stays in this browser until the person saves it. Nothing in it can hold message text, names, room
// codes or addresses: an event is a code of a known shape, and anything else is refused.

const KEY = "lanchat.events.v1";
const MAX_EVENTS = 200;

/** "server:lost", "error:room-locked", "uncaught:TypeError", optionally with a place in our own files. */
const CODE = /^(app|page|net|server|link|seat)(:[a-z-]{1,30})?$|^(error|storage):[A-Za-z-]{1,40}$|^uncaught:[A-Za-z]{0,30}Error( [\w.-]{1,60}:\d+)?$/;

export interface EventLog {
  since: number;
  counts: Record<string, number>;
  recent: { at: number; code: string }[];
}

type Store = Pick<Storage, "getItem" | "setItem">;

function store(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readEvents(from: Store | null = store(), now = Date.now()): EventLog {
  try {
    const saved = JSON.parse(from?.getItem(KEY) ?? "null") as EventLog | null;
    if (saved && typeof saved.since === "number" && Array.isArray(saved.recent)) {
      return {
        since: saved.since,
        counts: Object.fromEntries(Object.entries(saved.counts ?? {}).filter(([code, n]) => CODE.test(code) && typeof n === "number")),
        recent: saved.recent.filter((e) => typeof e?.at === "number" && typeof e.code === "string" && CODE.test(e.code)),
      };
    }
  } catch {
    // A damaged list starts again.
  }
  return { since: now, counts: {}, recent: [] };
}

export function note(code: string, to: Store | null = store(), now = Date.now()): void {
  if (!to || !CODE.test(code)) return;
  const log = readEvents(to, now);
  log.counts[code] = (log.counts[code] ?? 0) + 1;
  log.recent = [...log.recent, { at: now, code }].slice(-MAX_EVENTS);
  try {
    to.setItem(KEY, JSON.stringify(log));
  } catch {
    // Storage full or blocked: the chat matters more than this list.
  }
}

/** Crashes in the app itself: the kind of error and the place, never its words (they can quote data). */
export function watchCrashes(target: Pick<Window, "addEventListener">): void {
  const kind = (error: unknown): string => (error instanceof Error && /^[A-Za-z]{0,30}Error$/.test(error.name) ? error.name : "Error");
  target.addEventListener("error", (event) => {
    const file = (event.filename ?? "").split("?")[0]!.split("/").pop();
    note(`uncaught:${kind(event.error)}${file ? ` ${file}:${event.lineno}` : ""}`);
  });
  target.addEventListener("unhandledrejection", (event) => note(`uncaught:${kind(event.reason)}`));
}

export interface LinkReport {
  state: string;
  /** How each end is reached: "host" (this network), "srflx", "prflx" or "relay". */
  localType?: string;
  remoteType?: string;
  protocol?: string;
  roundTripMs?: number;
}

type Stat = Record<string, unknown> & { id: string; type: string };

/** The path a link uses, from the browser's statistics. Addresses and ids are left behind. */
export function linkPath(stats: Iterable<unknown>): Omit<LinkReport, "state"> {
  const byId = new Map(([...stats] as Stat[]).map((s) => [s.id, s]));
  const all = [...byId.values()];
  const selected = all.find((s) => s.type === "transport")?.selectedCandidatePairId;
  const pair =
    (typeof selected === "string" ? byId.get(selected) : undefined) ??
    all.find((s) => s.type === "candidate-pair" && s.state === "succeeded" && s.nominated === true);
  if (!pair) return {};
  const local = byId.get(String(pair.localCandidateId));
  const remote = byId.get(String(pair.remoteCandidateId));
  const word = (value: unknown): string | undefined => (typeof value === "string" && /^[a-z]{1,8}$/.test(value) ? value : undefined);
  const path: Omit<LinkReport, "state"> = {};
  if (word(local?.candidateType)) path.localType = word(local?.candidateType)!;
  if (word(remote?.candidateType)) path.remoteType = word(remote?.candidateType)!;
  if (word(local?.protocol)) path.protocol = word(local?.protocol)!;
  if (typeof pair.currentRoundTripTime === "number") path.roundTripMs = Math.round(pair.currentRoundTripTime * 1000);
  return path;
}

/** What the session knows right now: numbers and states only. */
export interface SessionSnapshot {
  server: string;
  people: number;
  links: LinkReport[];
  groupSizes: number[];
  directChats: number;
  messages: { waiting: number; notDelivered: number };
  files: Record<string, number>;
}

/** The few facts from /health worth sending on. The rest (AI origins, room count) stays behind. */
export function serverFacts(health: unknown): Record<string, unknown> | "unreachable" {
  if (!health || typeof health !== "object") return "unreachable";
  const h = health as Record<string, unknown>;
  const certificate = h.certificate as { daysLeft?: unknown } | null | undefined;
  return {
    version: typeof h.version === "string" ? h.version.slice(0, 20) : null,
    protocol: typeof h.protocol === "number" ? h.protocol : null,
    uptimeSeconds: typeof h.uptimeSeconds === "number" ? h.uptimeSeconds : null,
    certificateDaysLeft: typeof certificate?.daysLeft === "number" ? certificate.daysLeft : null,
    linkPreviews: h.linkPreviews === true,
    nearbyRooms: h.roomDiscovery === true,
  };
}

export interface ReportInput {
  app: { version: string; protocol: number };
  server: ReturnType<typeof serverFacts>;
  browser: Record<string, string | number | boolean | null>;
  storage: Record<string, number | boolean | null>;
  now: SessionSnapshot;
  events: EventLog;
  made: number;
}

export function buildReport(input: ReportInput): string {
  const time = (at: number): string => new Date(at).toISOString();
  return JSON.stringify(
    {
      report: "lanchat-diagnostics",
      format: 1,
      made: time(input.made),
      app: input.app,
      server: input.server,
      browser: input.browser,
      storage: input.storage,
      now: input.now,
      since: time(input.events.since),
      counts: input.events.counts,
      recent: input.events.recent.map((e) => ({ at: time(e.at), code: e.code })),
    },
    null,
    2,
  );
}

export function reportName(at: number): string {
  return `lanchat-diagnostics-${new Date(at).toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-")}.json`;
}

/** Page events worth knowing about on a phone: hidden and shown, the network going and coming. */
export function watchPage(win: Window, doc: Document): void {
  note("app:opened");
  watchCrashes(win);
  doc.addEventListener("visibilitychange", () => note(doc.visibilityState === "visible" ? "page:shown" : "page:hidden"));
  win.addEventListener("offline", () => note("net:offline"));
  win.addEventListener("online", () => note("net:online"));
}

/** Everything for the report that the page itself knows, with what the session hands in. */
export async function makeReport(app: ReportInput["app"], session: SessionSnapshot, made = Date.now()): Promise<string> {
  const health = await fetch("/health", { cache: "no-store", signal: AbortSignal.timeout(3000) })
    .then((response) => response.json() as Promise<unknown>)
    .catch(() => null);
  const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
  const persisted = await navigator.storage?.persisted?.().catch(() => undefined);
  const mib = (bytes: number | undefined): number | null => (bytes === undefined ? null : Math.round(bytes / 1048576));
  return buildReport({
    app,
    server: serverFacts(health),
    browser: {
      userAgent: navigator.userAgent,
      screen: `${screen.width}x${screen.height}`,
      window: `${innerWidth}x${innerHeight}`,
      touch: matchMedia("(pointer: coarse)").matches,
      online: navigator.onLine,
      secure: isSecureContext,
      page: document.visibilityState,
    },
    storage: { persisted: persisted ?? null, usedMiB: mib(estimate?.usage), quotaMiB: mib(estimate?.quota) },
    now: session,
    events: readEvents(),
    made,
  });
}
