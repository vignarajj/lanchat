import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import Join from "../src/lib/JoinCard.svelte";
import Chat from "../src/lib/ChatView.svelte";
import PollPanel from "../src/lib/PollPanel.svelte";
import { Messenger, QUEUE_MAX_PER_CHAT } from "../src/lib/messaging.ts";
import { MemoryChatStorage } from "../src/lib/storage-memory.ts";
import { DataControls } from "../src/lib/data-controls.ts";

const noop = () => {};
let view;
const action = (label) => document.querySelector(`[aria-label="${label}"]`);
const click = (label) => {
  const button = action(label);
  expect(button, label).toBeTruthy();
  button.click();
  flushSync();
};
const message = {
  id: "messageA", conversationId: "dm:ana|ben", text: "Workshop",
  ts: 100, direction: "in", senderId: "ben", seq: 1, state: "delivered",
};
const timed = { ...message, ttl: 300000, expiresAt: 300100 };
const conversation = { id: message.conversationId, peerId: "ben", nick: "Ben", draft: "" };

function chat(props = {}) {
  view = mount(Chat, {
    target: document.body,
    props: {
      conversation, messages: [message], files: [], stickers: [],
      selfProfileId: "ana", selfNick: "Ana", selfId: "a", online: true,
      typing: false, attachDisabled: false, onflushdraft: noop, ondraft: noop,
      ontyping: noop, onlinkpreview: vi.fn(), onsend: () => true,
      ai: { subscribe: () => noop, status: () => "off", canExplain: () => false },
      ...props,
    },
  });
  flushSync();
}

async function offlineChat() {
  const storage = new MemoryChatStorage();
  const messenger = new Messenger({
    storage, profile: { id: "ana", nick: "Ana", avatar: "", createdAt: 0, updatedAt: 0 },
    room: "QA1000", transport: { isOpen: () => false, send: () => false },
  });
  const direct = await messenger.openDirect("ben", "Ben");
  return { storage, messenger, direct, controls: new DataControls(storage, messenger, {}) };
}

beforeEach(() => {
  HTMLElement.prototype.scrollTo = noop;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
});

afterEach(async () => {
  if (view) await unmount(view);
  view = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function pollForm(onapp) {
  const onclose = vi.fn();
  view = mount(PollPanel, { target: document.body, props: { onapp, onclose } });
  flushSync();
  for (const [label, value] of [["Question", "Which day?"], ["Choice 1", "Mon"], ["Choice 2", "Tue"]]) {
    const input = action(label);
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
  flushSync();
  return { onclose, submit: document.querySelector('button[type="submit"]') };
}

it("keeps poll choices after a refused send and closes only after a successful retry", async () => {
  const onapp = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const { onclose, submit } = pollForm(onapp);
  submit.click();
  await onapp.mock.results[0].value;
  flushSync();
  expect(onclose).not.toHaveBeenCalled();
  expect(action("Question").value).toBe("Which day?");
  expect(action("Choice 2").value).toBe("Tue");
  await vi.waitFor(() => expect(submit.disabled).toBe(false));
  submit.click();
  await onapp.mock.results[1].value;
  expect(onapp.mock.calls[1][0]).toEqual({ t: "poll", q: "Which day?", o: ["Mon", "Tue"] });
  await vi.waitFor(() => expect(onclose).toHaveBeenCalledTimes(1));
});

it("prevents duplicate polls and ignores a late completion after leaving the form", async () => {
  let finish;
  const onapp = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const { onclose, submit } = pollForm(onapp);
  submit.click();
  submit.click();
  flushSync();
  expect(onapp).toHaveBeenCalledTimes(1);
  expect(action("Question").disabled).toBe(true);
  await unmount(view);
  view = null;
  finish(true);
  await onapp.mock.results[0].value;
  expect(onclose).not.toHaveBeenCalled();
});

it.each([false, true])("shows local certificate setup only when required (managed %s)", async (managedTls) => {
  const { admin } = await import("../src/lib/admin.svelte.ts");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ admin: true, setUp: true, managedTls }))));
  view = mount(Join, {
    target: document.body,
    props: { phase: "idle", error: null, initialNick: "Ana", profileId: "ana",
      onjoin: noop, ontheme: noop, onreport: noop, themePref: "system" },
  });
  flushSync();
  await vi.waitFor(() => expect(admin.config?.managedTls ?? false).toBe(managedTls));
  await vi.waitFor(() => expect(!!document.querySelector("[data-certificate-help]")).toBe(!managedTls));
  expect(document.body.textContent).toContain("encrypted in transit");
});

it("validates a typed code locally, with case folding for a valid code", () => {
  const onjoin = vi.fn();
  view = mount(Join, {
    target: document.body,
    props: { phase: "idle", error: null, initialNick: "Ana", profileId: "ana",
      onjoin, ontheme: noop, onreport: noop, themePref: "system" },
  });
  flushSync();
  const field = document.querySelector("#code");
  const submit = document.querySelector("button[type=submit]");
  for (const raw of ["12345", "!@#$%^", "A_B234", "abc123"]) {
    field.value = raw;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    expect(submit.disabled).toBe(raw !== "abc123");
    submit.click();
  }
  expect(onjoin).toHaveBeenCalledTimes(1);
  expect(onjoin.mock.calls[0][1]).toBe("ABC123");
});

it("keeps keyboard focus on search when the chat finishes loading", async () => {
  vi.stubGlobal("matchMedia", (query) => ({ matches: query === "(pointer: fine)" }));
  const field = document.createElement("input");
  field.id = "workspace-search";
  document.body.append(field);
  field.focus();
  chat();
  await Promise.resolve();
  expect(document.activeElement).toBe(field);
});

it("keeps restored URLs local until requested, then aborts on exit", async () => {
  vi.useFakeTimers();
  const onlinkpreview = vi.fn(() => new Promise(noop));
  chat({ conversation: { ...conversation, draft: "https://example.org/sample" }, previewsEnabled: true, onlinkpreview });
  await vi.advanceTimersByTimeAsync(700);
  expect(onlinkpreview).not.toHaveBeenCalled();
  click("Get link preview");
  expect(onlinkpreview).toHaveBeenCalledTimes(1);
  const signal = onlinkpreview.mock.calls[0][1];
  await unmount(view);
  view = null;
  expect(signal.aborted).toBe(true);
});

it("never requests a preview when disabled, including after leaving", async () => {
  vi.useFakeTimers();
  const onlinkpreview = vi.fn(async (url) => ({ url }));
  chat({ conversation: { ...conversation, draft: "https://example.org/" }, onlinkpreview });
  expect(action("Get link preview")).toBeNull();
  await unmount(view);
  view = null;
  await vi.advanceTimersByTimeAsync(700);
  expect(onlinkpreview).not.toHaveBeenCalled();
});

it("does not carry timed content into notes, quotes, or reactions when the timer is off", () => {
  chat({ messages: [{ ...timed, text: "```js\nlet n = 1;\n```" }] });
  for (const label of ["Save to notes", "Reply", "React"]) expect(action(label)).toBeNull();
  expect(document.querySelector("[data-code=copy]")).toBeTruthy();
  expect(document.querySelector("[data-code=save]")).toBeNull();
});

it("keeps ordinary message actions, without adding quoted text to reaction records", () => {
  const ondraft = vi.fn(), onsavenote = vi.fn(), onapp = vi.fn();
  chat({ ondraft, onsavenote, onapp });
  click("Save to notes");
  click("Reply");
  click("React");
  click("React 👍");
  expect(onsavenote).toHaveBeenCalledWith(message.text);
  expect(ondraft.mock.calls[0][0]).toContain(message.text);
  expect(onapp.mock.calls[0][0].t).toBe("react");
  expect(onapp.mock.calls[0][1]).not.toContain(message.text);
});

it("removes legacy reaction excerpts from exports even after the original has expired", async () => {
  const { storage, direct, controls } = await offlineChat();
  await storage.saveOutgoing({ ...timed, conversationId: direct.id }, direct);
  await storage.saveOutgoing({
    ...message, conversationId: direct.id, id: "reaction", seq: 2,
    app: { t: "react", m: timed.id, e: "👍" }, text: "Reacted 👍 to: Workshop",
  }, direct);
  await storage.expire(timed.expiresAt + 1);
  expect((await storage.getMessage(timed.id)).expired).toBe(true);
  for (const scope of [{ type: "all" }, { type: "chat", conversationId: direct.id }]) {
    const json = await controls.exportJSON(scope);
    expect(json).not.toContain(timed.text);
    expect(JSON.parse(json).messages[0].app.e).toBe("👍");
  }
});

it("retains the draft when the offline queue rejects message 101", async () => {
  const { messenger, direct } = await offlineChat();
  for (let i = 0; i < QUEUE_MAX_PER_CHAT; i++) await messenger.sendText(direct.id, "queued " + i);
  let error, pending;
  const draft = "Keep this draft";
  chat({ online: false, conversation: { ...direct, draft }, messages: messenger.getMessages(direct.id),
    onsend: (text) => {
      pending = messenger.sendText(direct.id, text).catch((e) => { error = e; return false; });
      return pending;
    },
  });
  click("Send message");
  await pending;
  flushSync();
  expect(error.message).toMatch(/already waiting/);
  expect(action("Message").textContent).toBe(draft);
});

it("clears the box only after one successful submission", async () => {
  let finish;
  const onsend = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
  chat({ conversation: { ...conversation, draft: "Ready" }, onsend });
  click("Send message");
  click("Send message");
  expect(onsend).toHaveBeenCalledTimes(1);
  expect(action("Message").textContent).toBe("Ready");
  finish(true);
  await vi.waitFor(() => expect(action("Message").textContent).toBe(""));
});

it("keeps edits made while the accepted message was being stored", async () => {
  let finish;
  const ondraft = vi.fn();
  chat({ conversation: { ...conversation, draft: "First" }, ondraft,
    onsend: () => new Promise((resolve) => { finish = resolve; }) });
  click("Send message");
  action("Message").textContent = "First plus edits";
  action("Message").dispatchEvent(new Event("input", { bubbles: true }));
  finish(true);
  await vi.waitFor(() => expect(action("Send message").disabled).toBe(false));
  expect(action("Message").textContent).toBe("First plus edits");
  expect(ondraft).toHaveBeenLastCalledWith("First plus edits");
});

it("does not offer the server a URL in a timed chat", () => {
  const onlinkpreview = vi.fn();
  chat({ conversation: { ...conversation, draft: "https://example.org/", disappearAfter: 300000 },
    previewsEnabled: true, onlinkpreview });
  expect(action("Get link preview")).toBeNull();
  expect(onlinkpreview).not.toHaveBeenCalled();
});

it("cancels an old preview and does not attach it to a different URL", async () => {
  let finish;
  const onlinkpreview = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
  const onsend = vi.fn(() => true);
  chat({ conversation: { ...conversation, draft: "https://example.org/one" }, previewsEnabled: true, onlinkpreview, onsend });
  click("Get link preview");
  action("Message").textContent = "https://example.org/two";
  action("Message").dispatchEvent(new Event("input", { bubbles: true }));
  await vi.waitFor(() => expect(onlinkpreview.mock.calls[0][1].aborted).toBe(true));
  finish({ url: "https://example.org/one", title: "Previous link" });
  await Promise.resolve();
  click("Send message");
  expect(onlinkpreview).toHaveBeenCalledTimes(1);
  expect(onsend.mock.calls[0][1]).toEqual({ url: "https://example.org/two", site: "example.org" });
});

it.each(["nick-taken", "address-in-use"])("offers a new name only when it can help with %s", code => {
  const onjoin = vi.fn();
  view = mount(Join, {
    target: document.body,
    props: { phase: "dead", error: { code, message: "conflict" }, initialNick: "Ana", initialCode: "ABC123", profileId: "ana",
      onjoin, ontheme: noop, onreport: noop, themePref: "system" },
  });
  flushSync();
  const retry = [...document.querySelectorAll("button")].find(b => b.textContent.includes("Join as Ana 2"));
  if (code === "nick-taken") {
    expect(retry).toBeDefined();
    retry.click();
    flushSync();
    expect(onjoin).toHaveBeenCalledTimes(1);
    expect(onjoin.mock.calls[0].slice(1, 3)).toEqual(["ABC123", "Ana 2"]);
  } else {
    expect(retry).toBeUndefined();
    expect(onjoin).not.toHaveBeenCalled();
  }
});
