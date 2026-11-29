/* ───────────── lib/version.js · the app version, injected at build time (v3.84.5) ─────────────
   vite.config.js defines __APP_VERSION__ from package.json, so the footer can never drift from the real version again (it said «v3.77» for 7 releases).
   Outside Vite (node tests, a bare import) the constant does not exist: `typeof` keeps that safe. */
/* global __APP_VERSION__ */
export const APP_VERSION = typeof __APP_VERSION__ !== "undefined" ? String(__APP_VERSION__) : "dev";
export const versionLabel = (v = APP_VERSION) => (v === "dev" ? "dev" : `v${v}`);
