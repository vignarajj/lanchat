import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runAdminCli, writePidFile, type AdminCliIo } from "../src/admin-cli.ts";
import { isAdminRequest, isLocalRequest } from "../src/admin-http.ts";
import { ADMIN_SESSION_MS, ADMIN_TRIES, ADMIN_TRIES_ALL, ADMIN_WAIT_MS, AdminAuth } from "../src/admin.ts";
import { AdminStore, AdminStoreError, parseAdminData } from "../src/admin-store.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { RoomStore } from "../src/rooms.ts";

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "lanchat-admin-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function clocked(store = AdminStore.memory()) {
  let t = 1_000_000;
  const auth = new AdminAuth(store, () => t);
  return { auth, store, advance: (ms: number) => { t += ms; } };
}

function token(result: ReturnType<AdminAuth["login"]>): string {
  if (!result.ok) throw new Error(result.code);
  return result.token;
}

describe("admin passcode", () => {
  it("is set once, must be 6 digits, and signs the person in", () => {
    const { auth } = clocked();
    expect(auth.isSetUp).toBe(false);
    for (const bad of ["12345", "1234567", "12345a", ""]) expect(auth.setup(bad)).toMatchObject({ ok: false, code: "bad-passcode" });
    expect(auth.verify(token(auth.setup("246810")))).toBe(true);
    expect(auth.setup("111111")).toMatchObject({ ok: false, code: "already-set-up" });
  });

  it("is stored only as a salted hash, in a file others cannot read, and survives a restart", () => {
    const dir = tempDir();
    new AdminAuth(AdminStore.open(dir)).setup("246810");
    const file = path.join(dir, "admin.json");
    expect(readFileSync(file, "utf8")).not.toContain("246810");
    expect(statSync(file).mode & 0o077).toBe(0);
    const again = new AdminAuth(AdminStore.open(dir));
    expect(again.isSetUp).toBe(true);
    expect(again.login("246810", "10.0.0.2", false).ok).toBe(true);
  });

  it("makes one address wait after repeated wrong tries, longer each time", () => {
    const { auth, advance } = clocked();
    auth.setup("246810");
    for (let i = 0; i < ADMIN_TRIES; i++) expect(auth.login("000000", "10.0.0.2", false)).toMatchObject({ code: "wrong" });
    // Even the right one is not looked at while waiting.
    expect(auth.login("246810", "10.0.0.2", false)).toMatchObject({ code: "locked", retryAfterMs: ADMIN_WAIT_MS });
    expect(auth.login("246810", "10.0.0.3", false).ok).toBe(true);
    advance(ADMIN_WAIT_MS);
    expect(auth.login("000000", "10.0.0.2", false)).toMatchObject({ code: "wrong" });
    expect(auth.login("246810", "10.0.0.2", false)).toMatchObject({ code: "locked", retryAfterMs: ADMIN_WAIT_MS * 2 });
    advance(ADMIN_WAIT_MS * 2);
    expect(auth.login("246810", "10.0.0.2", false).ok).toBe(true);
  });

  it("limits all other computers together, but never locks the server computer out that way", () => {
    const { auth } = clocked();
    auth.setup("246810");
    for (let i = 0; i < ADMIN_TRIES_ALL; i++) auth.login("000000", `10.0.1.${i}`, false);
    expect(auth.login("246810", "10.0.2.2", false)).toMatchObject({ code: "locked" });
    expect(auth.login("246810", "127.0.0.1", true).ok).toBe(true);
  });

  it("can be replaced with the current one, signing everyone else out", () => {
    const { auth } = clocked();
    const mine = token(auth.setup("246810"));
    const other = token(auth.login("246810", "10.0.0.2", false));
    expect(auth.change(mine, "000000", "135791", "10.0.0.3", false)).toMatchObject({ code: "wrong" });
    expect(auth.change(mine, "246810", "135791", "10.0.0.3", false)).toMatchObject({ ok: true });
    expect([auth.verify(mine), auth.verify(other)]).toEqual([true, false]);
    expect(auth.login("246810", "10.0.0.4", false)).toMatchObject({ code: "wrong" });
    expect(auth.login("135791", "10.0.0.4", false).ok).toBe(true);
  });

  it("signs out after a while, or on request", () => {
    const { auth, advance } = clocked();
    const first = token(auth.setup("246810"));
    auth.logout(first);
    expect(auth.verify(first)).toBe(false);
    const second = token(auth.login("246810", "a", false));
    advance(ADMIN_SESSION_MS);
    expect(auth.verify(second)).toBe(false);
  });
});

describe("the admin file", () => {
  it("is refused when damaged, rather than read as a fresh server", () => {
    const dir = tempDir();
    for (const text of ["{", '{"version":2}', '{"version":1,"passcode":{"salt":"x","hash":"y"}}']) {
      writeFileSync(path.join(dir, "admin.json"), text);
      expect(() => AdminStore.open(dir)).toThrow(AdminStoreError);
    }
  });
});

describe("admin commands", () => {
  function io(...answers: string[]) {
    const lines: string[] = [];
    const out: AdminCliIo = { print: (line) => lines.push(line), ask: async () => answers.shift() ?? "" };
    return { out, lines };
  }

  it("sets the first passcode, and refuses to replace one", async () => {
    const dir = tempDir();
    expect(await runAdminCli(["set-passcode"], dir, io("246810", "246811").out)).toBe(1);
    expect(await runAdminCli(["set-passcode"], dir, io("246810", "246810").out)).toBe(0);
    expect(new AdminAuth(AdminStore.open(dir)).isSetUp).toBe(true);
    expect(await runAdminCli(["set-passcode"], dir, io("111111", "111111").out)).toBe(1);
  });

  it("resets only when told to, even over a damaged file", async () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, "admin.json"), "{");
    expect(await runAdminCli(["reset"], dir, io("no").out)).toBe(1);
    expect(() => AdminStore.open(dir)).toThrow();
    expect(await runAdminCli(["reset"], dir, io("RESET").out)).toBe(0);
    expect(AdminStore.open(dir).data).toEqual({ version: 1 });
  });

  it("will not touch the file while the server runs", async () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, "server.pid"), `${process.ppid}\n`);
    const { out, lines } = io("RESET");
    expect(await runAdminCli(["reset"], dir, out)).toBe(1);
    expect(lines.join(" ")).toContain("Stop the server");
    // A stale entry for this very process does not count.
    const remove = writePidFile(dir);
    expect(await runAdminCli(["reset", "--yes"], dir, io().out)).toBe(0);
    remove();
  });
});

describe("the server computer", () => {
  const from = (remoteAddress: string, headers: Record<string, string> = {}) =>
    ({ socket: { remoteAddress }, headers }) as unknown as IncomingMessage;

  it("is loopback or one of its own addresses, and never a forwarded request", () => {
    const own = ["192.168.1.5"];
    for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1", "192.168.1.5", "::ffff:192.168.1.5"]) {
      expect(isLocalRequest(from(address), own), address).toBe(true);
    }
    expect(isLocalRequest(from("192.168.1.9"), own)).toBe(false);
    expect(isLocalRequest(from(""), [""])).toBe(false);
    expect(isLocalRequest(from("127.0.0.1", { "x-forwarded-for": "10.0.0.9" }), own)).toBe(false);
  });
});

describe("admin over HTTPS", () => {
  let scratch: string;
  let server: RunningServer;
  let local = true;
  const store = AdminStore.memory();
  const auth = new AdminAuth(store);
  const logged: string[] = [];

  beforeAll(async () => {
    scratch = mkdtempSync(path.join(tmpdir(), "lanchat-admin-tls-"));
    execSync(
      `openssl req -x509 -newkey rsa:2048 -keyout ${scratch}/key.pem -out ${scratch}/cert.pem -days 1 -nodes -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost"`,
      { stdio: "ignore" },
    );
    server = await startServer(new RoomStore(), {
      key: readFileSync(path.join(scratch, "key.pem")),
      cert: readFileSync(path.join(scratch, "cert.pem")),
      allowedOrigins: ["https://dev.example"],
      admin: {
        auth,
        isLocal: () => local,
        log: (line) => logged.push(line),
        addresses: () => [{ address: "192.168.1.20", url: "https://192.168.1.20:8443", covered: true }],
      },
    });
  }, 15_000);

  afterAll(async () => {
    await server.stop();
    rmSync(scratch, { recursive: true, force: true });
  });

  interface Answer {
    status: number;
    headers: Record<string, unknown>;
    body: any;
  }

  function call(method: string, route: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
      const req = request(
        {
          host: "localhost",
          port: server.port,
          path: route,
          method,
          rejectUnauthorized: false,
          headers: { ...(data === undefined ? {} : { "content-type": "application/json" }), ...headers },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            resolve({ status: res.statusCode!, headers: res.headers, body: text ? JSON.parse(text) : undefined });
          });
        },
      );
      req.on("error", reject);
      req.end(data);
    });
  }

  const bearer = (value: string) => ({ authorization: `Bearer ${value}` });

  it("allows first-time setup only from the server computer", async () => {
    local = false;
    expect((await call("GET", "/config")).body).toEqual({ admin: true, setUp: false, canSetUp: false });
    expect((await call("POST", "/admin/setup", { passcode: "246810" })).status).toBe(403);
    expect(auth.isSetUp).toBe(false);
    local = true;
    expect((await call("GET", "/config")).body.canSetUp).toBe(true);
    const done = await call("POST", "/admin/setup", { passcode: "246810" });
    expect(done.status).toBe(200);
    expect((await call("GET", "/admin/session", undefined, bearer(done.body.token))).status).toBe(200);
    expect((await call("GET", "/config")).body).toEqual({ admin: true, setUp: true, canSetUp: false });
  });

  it("refuses other web pages and bodies that are not JSON", async () => {
    const foreign = await call("POST", "/admin/login", { passcode: "246810" }, { origin: "https://evil.example" });
    expect(foreign.status).toBe(403);
    expect(foreign.headers["access-control-allow-origin"]).toBeUndefined();
    const form = await call("POST", "/admin/login", "passcode=246810", { "content-type": "application/x-www-form-urlencoded" });
    expect(form.status).toBe(415);
    expect((await call("POST", "/admin/login", "[1]")).status).toBe(400);
    expect((await call("POST", "/admin/login", `{"passcode":"${"1".repeat(200_000)}"}`)).status).toBe(413);
  });

  it("answers the dev page's preflight", async () => {
    const res = await call("OPTIONS", "/admin/login", undefined, { origin: "https://dev.example" });
    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe("https://dev.example");
    expect(res.headers["access-control-allow-headers"]).toContain("authorization");
  });

  it("signs in and out, and never logs the passcode", async () => {
    local = false;
    expect((await call("POST", "/admin/login", { passcode: "999999" })).status).toBe(401);
    const done = await call("POST", "/admin/login", { passcode: "246810" });
    expect(done.status).toBe(200);
    const signedIn = bearer(done.body.token);
    expect((await call("POST", "/admin/passcode", { current: "000000", next: "135791" }, signedIn)).status).toBe(403);
    expect((await call("POST", "/admin/logout", {}, signedIn)).status).toBe(200);
    expect((await call("GET", "/admin/session", undefined, signedIn)).status).toBe(401);
    expect((await call("POST", "/admin/passcode", { current: "246810", next: "135791" }, signedIn)).status).toBe(401);
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join("\n")).not.toMatch(/246810|999999|135791/);
    local = true;
  });

  it("lets a signed-in admin make, change and delete rooms, and no one else", async () => {
    local = false;
    for (const [method, route] of [["GET", "/admin/rooms"], ["POST", "/admin/rooms"], ["POST", "/admin/room"], ["POST", "/admin/room/delete"]]) {
      expect((await call(method!, route!, method === "POST" ? { code: "ABC234" } : undefined)).status, route).toBe(401);
    }
    const signedIn = bearer((await call("POST", "/admin/login", { passcode: "246810" })).body.token);
    local = true;
    expect((await call("POST", "/admin/rooms", { code: "abc234", name: " Design " }, signedIn)).body).toEqual({ code: "ABC234" });
    expect((await call("POST", "/admin/rooms", { code: "ABC234" }, signedIn)).status).toBe(409);
    expect((await call("POST", "/admin/room", { code: "ABC234", locked: "yes" }, signedIn)).status).toBe(400);
    expect((await call("POST", "/admin/room", { code: "ABC234", passcode: "no", locked: true }, signedIn)).status).toBe(400);
    expect((await call("POST", "/admin/room", { code: "ZZZZZZ", locked: true }, signedIn)).status).toBe(404);
    expect((await call("POST", "/admin/room", { code: "ABC234", visible: true, passcode: "sesame" }, signedIn)).status).toBe(200);
    expect((await call("GET", "/admin/rooms", undefined, signedIn)).body).toEqual({
      discovery: true,
      rooms: [{ code: "ABC234", name: "Design", people: 0, visible: true, locked: false, passcode: true }],
      addresses: [{ address: "192.168.1.20", url: "https://192.168.1.20:8443", covered: true }],
    });
    expect((await call("POST", "/admin/room/delete", { code: "ABC234" }, signedIn)).status).toBe(200);
    expect((await call("GET", "/admin/rooms", undefined, signedIn)).body.rooms).toEqual([]);
    expect((await call("POST", "/admin/room/delete", { code: "ABC234" }, signedIn)).status).toBe(404);
  });

  it("lets only the admin change the name and logo, and shows them to everyone", async () => {
    local = false;
    expect((await call("POST", "/admin/branding", { name: "Studio" })).status).toBe(401);
    const signedIn = bearer((await call("POST", "/admin/login", { passcode: "246810" })).body.token);
    local = true;
    const logo = "data:image/png;base64,iVBORw0KGgo=";
    for (const bad of [{ name: " " }, { name: "x".repeat(31) }, { name: "a\u202eb" }, { logo: "data:image/svg+xml;base64,PHN2Zy8+" }, { logo: "https://example.com/logo.png" }, { name: 5 }]) {
      expect((await call("POST", "/admin/branding", bad, signedIn)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await call("POST", "/admin/branding", { name: " Studio ", logo }, signedIn)).body).toEqual({ name: "Studio", logo });
    expect((await call("GET", "/config")).body).toMatchObject({ name: "Studio", logo });
    expect(parseAdminData(JSON.stringify(store.data))).toMatchObject({ appName: "Studio", logo });
    expect((await call("POST", "/admin/branding", { name: null, logo: null }, signedIn)).body).toEqual({});
    expect((await call("GET", "/config")).body.name).toBeUndefined();
  });

  it("lets only the admin set the file size limit, from the offered sizes", async () => {
    local = false;
    expect((await call("POST", "/admin/files", { maxFileBytes: 10 * 1024 * 1024 })).status).toBe(401);
    const signedIn = bearer((await call("POST", "/admin/login", { passcode: "246810" })).body.token);
    local = true;
    for (const bad of [1, -1, "10485760", undefined]) {
      expect((await call("POST", "/admin/files", { maxFileBytes: bad }, signedIn)).status, String(bad)).toBe(400);
    }
    expect((await call("POST", "/admin/files", { maxFileBytes: 10 * 1024 * 1024 }, signedIn)).body).toEqual({ maxFileBytes: 10 * 1024 * 1024 });
    expect((await call("GET", "/config")).body.maxFileBytes).toBe(10 * 1024 * 1024);
    expect(parseAdminData(JSON.stringify(store.data)).maxFileBytes).toBe(10 * 1024 * 1024);
    expect(() => parseAdminData('{"version":1,"maxFileBytes":5}')).toThrow("file size limit");
    expect((await call("POST", "/admin/files", { maxFileBytes: null }, signedIn)).body).toEqual({});
  });

  it("says there is no admin when started without one", async () => {
    const bare = await startServer(new RoomStore(), {
      key: readFileSync(path.join(scratch, "key.pem")),
      cert: readFileSync(path.join(scratch, "cert.pem")),
    });
    try {
      const body = await new Promise<string>((resolve, reject) => {
        request({ host: "localhost", port: bare.port, path: "/config", rejectUnauthorized: false }, (res) => {
          let text = "";
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () => resolve(text));
        })
          .on("error", reject)
          .end();
      });
      expect(JSON.parse(body)).toEqual({ admin: false });
    } finally {
      await bare.stop();
    }
  });
});

describe("the admin's page and the admin's calls", () => {
  const asked = (method: string, url: string) => ({ method, url }) as IncomingMessage;

  it("leaves /admin and /admin/ to the app, which draws the admin screen there", () => {
    expect(isAdminRequest(asked("GET", "/admin"))).toBe(false);
    expect(isAdminRequest(asked("GET", "/admin/"))).toBe(false);
    expect(isAdminRequest(asked("GET", "/admin/?x=1"))).toBe(false);
  });

  it("keeps everything the admin screen calls on the server", () => {
    expect(isAdminRequest(asked("GET", "/admin/session"))).toBe(true);
    expect(isAdminRequest(asked("GET", "/admin/rooms"))).toBe(true);
    expect(isAdminRequest(asked("POST", "/admin/login"))).toBe(true);
    expect(isAdminRequest(asked("POST", "/admin/"))).toBe(true);
    expect(isAdminRequest(asked("GET", "/config"))).toBe(true);
  });
});
