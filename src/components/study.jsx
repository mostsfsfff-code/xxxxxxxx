/* v3.99 · the interactive pieces of the study view: a playable sequence (chain / flow chart), a timeline, bars. Text nodes only; CSS animates transform / opacity. */
import React, { useEffect, useState } from "react";
import { dirFor } from "../lib/emphasis.js";

/* walk through a sequence: ▶ lights one stage after another; a tap on a stage jumps to it; «الكل» clears. With reduced motion every tap advances by hand. */
function useWalk(n) {
  const [at, setAt] = useState(-1);
  const [run, setRun] = useState(false);
  const still = () => typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  useEffect(() => {
    if (!run) return undefined;
    if (at >= n - 1) { const t = setTimeout(() => setRun(false), 1200); return () => clearTimeout(t); }
    const t = setTimeout(() => setAt((a) => a + 1), 1400);
    return () => clearTimeout(t);
  }, [run, at, n]);
  const play = () => {
    if (run) { setRun(false); return; }
    if (still()) { setAt((a) => (a + 1 >= n ? -1 : a + 1)); return; }
    setAt((a) => (a < 0 || a >= n - 1 ? 0 : a)); setRun(true);
  };
  return { at, run, play, pick: (i) => { setRun(false); setAt((a) => (a === i ? -1 : i)); }, clear: () => { setRun(false); setAt(-1); } };
}
const Controls = ({ w, n }) => (
  <div className="vz-ctl" dir="rtl">
    <button type="button" onClick={w.play} aria-pressed={w.run}>{w.run ? "⏸ إيقاف" : "▶ تتبّع التسلسل"}</button>
    {w.at >= 0 && <><span aria-live="polite">{w.at + 1} / {n}</span><button type="button" onClick={w.clear}>الكل</button></>}
  </div>
);
const stage = (w, i) => ({ "data-on": w.at === i || undefined, "data-later": (w.at >= 0 && i > w.at) || undefined, role: "button", tabIndex: 0, onClick: () => w.pick(i), onKeyDown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); w.pick(i); } } });

/* steps: [{ text, q, kids }] · a decision fans out into its outcomes and is NOT joined to whatever follows (that would claim every branch leads there) */
export function VisFlow({ title, steps, Inline, attrs, plain }) {
  const w = useWalk(steps.length);
  return (
    <figure {...attrs} data-row={(steps.length <= 5 && steps.every((s) => !s.q && !s.kids.length)) || undefined} className="vz vz-flow" aria-label={plain ? "تسلسل" : "مخطط انسيابي"}>
      {title && <figcaption dir={dirFor(title)}><Inline text={title} /></figcaption>}
      <ol>
        {steps.map((s, i) => (
          <li key={i} style={{ "--i": i }} data-q={s.q || undefined} data-end={s.q || i === steps.length - 1 || undefined}>
            <div className="vz-node" dir={dirFor(s.text)} {...stage(w, i)}><Inline text={s.text} /></div>
            {s.kids.length > 0 && (
              <ul className={s.q ? "vz-fork" : "vz-det"}>
                {s.kids.map((k, j) => <li key={j} dir={dirFor(k)}><Inline text={k} /></li>)}
              </ul>
            )}
          </li>
        ))}
      </ol>
      {steps.length > 2 && <Controls w={w} n={steps.length} />}
    </figure>
  );
}

export function VisTimeline({ title, events, Inline, attrs }) {
  const w = useWalk(events.length);
  return (
    <figure {...attrs} data-row={events.length <= 5 || undefined} className="vz vz-time" aria-label="خط زمني">
      <figcaption dir={dirFor(title)}><Inline text={title} /></figcaption>
      <ol>
        {events.map((e, i) => (
          <li key={i} style={{ "--i": i }} dir={dirFor(`${e.what} ${e.when}`)} {...stage(w, i)}>
            <b dir={dirFor(e.when)}><Inline text={e.when} /></b>
            <span dir={dirFor(e.what)}><Inline text={e.what} /></span>
          </li>
        ))}
      </ol>
      <Controls w={w} n={events.length} />
    </figure>
  );
}

/* bars start at zero; the value is printed exactly as written, the bar only shows proportion */
export function VisChart({ title, bars, Inline, attrs }) {
  const [hl, setHl] = useState(-1);
  const max = Math.max(...bars.map((b) => b.n)) || 1;
  return (
    <figure {...attrs} className="vz vz-chart" aria-label="رسم بياني">
      <figcaption dir={dirFor(title)}><Inline text={title} /></figcaption>
      <ul>
        {bars.map((b, i) => (
          <li key={i} style={{ "--i": i }} data-dim={(hl >= 0 && hl !== i) || undefined}>
            <button type="button" onClick={() => setHl(hl === i ? -1 : i)} aria-pressed={hl === i}>
              <span dir={dirFor(b.label)}><Inline text={b.label} /></span><b dir="ltr">{b.value}</b>
              <i aria-hidden="true"><em style={{ transform: `scaleX(${b.n / max})` }} /></i>
            </button>
          </li>
        ))}
      </ul>
    </figure>
  );
}
