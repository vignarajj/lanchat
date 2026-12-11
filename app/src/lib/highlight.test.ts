import { describe, expect, it } from "vitest";
import { guessLanguage, highlight, languageFor, languageForName, tokenLines } from "./highlight.ts";

const marked = (source: string, lang: string) => highlight(source, lang).filter((t) => t.kind).map((t) => `${t.kind}:${t.text}`);

describe("highlighting", () => {
  it("always joins back into the source", () => {
    const source = "const a = 'x\\' y'; // done\n/* open\n \" unmatched ` # -- 0x1F 1.5e3 <b>";
    for (const lang of ["js", "c", "go", "rust", "json", "py", "sh", "sql", "yaml", "diff", ""]) {
      expect(highlight(source, lang).map((t) => t.text).join(""), lang).toBe(source);
    }
  });

  it("marks what each language calls special", () => {
    expect(marked('const n = 42; // n', "js")).toEqual(["keyword:const", "number:42", "comment:// n"]);
    expect(marked('{"ok": true, "v1": 2}', "json")).toEqual(['string:"ok"', "keyword:true", 'string:"v1"', "number:2"]);
    expect(marked("echo $# ${#a} # note", "sh")).toEqual(["keyword:echo", "comment:# note"]);
    expect(marked("SELECT id FROM t -- all", "sql")).toEqual(["keyword:SELECT", "keyword:FROM", "comment:-- all"]);
    expect(marked("fn f<'a>(x: &'a str) {}", "rust")).toEqual(["keyword:fn"]);
    expect(marked("+a\n-b\n@@\n c", "diff")).toEqual(["add:+a\n", "del:-b\n", "comment:@@\n"]);
  });

  it("knows tags, file names and content that says what it is", () => {
    expect(["TypeScript", "kotlin", "bash", "cobol", ""].map(languageFor)).toEqual(["js", "c", "sh", "", ""]);
    expect([languageForName("a.test.ts"), languageForName("README"), languageForName("a.log")]).toEqual(["js", "", ""]);
    expect([guessLanguage('{"a":1}'), guessLanguage("#!/usr/bin/env python3\n"), guessLanguage("diff --git a b"), guessLanguage("[INFO] up")]).toEqual(["json", "py", "diff", ""]);
  });

  it("splits into lines without losing the kind", () => {
    expect(tokenLines(highlight("/* a\nb */\n", "js"))).toEqual([[{ kind: "comment", text: "/* a" }], [{ kind: "comment", text: "b */" }], []]);
  });
});
