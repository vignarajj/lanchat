import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      // Same alias as app/vite.config.ts: shared protocol source, one file.
      "@protocol": path.resolve(import.meta.dirname, "server/src/protocol.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["server/test/**/*.test.ts", "app/src/lib/**/*.test.ts"],
    // Phase 0 spike logic is synchronous/in-memory; keep timeouts tight so CI
    // never hides a hang behind a long default.
    testTimeout: 10_000,
  },
});
