// 0.7 phase B: the provider client against a stub OpenAI-style server on
// loopback. Nothing here touches a real model or a real key.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ANSWER_MAX_CHARS, AiClient, AiError, DRAFT_MAX_CHARS, type AiEndpoint } from "./ai-client.ts";
import { DEFAULT_AI_SETTINGS, type AiSettings } from "./ai-settings.ts";

const KEY = "sk-test-SECRET-9876";

interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: string;
}

type Handler = (req: IncomingMessage, res: ServerResponse, seen: Seen) => void;

let server: Server;
let base = "";
let seen: Seen[] = [];
let handler: Handler = (_req, res) => res.writeHead(404).end();

beforeEach(async () => {
  seen = [];
  handler = (_req, res) => res.writeHead(404).end();
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const record: Seen = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks).toString("utf8") };
      seen.push(record);
      handler(req, res, record);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const sse = (res: ServerResponse): void => {
  res.writeHead(200, { "content-type": "text/event-stream" });
};
const delta = (text: string): string => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;

function endpoint(overrides: Partial<AiSettings> = {}, extra: Partial<AiEndpoint> = {}): AiEndpoint {
  return {
    settings: { ...DEFAULT_AI_SETTINGS, baseUrl: base, model: "llama3", ...overrides },
    key: "",
    aiOrigins: [base],
    ...extra,
  };
}
const openai = (overrides: Partial<AiSettings> = {}, extra: Partial<AiEndpoint> = {}): AiEndpoint =>
  endpoint({ provider: "openai", baseUrl: `${base}/v1`, model: "gpt-x", ...overrides }, { key: KEY, ...extra });

async function failure(promise: Promise<unknown>): Promise<AiError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AiError);
    return error as AiError;
  }
  throw new Error("expected an AiError");
}

describe("listModels and testConnection", () => {
  it("lists Ollama models from /api/tags with no key header, and marks cloud-routed ones", async () => {
    handler = (_req, res) =>
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({ models: [{ name: "llama3:8b" }, { name: "ergo:cloud", model: "ergo:cloud", remote_host: "https://ollama.com" }, { size: 1 }] }),
      );
    const models = await new AiClient().listModels(endpoint());
    expect(models).toEqual([{ id: "llama3:8b" }, { id: "ergo:cloud", remoteHost: "https://ollama.com" }]);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: "GET", url: "/api/tags" });
    expect(seen[0]!.headers.authorization).toBeUndefined();
    expect(seen[0]!.headers.cookie).toBeUndefined();
  });

  it("lists OpenAI-style models from {base}/models with the bearer key", async () => {
    handler = (_req, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "gpt-x" }, { id: "gpt-y" }, {}] }));
    expect(await new AiClient().listModels(openai())).toEqual([{ id: "gpt-x" }, { id: "gpt-y" }]);
    expect(seen[0]).toMatchObject({ method: "GET", url: "/v1/models" });
    expect(seen[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
  });

  it("tests the connection: finds the chosen model and says where its text goes", async () => {
    handler = (_req, res) =>
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({ models: [{ name: "llama3" }, { name: "ergo:cloud", remote_host: "https://ollama.com" }] }),
      );
    const local = await new AiClient().testConnection(endpoint({ model: "llama3" }));
    expect(local).toMatchObject({ modelFound: true, target: { kind: "local", label: "Local" } });
    const cloud = await new AiClient().testConnection(endpoint({ model: "ergo:cloud" }));
    expect(cloud).toMatchObject({ modelFound: true, target: { kind: "cloud", label: "Cloud · ollama.com" } });
    const missing = await new AiClient().testConnection(endpoint({ model: "nope" }));
    expect(missing.modelFound).toBe(false);
    expect(missing.models).toHaveLength(2);
  });

  it("rejects a server that is not the kind chosen", async () => {
    handler = (_req, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [] }));
    expect((await failure(new AiClient().listModels(endpoint()))).code).toBe("bad-response");
    handler = (_req, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ models: [] }));
    expect((await failure(new AiClient().listModels(openai()))).code).toBe("bad-response");
    handler = (_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<html>");
    expect((await failure(new AiClient().listModels(endpoint()))).code).toBe("bad-response");
  });
});

describe("chat", () => {
  it("streams the answer, sends the documented request, and reports the badge", async () => {
    handler = (_req, res) => {
      sse(res);
      res.write(delta("Hel"));
      res.write(": keep-alive comment\n\n");
      res.write(delta("lo "));
      res.write(delta("there"));
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {} }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    };
    const pieces: string[] = [];
    const result = await new AiClient().chat(openai(), { system: "Fix grammar.", user: "helo there", onDelta: (t) => pieces.push(t) });
    expect(result.text).toBe("Hello there");
    expect(pieces).toEqual(["Hel", "lo ", "there"]);
    expect(result.target).toEqual({ kind: "local", host: expect.any(String), label: "Local" });
    expect(seen[0]).toMatchObject({ method: "POST", url: "/v1/chat/completions" });
    expect(seen[0]!.headers["content-type"]).toBe("application/json");
    expect(seen[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(seen[0]!.body)).toEqual({
      model: "gpt-x",
      stream: true,
      messages: [
        { role: "system", content: "Fix grammar." },
        { role: "user", content: "helo there" },
      ],
    });
  });

  it("uses /v1/chat/completions on the Ollama origin, and shows Cloud for a cloud-routed model", async () => {
    handler = (_req, res) => {
      sse(res);
      res.end(delta("ok") + "data: [DONE]\n\n");
    };
    const result = await new AiClient().chat(endpoint({ model: "ergo:cloud" }, { remoteHost: "https://ollama.com" }), { user: "hi" });
    expect(seen[0]!.url).toBe("/v1/chat/completions");
    expect(JSON.parse(seen[0]!.body).messages).toEqual([{ role: "user", content: "hi" }]);
    expect(result.target).toEqual({ kind: "cloud", host: "ollama.com", label: "Cloud · ollama.com" });
  });

  it("turns thinking off for Ollama only", async () => {
    handler = (_req, res) => {
      sse(res);
      res.end(delta("ok") + "data: [DONE]\n\n");
    };
    await new AiClient().chat(endpoint(), { user: "hi" });
    await new AiClient().chat(openai(), { user: "hi" });
    expect(JSON.parse(seen[0]!.body).reasoning_effort).toBe("none");
    expect(JSON.parse(seen[1]!.body)).not.toHaveProperty("reasoning_effort");
  });

  it("asks again without the option when an older Ollama refuses it", async () => {
    handler = (_req, res, record) => {
      if (record.body.includes("reasoning_effort")) {
        res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "invalid reasoning value: 'none'" } }));
        return;
      }
      sse(res);
      res.end(delta("ok") + "data: [DONE]\n\n");
    };
    expect((await new AiClient().chat(endpoint(), { user: "hi" })).text).toBe("ok");
    expect(seen).toHaveLength(2);
  });

  it("says so when the model ran out of room before answering", async () => {
    handler = (_req, res) => {
      sse(res);
      res.end(`data: ${JSON.stringify({ choices: [{ delta: { reasoning: "hmm" }, finish_reason: "length" }] })}\n\ndata: [DONE]\n\n`);
    };
    const error = await failure(new AiClient().chat(endpoint(), { user: "hi" }));
    expect(error.code).toBe("bad-response");
    expect(error.message).toMatch(/ran out of room/);
  });

  it("handles events split across chunks and a stream with no [DONE]", async () => {
    handler = (_req, res) => {
      sse(res);
      const whole = delta("Split ") + delta("across");
      res.write(whole.slice(0, 20));
      setTimeout(() => {
        res.write(whole.slice(20, 50));
        setTimeout(() => res.end(whole.slice(50)), 5);
      }, 5);
    };
    expect((await new AiClient().chat(endpoint(), { user: "x" })).text).toBe("Split across");
  });

  it("accepts a plain JSON answer from a server that ignores stream", async () => {
    handler = (_req, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content: "  Done.  " } }] }));
    const pieces: string[] = [];
    expect((await new AiClient().chat(endpoint(), { user: "x", onDelta: (t) => pieces.push(t) })).text).toBe("Done.");
    expect(pieces).toEqual(["  Done.  "]);
  });

  it("refuses an empty answer, an unreadable part, and a stream error event", async () => {
    handler = (_req, res) => {
      sse(res);
      res.end("data: [DONE]\n\n");
    };
    expect((await failure(new AiClient().chat(endpoint(), { user: "x" }))).code).toBe("bad-response");
    handler = (_req, res) => {
      sse(res);
      res.end("data: {not json\n\n");
    };
    expect((await failure(new AiClient().chat(endpoint(), { user: "x" }))).code).toBe("bad-response");
    handler = (_req, res) => {
      sse(res);
      res.end(`data: ${JSON.stringify({ error: { message: `overloaded for key ${KEY}` } })}\n\n`);
    };
    const err = await failure(new AiClient().chat(openai(), { user: "x" }));
    expect(err.code).toBe("server-error");
    expect(err.message).not.toContain(KEY);
    handler = (_req, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [] }));
    expect((await failure(new AiClient().chat(endpoint(), { user: "x" }))).code).toBe("bad-response");
  });

  it("stops and refuses an answer longer than the cap", async () => {
    let closed = false;
    handler = (req, res) => {
      sse(res);
      req.on("close", () => (closed = true));
      const big = "x".repeat(5000);
      const timer = setInterval(() => res.write(delta(big)), 5);
      res.on("close", () => clearInterval(timer));
    };
    const err = await failure(new AiClient().chat(endpoint(), { user: "x" }));
    expect(err.code).toBe("bad-response");
    expect(err.message).toMatch(/too long/);
    await new Promise((r) => setTimeout(r, 50));
    expect(closed).toBe(true);
    expect(ANSWER_MAX_CHARS).toBe(20_000);
  });
});

describe("errors", () => {
  const status = (code: number, body: unknown) => (_req: IncomingMessage, res: ServerResponse) =>
    res.writeHead(code, { "content-type": "application/json" }).end(typeof body === "string" ? body : JSON.stringify(body));

  it("maps HTTP failures to plain codes", async () => {
    const cases: [number, unknown, string][] = [
      [401, { error: { message: "bad key" } }, "rejected-key"],
      [403, "", "rejected-key"],
      [404, { error: "model 'llama3' not found" }, "unknown-model"],
      [404, { error: { message: "The model `gpt-x` does not exist" } }, "unknown-model"],
      [404, "<html>nothing here</html>", "bad-response"],
      [429, { error: { message: "rate limit" } }, "rate-limited"],
      [500, { error: "boom" }, "server-error"],
      [503, "", "server-error"],
      [400, { error: { message: "bad request" } }, "bad-response"],
    ];
    for (const [code, body, expected] of cases) {
      handler = status(code, body);
      const err = await failure(new AiClient().chat(openai(), { user: "x" }));
      expect(err.code, `${code}`).toBe(expected);
    }
  });

  it("never lets a key into an error, even when the provider echoes it", async () => {
    const echo = [
      { error: { message: `Incorrect API key provided: ${KEY}. You can find your key at https://x` } },
      { error: `Authorization: Bearer ${KEY} rejected` },
    ];
    for (const body of echo) {
      handler = status(401, body);
      const err = await failure(new AiClient().chat(openai(), { user: "x" }));
      expect(err.code).toBe("rejected-key");
      expect(err.message).not.toContain(KEY);
      expect(String(err)).not.toContain(KEY);
      expect(err.message.length).toBeLessThan(400);
    }
  });

  it("reports an unreachable server with a hint, and no key", async () => {
    const dead = createServer();
    await new Promise<void>((resolve) => dead.listen(0, "127.0.0.1", () => resolve()));
    const port = (dead.address() as AddressInfo).port;
    await new Promise<void>((resolve) => dead.close(() => resolve()));
    const origin = `http://127.0.0.1:${port}`;
    const err = await failure(new AiClient().chat(openai({ baseUrl: `${origin}/v1` }, { aiOrigins: [origin] }), { user: "x" }));
    expect(err.code).toBe("unreachable");
    expect(err.message).toContain("OLLAMA_ORIGINS");
    expect(err.message).not.toContain(KEY);
    expect(String(err)).not.toContain(KEY);
  });

  it("makes no request at all when the operator has not allowed the endpoint", async () => {
    handler = status(200, { models: [] });
    const off = await failure(new AiClient().listModels(endpoint({}, { aiOrigins: [] })));
    expect(off.code).toBe("not-allowed");
    expect(off.message).toMatch(/turned off/);
    const other = await failure(new AiClient().chat(endpoint({}, { aiOrigins: ["https://api.example.com"] }), { user: "x" }));
    expect(other.code).toBe("not-allowed");
    expect(other.message).toContain(base);
    expect(other.message).toContain("AI_ORIGINS");
    const bad = await failure(new AiClient().chat(endpoint({ baseUrl: "http://192.168.1.5:11434" }, { aiOrigins: ["http://192.168.1.5:11434"] }), { user: "x" }));
    expect(bad.code).toBe("not-allowed");
    expect(seen).toHaveLength(0);
  });

  it("checks the model and the draft size before sending anything", async () => {
    expect((await failure(new AiClient().chat(endpoint({ model: " " }), { user: "x" }))).code).toBe("no-model");
    const long = await failure(new AiClient().chat(endpoint(), { user: "x".repeat(DRAFT_MAX_CHARS + 1) }));
    expect(long.code).toBe("too-long");
    expect(seen).toHaveLength(0);
    // a draft exactly at the limit is allowed
    handler = (_req, res) => {
      sse(res);
      res.end(delta("ok") + "data: [DONE]\n\n");
    };
    expect((await new AiClient().chat(endpoint(), { user: "x".repeat(DRAFT_MAX_CHARS) })).text).toBe("ok");
    expect(seen).toHaveLength(1);
  });
});

describe("one request at a time, cancel and timeouts", () => {
  it("refuses a second request while one runs, and the first still completes", async () => {
    handler = (_req, res) => {
      sse(res);
      setTimeout(() => res.end(delta("fine") + "data: [DONE]\n\n"), 60);
    };
    const client = new AiClient();
    const first = client.chat(endpoint(), { user: "one" });
    expect(client.busy).toBe(true);
    expect((await failure(client.chat(endpoint(), { user: "two" }))).code).toBe("busy");
    expect((await failure(client.listModels(endpoint()))).code).toBe("busy");
    expect((await first).text).toBe("fine");
    expect(client.busy).toBe(false);
    expect(seen).toHaveLength(1);
  });

  it("cancel() stops a streaming answer, closes the connection and frees the client", async () => {
    let serverSawClose = false;
    handler = (req, res) => {
      sse(res);
      req.on("close", () => (serverSawClose = true));
      res.write(delta("partial"));
    };
    const client = new AiClient();
    const pieces: string[] = [];
    const run = client.chat(endpoint(), { user: "x", onDelta: (t) => pieces.push(t) });
    const failed = failure(run);
    await new Promise((r) => setTimeout(r, 80));
    expect(pieces).toEqual(["partial"]);
    client.cancel();
    expect((await failed).code).toBe("cancelled");
    expect(client.busy).toBe(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(serverSawClose).toBe(true);
    handler = (_req, res) => {
      sse(res);
      res.end(delta("again") + "data: [DONE]\n\n");
    };
    expect((await client.chat(endpoint(), { user: "x" })).text).toBe("again");
  });

  it("honors a caller's AbortSignal, including one already aborted", async () => {
    handler = (_req, res) => {
      sse(res);
      res.write(delta("..."));
    };
    const controller = new AbortController();
    const client = new AiClient();
    const failed = failure(client.chat(endpoint(), { user: "x", signal: controller.signal }));
    await new Promise((r) => setTimeout(r, 60));
    controller.abort();
    expect((await failed).code).toBe("cancelled");
    const before = seen.length;
    const done = new AbortController();
    done.abort();
    expect((await failure(client.chat(endpoint(), { user: "x", signal: done.signal }))).code).toBe("cancelled");
    expect(seen).toHaveLength(before);
    expect(client.busy).toBe(false);
  });

  it("times out when no response arrives", async () => {
    handler = () => {};
    const client = new AiClient({ connectTimeoutMs: 80 });
    expect((await failure(client.chat(endpoint(), { user: "x" }))).code).toBe("timeout");
    expect(client.busy).toBe(false);
  });

  it("times out when a stream stalls", async () => {
    handler = (_req, res) => {
      sse(res);
      res.write(delta("one"));
    };
    const client = new AiClient({ connectTimeoutMs: 5000, idleTimeoutMs: 100 });
    const err = await failure(client.chat(endpoint(), { user: "x" }));
    expect(err.code).toBe("timeout");
    expect(err.message).toMatch(/too long/);
  });

  it("times out a stream that keeps trickling past the total cap", async () => {
    handler = (_req, res) => {
      sse(res);
      const timer = setInterval(() => res.write(delta(".")), 20);
      res.on("close", () => clearInterval(timer));
    };
    const client = new AiClient({ connectTimeoutMs: 5000, idleTimeoutMs: 5000, totalTimeoutMs: 200 });
    expect((await failure(client.chat(endpoint(), { user: "x" }))).code).toBe("timeout");
  });

  it("does not let the connect timeout cut a stream that is progressing", async () => {
    handler = (_req, res) => {
      sse(res);
      let n = 0;
      const timer = setInterval(() => {
        res.write(delta("a"));
        if (++n === 12) {
          clearInterval(timer);
          res.end("data: [DONE]\n\n");
        }
      }, 25);
    };
    // the whole answer takes ~300 ms, three times the connect timeout
    const result = await new AiClient({ connectTimeoutMs: 100, idleTimeoutMs: 1000, totalTimeoutMs: 5000 }).chat(endpoint(), { user: "x" });
    expect(result.text).toBe("a".repeat(12));
  });
});

describe("request hygiene", () => {
  it("sends no key header without a key, no cookies, and never puts the key in the URL or body", async () => {
    handler = (_req, res) => {
      sse(res);
      res.end(delta("ok") + "data: [DONE]\n\n");
    };
    await new AiClient().chat(endpoint(), { user: "draft text" });
    await new AiClient().chat(openai(), { user: "draft text" });
    expect(seen[0]!.headers.authorization).toBeUndefined();
    expect(seen[1]!.headers.authorization).toBe(`Bearer ${KEY}`);
    for (const s of seen) {
      expect(s.headers.cookie).toBeUndefined();
      expect(s.url).not.toContain(KEY);
      expect(s.body).not.toContain(KEY);
    }
  });
});
