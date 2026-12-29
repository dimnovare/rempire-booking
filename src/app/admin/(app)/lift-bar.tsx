"use client";

/**
 * «Отмена» and «Сохранить» while a visit is lifted (use-lift.ts), where the
 * week was: a phone's journal and the barber's day.
 */
import type { EditWords } from "./edit-words";

export function LiftBar({ w, said, bad, saving, onCancel, onSave }: { w: EditWords; /** where it stands now, for a screen reader: «Андрей: перенос на 13:15» */ said: string; bad: boolean; saving: boolean; onCancel: () => void; onSave: () => void }) {
  return (
    <div className="cal-keep">
      <p className={bad ? "cal-keep-no" : "cal-keep-said"} role="status">
        {bad ? w.overlap : said}
      </p>
      <button type="button" className="is-no" disabled={saving} onClick={onCancel}>
        {w.cancel}
      </button>
      <button type="button" className="is-yes" disabled={bad || saving} aria-busy={saving || undefined} onClick={onSave}>
        {w.save}
      </button>
    </div>
  );
}
