import { afterEach, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import AppearancePanel from "../src/lib/AppearancePanel.svelte";
import ChatList from "../src/lib/ChatList.svelte";
import { defaults, loadAppearance } from "../src/lib/appearance.ts";

let view;
const button = (text) => [...document.querySelectorAll("button")].find((e) => e.textContent.trim() === text);
afterEach(async () => {
  if (view) await unmount(view);
  view = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("previews custom colours, spacing and size, then restores defaults", () => {
  const memory = new Map();
  vi.stubGlobal("localStorage", { getItem: (key) => memory.get(key), setItem: (key, value) => memory.set(key, value) });
  view = mount(AppearancePanel, { target: document.body });
  flushSync();
  button("Lagoon").click();
  flushSync();
  const input = document.querySelector("#primary-colour");
  input.value = "#ffffdd";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  button("18 px").click();
  document.querySelectorAll("input[type=checkbox]").forEach((box) => box.click());
  flushSync();
  expect(loadAppearance()).toEqual({ palette: "Lagoon", primary: "#ffffdd", size: 18, previews: false, compact: true, motion: false });
  expect(document.documentElement.style.getPropertyValue("--primary-ink")).toBe("#000000");
  expect(document.documentElement.dataset.motion).toBe("off");
  button("Reset workspace").click();
  flushSync();
  expect(loadAppearance()).toEqual(defaults);
  expect(document.documentElement.dataset.motion).toBe("on");
});

it("accepts pasted hex colours and leaves the last valid choice intact while editing", () => {
  const memory = new Map();
  vi.stubGlobal("localStorage", { getItem: (key) => memory.get(key), setItem: (key, value) => memory.set(key, value) });
  view = mount(AppearancePanel, { target: document.body });
  flushSync();
  const input = document.querySelector('[aria-label="Primary colour hex"]');
  const enter = (value) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
  };
  enter("FCdb37");
  expect(loadAppearance().primary).toBe("#fcdb37");
  expect(document.querySelector("#primary-colour").value).toBe("#fcdb37");
  enter("#zzz");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(loadAppearance().primary).toBe("#fcdb37");
  button("Undo").click();
  flushSync();
  expect(input.value).toBe("#fcdb37");
  button("Lagoon").click();
  flushSync();
  expect(input.value).toBe("#007987");
});

it("applies this session’s choice and warns when storage is blocked", () => {
  vi.stubGlobal("localStorage", { getItem: () => "{broken", setItem: () => { throw new Error("blocked"); } });
  view = mount(AppearancePanel, { target: document.body });
  flushSync();
  button("Cobalt").click();
  flushSync();
  expect(document.body.textContent).toContain("until you reload");
  expect(document.documentElement.style.getPropertyValue("--primary")).toBe("#3456cb");
});

it("lists pins only once and folds a section without losing its unread count", () => {
  const onselect = vi.fn();
  const item = { lastMessageAt: 1, lastPreview: "", avatar: "", draft: "", unread: 0 };
  view = mount(ChatList, { target: document.body, props: {
    conversations: [
      { ...item, id: "grp:1", nick: "Pinned room", pinnedAt: 10 },
      { ...item, id: "grp:2", nick: "Workshop" },
      { ...item, id: "dm:b", nick: "Ben", unread: 2 },
    ], filter: "", activeId: "grp:2", onselect,
  } });
  flushSync();
  expect(document.querySelectorAll(".conversation-row")).toHaveLength(3);
  button("Direct messages").click();
  flushSync();
  expect(document.querySelectorAll(".conversation-row")).toHaveLength(2);
  expect(document.querySelector('[aria-expanded=false] .count').textContent.trim()).toBe("2");
  document.querySelector('[title="Workshop"]').click();
  expect(onselect).toHaveBeenCalledWith("grp:2");
});
