/* ───────────── v4.07 · the switches of the accuracy pipeline: ON by default, each one can be turned OFF, and each one falls back by itself ─────────────
   Defaults (production): prompt "v407" · check ON · stream ON · positional terms ON · second hearing "suspect".
   Every switch is a localStorage key; the OLD behaviour (v4.06.1) is one value away:
     "clinix:audio:prompt"  = "v400"   → the v4.00 instructions
     "clinix:audio:check"   = "0"      → no pointed check (no repair / verify request)
     "clinix:audio:stream"  = "0"      → pieces are sent after the whole recording is packed
     "clinix:audio:terms"   = "all"    → the same lecture-wide terms for every piece
     "clinix:audio:offtopic" = "0"     → classroom talk stays in the transcript
     "clinix:audio:english" = "lite" | "flash" | "off"   (docs.js englishMode) → second hearing of every piece / a stronger model / none
   Falling back by itself (not a switch): a packer that cannot stream, a streamed result that differs from the final plan, a failing or silent model in the check, a failing second
   hearing: each one leaves the text as the plain pipeline would have produced it (tests/v407-defaults.test.mjs).
   Tests: tests/register.mjs sets globalThis.__CLINIX_ASR_LEGACY__ so the older test files keep exercising the v4.06.1 pipeline (the same seam as __CLINIX_PROOF_OFF__); tests/v407-defaults.test.mjs removes it
   and proves the production defaults. */
const legacy = () => globalThis.__CLINIX_ASR_LEGACY__ === true;
const stored = (k) => { try { return window.localStorage.getItem(k); } catch (e) { return null; } };

export const FLAG_KEYS = Object.freeze({ verify: "clinix:audio:verify", prompt: "clinix:audio:prompt", check: "clinix:audio:check", stream: "clinix:audio:stream", terms: "clinix:audio:terms", english: "clinix:audio:english", offtopic: "clinix:audio:offtopic" });

export const promptFlag = () => { const v = stored(FLAG_KEYS.prompt); return v === "v400" || v === "v407" ? v : legacy() ? "v400" : "v407"; };
export const checkFlag = () => { const v = stored(FLAG_KEYS.check); return v === "0" ? false : v === "1" ? true : !legacy(); };
export const streamFlag = () => { const v = stored(FLAG_KEYS.stream); return v === "0" ? false : v === "1" ? true : !legacy(); };
/* v4.09 · classroom talk («اطلع بره», taking names, a quarrel with a student) is taken out of the transcript (audiooffTopic.js); the first hearing keeps it */
export const offTopicFlag = () => { const v = stored(FLAG_KEYS.offtopic); return v === "0" ? false : v === "1" ? true : !legacy(); };
/* v5.0 · the pointed AUDIO verification asked ≈ 25 questions over three real runs and changed one word: it costs requests and seconds, so it is OFF unless "clinix:audio:verify" = "1" */
export const verifyFlag = () => stored(FLAG_KEYS.verify) === "1";
export const termsFlag = () => { const v = stored(FLAG_KEYS.terms); return v === "all" ? false : v === "pos" ? true : !legacy(); };
/* the second hearing of the English: "suspect" (default) | "lite" | "flash" | "off" */
export const englishFlag = () => { const v = stored(FLAG_KEYS.english); return v === "off" || v === "flash" || v === "lite" || v === "suspect" ? v : legacy() ? "off" : "suspect"; };
