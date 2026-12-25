// A trusted hostname from the certificate to a chat: the name's own certificate from an authority that is
// not ours, the server in hostname mode, two people who join by name, and no way in by address.
// The browser is told where the name leads, which is what the LAN's DNS does in a real setup.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import https from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import { addChromeArgs, check, directChat, origin, roomWith, run, setHost } from "../lib.mjs";

const NAME = "chat.example.test";
const dir = mkdtempSync(path.join(tmpdir(), "lanchat-e2e-host-"));
const at = (file) => path.join(dir, file);
const openssl = (...args) => execFileSync("openssl", args, { stdio: "ignore" });
openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", at("root.key"), "-out", at("root.pem"), "-days", "90", "-subj", "/CN=Test authority");
openssl("req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", at("key.pem"), "-out", at("csr.pem"), "-subj", "/CN=chat");
writeFileSync(at("ext.cnf"), `subjectAltName=DNS:${NAME}\n`);
openssl("x509", "-req", "-in", at("csr.pem"), "-CA", at("root.pem"), "-CAkey", at("root.key"), "-set_serial", "7", "-out", at("cert.pem"), "-days", "60", "-extfile", at("ext.cnf"));

process.env.LANCHAT_HOSTNAME = NAME;
process.env.E2E_CERT_DIR = dir;
setHost(NAME);
addChromeArgs(`--host-resolver-rules=MAP ${NAME} 127.0.0.1`);

/** A request that, unlike the test browser, checks the certificate. */
const get = (pathname, { host = NAME, ca = readFileSync(at("root.pem")) } = {}) =>
  new Promise((resolve) => {
    https.get({ host: "127.0.0.1", port: new URL(origin()).port, path: pathname, servername: NAME, headers: { host: `${host}:${new URL(origin()).port}` }, ca }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on("error", (error) => resolve(error.code));
  });

await run("hostname", async () => {
  check("a client that trusts the authority accepts the certificate", (await get("/health")) === 200);
  check("one that does not refuses it", typeof (await get("/health", { ca: [] })) === "string");
  check("the server refuses to be reached by address", (await get("/", { host: "127.0.0.1" })) === 421);
  check("it does not offer a local certificate to install", (await get("/lanchat.crt")) === 404);

  const [ana, ben] = await roomWith("HST234", ["Ana", "Ben"]);
  await directChat(ana, "Ben");
  await ana.say("hello by name");
  await directChat(ben, "Ana");
  check("two people who joined by name can chat", await ben.gets("hello by name"));
  await ana.press("Invite with QR code");
  check("the invitation carries the name, not an address", await ana.gets(NAME));
  await ben.reload();
  check("the history is there after a reload", await ben.gets("hello by name"));
});
rmSync(dir, { recursive: true, force: true });
