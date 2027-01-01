import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// the page's modules import the SDK by name; a fresh clone has not built it
export default defineConfig({
  resolve: { alias: { "@lathra/sdk/fhe": fileURLToPath(new URL("packages/sdk/src/fhe.ts", import.meta.url)), "@lathra/sdk": fileURLToPath(new URL("packages/sdk/src/index.ts", import.meta.url)) } },
});
