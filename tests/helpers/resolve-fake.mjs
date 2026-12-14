/* A simulated model for the numbered request (src/lib/audioresolve.js): it reads the rendered prompt the way the real one would and answers in numbers. */
export const tokensOf = (prompt) => [...String(prompt).matchAll(/\[(\d+)\]([\u0621-\u064A\u064B-\u0652\u0640]+)/g)].map((m) => ({ id: +m[1], text: m[2] }));
/* english: [{ ar: "إز إنديوس ثرو ذا أكشن", en: "is induced through the action" }]; off: substrings that identify the sentences to name */
export function answer(prompt, { english = [], off = [] } = {}) {
  const toks = tokensOf(prompt), e = [];
  for (const w of english) {
    const words = w.ar.split(" ");      // (the first word may carry a glued prefix, «وإز»)
    for (let i = 0; i + words.length <= toks.length; i++) if (words.every((x, k) => (k === 0 ? toks[i].text === x || (toks[i].text.length <= x.length + 3 && toks[i].text.endsWith(x)) : toks[i + k].text === x))) { e.push({ a: toks[i].id, b: toks[i + words.length - 1].id, en: w.en }); if (!w.all) break; }
  }
  const sents = [...String(prompt).matchAll(/^S(\d+): (.*)$/gm)], o = [];
  for (const n of off) for (const m of sents) if (m[2].replace(/\[\d+\]/g, "").includes(n) && !o.includes(+m[1])) o.push(+m[1]);
  return { english: e, off: o };
}
export const promptOf = (a) => a.body.contents[0].parts[0].text;
export const kindOf = (a) => { const pr = a.body.generationConfig.responseSchema.properties; return pr.english ? "resolve" : pr.verdicts ? "verify" : "repair"; };
