"use client";

/**
 * «new» after a client's name (Dim, round 23, 18.12.2026; the board «The
 * journal: «new» on a first visit»): on a visit's tile in the journal
 * (calendar.tsx) and in the visit's window, from 900px and on a phone
 * (visit-window.tsx, visit-sheet.tsx), when the visit is his first one here
 * (src/lib/admin/calendar.ts, FIRST_VISIT_SQL). The word is English in all
 * three languages, as in the admin we follow; its label («Первый визит») is
 * what a screen reader and the tooltip say.
 */
import { useA } from "../lang";
import "./new-tag.css";

export function NewTag() {
  const A = useA();
  return (
    <span className="jr-new" role="img" aria-label={A.cal.newTagLabel} title={A.cal.newTagLabel}>
      {A.cal.newTag}
    </span>
  );
}
