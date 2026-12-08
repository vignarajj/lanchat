import { describe, expect, it } from "vitest";
import jsQR from "jsqr";
import { newRoomCode } from "./signaling.ts";
import {
  CERT_PATH,
  certificateUrl,
  isLoopbackHost,
  lanAddressesUrl,
  parseLanAddresses,
  withHostname,
  inviteUrl,
  qrPath,
  roomFromSearch,
  validInviteCode,
} from "./invite.ts";

/** Rasterize qrPath output (dark squares on white) and decode it like a camera would. */
function decode(text: string): string | null {
  const { size, d } = qrPath(text);
  const scale = 6;
  const px = size * scale;
  const rgba = new Uint8ClampedArray(px * px * 4).fill(255);
  for (const match of d.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    const mx = Number(match[1]);
    const my = Number(match[2]);
    for (let y = my * scale; y < (my + 1) * scale; y++) {
      for (let x = mx * scale; x < (mx + 1) * scale; x++) {
        const i = (y * px + x) * 4;
        rgba[i] = rgba[i + 1] = rgba[i + 2] = 0;
      }
    }
  }
  return jsQR(rgba, px, px)?.data ?? null;
}

describe("room invites", () => {
  it("builds an invite link on the page origin and reads the code back", () => {
    const url = inviteUrl("https://192.168.1.20:8443", "ABC234");
    expect(url).toBe("https://192.168.1.20:8443/?room=ABC234");
    expect(roomFromSearch(new URL(url).search)).toBe("ABC234");
  });

  it("folds case and ignores codes the server would reject", () => {
    expect(roomFromSearch("?room=abc234")).toBe("ABC234");
    expect(roomFromSearch("?room=%20abc234%20")).toBe("ABC234");
    expect(roomFromSearch("")).toBeNull();
    expect(roomFromSearch("?room=")).toBeNull();
    expect(roomFromSearch("?room=ABC23")).toBeNull(); // too short
    expect(roomFromSearch("?room=ABC2345")).toBeNull(); // too long
    expect(roomFromSearch("?room=AB<23>")).toBeNull();
    expect(roomFromSearch("?room=AB-234")).toBeNull();
  });

  it("keeps hand-typed codes the server accepts", () => {
    expect(roomFromSearch("?room=hello1")).toBe("HELLO1");
  });

  it("accepts every code the generator makes", () => {
    for (let i = 0; i < 200; i++) expect(validInviteCode(newRoomCode())).toBe(true);
  });

  it("derives the certificate address from the signaling URL", () => {
    expect(certificateUrl("wss://192.168.1.20:8443")).toBe(`https://192.168.1.20:8443${CERT_PATH}`);
    expect(certificateUrl("wss://localhost")).toBe(`https://localhost${CERT_PATH}`);
    expect(certificateUrl("ws://insecure:80")).toBeNull();
    expect(certificateUrl("not a url")).toBeNull();
  });

  it("encodes QR codes that decode back to the exact invite link", () => {
    for (const text of [
      inviteUrl("https://192.168.1.20:8443", "ABC234"),
      inviteUrl("https://lanchat.local:5174", newRoomCode()),
      `https://10.0.0.5:8443${CERT_PATH}`,
    ]) {
      expect(decode(text)).toBe(text);
    }
  });

  it("keeps a four-module quiet zone around the code", () => {
    const { size, d } = qrPath("https://192.168.1.20:8443/?room=ABC234");
    const coords = [...d.matchAll(/M(\d+) (\d+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    const xs = coords.map(([x]) => x!);
    const ys = coords.map(([, y]) => y!);
    expect(Math.min(...xs)).toBe(4);
    expect(Math.min(...ys)).toBe(4);
    expect(Math.max(...xs)).toBe(size - 5);
    expect(Math.max(...ys)).toBe(size - 5);
  });

  it("spots loopback hosts that a phone cannot reach", () => {
    for (const host of ["localhost", "LOCALHOST", "app.localhost", "127.0.0.1", "127.1.2.3", "::1", "[::1]"]) {
      expect(isLoopbackHost(host)).toBe(true);
    }
    for (const host of ["192.168.1.20", "10.0.0.5", "lanchat.local", "my-mac"]) {
      expect(isLoopbackHost(host)).toBe(false);
    }
  });

  it("swaps the host but keeps scheme, port and path", () => {
    expect(withHostname("https://localhost:8443/?room=ABC234", "192.168.1.20")).toBe(
      "https://192.168.1.20:8443/?room=ABC234",
    );
    expect(withHostname(`https://localhost:8443${CERT_PATH}`, "10.0.0.5")).toBe(`https://10.0.0.5:8443${CERT_PATH}`);
    expect(lanAddressesUrl("wss://localhost:8443")).toBe("https://localhost:8443/lan-addresses");
  });

  it("accepts only plain non-loopback IPv4 addresses from the server", () => {
    expect(parseLanAddresses({ addresses: ["192.168.1.20", "127.0.0.1", "<b>", 7, "10.0.0.5"] })).toEqual([
      "192.168.1.20",
      "10.0.0.5",
    ]);
    expect(parseLanAddresses(null)).toEqual([]);
    expect(parseLanAddresses({ addresses: "192.168.1.20" })).toEqual([]);
  });
});
