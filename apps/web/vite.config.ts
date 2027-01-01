import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

/** Only for a public address. SITE_URL: link previews need the picture's full address. LATHRA_COMMIT: which source this page is. */
const { SITE_URL, LATHRA_COMMIT } = process.env;
const publicPage: Plugin = {
  name: "lathra-public-page",
  transformIndexHtml(html) {
    const more = [SITE_URL && `<meta property="og:url" content="${SITE_URL}/" />`, LATHRA_COMMIT && `<meta name="lathra-commit" content="${LATHRA_COMMIT}" />`].filter(Boolean);
    return (SITE_URL ? html.replaceAll('content="/art/', `content="${SITE_URL}/art/`) : html).replace("<title>", `${more.join("\n    ")}${more.length ? "\n    " : ""}<title>`);
  },
};

export default defineConfig({
  plugins: [react(), publicPage],
  define: { global: "globalThis" },
  resolve: {
    alias: {
      buffer: "buffer/",
      "@lathra/sdk/fhe": fileURLToPath(new URL("../../packages/sdk/src/fhe.ts", import.meta.url)),
      "@lathra/sdk": fileURLToPath(new URL("../../packages/sdk/src/index.ts", import.meta.url)),
    },
  },
  // its wasm lies beside its script, and the page that encrypts runs it in a worker
  optimizeDeps: { exclude: ["tfhe"] },
  worker: { format: "es" },
  server: { port: Number(process.env.LATHRA_WEB_PORT ?? 5180), fs: { allow: ["../.."] } },
  build: { target: "es2022", chunkSizeWarningLimit: 3000 },
});
