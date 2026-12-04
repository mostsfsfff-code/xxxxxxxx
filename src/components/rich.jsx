import React, { memo, useMemo, useEffect, useState } from "react";
import Icon from "./Icon.jsx";
import { hasArabic, wordLines, parseWord } from "../lib/parse.js";
import { speak, warm, cycleSpeed, useSpeechState, useSpeed } from "../lib/speech.js";
import { fixText } from "../lib/text.js";
import { layout, dirFor, splitMixed } from "../lib/emphasis.js";
import { parseBlocks, quoteText } from "../lib/blocks.js";
import { chainOf, outline, questionOnly, canSelfTest } from "../lib/present.js";
import { VisFlow, VisTimeline, VisChart } from "./study.jsx";
const noRawQuote = (s) => { const q = quoteText(s); return q === null ? s : q; };
import { useLinks, findLinked, titleOf } from "../lib/linkctx.js";
import { useVocab, setLevel, removeWord, vocabKey } from "../lib/vocab.js";

/* ───────── pronunciation button (American male voice, see lib/speech.js) ───────── */

export function SpeakBtn({ text, label = "اسمع النطق", ahead }) {
  const st = useSpeechState(text);
  const sp = useSpeed();
  return (
    <span className="speak-wrap">
      <button type="button" className="speak" data-s={st} aria-pressed={st === "play"}
        aria-label={st === "idle" ? label : "إيقاف الصوت"}
        onClick={() => speak(text)}>   {/* one request per tap, never "ahead": nothing is fetched for words you do not play */}
        <Icon name="volume" size={18} />
      </button>
      {/* small speed control right under the speaker: 0.5× → 0.75× → 1× → 1.25× (applies to every speaker) */}
      <button type="button" className="speed" aria-label={`سرعة الصوت ${sp} مرة. دوس لتغييرها`} onClick={cycleSpeed}>
        <Icon name="gauge" size={11} /><span>{sp}×</span>
      </button>
    </span>
  );
}

/* ───────── inline: **bold** + Latin runs isolated as LTR so Arabic/English mix correctly ───────── */

/* ───────── strip LaTeX / markup leftovers the model sometimes emits ($K^+$, \\rightarrow …) ───────── */
const SUP = { "0":"⁰","1":"¹","2":"²","3":"³","4":"⁴","5":"⁵","6":"⁶","7":"⁷","8":"⁸","9":"⁹","+":"⁺","-":"⁻","−":"⁻","n":"ⁿ" };
const SUB = { "0":"₀","1":"₁","2":"₂","3":"₃","4":"₄","5":"₅","6":"₆","7":"₇","8":"₈","9":"₉","+":"₊","-":"₋" };
const mapChars = (s, tbl) => { let o = ""; for (const c of s) { if (!(c in tbl)) return null; o += tbl[c]; } return o; };
const ARROWS = { rightarrow: "→", to: "→", leftarrow: "←", uparrow: "↑", downarrow: "↓", geq: "≥", ge: "≥", leq: "≤", le: "≤", approx: "≈", times: "×", pm: "±", neq: "≠", degree: "°" };

export function cleanMath(s) {
  if (!s || !/[$\\^_`]/.test(s)) return s;
  return s
    .replace(/\$\$?([^$\n]{1,80}?)\$\$?/g, "$1")
    .replace(/\\(?:text|mathrm|mathbf|textbf|mathit)\{([^}]*)\}/g, "$1")
    .replace(/\\([A-Za-z]+)/g, (m, w) => ARROWS[w.toLowerCase()] || "")
    .replace(/\\([%&#_$])/g, "$1")
    .replace(/\^\{?([0-9+\-−n]{1,4})\}?/g, (m, g) => mapChars(g, SUP) ?? m)
    .replace(/([A-Za-z\)])_\{?([0-9+\-]{1,3})\}?/g, (m, a, g) => a + (mapChars(g, SUB) ?? "_" + g))
    .replace(/[`$]/g, "");
}

/* a piece of text with its emphasis: **bold** (key term). The ==link== chips are handled by <LinkChip> below. */
const Piece = ({ part }) => {
  let n = part.text;
  if (part.bold) n = <strong className="kw">{n}</strong>;
  return n;
};

/* v3.78 · Arabic phrases are isolated too (<bdi dir="rtl">), exactly like the English ones: in a left-to-right line an Arabic phrase no longer drags the
   spaces and punctuation around it to the wrong side, and the two languages keep a fixed, predictable order. */
const AR_RUN = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF][\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF\u064B-\u0652\s\u060C\u061B\u0660-\u0669]*[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF\u064B-\u0652]|[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g;
const ArPiece = ({ part }) => {
  const s = part.text;
  if (!/[\u0600-\u06FF]/.test(s)) return <Piece part={part} />;
  const out = [];
  let last = 0, k = 0;
  for (const m of s.matchAll(AR_RUN)) {
    if (m.index > last) out.push(s.slice(last, m.index));
    out.push(<bdi key={k++} dir="rtl">{m[0]}</bdi>);
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return <Piece part={{ ...part, text: out }} />;
};

const Nodes = ({ nodes }) => nodes.map((nd, i) => nd.run
  ? <bdi key={i} dir="ltr" className="en">{nd.parts.map((p, k) => <Piece key={k} part={p} />)}</bdi>
  : <React.Fragment key={i}>{nd.parts.map((p, k) => <ArPiece key={k} part={p} />)}</React.Fragment>);

/* the small yellow chip "🔗 مرتبط بسؤال «…»": one element per clause. When the earlier question exists it is a button:
   open it, highlight the matching part for 20 s, and offer a way back (App.jsx openLinked). */
function LinkChip({ seg }) {
  const L = useLinks();
  const ref = React.useRef(null);
  const q = L ? findLinked(L.questions, seg, L.selfId) : null;
  const clean = String(seg).replace(/^\s*🔗\s*/u, "").replace(/==/g, "").trim();
  const nodes = layout(cleanMath(fixText(clean)));
  const act = (e) => {
    e.preventDefault(); e.stopPropagation();
    if (!q || !L) return;
    const el = ref.current;
    const block = el && (el.closest(".li, .num, .tip, .trans, .quote") || el.closest("p, h4"));
    const mine = el ? el.textContent : "";
    const around = block ? (block.textContent || "").replace(mine, " ") : "";
    L.open(q, `${around} ${titleOf(seg)}`.replace(/\s+/g, " ").trim());
  };
  return (
    <mark ref={ref} className="link-chip" data-live={q ? "1" : undefined}
      {...(q ? { role: "button", tabIndex: 0, title: `افتح السؤال المرتبط: ${q.title}`, onClick: act, onKeyDown: (e) => { if (e.key === "Enter" || e.key === " ") act(e); } } : {})}>
      <span className="link-chip-ico" aria-hidden="true"><Icon name="link" size={11} stroke={2.4} /></span>
      <Nodes nodes={nodes} />
    </mark>
  );
}

export function Inline({ text }) {
  let src = cleanMath(fixText(text || ""));
  if ((src.match(/==/g) || []).length % 2) src = src.replace(/==(?![\s\S]*==)/, "");   // an unmatched marker is noise
  if (!src.includes("==")) return <Nodes nodes={layout(src)} />;
  return (
    <>
      {src.split("==").map((seg, i) => {
        if (!seg) return null;
        return i % 2 ? <LinkChip key={i} seg={seg} /> : <Nodes key={i} nodes={layout(seg)} />;
      })}
    </>
  );
}

/* a short mixed Arabic/English text (a topic summary, a weak-point name) with the same English isolation and punctuation handling as the lessons */
export function Mixed({ text, as: Tag = "span", className }) {
  const t = fixText(text || "");
  return <Tag dir={dirFor(t)} className={className ? `mixed ${className}` : "mixed"}><Inline text={t} /></Tag>;
}

/* ───────── rich text (explanation + tricks) ───────── */

const dirOf = dirFor;

/* a bullet written as  Term — meaning — meaning  is shown as a short title line + one line per part (easier to scan, no long mixed Arabic/English line) */
function splitLi(s) {
  const segs = String(s || "").split(/\s[—–]\s/).map((x) => x.trim()).filter(Boolean);
  if (segs.length < 2 || segs[0].length > 80) return null;
  return { head: segs[0], rest: segs.slice(1) };
}

/* v3.78 · one line → one <p> per language when it holds a whole English sentence and a whole Arabic sentence (see splitMixed) */
function Lines({ s, cls, attrs }) {
  const parts = splitMixed(s);
  if (parts.length < 2) return <p {...attrs} className={cls} dir={dirOf(s)}><Inline text={s} /></p>;
  return <div {...attrs} className={cls ? `${cls} ml` : "ml"} dir={dirOf(s)}>{parts.map((x, i) => <p key={i} className="ml-l" dir={dirOf(x)}><Inline text={x} /></p>)}</div>;
}

/* ───────── v3.92 · visual blocks of «التفصيص»: a comparison table and a concept map (lib/visual.js decides WHETHER; this draws them, CSS animates them: 0 tokens) ───────── */

/* the table: a tap on a column header spotlights that column (the others dim); a tap again clears it; rows arrive one after the other */
function VisTable({ b, attrs }) {
  const [hl, setHl] = useState(-1);
  const wide = b.head.length > 3;
  return (
    <figure {...attrs} className="vz vz-table" data-wide={wide || undefined} aria-label="جدول مقارنة">
      <div className="vz-scroll">
        <table>
          <thead>
            <tr>
              {b.head.map((h, j) => (
                <th key={j} scope="col" dir={dirOf(h)} data-first={j === 0 || undefined} data-hl={hl === j || undefined}
                  onClick={j ? () => setHl(hl === j ? -1 : j) : undefined} tabIndex={j ? 0 : undefined}
                  onKeyDown={j ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setHl(hl === j ? -1 : j); } } : undefined}>
                  <Inline text={h} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {b.rows.map((r, i) => (
              <tr key={i} style={{ "--i": i }}>
                {r.map((c, j) => j === 0
                  ? <th key={j} scope="row" dir={dirOf(c)}><Inline text={c} /></th>
                  : <td key={j} dir={dirOf(c)} data-dim={(hl >= 0 && hl !== j) || undefined} data-hl={hl === j || undefined}><Inline text={c} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

/* the map: the topic in the middle of the top, its branches below (a vertical tree reads well on a phone); a tap on a branch folds / unfolds its leaves */
function VisMap({ b, attrs }) {
  const [shut, setShut] = useState(() => new Set());
  const flip = (i) => setShut((p) => { const n = new Set(p); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  return (
    <figure {...attrs} className="vz vz-map" aria-label="خريطة ذهنية">
      <div className="vz-root" dir={dirOf(b.root)}><Inline text={b.root} /></div>
      <ul className="vz-branches">
        {b.branches.map((br, i) => {
          const open = !shut.has(i);
          return (
            <li key={i} className="vz-branch" style={{ "--i": i }} data-c={i % 6} data-open={open}>
              <button type="button" className="vz-bh" aria-expanded={br.leaves.length ? open : undefined} dir={dirOf(br.label)}
                onClick={br.leaves.length ? () => flip(i) : undefined} data-leaf={!br.leaves.length || undefined}>
                <i aria-hidden="true" /><span><Inline text={br.label} /></span>{br.leaves.length > 0 && <small aria-hidden="true">{br.leaves.length}</small>}
              </button>
              {open && br.leaves.length > 0 && (
                <ul className="vz-leaves">
                  {br.leaves.map((l, j) => <li key={j} style={{ "--j": j }} data-d={(br.depth || [])[j] || undefined} dir={dirOf(l)}><Inline text={l} /></li>)}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </figure>
  );
}

/* `attrs` land on the block's own root element: the DOM stays one flat list under .rt (highlight.js and the CSS rely on that) */
function Block({ b, attrs, study, test, open, onFold }) {
  if (study && (b.t === "p" || b.t === "li" || b.t === "num") && !b.v) {
    const c = chainOf(b.s);
    if (c) return <VisFlow attrs={attrs} Inline={Inline} plain title={b.t === "num" ? `${b.n}. ${c.label}`.trim() : c.label} steps={c.nodes.map((text) => ({ text, q: false, kids: [] }))} />;
  }
  switch (b.t) {
    case "table":
      return <VisTable b={b} attrs={attrs} />;
    case "map":
      return <VisMap b={b} attrs={attrs} />;
    case "flow":
      return <VisFlow attrs={attrs} Inline={Inline} title={b.title} steps={b.steps} />;
    case "timeline":
      return <VisTimeline attrs={attrs} Inline={Inline} title={b.title} events={b.events} />;
    case "chart":
      return <VisChart attrs={attrs} Inline={Inline} title={b.title} bars={b.bars} />;
    case "h":
      return onFold
        ? <h4 {...attrs}><i /><button type="button" className="sx-h" aria-expanded={open} onClick={onFold}><span><Inline text={b.s} /></span><Icon name="chevron" size={16} /></button></h4>
        : <h4 {...attrs}><i /><span><Inline text={b.s} /></span></h4>;
    case "li": {
      if (test) {
        const q = questionOnly(b.s);
        return <div {...attrs} className="li sx-ask" dir={dirOf(q)}><button type="button" onClick={test}><Inline text={q} /><small dir="rtl">دوس تشوف الحكم والسبب</small></button></div>;
      }
      const sp = splitLi(b.s);
      if (!sp) {
        const parts = splitMixed(b.s);
        if (parts.length < 2) return <div {...attrs} className="li" dir={dirOf(b.s)} data-v={b.v || undefined}><em /><p><Inline text={b.s} /></p></div>;
        return (
          <div {...attrs} className="li" dir={dirOf(b.s)} data-v={b.v || undefined}><em />
            <div className="li-body">{parts.map((x, i) => <p key={i} className={i ? "li-sub" : "li-head"} dir={dirOf(x)}><Inline text={x} /></p>)}</div>
          </div>
        );
      }
      /* "Term — meaning — Arabic gloss" → the term on its own line, every part after it on its own calmer line */
      return (
        <div {...attrs} className="li" dir={dirOf(b.s)} data-v={b.v || undefined}><em />
          <div className="li-body">
            <p className="li-head" dir={dirOf(sp.head)}><Inline text={sp.head} /></p>
            {sp.rest.flatMap((r) => splitMixed(r)).map((r, i) => <p key={i} className="li-sub" dir={dirOf(r)}><Inline text={r} /></p>)}
          </div>
        </div>
      );
    }
    case "num":
      return <div {...attrs} className="num" dir={dirOf(b.s)}><b>{b.n}</b>{splitMixed(b.s).length < 2 ? <p><Inline text={b.s} /></p> : <div className="ml">{splitMixed(b.s).map((x, i) => <p key={i} className="ml-l" dir={dirOf(x)}><Inline text={x} /></p>)}</div>}</div>;
    case "quote":
      return <div className="quote" role="note" data-kind="blockquote"><span><Inline text={noRawQuote(b.s)} /></span><SpeakBtn text={noRawQuote(b.s)} label="اسمع الجملة" /></div>;      /* v3.84.8: a quote is a visual block; its «>» marker is never printed */
    case "tip":
      return <Lines s={b.s} cls="tip" attrs={attrs} />;
    case "trans":
      return <p {...attrs} className="trans"><Inline text={b.s} /></p>;
    default:
      return <Lines s={b.s} attrs={attrs} />;
  }
}
/* the callbacks are bound to the block's index, so their presence (not identity) is what changes a block */
function Placed(p) {                                   // Block has no hooks: calling it directly is safe; the quote gets its attributes from outside
  const el = Block(p);
  return p.b.t === "quote" && p.attrs ? React.cloneElement(el, p.attrs) : el;
}
const BlockMemo = memo(Placed, (a, b) => a.b.t === b.b.t && a.b.s === b.b.s && a.b.v === b.b.v && a.b.n === b.b.n && a.study === b.study && !a.test === !b.test && a.open === b.open && !a.onFold === !b.onFold
  && a.attrs?.id === b.attrs?.id && a.attrs?.["data-folded"] === b.attrs?.["data-folded"] && a.attrs?.["data-sec"] === b.attrs?.["data-sec"]);

/* v3.99 · `study` = the detailed explanation: jump chips, foldable sections, drawn sequences, «اختبر نفسك». Without it the output is what it always was. */
export const RichText = memo(function RichText({ text, study = false, live = false }) {
  const blocks = useMemo(() => parseBlocks(text), [text]);
  const dir = hasArabic(text) ? "rtl" : "ltr";
  const map = useMemo(() => outline(blocks), [blocks]);
  const uid = React.useId();
  const [shut, setShut] = useState(() => new Set());       // heading indexes folded by the student
  const [quiz, setQuiz] = useState(false);
  const [seen, setSeen] = useState(() => new Set());       // options revealed in the self test
  const nav = study && !live && map.heads.length >= 2;
  const testable = nav && canSelfTest(blocks, map);
  const testing = quiz && testable;
  const kinds = useMemo(() => new Map(map.heads.map((h) => [h.i, h.kind])), [map]);

  const toggle = (i) => setShut((p) => { const n = new Set(p); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  const startTest = () => {
    if (testing) { setQuiz(false); setShut(new Set()); return; }
    setSeen(new Set()); setQuiz(true);
    setShut(new Set(map.heads.filter((h) => !["ask", "decode", "options"].includes(h.kind)).map((h) => h.i)));     // everything that gives the answer away is folded
  };
  const jump = (i) => {
    setShut((p) => { const n = new Set(p); n.delete(i); return n; });
    document.getElementById(`${uid}-${i}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const allShut = map.heads.length > 0 && map.heads.every((h) => shut.has(h.i));

  const list = (
    <div dir={dir} className={study ? "rt sx" : "rt"}>
      {blocks.map((b, i) => {
        const o = map.owner[i], head = b.t === "h";
        const kind = study ? kinds.get(o) || "" : "";
        const folded = nav && !head && o >= 0 && shut.has(o);
        const hideQuote = testing && kind === "options" && (b.t === "quote" || b.t === "trans" || b.t === "p");
        const asking = testing && kind === "options" && b.t === "li" && b.v && !seen.has(i);
        const attrs = study ? { id: head ? `${uid}-${i}` : undefined, "data-folded": folded || hideQuote || undefined, "data-sec": kind || undefined } : undefined;
        return <BlockMemo key={i} b={b} study={study} attrs={attrs}
          open={head ? !shut.has(i) : undefined} onFold={nav && head ? () => toggle(i) : undefined}
          test={asking ? () => setSeen((p) => new Set(p).add(i)) : undefined} />;
      })}
    </div>
  );
  if (!nav) return list;
  return (
    <div className="sx-wrap">
      <nav className="sx-bar" dir="rtl" aria-label="أقسام الشرح">
        <div className="sx-chips">
          {map.heads.map((h) => <button key={h.i} type="button" dir={dirOf(h.title)} onClick={() => jump(h.i)}>{fixText(h.title).replace(/\*\*/g, "")}</button>)}
        </div>
        <div className="sx-acts">
          <button type="button" onClick={() => { setQuiz(false); setShut(allShut ? new Set() : new Set(map.heads.map((h) => h.i))); }}>{allShut ? "افتح الكل" : "مراجعة بالعناوين"}</button>
          {testable && <button type="button" aria-pressed={testing} onClick={startTest}>{testing ? "إنهاء الاختبار" : "اختبر نفسك"}</button>}
        </div>
      </nav>
      {list}
    </div>
  );
});

/* ───────── the question itself (always LTR English) ───────── */

export const QuestionView = memo(function QuestionView({ text }) {
  const lines = useMemo(() => fixText(text || "").split("\n").map((l) => l.trim()).filter(Boolean), [text]);
  return (
    <div dir="ltr" className="qv">
      {lines.map((l, i) => {
        const m = i > 0 ? l.match(/^\(?([A-H])[).]\s*(.+)$/) : null;
        if (m) return <div key={i} className="opt"><b>{m[1]}</b><p>{m[2]}</p></div>;
        return <p key={i} className="stem" style={i === 0 ? { fontWeight: 600 } : undefined}>{l}</p>;
      })}
    </div>
  );
});

/* ───────── vocabulary ───────── */

/* classify a word: ⭐ very important · ✓ important (both are saved in the dictionary) · ✕ not important (never saved, card is dimmed) */
export function ClassifyBar({ term, line, src, level }) {
  const { map } = useVocab();
  const lv = level !== undefined ? level : (map[vocabKey(term)] || {}).level || 0;
  const btn = (l, icon, label, tip) => (
    <button type="button" className="cls" data-l={l} data-on={lv === l} aria-pressed={lv === l} title={tip}
      onClick={() => setLevel(term, line, l, src)}>
      <Icon name={icon} size={14} stroke={2.4} fill={icon === "star" && lv === l ? "currentColor" : "none"} /> <span>{label}</span>
    </button>
  );
  return (
    <div className="cls-bar" role="group" aria-label="تصنيف الكلمة">
      {btn(2, "star", "مهمة جدا", "مهمة جدا: تتحفظ في القاموس (نافذة المهمة جدا)")}
      {btn(1, "check", "مهمة", "مهمة: تتحفظ في القاموس (نافذة المهمة)")}
      {btn(-1, "x", "مش مهمة", "مش مهمة: ما تتحفظش في القاموس")}
    </div>
  );
}

/* two-tap delete: first tap asks, second tap deletes (the word also leaves the dictionary) */
function DelBtn({ onDelete }) {
  const [ask, setAsk] = useState(false);
  useEffect(() => { if (!ask) return undefined; const t = setTimeout(() => setAsk(false), 3000); return () => clearTimeout(t); }, [ask]);
  return (
    <button type="button" className="word-del" data-ask={ask} aria-label={ask ? "تأكيد حذف الكلمة" : "حذف الكلمة"} title="حذف الكلمة"
      onClick={() => { if (ask) onDelete(); else setAsk(true); }}>
      <Icon name="trash" size={15} /> {ask && <span>تأكيد الحذف؟</span>}
    </button>
  );
}

export const WordCard = memo(function WordCard({ line, ahead, src, noClassify, onDelete }) {
  const { term, meaning, note } = parseWord(line);
  const { map } = useVocab();
  const lv = (map[vocabKey(term)] || {}).level || 0;
  const dir = hasArabic(meaning + note) ? "rtl" : "ltr";
  return (
    <div dir={dir} className="word" data-lv={lv}>
      <div className="word-top">
        <bdi dir="ltr" className="word-term">{cleanMath(term)}</bdi>
        <SpeakBtn text={cleanMath(term)} ahead={ahead} />
        {onDelete && <DelBtn onDelete={onDelete} />}
      </div>
      {meaning && <p className="word-mean"><Inline text={meaning} /></p>}
      {note && <p className="word-note"><Inline text={note} /></p>}
      {!noClassify && <ClassifyBar term={cleanMath(term)} line={line} src={src} level={lv} />}
    </div>
  );
});

const termOf = (l) => cleanMath(parseWord(l).term);

export function WordList({ text, showCount = true, warm = false, src, onRemove }) {
  const lines = useMemo(() => wordLines(text), [text]);
  const { map } = useVocab();
  const [f, setF] = useState("all");   // all | new | 2 | 1 | -1
  const lvOf = (l) => (map[vocabKey(parseWord(l).term)] || {}).level || 0;
  const counts = { 2: 0, 1: 0, "-1": 0, new: 0 };
  lines.forEach((l) => { const v = lvOf(l); if (v) counts[v] += 1; else counts.new += 1; });
  const shown = lines.filter((l) => f === "all" || (f === "new" ? !lvOf(l) : lvOf(l) === +f));
  /* the shown words are loaded quietly in the background (free Google US voice, 2 at a time, remembered on the device), so a tap on a speaker is instant: see warm() in lib/speech.js */
  const warmKey = shown.map((l) => parseWord(l).term).join("\u0001");
  useEffect(() => {
    const id = setTimeout(() => warm(warmKey.split("\u0001")), 400);
    return () => clearTimeout(id);
  }, [warmKey]);
  return (
    <div>
      {showCount && lines.length > 0 && (
        <div className="words-filter" role="tablist" aria-label="فلتر الكلمات">
          {[["all", `الكل ${lines.length}`], ["new", `لسه ${counts.new}`], ["2", `⭐ ${counts[2]}`], ["1", `✓ ${counts[1]}`], ["-1", `✕ ${counts["-1"]}`]].map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={f === k} data-on={f === k} onClick={() => setF(k)}>{label}</button>
          ))}
        </div>
      )}
      <div className="words">
        {shown.map((l, i) => <WordCard key={l} line={l} src={src} onDelete={onRemove ? () => { removeWord(parseWord(l).term); onRemove(l); } : undefined} ahead={shown.slice(i + 1, i + 2).map(termOf).join("\n")} />)}
      </div>
      {showCount && lines.length > 0 && shown.length === 0 && <p className="words-count">مفيش كلمات في الفلتر ده.</p>}
    </div>
  );
}
