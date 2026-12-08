/* ───────────── v4.09 · classroom talk is not the lecture ─────────────
   «اطلع بره», «ما أسمعش صوت», «هاخد اسمكم», a quarrel with a student: the transcript is for studying, so this is taken out — LOCALLY, in milliseconds, with no request.
   Nothing is deleted for good: the first hearing stays in `heard` (the «النص قبل التوحيد» button), every removal is an entry of `edits` (why: "off-topic") and the student is told how many sentences went.
   How it decides (a lexicon of classroom MANAGEMENT cues, never of topics, and never a model):
     • a clause (a stretch between . ؟ ! ، or a new line) is a SEED when it holds a strong cue («اطلع بره», «اسكتوا», «هاخد اسمك», «الباب يفوت», «يا واد», «قوم ياض» …), or two different weak cues («ورا» + «لابس»),
       and it has nothing of the lecture in it: no English term, no word of the student's files, no medical or nursing noun, ≤ 16 words;
     • the neighbours of a seed that are only fillers («ماشي», «خلاص», «يا دكاترة») go with it;
     • where two seeds are close (≤ 6 clauses) the whole exchange between them goes, except a clause that carries the lecture (a term, a medical noun, a long sentence);
     • if more than a quarter of the text would go, nothing goes (a misfire is worse than a noisy transcript).
   Three kinds of talk: classroom MANAGEMENT («اطلع بره», taking names), BANTER with a student («الواد اللي قاعد ورا … يا واد») and ADMINISTRATION (the platform, exam dates and times: two different administrative cues in one sentence).
   An exam HINT («هتيجي في الامتحان») is one cue only and stays: it is study material.
   Honest limit: a heuristic.  It was written from the Egyptian lectures of the first real runs; a cue it does not know stays in the transcript (never a loss of teaching). */
import { normAr } from "./audiophon.js";
import { lexiconWords } from "./audiosuspect.js";
import { offTopicFlag } from "./audioflags.js";

export const OFFTOPIC = { minWords: 60, maxShare: 0.3, seedMaxWords: 16, adminMaxWords: 40, zoneGap: 8, zonePad: 2, zoneMaxWords: 12, fillerMaxWords: 4 };
export const offTopicOn = () => offTopicFlag();

const nz = (s) => normAr(String(s).toLowerCase()).replace(/ـ/g, "").replace(/\s+/g, " ").trim();

/* written in the NORMALISED letters (أإآ→ا، ى→ي، ة→ه) */
const STRONG = [
  /(?:^| )(?:اطلع|اطلعوا|اطلعي|اطلعو|اخرج|اخرجوا|اخرجي|روح|روحوا|روحي)(?: \S+){0,3} (?:بره|برا)(?: |$)/,
  /(?:اطلعكم|هطلعكم|هطلعك|اطلعك|هطلعه|اطلعه|اطلعها)(?: \S+){0,2} (?:بره|برا)/,
  /(?:^| )(?:اسكت|اسكتوا|اسكتي|اسكتو)(?: |$)/,
  /(?:ما|مش) (?:اسمعش|هسمع|عايز اسمع|عاوز اسمع|عايزه اسمع) (?:صوت|حد|كلمه)/,
  /مش مسموح(?: \S+){0,2} (?:تتكلم|تتكلموا|كلام)|(?:تتكلموا|بتتكلموا|بتتكلم|قاعدين تتكلموا)(?: \S+){0,2} مش مسموح|ممنوع (?:الكلام|تتكلم|تتكلموا)/,
  /(?:هاخد|هاخذ|هجيب|اخد|هكتب|هسجل|بسجل)\S* (?:اسمك|اسمكم|اسمه|اسمها|اسماءكم)|(?:ياخد|وياخد|يخد) اسم|اخد اسمكم|اخد اسمك/,
  /محدش يزعل|يحلفلي|يجي يحلف|ويجي يحلف/,
  /(?:^| )(?:اقعد|اقعدوا|اقعدي|اقعدو)(?: |$)/,
  /(?:الباب)(?: \S+){0,3} (?:يفوت|وراك|وراكم|مفتوح|يوسع)|من الباب اللي (?:وراك|قدامك)|يفوت جمل/,
  /(?:هغيبك|هغيبكم|بغيبك|بغيبكم|هسجلك غياب|هسجلكم غياب|مفيش غياب|غيابك|غيابكم)/,
  /(?:قوم|قومي|قوموا|اتنقل|انقل|انقلوا)(?: \S+){0,2} (?:ياض|احسن|مكان تاني|من هنا|بره|برا)|(?:^| )ياض(?: |$)|(?:^| )(?:يا واد|يا ولد)(?: |$)|(?:^| )يا عم(?: |$)/,
  /(?:تعال|تعالي|تعالوا|تعالى) (?:يا )?(?:دكتور|دكتوره|عم|واد|ولد|بنات|ولاد)(?: |$)|تعال كده انت وانت/,
  /(?:ارفع|ارفعي|ارفعوا)(?: \S+)? (?:ايدك|ايديك|ايدكم|ايدي)/,
  /ركزوا ونبي|ركزوا والنبي|يا بنات(?: يا بنات)? ركزوا|(?:اللي|الي) لابس(?:ه)?(?: \S+){0,3}(?: ورا| قدام|$)|لابس(?:ه)? (?:احمر|اسود|ابيض|ازرق|اخضر|اصفر|pink|ايشارب|شيست)|ايشارب|نزلت رقبتك/,
  /(?:الواد|البنت|الولد|الاستاذ|الدكتور|الدكتوره) (?:اللي|الي) (?:قاعد|قاعده|واقف|واقفه|جنبك|جنبه)(?: \S+){0,3}(?: ورا| قدام|$)|(?:اللي|الي) (?:طلع|طلعت) لك لسانه|(?:اللي|الي) (?:قاعد|قاعده|واقف|واقفه) ورا|الضديات اللي بينكم|بيشتري الادب/,
  /(?:ما|مش) (?:عايز|عاوز|عايزه|عايزين) (?:صوت|كلام|حد يتكلم)|لو سمحتوا الكلام اللي قاله خلص/,
  /(?:^| )(?:هطلعه|هطلعك|هطلعكم|هطلعهم)(?: |$)|(?:اللي|الي) (?:اشوفه|هلمحه|الحظه|الاقيه|الاقيهم) (?:بيتكلم|بتتكلم|بيرغي)|(?:ما|مش) (?:المحش|الحظش|شفتش) حد/,
  /(?:شيل|شيلي|شيلوا|نزل|نزلي|نزلوا)(?:ها|ه|هم)?(?: \S+){0,2} (?:الشنطه|الموبايل|التليفون|الشنط)|(?:^| )(?:نزليها|نزلوها|نزلها)(?: |$)|الشنطه من قدامك/,
  /تبطلوا كلام|تبطل كلام|تبطلي كلام|يا تسمع يا تطلع|(?:ايه|اي) (?:اللي بيتكلم|مشكلته|مشكلتكم)|تتكلم في ايه/,
  /(?:اللي|الي|الناس اللي) (?:واقف|واقفه|واقفين|واقفة) (?:عند|قدام) الباب|(?:اللي|الي) داخلين|لابسين الوان/,
  /(?:انتم|انتوا) (?:متاخرين|متأخرين)|متاخرين اصلا|عشان احنا متاخرين/,
  /مشاكل نفسيه|في جيناتكم|ظاهره عجيبه|عايزين تقعدوا في المدرج|مش مهتمين بالمحاضره|مش مهتم بالدكتور|يقرف زمايله|ما يرفناش|مقفولين علي نفسكم|عمالين نتكلموا/,
  /(?:اما|لما|لحد ما) المحاضره تخلص|استنوا (?:اما|لما) المحاضره|(?:اللي|الي) مش (?:هيعرف|عايز|عاوز|هيقدر) (?:يقعد|يحضر|يسكت|يسمع)/,
];
/* administration: the platform, the college, exam dates, times and the number of questions.  A sentence is administrative with TWO different cues. */
const ADMIN = [/(?:^| )(?:المنصه|منصه)(?: |$)/, /(?:^| )(?:الامتحان|امتحان|الميد تيرم|ميد تيرم|الفاينال|الامتحانين)(?: |$)/, /(?:الجدول|بتاع الكليه|(?:^| )الكليه(?: |$)|الاعدادات|الباقه|مشكلتي|شغلتي|مشاكل التقنيه)/, /(?:يوم (?:الجمعه|الاحد|السبت|الاثنين|الثلاثاء|الاربعاء|الخميس)|(?:^| )بكره(?: |$)|امبارح|الاسبوع الجاي)/, /(?:الساعه \d|من \d+ (?:ل|لي|الي) \d+|(?:^| )\d+ (?:ل|لي) \d+(?: |$))/, /\d+ (?:سؤال|اسئله)|(?:^| )(?:اسئله|الاسئله)(?: |$)|درجات|درجتك|الدرجات/];
const WEAK = [/(?:^| )ورا(?: |$)/, /لابس/, /ساكتين|(?:^| )ساكت(?: |$)/, /(?:^| )(?:تخشوا|خشوا|خش)(?: |$)/, /(?:^| )(?:اسمكم|اسمك)(?: |$)/, /(?:تتكلموا|بتتكلموا|بتتكلم|متكلمش|اتكلمش|كلام تاني)/, /يا (?:بنات|ولاد|شباب|دكاتره|دكاتر|دكتور|دكتوره|جماعه)/, /(?:^| )(?:بره|برا)(?: |$)/, /(?:^| )استنوا(?: |$)/];
const FILLER = /^(?:دكتور|دكتوره|شباب|بعد اذنكم|بعد اذنك|بعد اذنكم يا شباب|لو سمحت|لو سمحتوا|ها|حد قال حاجه|براحتك|ضايق|لا مش ضايق|ضايق لا مش ضايق|يلا سريعا|ايوه انتي|ايوه انت|ماشي يا دكتور|يا كوم|ايوه انتي|اه ماشي يا دكتور|ماشي|خلاص|تمام|كويس|طيب|اه|ايوه|ايوا|لا|يلا|حاضر|بس|اتفضل|اتفضلي|اتفضلوا|اهو|ايه|ليه|معلش|يلا بقي|يلا بقى|بقي|ايوه انت|ايوه هو|انت|هو دا|هو ده|يا دكاتره|يا دكتور|يا دكتوره|يا بنات|يا ولاد|يا شباب|يا جماعه|اتفضلوا يا دكاتره|يا دكتور استنوا)$/;
/* what carries the lecture: a medical or nursing noun in Arabic, matched as a WORD (after the attached و/ف/ب/ل/ك and ال are taken off): «دم» is blood, not a piece of «قدامك» */
const TEACH_EXACT = new Set("دم دوا الم ضغط نبض جلد حمل قلب كلي كبد ورم عضم عظم عصب بول مرض حمض ماده سكر ملح مخ رئه عين اذن جرح سن لبن زيت".split(" "));
const TEACH_START = ["جسم", "مريض", "حالات", "حاله", "علاج", "جرعه", "حقنه", "عضل", "معده", "امعاء", "جهاز", "غده", "غدد", "هرمون", "خليه", "خلايا", "اعراض", "تحليل", "عمليه", "جراحه", "فيتامين", "كالسيوم", "فوسفور", "فوسفات", "شريان", "وريد", "طفل", "رضاعه", "تشنج", "التهاب", "مناعه", "هضم", "تنفس", "كلوي", "قلوي", "بروتين", "اكسجين", "انسولين", "دوره", "مستوي", "نسبه", "تركيز", "اشعه", "اعصاب", "عضلات", "مفاصل", "جلديه", "عدوي", "ميكروب", "بكتيريا", "فيروس", "اسعاف", "ممرض", "تمريض", "عمليات"];
const TEACHING = { test(t) { for (const w of t.split(" ")) { const k = w.replace(/^(?:و|ف)?(?:ب|ل|ك)?(?:ال)?/, "") || w; if (TEACH_EXACT.has(k) || (k.length >= 3 && TEACH_START.some((p) => k.startsWith(p)))) return true; } return false; } };
const SOFT = /(?:^| )(?:والله|يلا|ماشي|خلاص|معلش|يا (?:حبيبي|واد|عم|سيدي|باشا|دكتور|دكتوره|بنات|ولاد|شباب|جماعه))(?: |$)/;
const COLOUR = new Set(["pink", "red", "blue", "black", "white", "green", "yellow", "orange"]);

function clausesOf(text) {
  const out = []; const re = /([^.؟?!،,\n]*)([.؟?!،,]*)(\s*)/g;
  let m, pos = 0;
  while (pos < text.length && (m = re.exec(text))) {
    if (m[0] === "") { re.lastIndex++; continue; }
    pos = re.lastIndex;
    out.push({ body: m[1], post: m[2], ws: m[3], start: m.index, end: m.index + m[0].length });
  }
  return out;
}

export function classify(body, lex) {
  const t = nz(body), words = t ? t.split(" ") : [], n = words.length;
  const latin = (body.match(/[A-Za-z]{2,}/g) || []).filter((w) => !COLOUR.has(w.toLowerCase()));
  const inLex = latin.some((w) => lex.has(w.toLowerCase())) || words.some((w) => lex.has(w));
  const teaching = latin.length > 0 || inLex || TEACHING.test(t);
  const carries = teaching || n > OFFTOPIC.seedMaxWords;
  const strong = !carries && STRONG.some((r) => r.test(t));
  const weak = !carries && n <= 12 && WEAK.filter((r) => r.test(t)).length >= 2;
  const adminCues = ADMIN.filter((r) => r.test(t)).length;
  const admin = !teaching && n <= OFFTOPIC.adminMaxWords && adminCues >= 2;
  const adminWeak = !teaching && n <= OFFTOPIC.adminMaxWords && adminCues >= 1;
  const filler = !carries && n > 0 && n <= OFFTOPIC.fillerMaxWords && (FILLER.test(t) || WEAK.some((r) => r.test(t)));
  /* inside an exchange a clause goes only if it looks like talk TO a person: very short, a filler, a vocative or an oath — a sentence that merely has no English in it may be the lecture */
  const soft = filler || n <= 2 || SOFT.test(t) || WEAK.some((r) => r.test(t));
  return { t, n, carries, teaching, admin, adminWeak, soft, seed: strong || weak || admin, filler, quiet: !carries && n <= OFFTOPIC.zoneMaxWords && soft };
}

/* → { text, removed: [{ text, words }], words, skipped? } ; never throws, never changes a text it is not sure about */
export function filterOffTopic(text, { terms = [] } = {}) {
  const src = String(text || "");
  const totalWords = (src.match(/\S+/g) || []).length;
  if (totalWords < OFFTOPIC.minWords) return { text: src, removed: [], words: 0, skipped: "short" };
  const lex = lexiconWords(terms), cl = clausesOf(src).map((c) => ({ ...c, ...classify(c.body, lex) }));
  const cut = new Set();
  const seeds = cl.map((c, i) => (c.seed ? i : -1)).filter((i) => i >= 0);
  for (const i of seeds) cut.add(i);
  for (const i of seeds) {                                        // fillers next to a seed (up to 3 on each side)
    for (const dir of [-1, 1]) for (let k = 1; k <= 3; k++) { const j = i + dir * k; if (!cl[j] || !cl[j].filler) break; if (dir < 0 && !/^يا /.test(cl[j].t)) break; cut.add(j); }      // a filler BEFORE a seed («صح؟», «تمام؟») ends the teaching sentence before it: only a vocative goes with the seed; a reply after it goes too
  }
  for (let a = 0; a < seeds.length;) {                            // an exchange: seeds close to each other take the quiet clauses between them (and two on each side)
    let b = a; while (b + 1 < seeds.length && seeds[b + 1] - seeds[b] <= OFFTOPIC.zoneGap) b++;
    if (b > a) {
      const lo = Math.max(0, seeds[a] - OFFTOPIC.zonePad), hi = Math.min(cl.length - 1, seeds[b] + OFFTOPIC.zonePad);
      for (let j = lo; j <= hi; j++) if ((cl[j].quiet || cl[j].filler) && !(j < seeds[a] && !/^يا /.test(cl[j].t))) cut.add(j);      // the clauses before the first seed belong to the teaching sentence before it (except a vocative)
      if (b - a >= 2) for (let j = seeds[a]; j <= seeds[b]; j++) if (!cl[j].carries && (cl[j].soft || cl[j].n <= 5)) cut.add(j);
      if (b > a && seeds.slice(a, b + 1).filter((i) => cl[i].admin).length >= 2) {
        let L = seeds[a], R = seeds[b];
        while (L > 0 && cl[L - 1].adminWeak) L--;                                                                          // the sentences around it that still speak of the exam / the platform / the dates
        while (R + 1 < cl.length && (cl[R + 1].adminWeak || (cl[R + 1].n <= 4 && !cl[R + 1].teaching && cl[R].adminWeak))) R++;
        for (let j = L; j <= R; j++) if (!cl[j].teaching && cl[j].n <= OFFTOPIC.adminMaxWords) cut.add(j);
      }      // an administrative stretch: the plain sentences between two administrative ones are administrative too      // a quarrel (≥ 3 seeds close together): between its first and last seed, any short clause that carries nothing of the lecture
    }
    a = b + 1;
  }
  for (const j of [...cut]) {                                    // a filler stays unless it touches a removed clause that is not itself a filler: «تمام» that closes a teaching sentence is part of it
    if (cl[j].seed || !cl[j].filler) continue;
    const real = (k) => cut.has(k) && !(cl[k] && cl[k].filler && !cl[k].seed);
    if (!real(j - 1) && !real(j + 1)) cut.delete(j);
  }
  if (!cut.size) return { text: src, removed: [], words: 0 };
  let words = 0; for (const j of cut) words += cl[j].body.match(/\S+/g)?.length || 0;
  if (words > totalWords * OFFTOPIC.maxShare) return { text: src, removed: [], words: 0, skipped: "too-much" };
  const removed = []; let run = [];
  const flush = () => { if (run.length) { removed.push({ text: run.map((j) => cl[j].body.trim()).filter(Boolean).join(" "), words: run.reduce((s, j) => s + (cl[j].body.match(/\S+/g)?.length || 0), 0) }); run = []; } };
  let out = "", brk = false;
  cl.forEach((c, j) => {
    if (cut.has(j)) { if (run.length && j !== run[run.length - 1] + 1) flush(); run.push(j); if (/\n/.test(c.ws)) brk = true; return; }
    flush();
    let lead = "";
    if (out && brk && !/\n$/.test(out)) lead = "\n\n";
    out += lead + c.body + c.post + c.ws; brk = false;
  });
  flush();
  out = out.replace(/\n{3,}/g, "\n\n").replace(/[ \t]+\n/g, "\n").replace(/^[\s.،,؟?!]+/, "").trim();
  return { text: out, removed: removed.filter((r) => r.text), words };
}
