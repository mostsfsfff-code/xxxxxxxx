/* ───────────── lib/debuglog.js · technical detail stays in the log, never on the student's screen (v3.84.4) ─────────────
   The calculation audit used to put its raw English diagnostics («ag: source complete; solver na, hco3», «The same source contains multiple non-equivalent readings …»)
   straight into the banner / the lesson. Those strings are for developers. They go here instead: a small ring buffer + console.debug, and the student gets ONE short Arabic line. */
const MAX = 80;
const ring = [];
export function debugLog(tag, detail) {
  const entry = { at: Date.now(), tag: String(tag || "debug"), detail: typeof detail === "string" ? detail : (() => { try { return JSON.stringify(detail); } catch (e) { return String(detail); } })() };
  ring.push(entry); if (ring.length > MAX) ring.shift();
  try { if (typeof console !== "undefined" && console.debug) console.debug(`[clinix:${entry.tag}]`, detail); } catch (e) { /* logging must never break the app */ }
  try { if (typeof window !== "undefined") window.__clinixDebug = ring; } catch (e) { /* no window */ }
  return entry;
}
export const debugEntries = () => ring.slice();
export const clearDebug = () => { ring.length = 0; };

/* a line is safe for an Arabic screen only when it is written in Arabic: raw English diagnostics are recognised and refused */
const ARABIC = /[\u0600-\u06FF]/;
const RAW_DIAGNOSTIC = /(?:source\s+(?:complete|missing)|solver\s+(?:complete|[a-z0-9]+(?:,\s*[a-z0-9]+)*)|non-equivalent|independently confirmed|extraction channel|single extraction|re-?read the source|within-source|HARD CONFLICT|\b[a-z0-9-]+:\s*source\b)/i;
export const isRawDiagnostic = (line) => RAW_DIAGNOSTIC.test(String(line || ""));
export const hasArabic = (line) => ARABIC.test(String(line || ""));
/* → the line when it may be shown, otherwise "" (and the original goes to the debug log) */
export function studentSafeLine(line, ar = true, tag = "student-filter") {
  const t = String(line == null ? "" : line).trim();
  if (!t) return "";
  if (isRawDiagnostic(t) || (ar && !hasArabic(t))) { debugLog(tag, t); return ""; }
  return t;
}
