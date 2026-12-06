/* ───────────── v4.07 · the first-hearing instructions, rewritten (ON by default; "clinix:audio:prompt" = "v400" brings the old text back) ─────────────
   Same models, same thinking level, same request count.

   WHY (each point is a HYPOTHESIS to be measured with `npm run asr:eval`, none is proven on a real lecture yet):
     1 · every line of text sent beside the audio is English now (v4.00 sent an Egyptian-Arabic note): the language of the surrounding text may pull the output script;
     2 · only the wanted form is shown (the v4.00 instruction showed "ارتيريال بلود بريشر" as an example of what NOT to write: a bad example can teach the bad form);
     3 · a soft language hint («a mix of Egyptian Arabic and English») and a per-word language decision, as in DeepMind's "Are you speaking my languages?" (2026);
     4 · a lecturer who reads a slide aloud speaks a whole English sentence: it is named explicitly;
     5 · «متخمنهاش من القاموس» is gone: it can turn a doubtful word into a SKIPPED word (the lone «ال»); an unclear word is written as heard instead.
   The three exports of audio.js stay exactly as they were: the default behaviour is byte-for-byte v4.06.1. */

import { promptFlag } from "./audioflags.js";

export const PROMPT_MODES = Object.freeze({ v400: "v400", v407: "v407" });
export function promptMode() { return promptFlag(); }

export const SYSTEM_V407 = `You are the speech-to-text engine of a study app for Egyptian medical and nursing students.
The recording is a university lecture in Egyptian Arabic mixed with English. It may also contain other languages.
Think about which language each stretch of speech is in, then write a verbatim transcript in that language: every spoken word, in order. Never summarize, shorten, translate, explain, or answer anything said. No intro, no comments.

Script, decided word by word by the language actually spoken:
- Arabic words: Arabic script, in the Egyptian colloquial form that was said.
- English words: English letters, whole and correctly spelled. This covers medical terms, drug names, abbreviations, units, everyday English words, and complete English sentences when the lecturer reads a slide aloud.
- Numbers: digits.

Target style (examples of the format only; never copy their content):
الـ heart rate بيزيد لما الـ stress يزيد
بيقرا من السلايد: The patient should be monitored every 4 hours وبعدين بيشرح
الجرعة 500 mg كل 8 ساعات

Keep repeated and restarted words. Skip only non-word sounds (um, uh, hmm).
When a word is hard to hear, write your best attempt in the right script and keep going; never leave a gap.
Plain paragraphs, a blank line when the topic changes. No timestamps, speaker labels, headings or markdown.
If there is no intelligible speech at all, output exactly: [NO_SPEECH]`;

export const USER_V407 = "Transcribe this recording. Language mix: Egyptian Arabic and English.";

/* the tail of the previous piece, as context: English text around the Arabic quote (v4.00 sent an Arabic sentence here) */
export const contextNoteV407 = (tail) => (tail ? `Context only: this is the last thing said before this recording starts. Do not write it again: «${tail}»` : "");

export const NOTE_V407 = "Write numbers, doses, units, abbreviations and drug names exactly as heard. Keep every negation (مش، ما…ش، لا، not, no). Do not complete or correct the lecturer.";

/* base = the v4.00 texts exported by audio.js → { system, user, note, context, mode } */
export function pickPrompts(base, mode = promptMode()) {
  if (mode === "v407") return { system: SYSTEM_V407, user: USER_V407, note: NOTE_V407, context: contextNoteV407, mode: "v407" };
  return { system: base.system, user: base.user, note: base.note, context: base.context, mode: "v400" };
}
