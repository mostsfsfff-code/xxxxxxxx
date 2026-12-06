/* v4.07 · the rewritten first-hearing instructions.  SIMULATED: these tests prove what the app sends, never recognition quality. */
import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../src/lib/audiosched.js";
import * as A from "../src/lib/audio.js";
import * as P from "../src/lib/audioprompt.js";
import * as Q from "../src/lib/quota.js";
import * as R from "../src/lib/router.js";

const L31 = "gemini-3.1-flash-lite", L35 = "gemini-3.5-flash-lite";
const TXT = "المريض ياخد الهيبارين كل ثمان ساعات ونتابع aPTT بعد ست ساعات من بداية الجرعة";
let seq = 0;
function env({ over = {}, flag = null } = {}) {
  window.localStorage.clear(); Q.__resetQuota(); R.__resetRouter();
  if (flag) window.localStorage.setItem("clinix:audio:prompt", flag);
  const key = `AIzaV407P_SECRET_${String(++seq).padStart(6, "0")}`, calls = [], cacheKeys = [];
  let t = Date.UTC(2026, 11, 5, 12);
  const sched = S.createScheduler({ now: () => t, sleep: async (ms) => { t += ms; }, dead: () => 0 });
  const deps = {
    sched, tmodel: "", keys: () => [], uploads: false, verify: false, log: () => {},
    cache: { get: async (k) => { cacheKeys.push(k); return null; }, set: async () => {} }, parts: { get: async () => ({}), set: async () => {}, del: async () => {} },
    lists: () => ({ fast: [L31, L35], pro: [] }), ger: async (x) => ({ text: x, n: 0, skipped: "test" }),
    run: async (a) => { calls.push(a); return { text: TXT, model: a.models[0], finish: "STOP" }; }, ...over,
  };
  const file = new File([new Uint8Array(5000).map((_, i) => (i * 13 + seq) & 255)], "Renal physiology.mp3", { type: "audio/mpeg" });
  return { key, calls, cacheKeys, go: (opts = {}) => A.transcribeAudio(file, { apiKey: key, deps, ...opts }) };
}

test("\"v400\" (the rollback switch, and the default of the legacy test seam): byte-for-byte the v4.00 instructions", async () => {
  const e = env({ flag: "v400" });
  await e.go();
  const c = e.calls[0];
  assert.equal(c.system, A.AUDIO_SYSTEM);
  assert.equal(c.parts[1].text, A.AUDIO_USER);
  assert.equal(c.parts[2].text, A.LITE_NOTE);
  assert.ok(!e.cacheKeys[0].endsWith(":p7"));
});

test("flag v407: the new texts are sent, the thinking level stays medium, the rest of the request is unchanged", async () => {
  const e = env({ flag: "v407" });
  await e.go();
  const c = e.calls[0];
  assert.equal(c.system, P.SYSTEM_V407);
  assert.equal(c.parts[1].text, P.USER_V407);
  assert.equal(c.parts[2].text, P.NOTE_V407);
  assert.deepEqual(c.spec.levels, ["medium"]);
  assert.ok(e.cacheKeys[0].endsWith(":p7"), "another pipeline → another remembered text");
});

test("a bad value of the flag is the default of the environment (v400 under the legacy test seam); nothing throws without a window", () => {
  window.localStorage.setItem("clinix:audio:prompt", "nonsense");
  assert.equal(P.promptMode(), "v400");
  const base = { system: "s", user: "u", note: "n" };
  assert.deepEqual(P.pickPrompts(base, "v400"), { ...base, context: undefined, mode: "v400" });
  assert.equal(P.pickPrompts(base, "v407").mode, "v407");
});

test("v407 text: English around the audio, the wanted form only, a soft language hint, whole slide sentences, no «don't guess»", () => {
  const sys = P.SYSTEM_V407;
  assert.match(sys, /Egyptian Arabic mixed with English/);
  assert.match(sys, /It may also contain other languages/);
  assert.match(sys, /complete English sentences when the lecturer reads a slide aloud/);
  assert.match(sys, /never leave a gap/);
  assert.ok(!/ارتيريال|ملم هغ|never Arabize|transliterate/i.test(sys), "no bad example and no negative script rule");
  assert.ok(!/guess/i.test(sys) && !/guess|القاموس|متخمنهاش/i.test(P.NOTE_V407));
  assert.ok(!/[\u0600-\u06FF]/.test(P.USER_V407), "the user line is English");
  assert.ok(!/[\u0600-\u06FF]/.test(P.NOTE_V407.replace(/\([^)]*\)/, "")), "the note is English apart from the negation words it lists");
  assert.ok(P.NOTE_V407.includes("مش") && P.NOTE_V407.includes("not, no"), "negations are still protected");
  const arabicLines = sys.split("\n").filter((l) => /[\u0600-\u06FF]/.test(l));
  assert.equal(arabicLines.length, 3, "Arabic appears only in the three format examples");
  assert.ok(sys.length < 1700, "still short: it is paid for on every try");
  assert.match(sys, /\[NO_SPEECH\]/);
});

test("the context note of v407 is English around the quoted tail; v400 keeps its own", () => {
  const tail = "المريض بياخد الدوا";
  const n = P.contextNoteV407(tail);
  assert.ok(n.includes(`«${tail}»`));
  assert.ok(!/[\u0600-\u06FF]/.test(n.replace(/«[^»]*»/g, "")));
  assert.equal(P.contextNoteV407(""), "");
  const base = { system: "s", user: "u", note: "n", context: (t) => `base:${t}` };
  assert.equal(P.pickPrompts(base, "v400").context("t"), "base:t");
  assert.equal(P.pickPrompts(base, "v407").context, P.contextNoteV407);
});
