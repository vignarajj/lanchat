import { fileURLToPath } from "node:url";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// Resolve Svelte from the app and mount its browser runtime without opening a port.
export default {
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [svelte()],
  resolve: {
    conditions: ["module", "development", "browser"],
    alias: { "@protocol": fileURLToPath(new URL("../server/src/protocol.ts", import.meta.url)) },
  },
  test: {
    environment: "jsdom",
    environmentOptions: { jsdom: { url: "https://localhost:8443/" } },
    include: ["tests/*.test.js"],
  },
};
