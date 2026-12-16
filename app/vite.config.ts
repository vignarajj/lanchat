import { fileURLToPath, URL } from "node:url";
import { cpSync, existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";

const repoRoot = path.resolve(fileURLToPath(import.meta.url), "..", "..");
const { version } = JSON.parse(readFileSync(path.join(repoRoot, "app", "package.json"), "utf8")) as { version: string };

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

// pdf.js data files: CMaps for Asian text, the Symbol and ZapfDingbats
// fonts, ICC colour profiles and image decoders (wasm with JS fallbacks).
// Served from /pdfjs/ so opening a PDF never reaches another site. Left
// out: QuickJS (PDF scripting, never enabled) and the Liberation fonts
// (GPLv2 with a font exception; with system fonts on, pdf.js only ever
// fetches Symbol and ZapfDingbats, which are the BSD-licensed Foxit files).
const pdfjsRoot = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const PDFJS_DIRS = ["cmaps", "standard_fonts", "iccs", "wasm"];
const pdfjsFile = (name: string): boolean => !/quickjs|liberation/i.test(path.basename(name));

function pdfjsAssets(): Plugin {
  let outDir = "dist";
  return {
    name: "lanchat-pdfjs-assets",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use("/pdfjs/", (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? "").split("?")[0]!).replace(/^\/+/, "");
        const [dir] = rel.split("/");
        const file = path.join(pdfjsRoot, rel);
        if (!dir || !PDFJS_DIRS.includes(dir) || rel.includes("..") || !pdfjsFile(rel) || !existsSync(file) || !statSync(file).isFile()) {
          next();
          return;
        }
        res.setHeader("content-type", file.endsWith(".wasm") ? "application/wasm" : file.endsWith(".js") ? "text/javascript" : "application/octet-stream");
        res.end(readFileSync(file));
      });
    },
    writeBundle() {
      for (const dir of PDFJS_DIRS) {
        cpSync(path.join(pdfjsRoot, dir), path.join(outDir, "pdfjs", dir), { recursive: true, filter: pdfjsFile });
      }
    },
  };
}

export default defineConfig({
  plugins: [tailwindcss(), svelte(), pdfjsAssets()],
  // Shown in the problem report.
  define: { __APP_VERSION__: JSON.stringify(version) },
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
