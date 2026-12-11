// A small highlighter of our own: comments, strings, numbers and keywords for
// the languages people paste most. It marks, it does not parse, and the
// pieces always join back into exactly the source.

export type TokenKind = "" | "comment" | "string" | "number" | "keyword" | "add" | "del";
export interface Token {
  kind: TokenKind;
  text: string;
}

/** A code block in a message, and a whole file in the viewer. */
export const HIGHLIGHT_BLOCK_MAX = 20_000;
export const HIGHLIGHT_FILE_MAX = 200_000;

const words = (list: string) => new Set(list.split(" "));

const DOUBLE = String.raw`"(?:\\.|[^"\\\n])*"`;
const SINGLE = String.raw`'(?:\\.|[^'\\\n])*'`;
const NUMBER = String.raw`\b(?:0[xX][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b`;
const BLOCK_COMMENT = String.raw`\/\*[\s\S]*?(?:\*\/|$)`;
const SLASH_COMMENT = `${String.raw`\/\/[^\n]*`}|${BLOCK_COMMENT}`;
const HASH_COMMENT = String.raw`(?<![^\s;(])#[^\n]*`;

interface Language {
  pattern: RegExp;
  keywords: Set<string>;
  anyCase?: boolean;
}

function language(comment: string | null, string: string, keywords: string, anyCase = false): Language {
  const parts = [
    ...(comment ? [`(?<comment>${comment})`] : []),
    `(?<string>${string})`,
    `(?<number>${NUMBER})`,
    String.raw`(?<word>[A-Za-z_$][\w$]*)`,
  ];
  return { pattern: new RegExp(parts.join("|"), "g"), keywords: words(keywords), anyCase };
}

const C_STRINGS = `${DOUBLE}|${SINGLE}`;

const LANGUAGES: Record<string, Language> = {
  js: language(SLASH_COMMENT, `${C_STRINGS}|${String.raw`\`(?:\\.|[^\`\\])*\``}`,
    "as async await break case catch class const continue default delete do else enum export extends false finally for from function if implements import in instanceof interface let new null of private protected public readonly return static super switch this throw true try type typeof undefined var void while yield"),
  c: language(SLASH_COMMENT, C_STRINGS,
    "abstract async await auto bool boolean break case catch char class const continue data default do double else enum extends extension false final finally float for fun func guard if implements import in int interface internal late let long new nil null object open override package private protected public required return sealed short signed sizeof static struct super suspend switch this throw throws true try typedef union unsigned using val var virtual void volatile when where while"),
  go: language(SLASH_COMMENT, `${C_STRINGS}|${String.raw`\`[^\`]*\``}`,
    "break case chan const continue default defer else fallthrough false for func go goto if import interface map nil package range return select struct switch true type var"),
  rust: language(SLASH_COMMENT, `${DOUBLE}|${String.raw`'(?:\\.|[^'\\\n])'`}`,
    "as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while"),
  json: language(null, DOUBLE, "true false null"),
  py: language(HASH_COMMENT, `${String.raw`"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)`}|${C_STRINGS}`,
    "False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield self"),
  sh: language(HASH_COMMENT, `${DOUBLE}|${String.raw`'[^'\n]*'`}`,
    "case cd do done elif else esac exit export fi for function if in local return set shift source then unset until while echo sudo"),
  sql: language(`${String.raw`--[^\n]*`}|${BLOCK_COMMENT}`, C_STRINGS,
    "add all alter and as asc begin between by case commit create delete desc distinct drop else end exists foreign from group having in index inner insert into is join key left like limit not null offset on or order outer primary references right rollback select set table then union unique update values view when where with", true),
  yaml: language(HASH_COMMENT, C_STRINGS, "true false null yes no on off"),
};

const ALIASES: Record<string, string> = {
  javascript: "js", jsx: "js", ts: "js", tsx: "js", typescript: "js", mjs: "js", cjs: "js", mts: "js", svelte: "js", vue: "js",
  java: "c", kt: "c", kts: "c", kotlin: "c", dart: "c", swift: "c", h: "c", cc: "c", cpp: "c", hpp: "c", cs: "c", "c#": "c", "c++": "c", php: "c", gradle: "c",
  golang: "go", rs: "rust", jsonl: "json", python: "py", bash: "sh", shell: "sh", zsh: "sh", console: "sh", yml: "yaml", toml: "yaml", patch: "diff",
};

/** Our name for a fence tag or file ending, or "" when we do not know it. */
export function languageFor(tag: string): string {
  const key = tag.toLowerCase();
  const name = ALIASES[key] ?? key;
  return name === "diff" || name in LANGUAGES ? name : "";
}

export function languageForName(file: string): string {
  const dot = file.lastIndexOf(".");
  return dot < 0 ? "" : languageFor(file.slice(dot + 1));
}

/** Only content that says what it is gets a language without a tag. */
export function guessLanguage(text: string): string {
  const start = text.trimStart();
  if (start.startsWith("#!")) return /python/.test(start.split("\n")[0]!) ? "py" : /sh\b/.test(start.split("\n")[0]!) ? "sh" : "";
  if (/^(?:diff --git |--- \S.*\n\+\+\+ )/.test(start)) return "diff";
  if (start.startsWith("{") || start.startsWith("[")) {
    try {
      JSON.parse(start);
      return "json";
    } catch {
      return "";
    }
  }
  return "";
}

function diff(source: string): Token[] {
  return source.split(/(?<=\n)/).map((line) => ({
    kind: /^(?:\+\+\+|---|@@)/.test(line) ? "comment" : line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "",
    text: line,
  }));
}

export function highlight(source: string, name: string): Token[] {
  if (name === "diff") return diff(source);
  const lang = LANGUAGES[name];
  if (!lang) return [{ kind: "", text: source }];
  const out: Token[] = [];
  let plain = 0;
  const push = (kind: TokenKind, from: number, to: number) => {
    if (from > plain) out.push({ kind: "", text: source.slice(plain, from) });
    out.push({ kind, text: source.slice(from, to) });
    plain = to;
  };
  for (const match of source.matchAll(lang.pattern)) {
    const groups = match.groups!;
    const end = match.index + match[0].length;
    if (groups["comment"] !== undefined) push("comment", match.index, end);
    else if (groups["string"] !== undefined) push("string", match.index, end);
    else if (groups["number"] !== undefined) push("number", match.index, end);
    else if (lang.keywords.has(lang.anyCase ? match[0].toLowerCase() : match[0])) push("keyword", match.index, end);
  }
  if (plain < source.length) out.push({ kind: "", text: source.slice(plain) });
  return out;
}

/** The same pieces, one list per line, for a view with line numbers. */
export function tokenLines(tokens: Token[]): Token[][] {
  const lines: Token[][] = [[]];
  for (const token of tokens) {
    const parts = token.text.split("\n");
    parts.forEach((text, index) => {
      if (index > 0) lines.push([]);
      if (text) lines.at(-1)!.push({ kind: token.kind, text });
    });
  }
  return lines;
}
