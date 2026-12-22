import { describe, expect, it } from "vitest";
import { linkTrouble } from "./link-trouble.ts";

describe("people who cannot be reached", () => {
  it("says nothing while no link has been stuck for long", () => {
    expect(linkTrouble(["a", "b"], { a: "connecting", b: "open" }, {})).toBeNull();
  });

  it("points at their device when other links work", () => {
    expect(linkTrouble(["a", "b"], { a: "connecting", b: "open" }, { a: true })).toEqual({ ids: ["a"], side: "there" });
    expect(linkTrouble(["a", "b"], { a: "failed", b: "unstable" }, { a: true })?.side).toBe("there");
  });

  it("points at this device when none of several links works", () => {
    expect(linkTrouble(["a", "b"], { a: "connecting", b: "failed" }, { a: true, b: true })).toEqual({ ids: ["a", "b"], side: "here" });
  });

  it("cannot tell with only one stuck link and nothing working", () => {
    expect(linkTrouble(["a"], {}, { a: true })?.side).toBe("either");
  });

  it("forgets a link that has opened, and someone who has gone", () => {
    expect(linkTrouble(["a"], { a: "open" }, { a: true, gone: true })).toBeNull();
  });
});
