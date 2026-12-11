import { describe, expect, it } from "vitest";
import { asCodeBlock, runTool, type ToolId } from "./devtools.ts";

const out = (id: ToolId, input: string) => {
  const result = runTool(id, input);
  return result.ok ? result.output : `error: ${result.error}`;
};
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

describe("developer tools", () => {
  it("formats and minifies JSON, and says what is wrong", () => {
    expect(out("json", '{"a":[1]}')).toBe('{\n  "a": [\n    1\n  ]\n}');
    expect(out("minify", '{ "a" : 1 }')).toBe('{"a":1}');
    expect(out("json", "{a}")).toMatch(/^error: Not valid JSON/);
  });

  it("decodes a JWT without claiming to check it", () => {
    const token = `${part({ alg: "HS256" })}.${part({ sub: "é", exp: 0 })}.sig`;
    const text = out("jwt", `Bearer ${token}`);
    expect(text).toContain("Signature not checked.");
    expect(text).toContain('"sub": "é"');
    expect(text).toContain("Expires: 1970-01-01T00:00:00.000Z");
    expect(out("jwt", "a.b")).toMatch(/^error/);
    expect(out("jwt", "a.b.c")).toMatch(/^error/);
  });

  it("round-trips Base64 and URL encoding of any text", () => {
    const text = "héllo ✓ a&b";
    expect(out("b64dec", out("b64enc", text))).toBe(text);
    expect(out("urldec", out("urlenc", text))).toBe(text);
    expect(out("b64dec", "!!!")).toMatch(/^error/);
    expect(out("urldec", "%zz")).toMatch(/^error/);
  });

  it("converts times both ways", () => {
    expect(out("time", "0")).toContain("1970-01-01T00:00:00.000Z");
    expect(out("time", "1700000000000")).toContain("2023-11-14T22:13:20.000Z");
    expect(out("time", "2023-11-14T22:13:20Z")).toContain("1700000000 seconds");
    expect(out("time", "yesterday")).toMatch(/^error/);
    expect(out("time", "  ")).toMatch(/^error/);
  });

  it("fences a result for the message box", () => {
    expect(asCodeBlock("{}", "json")).toBe("```json\n{}\n```");
    expect(asCodeBlock("```\nx\n```", "")).toBe("```\nx\n```");
  });
});
