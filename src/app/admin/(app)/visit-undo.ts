/**
 * «Вернуть» after a visit of the salon's journal was changed: what the visit
 * was before, and the toast's button that puts it back (the same action as
 * the change, with «anyway»: the visit stood there a moment ago).
 */
import type { CalMay, CalVisit } from "@/lib/admin/calendar";
import type { Locale } from "@/lib/i18n";
import { updateVisit } from "./actions";
import { refusal } from "./edit-visit";
import { EDIT_WORDS } from "./edit-words";
import type { ToastAct } from "./frame";
import { MIN } from "./visit-kit";

/** The visit as it was before a change, only what the change touched. */
export type VisitBack = { staffId?: string; start?: number; serviceIds?: string[]; durationMin?: number; staffNote?: string };

/** What «Вернуть» sends for a visit of the salon's journal. */
export const backOf = (v: CalVisit, may: CalMay, o: { place?: boolean; services?: boolean; length?: boolean; note?: boolean }): VisitBack => ({
  ...(o.place ? { staffId: v.staffId, start: v.start } : {}),
  ...(o.services ? { serviceIds: v.services.map((s) => s.serviceId) } : {}),
  // the length follows by itself where the login may not set it; where it may, it is as it was to the minute
  ...(may.length && (o.length || o.services || o.place) ? { durationMin: Math.round((v.end - v.start) / MIN) } : {}),
  ...(o.note ? { staffNote: v.staffNote } : {}),
});

/** The toast's «Вернуть»: the visit goes back, and the toast says so, or why not. `after`: a list to read again. */
export function undoAct(lang: Locale, id: string, back: VisitBack, say: (text: string, bad?: boolean) => void, after?: () => void): ToastAct {
  const w = EDIT_WORDS[lang];
  return {
    label: w.undo,
    run: () =>
      void updateVisit(id, { ...back, force: true }).then(
        (r) => {
          if (r.ok) say(w.undone);
          else say(refusal(w, r).problem ?? w.error, true);
          after?.();
        },
        () => say(w.error, true),
      ),
  };
}
