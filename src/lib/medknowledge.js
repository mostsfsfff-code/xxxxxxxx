/* v5.13 · MedicalKnowledgeRouter. Free public NIH / NLM / EBI / Wikimedia endpoints, no key, never in the student's Gemini quota.
   It only fetches REFERENCE EXTRACTS (named, with a link). It never writes into the sheet: the second reader compares, a note is shown.
   Hard limits: 2 s per request (AbortSignal.timeout), all requests parallel (allSettled), cached per term, any failure = no extract. */
const T = 2000, CAP = 700;
const cache = new Map();
const PLAIN = new Set("this that these those with from into they them their there then than what when where which while have will would can could should must also only very more most some such each other another between about after before over under because here your dont yes okay right left part parts side body called means like just normal maximum minimum".split(" "));
const clip = (s, n = CAP) => String(s || "").replace(/&lt;|&gt;|&amp;|&quot;|&#39;/g, (m) => ({ "&lt;": "<", "&gt;": ">", "&amp;": "&", "&quot;": '"', "&#39;": "'" }[m])).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
/* v5.15 · NO custom header except for Wikimedia: a header outside the browser's safe list forces a CORS preflight, and wsearch.nlm.nih.gov does not answer it */
let medlineDown = false;
const get = async (url, kind, f, headers) => { const r = await (f || fetch)(url, headers ? { signal: AbortSignal.timeout(T), headers } : { signal: AbortSignal.timeout(T) }); if (!r.ok) throw new Error(r.status); return kind === "xml" ? r.text() : r.json(); };

/* English entities from the LECTURE text: the 4 most repeated two-word terms, else repeated single words */
export function entities(text, max = 4, short = false) {
  /* a two-word term is two LONG words side by side: «volume and tidal» is not «volume tidal» */
  const runs = String(text || "").replace(/\b[A-Za-z]{1,3}\b/g, "|").split(/[^A-Za-z -]+/).map((r) => r.split(/[^A-Za-z-]+/).filter((x) => x.length >= 4).map((x) => x.toLowerCase()));
  const n = new Map(), bump = (k) => n.set(k, (n.get(k) || 0) + 1);
  for (const r of runs) for (let i = 0; i < r.length; i++) { if (PLAIN.has(r[i])) continue; bump(r[i]); if (i + 1 < r.length && !PLAIN.has(r[i + 1])) bump(`${r[i]} ${r[i + 1]}`); }
  const two = [...n].filter(([k, c]) => k.includes(" ") && c >= (short ? 1 : 2)).sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const one = [...n].filter(([k, c]) => !k.includes(" ") && c >= (short ? 1 : 3) && k.length >= (short ? 5 : 6)).sort((a, b) => b[1] - a[1]).map(([k]) => k);
  return [...new Set([...two, ...one])].slice(0, max);
}

const SRC = {
  rxnorm: (t, f) => get(`https://rxnav.nlm.nih.gov/REST/rxcui.json?name=${encodeURIComponent(t)}&search=2`, "json", f).then((j) => ((j.idGroup && j.idGroup.rxnormId) || [])[0] || null),
  openfda: (t, f) => get(`https://api.fda.gov/drug/label.json?search=openfda.generic_name:"${encodeURIComponent(t)}"&limit=1`, "json", f).then((j) => { const r = (j.results || [])[0]; if (!r) return null; const p = (k) => (r[k] ? `${k.replace(/_/g, " ")}: ${clip(r[k][0], 220)}` : ""); return { source: "OpenFDA drug label (US)", term: t, text: clip(["indications_and_usage", "dosage_and_administration", "contraindications", "mechanism_of_action"].map(p).filter(Boolean).join(" | "), 900), url: "https://api.fda.gov/drug/label.json" }; }),
  medline: (t, f) => (medlineDown ? Promise.resolve(null) : get(`https://wsearch.nlm.nih.gov/ws/query?db=healthTopics&term=${encodeURIComponent(t)}&retmax=1&tool=ClinixStudy`, "xml", f).catch((e) => { if (e instanceof TypeError) medlineDown = true; throw e; })).then((x) => (x === null ? null : x)).then((x) => { if (x === null) return null; return x; }).then((x) => { if (!x) return null; const m = /<content name="FullSummary">([\s\S]*?)<\/content>/.exec(x); if (!m) return null; const u = /<document[^>]*url="([^"]+)"/.exec(x); return { source: "MedlinePlus (NLM)", term: t, text: clip(m[1]), url: u ? u[1] : "https://medlineplus.gov" }; }),
  epmc: (t, f) => get(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(`"${t}" AND (SRC:MED OR SRC:PMC)`)}&resultType=core&format=json&pageSize=1`, "json", f).then((j) => { const r = ((j.resultList || {}).result || [])[0]; return r && r.abstractText ? { source: "Europe PMC", term: t, text: clip(`${r.title}. ${r.abstractText}`), url: `https://europepmc.org/article/${r.source}/${r.id}` } : null; }),
  wiki: (t, f) => get(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(t.replace(/ /g, "_"))}`, "json", f, { "Api-User-Agent": "ClinixStudy/1.0" }).then((j) => (j && j.extract && j.type === "standard" ? { source: "Wikipedia (CC BY-SA)", term: t, text: clip(j.extract), url: (j.content_urls && j.content_urls.desktop && j.content_urls.desktop.page) || "" } : null)),
};

/* a drug name (RxNorm knows it) → the official US label; anything else → MedlinePlus + Europe PMC + Wikipedia */
export async function routeOne(term, f) {
  const hit = async (p) => { const r = await Promise.allSettled([p]); return r[0].status === "fulfilled" ? r[0].value : null; };
  const id = await hit(SRC.rxnorm(term, f));
  const jobs = id ? [SRC.openfda(term, f)] : [SRC.medline(term, f), SRC.epmc(term, f), SRC.wiki(term, f)];
  return (await Promise.allSettled(jobs)).map((r) => (r.status === "fulfilled" ? r.value : null)).filter(Boolean);
}

/* «Concor (bisoprolol)»: the generic name the writer put beside a brand name is what RxNorm / OpenFDA are asked about */
export function genericsFrom(text) {
  const g = []; for (const m of String(text || "").matchAll(/[\u0600-\u06FF\w-]+\s*\(([A-Za-z][a-z]{3,}(?: [a-z]+)?)\)/g)) { const t = m[1].toLowerCase(); if (!PLAIN.has(t) && !g.includes(t)) g.push(t); }
  return g;
}
/* deadlineMs: whatever has arrived by then is used; the rest is ignored (the student never waits longer) */
export async function referenceFor(text, { fetchImpl, max = 4, short = false, generics = false, deadlineMs = 0 } = {}) {
  /* a generic name in parentheses (Concor (bisoprolol)) always goes first: a US brand-name lookup cannot find a local brand, the generic can */
  const terms = generics ? genericsFrom(text).slice(0, max) : [...new Set([...genericsFrom(text), ...entities(text, max, short)])].slice(0, max + 2), got = [];
  const jobs = terms.map((t) => { if (!cache.has(t)) cache.set(t, routeOne(t, fetchImpl).catch(() => [])); return cache.get(t).then((r) => { got.push(...r); }); });
  await (deadlineMs ? Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, deadlineMs))]) : Promise.all(jobs));
  const r = got.slice(); r.tried = terms.length; return r;
}
/* the line under the answer: which databases really answered this time */
export function sourcesLine(xs, tried = 0) {
  const names = [...new Set((xs || []).map((x) => (/OpenFDA/.test(x.source) ? "OpenFDA" : /MedlinePlus/.test(x.source) ? "MedlinePlus" : /Europe/.test(x.source) ? "Europe PMC" : "Wikipedia")))];
  return names.length ? `🔎 تم التحقق من: ${names.join("، ")}` : `🔎 مصادر خارجية: لا يوجد (${tried ? "لم يرد أي مصدر في هذا الطلب" : "مفيش مصطلح إنجليزي نبحث عنه"})`;
}
export const DRUG_NOTE = "DRUG NAMES: a drug brand name (local or Arabic, e.g. Concor, كونكور) is followed once by its generic name in English letters in parentheses: Concor (bisoprolol).";
export const RAG_NOTE = "REFERENCE EXTRACTS from official sources (OpenFDA label, MedlinePlus, Europe PMC, Wikipedia) follow. Use them for the facts they support and put the source name in brackets after that sentence, e.g. [MedlinePlus]. Never state a dose or fact they contradict. If they do not cover the question, answer normally and do not mention them.";
export const clearReferenceCache = () => cache.clear();
export const referenceText = (xs) => (xs || []).map((x) => `[${x.source} · ${x.term}] ${x.text}`).join("\n").slice(0, 6000);
