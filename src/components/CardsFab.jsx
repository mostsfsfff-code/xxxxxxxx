import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import Icon from "./Icon.jsx";
import FontSizer from "./FontSizer.jsx";
import { useTextScale, scaleStyle } from "../lib/textscale.js";
import { generateCards, deckKey, loadDeck, saveDeck, deleteDeck, newDeck, grade, buildQueue, deckStats, cardFaces } from "../lib/flashcards.js";

/* v3.93 · the round button in the lower corner of a lecture: «حوّل المحاضرة لفلاش كاردز».
   First tap: ONE cheap request turns the lecture text into atomic, lecture-grounded cards (lib/flashcards.js) → the study window opens.
   Next taps: the saved deck opens at once (no request). The badge counts what is due today. */
export default function CardsFab({ text, title, apiKey, onNeedKey }) {
  const key = useMemo(() => deckKey(text), [text]);
  const [deck, setDeck] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(false);
  const ctrl = useRef(null);

  useEffect(() => { let on = true; setDeck(null); loadDeck(key).then((d) => { if (on) setDeck(d); }); return () => { on = false; }; }, [key]);
  useEffect(() => () => { if (ctrl.current) ctrl.current.abort(); }, []);

  const make = useCallback(async () => {
    if (!apiKey) { if (onNeedKey) onNeedKey(); return; }
    setErr(""); setBusy(true);
    const c = new AbortController(); ctrl.current = c;
    try {
      const r = await generateCards(text, { apiKey, signal: c.signal });
      const d = newDeck(r.cards, { title: title || "" });
      await saveDeck(key, d); setDeck(d); setOpen(true);
    } catch (e) {
      if (!(e && e.name === "AbortError")) setErr((e && e.message) || "مقدرتش أطلّع الكروت دلوقتي. جرّب تاني.");
    } finally { setBusy(false); ctrl.current = null; }
  }, [apiKey, text, title, key, onNeedKey]);

  const tap = () => {
    if (busy) { if (ctrl.current) ctrl.current.abort(); return; }          // a second tap while working cancels
    if (deck) { setOpen(true); return; }
    make();
  };
  const regenerate = async () => { await deleteDeck(key); setDeck(null); setOpen(false); make(); };
  const onChange = useCallback((d) => { setDeck(d); saveDeck(key, d); }, [key]);
  const due = deck ? buildQueue(deck).length : 0;

  return (
    <>
      {err && (
        <div className="fc-toast" role="alert">
          <span>{err}</span>
          <button type="button" className="iconbtn" onClick={() => setErr("")} aria-label="إغلاق"><Icon name="x" size={16} /></button>
        </div>
      )}
      {!open && (
        <button type="button" className="fc-fab" data-busy={busy || undefined} onClick={tap}
          aria-label={busy ? "بيجهّز الكروت… اضغط للإلغاء" : deck ? "افتح فلاش كاردز المحاضرة" : "حوّل المحاضرة لفلاش كاردز"} title={busy ? "بيجهّز الكروت…" : "فلاش كاردز"}>
          {busy ? <i className="fc-spin" aria-hidden="true" /> : <Icon name="layers" size={26} />}
          {!busy && due > 0 && <b className="fc-badge" aria-hidden="true">{due > 99 ? "99+" : due}</b>}
        </button>
      )}
      {open && deck && <CardsStudy deck={deck} onChange={onChange} onClose={() => setOpen(false)} onRegenerate={regenerate} />}
    </>
  );
}

const when = (ms) => { const m = Math.max(1, Math.round((ms - Date.now()) / 60000)); return m < 60 ? `${m} دقيقة` : m < 1440 ? `${Math.round(m / 60)} ساعة` : `${Math.round(m / 1440)} يوم`; };

function CardsStudy({ deck, onChange, onClose, onRegenerate }) {
  const [ts] = useTextScale("cards:study");
  const [queue, setQueue] = useState(() => buildQueue(deck));
  const [pos, setPos] = useState(0);
  const [flip, setFlip] = useState(false);
  const [tally, setTally] = useState({ ok: 0, again: 0 });
  const [sure, setSure] = useState(false);
  const byId = useMemo(() => new Map(deck.cards.map((c) => [c.id, c])), [deck]);
  const cur = pos < queue.length ? byId.get(queue[pos]) : null;
  const faces = cur ? cardFaces(cur) : null;

  const answer = useCallback((ok) => {
    if (!cur) return;
    const next = grade(cur, ok);
    onChange({ ...deck, cards: deck.cards.map((c) => (c.id === cur.id ? next : c)) });
    setTally((t) => ({ ok: t.ok + (ok ? 1 : 0), again: t.again + (ok ? 0 : 1) }));
    if (!ok) setQueue((q) => [...q, cur.id]);                              // a missed card comes back before the session ends
    setFlip(false); setPos((p) => p + 1);
  }, [cur, deck, onChange]);

  useEffect(() => {
    const k = (e) => {
      if (e.key === "Escape") { onClose(); return; }
      if (!cur || (e.target && /^(BUTTON|INPUT|TEXTAREA)$/.test(e.target.tagName) && e.key !== "1" && e.key !== "2")) return;
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); setFlip((f) => !f); }
      else if (flip && e.key === "1") answer(false);
      else if (flip && e.key === "2") answer(true);
    };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [cur, flip, answer, onClose]);

  const st = deckStats(deck);
  const more = buildQueue(deck).length;
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="card modal fc-modal ts-box" style={scaleStyle(ts)} role="dialog" aria-modal="true" aria-label="فلاش كاردز المحاضرة" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>فلاش كاردز</h2>
          <FontSizer id="cards:study" label="حجم خط الكروت" />
          <button type="button" className="iconbtn" data-sure={sure || undefined} onClick={() => (sure ? onRegenerate() : setSure(true))} onBlur={() => setSure(false)}
            aria-label={sure ? "اضغط تاني لإعادة توليد الكروت (التقدّم هيتمسح)" : "إعادة توليد الكروت"} title={sure ? "اضغط تاني: التقدّم هيتمسح" : "إعادة توليد الكروت"}><Icon name="refresh" size={18} /></button>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="إغلاق"><Icon name="x" size={18} /></button>
        </div>
        {cur ? (
          <>
            <div className="fc-bar" role="progressbar" aria-valuemin={0} aria-valuemax={queue.length} aria-valuenow={pos}><i style={{ transform: `scaleX(${queue.length ? pos / queue.length : 0})` }} /></div>
            <small className="fc-count">{pos + 1} / {queue.length}{cur.reps ? "" : " · جديد"}</small>
            <div className="fc-stage" onClick={() => setFlip((f) => !f)} role="button" tabIndex={0} aria-label={flip ? "الإجابة ظاهرة" : "اضغط لإظهار الإجابة"}>
              <div className="fc-card" data-flip={flip || undefined}>
                <div className="fc-face fc-front" dir="auto" aria-hidden={flip}>
                  {cur.k === "qa" && <small className="fc-tag">سؤال</small>}
                  <p>{faces.front.map((p, i) => (p.hide != null ? <span key={i} className="fc-blank">[ … ]</span> : <span key={i}>{p.t}</span>))}</p>
                  {faces.hint && <small className="fc-hint">تلميح: {faces.hint}</small>}
                </div>
                <div className="fc-face fc-back" dir="auto" aria-hidden={!flip}>
                  {cur.k === "qa" && <small className="fc-tag">{cur.q}</small>}
                  <p>{cur.k === "qa" ? <b className="fc-hit">{faces.back[0].t}</b> : faces.back.map((p, i) => (p.hide != null ? <mark key={i} className="fc-hit">{p.hide}</mark> : <span key={i}>{p.t}</span>))}</p>
                </div>
              </div>
            </div>
            {flip ? (
              <div className="review-btns">
                <button type="button" className="btn btn-ghost" onClick={() => answer(false)}>لسه ✗</button>
                <button type="button" className="btn btn-teal" onClick={() => answer(true)}>عرفتها ✓</button>
              </div>
            ) : (
              <button type="button" className="btn btn-teal btn-go fc-show" onClick={() => setFlip(true)}>اعرض الإجابة</button>
            )}
          </>
        ) : (
          <div className="fc-done">
            <p className="review-done">{queue.length ? `خلصت الجلسة ✅ عرفت ${tally.ok} وراجعت ${tally.again} مرة.` : "مفيش كروت مستحقة دلوقتي 🎉"}</p>
            <small className="fc-count">{st.total} كارت · متقنة {st.mastered}{st.nextDue ? ` · الجاي بعد ${when(st.nextDue)}` : ""}</small>
            <div className="review-btns">
              <button type="button" className="btn btn-ghost" onClick={onClose}>إغلاق</button>
              {more > 0 && <button type="button" className="btn btn-teal" onClick={() => { setQueue(buildQueue(deck)); setPos(0); setTally({ ok: 0, again: 0 }); }}>كمّل ({more})</button>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
