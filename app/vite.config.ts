import { fileURLToPath, URL } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";

const repoRoot = path.resolve(fileURLToPath(import.meta.url), "..", "..");

// Dev server reuses the operator self-signed certs so every device sees one
// trusted origin story: same CA as the signaling server on :8443. CI and
// fresh checkouts may not have certs yet; those runs stay on HTTP for
// svelte-check/build, while `pnpm gen:certs` enables the HTTPS dev path.
const keyPath = path.join(repoRoot, "certs", "key.pem");
const certPath = path.join(repoRoot, "certs", "cert.pem");
const https =
  existsSync(keyPath) && existsSync(certPath)
    ? { key: readFileSync(keyPath), cert: readFileSync(certPath) }
    : undefined;

export default defineConfig({
  plugins: [tailwindcss(), svelte()],
  resolve: {
    alias: {
      // Single source of truth for the wire protocol: the server package.
      "@protocol": fileURLToPath(new URL("../server/src/protocol.ts", import.meta.url)),
    },
  },
  server: {
    https,
    // LAN-pilot: phones join over the WiFi, so dev must bind all interfaces.
    host: true,
    port: 5174,
    strictPort: true,
  },
});
