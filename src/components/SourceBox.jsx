import React, { useState, useRef } from "react";
import Icon from "./Icon.jsx";

const fmtSize = (n) => (!n ? "" : n >= 1048576 ? `${Math.round((n / 1048576) * 10) / 10} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/* The one place where the student gives the app a question (or study material):
   any number of files (pictures, PDF, Word, PowerPoint, Excel, EPUB, text …) AND/OR text typed / pasted right here. */
/* v3.86 · the transcript itself, before anything is explained: read it, copy it, fix a word the speech recognition got wrong (the analysis then uses YOUR text) */
function TranscriptView({ item, onEdit }) {
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState("");
  const [copied, setCopied] = useState(false);
  const [asHeard, setAsHeard] = useState(false);
  const checks = item.checks || {}, review = item.review || [];
  const copy = async () => { try { await navigator.clipboard.writeText(item.text || ""); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch (e) { /* the text can still be selected by hand */ } };
  const words = (item.text || "").trim().split(/\s+/).filter(Boolean).length;
  return (
    <div className="tview">
      <button type="button" className="btn btn-ghost btn-sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="bookOpen" size={16} /> {open ? "اخفي التفريغ" : "اقرأ التفريغ"} <small>({words} كلمة)</small>
      </button>
      {open && (
        <div className="tview-body">
          {edit ? (
            <textarea dir="auto" className="input area" rows={12} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="تعديل التفريغ" style={{ overflow: "auto" }} />
          ) : (
            <div dir="auto" className="tview-text" tabIndex={0} aria-label="نص التفريغ" style={{ maxHeight: 320, overflow: "auto", whiteSpace: "pre-wrap", lineHeight: 1.8, padding: "8px 10px", border: "1px solid rgba(127,127,127,.3)", borderRadius: 8 }}>{asHeard && item.heard ? item.heard : item.text}</div>
          )}
          <div className="preview-actions" style={{ marginTop: 6 }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={copy}>{copied ? "اتنسخ ✓" : "انسخ التفريغ"}</button>
            {item.heard && !edit && <button type="button" className="btn btn-ghost btn-sm" aria-pressed={asHeard} onClick={() => setAsHeard((v) => !v)}>{asHeard ? "النص بعد توحيد المصطلحات" : "النص قبل التوحيد"}</button>}
            {onEdit && !edit && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setDraft(item.text || ""); setEdit(true); }}>عدّل التفريغ</button>}
            {edit && <button type="button" className="btn btn-teal btn-sm" disabled={!draft.trim()} onClick={() => { onEdit(item.id, draft); setEdit(false); }}>احفظ التعديل</button>}
            {edit && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEdit(false)}>إلغاء</button>}
          </div>
          {item.truncated && <p className="doc-hint">التفريغ طويل واتقطع عند أول 150 ألف حرف.</p>}
          {(checks.failedParts || []).map((t) => <p className="doc-hint" key={`lost-${t.from}`}>تنبيه: الجزء من الدقيقة {Math.floor(t.from / 60)} لـ {Math.ceil(t.to / 60)} ما اتفرّغش (Google ما ردتش). امسح التسجيل وارفعه تاني، هيكمّل الأجزاء الناقصة بس.</p>)}
          {item.incomplete && !checks.failedParts && <p className="doc-hint">تنبيه: التفريغ ناقص، جزء من التسجيل وقف قبل آخره. امسحه وارفع التسجيل تاني.</p>}
          {checks.endCut && <p className="doc-hint">التفريغ بينتهي في نص جملة («{checks.endCut}»). اسمع آخر التسجيل؛ ما كمّلناش أي كلام من عندنا.</p>}
          {checks.tail && <p className="doc-hint" dir="auto">سماع تاني لآخر التسجيل: {checks.tail}</p>}
          {checks.noFinish > 0 && <p className="doc-hint">فيه {checks.noFinish} رد وصل من غير علامة نهاية، فممكن يكون ناقص.</p>}
          {checks.englishMissed > 0 && <p className="doc-hint">فيه {checks.englishMissed} جزء ما اتسمعش تاني للإنجليزي (الحصة أو بطء من Google أو خطأ)، فسبناه زي أول سمع. امسح التسجيل وارفعه تاني بعد شوية.</p>}
          {checks.offTopic && checks.offTopic.n > 0 && <p className="doc-hint">اتشال {checks.offTopic.n} جملة مش من الشرح (ضبط الفصل أو كلام مع طالب أو مواعيد وامتحانات). لو عايزها ارجع لـ«النص قبل التوحيد».</p>}
          {checks.loneArticles > 0 && <p className="doc-hint">فيه {checks.loneArticles} مكان فيه «ال» من غير كلمة بعدها، غالبًا كلمة إنجليزي وقعت. اسمعها.</p>}
          {item.report && <details className="doc-hint"><summary>تقرير التفريغ (ابعته لو فيه بطء أو غلط)</summary><pre dir="ltr" style={{ whiteSpace: "pre-wrap", userSelect: "all" }}>{item.report}</pre></details>}
          {checks.englishAdded && <p className="doc-hint" dir="auto">كلام إنجليزي كان ساقط واتضاف من السمع التاني، راجعه: {checks.englishAdded.join(" · ")}</p>}
          {(checks.thin || []).map((t) => <p className="doc-hint" key={t.piece}>الجزء من الدقيقة {Math.floor(t.from / 60)} لـ {Math.ceil(t.to / 60)} مكتوب فيه كلام قليل جداً. راجعه.</p>)}
          {review.length > 0 && (
            <details className="doc-hint">
              <summary>{review.length} موضع محتاج تتأكد منه بالسماع</summary>
              <ul>
                {review.map((r, i) => <li key={i} dir="auto">{r.from}{r.count > 1 ? ` (×${r.count})` : ""}{r.second ? ` · سماع تاني (حوالي الثانية ${r.at}): ${r.second}` : ""}</li>)}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

export default function SourceBox({ kind, items, imageUrl, busy = "", busyPct = 0, note = "", onCancelBusy, onFiles, onText, onRemove, onClear, onEditItem }) {
  const lesson = kind === "lesson";
  const fileRef = useRef(null);
  const [over, setOver] = useState(false);
  const [text, setText] = useState("");

  const pick = (e) => { onFiles(e.target.files); e.target.value = ""; };
  const addText = () => { if (text.trim()) { onText(text); setText(""); } };
  const hasMulti = items.length > 1 || items.some((i) => i.t !== "image");
  const truncated = items.some((i) => i.truncated);

  return (
    <div className="src"
      onDragOver={(e) => { if (e.dataTransfer?.types?.includes("Files")) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); }}
      onDrop={(e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); setOver(false); onFiles(e.dataTransfer.files); } }}>
      <input ref={fileRef} type="file" multiple hidden onChange={pick} />
      {busy && (
        <div className="src-busy-box">
          <p className="doc-hint src-busy" role="status" aria-live="polite">⏳ {busy}</p>
          {busyPct > 0 && <div className="src-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(99, busyPct)} style={{ height: 6, borderRadius: 3, background: "rgba(127,127,127,.25)", overflow: "hidden" }}><div style={{ width: `${Math.min(99, busyPct)}%`, height: "100%", background: "currentColor", opacity: 0.7, transition: "width .3s" }} /></div>}
          {onCancelBusy && <button type="button" className="btn btn-ghost" onClick={onCancelBusy} style={{ marginTop: 6 }}>إلغاء</button>}
        </div>
      )}

      {note && note !== busy && <p className="doc-hint src-note" role="status" aria-live="polite">✓ {note}</p>}

      {items.length === 0 ? (
        <button type="button" data-over={over} className="drop" onClick={() => fileRef.current?.click()}>
          <span className="drop-ico"><Icon name={lesson ? "bookOpen" : "imagePlus"} size={28} /></span>
          <b>{lesson ? "ارفع المادة: كتب، صور، ملفات…" : "ارفع السؤال: صورة أو أي ملف"}</b>
          <span className="hint">اضغط عشان تختار (ممكن أكتر من ملف)، أو اسحبهم هنا، أو الصق بـ Ctrl+V</span>
          <span className="src-types">صور · PDF · Word · PowerPoint · Excel · EPUB · نص · صوت (MP3 · M4A · WAV…)</span>
        </button>
      ) : (
        <div className="card preview" data-over={over}>
          <img src={imageUrl} alt="المصدر" />
          <ul className="src-list">
            {items.map((it) => (
              <li key={it.id}>
                <span className="src-tag" data-t={it.t} data-l={it.label}>{it.label || it.t}</span>
                <span className="src-name" dir="auto">{it.name}</span>
                <small><bdi dir="ltr">{fmtSize(it.size)}</bdi></small>
                <button type="button" className="iconbtn" aria-label={`شيل ${it.name}`} onClick={() => onRemove(it.id)}><Icon name="x" size={14} /></button>
                {it.t === "text" && (it.audio || it.video) && <TranscriptView item={it} onEdit={onEditItem} />}
              </li>
            ))}
          </ul>
          <div className="preview-actions">
            <button type="button" onClick={() => fileRef.current?.click()} className="btn btn-ghost btn-sm"><Icon name="plus" size={16} /> أضف ملفات</button>
            <button type="button" onClick={onClear} className="btn btn-danger btn-sm"><Icon name="x" size={16} /> شيل الكل</button>
          </div>
          {items.some((i) => i.audio) && <p className="doc-hint">🎧 الصوت اتحوّل لنص مرة واحدة، والتحليل والشات شغالين على النص (توكنز أقل بكتير). التطبيق بيفرّغ الكلام بس، مش الأصوات زي نبض القلب أو الموسيقى.</p>}
          {truncated && <p className="doc-hint">فيه ملف طويل اتقطع عند أول 150 ألف حرف. ارفع الجزء اللي عايز تذاكره بس لو محتاج.</p>}
          {!lesson && hasMulti && <p className="doc-hint">الملفات فيها أكتر من سؤال؟ افتح «عنوان وتعليمات إضافية» واكتب رقم السؤال أو الصفحة.</p>}
        </div>
      )}

      {/* v3.40: the single most effective accuracy measure that costs nothing: a given answer / explanation to lean on instead of the model's memory */}
      <p className="src-trust">
        <Icon name="lightbulb" size={16} />
        <span>
          <b>للدقة:</b>{" "}
          {lesson ? "ارفع مرجعاً للشرح." : "ارفع إجابة السؤال أو شرحه من مرجعك."}
          {" "}ولو مش معاك، لا تقلق، لكن قد تقل الدقة قليلاً في النقاط الصعبة.
        </span>
      </p>

      <div className="src-text">
        <label htmlFor="src-ta" className="label">{lesson ? "أو اكتب / الصق نص الشرح هنا" : "أو اكتب / الصق نص السؤال هنا"}</label>
        <textarea id="src-ta" dir="auto" rows={3} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addText(); } }}
          className="input area" style={{ overflow: "auto" }}
          placeholder={lesson ? "الصق هنا فقرة من كتاب أو ملاحظاتك… أو رابط فيديو يوتيوب" : "الصق السؤال بالاختيارات، أو اكتبه بنفسك…"} />
        <button type="button" className="btn btn-ghost btn-sm src-add" disabled={!text.trim()} onClick={addText}><Icon name="plus" size={16} /> أضف النص</button>
      </div>
    </div>
  );
}
