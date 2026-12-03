import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["server/test/**/*.test.ts"],
    // Phase 0 spike logic is synchronous/in-memory; keep timeouts tight so CI
    // never hides a hang behind a long default.
    testTimeout: 10_000,
  },
});
