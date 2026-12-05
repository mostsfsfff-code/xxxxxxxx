/* ───────────── v3.97 · who hears which piece: gemini-3.5-transcribe first, a Flash-Lite engine when it has no room (v4.00: 3.1 first, then 3.5) ─────────────
   Google counts RPM / TPM / RPD per PROJECT and per model, NOT per API key, and the app cannot know which project a key belongs to.  So the minute window is ONE per
   model, shared by every key the student added (as if they were all one project); only the circuit breaker is per key, so a key of another project can still be tried.
   These books are a LOCAL ESTIMATE of this tab only: they do not see other devices, other tabs, a reload, the app's own non-audio requests, or anything else using
   the project.  Google's 429 is the only real answer.  RPM / TPM are RATES (a sliding minute), not a number of parallel requests:
   as many requests may be in flight as the minute allows.  This module only keeps books — it sends nothing and never sleeps on Google's behalf:
     tryReserve  → a ticket now, or null (never queues);
     acquire     → used only for the LAST lane available: the first of several lanes that gets room, bounded by `maxWaitMs`;
     trip        → the circuit breaker: a lane Google refused is not called again before the time Google (or the daily reset) gives. */
import { parseQuota, deadLeftMs } from "./quota.js";
import { nextResetMs } from "./usage.js";

/* free-tier limits as the student's AI Studio shows them; a paid key can raise them: localStorage "clinix:audio:limits" = {"gemini-3.5-transcribe":{"rpm":…,"tpm":…}} */
export const AUDIO_LIMITS = Object.freeze({
  "gemini-3.5-transcribe": { rpm: 3, tpm: 10000, perSec: 25 },       // 25 audio tokens / s: Google's published assumption for this model (replaced by the real usage as soon as one answer carries it)
  "gemini-3.1-flash-lite": { rpm: 15, tpm: 250000, perSec: 32 },      // v4.04.2: 15 rpm in AI Studio (it was left at the 10 assumed for unknown models)
  "gemini-3.5-flash-lite": { rpm: 15, tpm: 250000, perSec: 32 },
});
export const SCHED = { windowMs: 61000, unknownMs: 60000, maxOpenMs: 10 * 60000, netMs: 60000, netFails: 2, maxWaitMs: 70000 };

function limitsFor(model) {
  const base = AUDIO_LIMITS[model] || { rpm: 10, tpm: 250000, perSec: 32 };
  try { const o = JSON.parse(window.localStorage.getItem("clinix:audio:limits") || "{}")[model]; return { ...base, ...(o && o.rpm > 0 ? { rpm: o.rpm } : {}), ...(o && o.tpm > 0 ? { tpm: o.tpm } : {}) }; } catch (e) { return base; }
}
/* the books are kept under a hash of the key, never the key itself */
export const keyTag = (k) => { let h = 2166136261; for (let i = 0; i < String(k).length; i++) { h ^= String(k).charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h.toString(36); };

export function redact(s, keys = []) {
  let out = String(s == null ? "" : s);
  for (const k of keys) if (k && k.length >= 6) out = out.split(k).join("[key]");
  return out.replace(/AIza[0-9A-Za-z_-]{10,}|AQ\.[0-9A-Za-z_-]{10,}/g, "[key]").replace(/([?&]key=|x-goog-api-key["':\s]+)[^&\s"']+/gi, "$1[key]");
}

/* what went wrong → what may be done about it */
export function classifyError(e) {
  const status = e && e.status, text = `${(e && e.message) || ""} ${(e && e.detail) || ""}`.toLowerCase();
  if (e && e.upload) return "network";                                                 // the file never reached Google: the model was not asked
  if (e && e.fatal) return "auth";                                                     // a bad / refused key
  if (status === 401) return "auth";
  if (status === 429) { const q = e.quota || parseQuota(null, text); return q.kind === "none" ? "quota-none" : q.kind === "day" || e.daily ? "quota-day" : "quota-minute"; }
  if (status === 404 || status === 403 || (e && e.retired)) return "unavailable";      // this MODEL cannot be used with this key (the key itself was handled above)
  if (status === 400 && /model[^.]{0,80}(not (found|supported|available))|not supported for (generatecontent|this)/.test(text)) return "unavailable";
  if (status === 400 || status === 413 || status === 415) return "bad-request";
  if (status >= 500 || status === 408) return "server";
  if (e && (e.timeout || e.netBeforeStart || e.interrupted || e instanceof TypeError)) return "network";
  return "other";                                                                      // empty / cut answers and the like
}

export function createScheduler({ now = () => Date.now(), sleep, dead = deadLeftMs } = {}) {
  const lanes = new Map(), windows = new Map(), ratio = new Map();
  const nap = sleep || ((ms, signal) => new Promise((res, rej) => {
    const stop = () => { clearTimeout(t); rej(Object.assign(new Error("abort"), { name: "AbortError" })); };
    const t = setTimeout(() => { if (signal) signal.removeEventListener("abort", stop); res(); }, ms);
    if (signal) { if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true }); }
  }));
  const lane = (key, model) => {                          // the breaker: per key and model
    const id = `${keyTag(key)}|${model}`;
    let l = lanes.get(id);
    if (!l) { l = { openUntil: 0, why: "", half: false, probing: false, unknown: 0, net: 0 }; lanes.set(id, l); }
    return l;
  };
  const minute = (model) => {                             // the rate window: per model, whatever the key (limits belong to the project)
    const t = now(), log = (windows.get(model) || []).filter((x) => x.at > t - SCHED.windowMs);
    windows.set(model, log);
    return log;
  };
  const estimate = (model, secs, extraChars = 0) => Math.ceil(Math.max(1, secs) * (ratio.get(model) || limitsFor(model).perSec) + extraChars / 3);

  /* ms until `tokens` fit (0 = now, Infinity = not with this lane today / ever) */
  const waitMs = (key, model, tokens, { clamp = false } = {}) => {
    const l = lane(key, model), lim = limitsFor(model), t = now();
    if (dead(key, model) > 0) return Infinity;
    if (l.openUntil > t) return l.why === "quota-day" || l.why === "quota-none" || l.why === "unavailable" ? Infinity : l.openUntil - t;
    if (l.half && l.probing) return 1000;                                               // after a trip ONE request tests the water
    const need = clamp ? Math.min(tokens, lim.tpm) : tokens;
    if (need > lim.tpm) return Infinity;
    const log = minute(model);
    let count = log.length, used = log.reduce((a, x) => a + x.tokens, 0);
    if (count < lim.rpm && used + need <= lim.tpm) return 0;
    for (const x of log) {
      count--; used -= x.tokens;
      if (count < lim.rpm && used + need <= lim.tpm) return Math.max(1, x.at + SCHED.windowMs - t);
    }
    return SCHED.windowMs;
  };

  const tryReserve = (key, model, tokens, o) => {
    if (waitMs(key, model, tokens, o) !== 0) return null;
    const l = lane(key, model), entry = { at: now(), tokens };
    minute(model).push(entry);
    const probe = l.half;
    if (probe) l.probing = true;
    const end = () => { if (probe) l.probing = false; };
    return {
      key, model, tokens,
      sent() { entry.at = now(); },                                                     // the request really leaves now (an upload came first)
      cancel() { end(); const log = minute(model), i = log.indexOf(entry); if (i >= 0) log.splice(i, 1); },      // nothing was sent to the model
      ok({ promptTokens = 0, audioTokens = 0, secs = 0 } = {}) {
        end(); l.half = false; l.unknown = 0; l.net = 0;
        if (promptTokens > 0) {
          entry.tokens = promptTokens;
          if (secs >= 30) ratio.set(model, Math.min(40, Math.max(20, (audioTokens || promptTokens) / secs)));
        }
      },
      fail() { end(); },
      again() { minute(model).push({ at: now(), tokens }); },                                    // the same call had to be sent a second time
    };
  };

  /* why a request would not be sent right now (for the diagnostics: nothing was asked of Google) */
  const reason = (key, model, tokens) => {
    const l = lane(key, model), lim = limitsFor(model);
    if (dead(key, model) > 0) return "daily";
    if (l.openUntil > now()) return "circuit-open";
    if (l.half && l.probing) return "circuit-probe";
    if (tokens > lim.tpm) return "too-large";
    const log = minute(model);
    return log.length >= lim.rpm ? "rpm" : log.reduce((a, x) => a + x.tokens, 0) + tokens > lim.tpm ? "tpm" : "";
  };

  /* → the kind of failure; opens the breaker when the next request would only fail again */
  const trip = (key, model, e) => {
    const kind = classifyError(e), l = lane(key, model), t = now();
    const hint = (e && e.quota && e.quota.retryMs) || (e && e.retryAfterMs) || 0;
    let ms = 0;
    if (kind === "quota-day" || kind === "quota-none") ms = Math.max(60000, nextResetMs(t) - t);
    else if (kind === "unavailable") ms = 6 * 3600e3;
    else if (kind === "quota-minute") {
      const structured = !!(e.quota && e.quota.kind !== "unknown") || hint > 0;
      ms = structured ? Math.max(1000, hint || SCHED.unknownMs) : Math.min(SCHED.maxOpenMs, SCHED.unknownMs * 2 ** l.unknown++);
    } else if (kind === "network" || kind === "server") { if (++l.net >= SCHED.netFails) ms = SCHED.netMs; }
    if (ms) { l.openUntil = Math.max(l.openUntil, t + ms); l.why = kind; l.half = kind !== "unavailable"; l.probing = false; }
    return kind;
  };

  /* options: [{ key, model, tokens, clamp }] in order of preference → a ticket, or null when none can serve within maxWaitMs */
  const acquire = async (options, { signal, maxWaitMs = SCHED.maxWaitMs } = {}) => {
    let waited = 0;
    for (;;) {
      if (signal && signal.aborted) throw Object.assign(new Error("abort"), { name: "AbortError" });
      let soonest = Infinity;
      for (const o of options) {
        const t = tryReserve(o.key, o.model, o.tokens, o);
        if (t) return t;
        soonest = Math.min(soonest, waitMs(o.key, o.model, o.tokens, o));
      }
      const w = Math.max(250, soonest);
      if (!Number.isFinite(w) || waited + w > maxWaitMs) return null;
      waited += w;
      await nap(w, signal);
    }
  };

  const openFor = (key, model) => Math.max(0, lane(key, model).openUntil - now(), dead(key, model));
  return { estimate, waitMs, tryReserve, acquire, trip, openFor, reason };
}

export let audioScheduler = createScheduler();
export const __resetScheduler = (s) => { audioScheduler = s || createScheduler(); };
