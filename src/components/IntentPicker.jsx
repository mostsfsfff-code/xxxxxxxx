import React from "react";
import { INTENTS, INTENT_IDS } from "../lib/intent.js";

/* v3.86 · what the app thinks the material needs, with the alternatives next to it. The suggestion is a default, never a lock: one tap changes it. */
export default function IntentPicker({ intent, onPick }) {
  if (!intent || !INTENTS[intent.id]) return null;
  const cur = INTENTS[intent.id];
  const lead = intent.by === "user" ? "اخترت" : "الذكاء الاصطناعي شايف إن المحتوى ده محتاج";
  return (
    <div className="intent card" role="group" aria-label="نوع المعالجة" style={{ padding: "10px 12px" }}>
      <p className="doc-hint" style={{ margin: "0 0 8px" }}>
        <b>{cur.icon} {lead}: {cur.label}</b>
        {" — "}{intent.reason || cur.hint}
      </p>
      <div className="chips">
        {INTENT_IDS.map((id) => (
          <button key={id} type="button" className="chip" aria-pressed={id === intent.id} data-on={id === intent.id} onClick={() => onPick(id)}>
            {INTENTS[id].icon} {INTENTS[id].label}
          </button>
        ))}
      </div>
    </div>
  );
}
