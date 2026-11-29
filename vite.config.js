import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";

/* v3.84.5 · the footer version comes from package.json (lib/version.js reads __APP_VERSION__), never from a hand-typed string */
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

export default defineConfig({
  plugins: [react()],
  base: "./",
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  build: {
    target: "es2020",          // modern Android WebView: no legacy transforms → smaller + faster to parse
    cssTarget: "chrome90",
    cssMinify: true,
    sourcemap: false,
    modulePreload: false,
    chunkSizeWarningLimit: 900,
  },
});
