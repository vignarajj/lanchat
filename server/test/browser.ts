// A browser, as the socket tests need one: a device key for each profile id, and the join and
// request-to-join frames signed with it over the connection's challenge.
import { generateKeyPairSync, sign } from "node:crypto";
import type { WebSocket } from "ws";
import { joinProofText } from "../src/protocol.ts";

export interface Device {
  /** Raw P-256 public key, base64, as Web Crypto exports it. */
  key: string;
  sign: (text: string) => string;
}

export function device(): Device {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" });
  const key = Buffer.concat([Buffer.from([4]), Buffer.from(x!, "base64url"), Buffer.from(y!, "base64url")]).toString("base64");
  return { key, sign: (text) => sign("sha256", Buffer.from(text, "utf8"), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64") };
}

const devices = new Map<string, Device>();
/** The same key every time the same profile id is used: one browser. */
export function deviceOf(pid: string): Device {
  let found = devices.get(pid);
  if (!found) devices.set(pid, (found = device()));
  return found;
}

/** The connection's challenge; "" when the server closed it without sending one. Call before "open". */
export function challengeOf(ws: WebSocket): Promise<string> {
  return new Promise((resolve) => {
    ws.on("message", (data) => {
      const msg = JSON.parse(data.toString()) as { type: string; challenge?: string };
      if (msg.type === "challenge") resolve(msg.challenge!);
    });
    ws.on("close", () => resolve(""));
    ws.on("error", () => resolve(""));
  });
}

export const TEST_PIN = "135790";
let anonymous = 0;

/**
 * Signs a join or request-join frame that is not signed yet; other frames pass as they are. A join
 * without a PIN offers `TEST_PIN` as a new one, which only counts when the name is free.
 */
export function signed(message: unknown, challenge: string, browser?: Device): unknown {
  const msg = message as Record<string, unknown>;
  if (!msg || (msg["type"] !== "join" && msg["type"] !== "request-join") || msg["key"] !== undefined) return msg;
  const join = msg["type"] === "join";
  const pid = (msg["pid"] as string | undefined) ?? `pid-anon-${anonymous++}`;
  const own = browser ?? deviceOf(pid);
  const target = String(join ? msg["room"] : msg["listing"]);
  return {
    ...msg,
    pid,
    key: own.key,
    signature: own.sign(joinProofText(join ? "join" : "ask", challenge, target, pid)),
    ...(join && msg["pin"] === undefined && msg["newPin"] === undefined ? { newPin: TEST_PIN } : {}),
  };
}
