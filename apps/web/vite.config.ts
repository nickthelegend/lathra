import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  define: { global: "globalThis" },
  resolve: {
    alias: {
      buffer: "buffer/",
      "@lathra/sdk": fileURLToPath(new URL("../../packages/sdk/src/index.ts", import.meta.url)),
    },
  },
  server: { port: Number(process.env.LATHRA_WEB_PORT ?? 5180), fs: { allow: ["../.."] } },
  build: { target: "es2022", chunkSizeWarningLimit: 3000 },
});
