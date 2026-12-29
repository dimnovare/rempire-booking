"use client";

/**
 * «Сохранено: Андрей до 17:15 · Вернуть»: the toast after a visit was
 * changed, in the salon's journal and the barber's day. A toast without a
 * button is the plain one both had before.
 */
import { INTL, type Locale } from "@/lib/i18n";
import { TickIcon } from "../icons";
import { EDIT_WORDS } from "./edit-words";
import { cap, dayOf, fmt, timeOf } from "./visit-kit";

/** How long a toast stays: long enough to press its button when it has one. */
export const SAID_MS = 3200;
export const UNDO_MS = 8000;

export function SayToast({ text, bad, act, onAct }: { text: string; bad?: boolean; act?: string; onAct?: () => void }) {
  return (
    <p className={`adm-toast${bad ? " is-bad" : ""}${act ? " has-act" : ""}`} role="status">
      {act ? (
        <>
          <TickIcon size={18} />
          <span>{text}</span>
          <button type="button" className="adm-toast-act" onClick={onAct}>
            {act}
          </button>
        </>
      ) : (
        text
      )}
    </p>
  );
}

type Span = { start: number; end: number };
/**
 * What was written, in a line: the new time after a move, with the day when it is another one and the barber (`to`)
 * when he is; else until when the visit is now.
 */
export function savedText(lang: Locale, tz: string, name: string, before: Span, now: Span, to?: string): string {
  const w = EDIT_WORDS[lang];
  if (to) return w.moved(`${dayOf(tz, now.start) === dayOf(tz, before.start) ? "" : `${cap(fmt(INTL[lang], tz, { weekday: "short", day: "numeric", month: "long" }).format(now.start))}, `}${timeOf(tz, now.start)}, ${to}`);
  if (now.start === before.start) return w.saved(name, timeOf(tz, now.end));
  if (dayOf(tz, now.start) === dayOf(tz, before.start)) return w.moved(timeOf(tz, now.start));
  return w.moved(`${cap(fmt(INTL[lang], tz, { weekday: "short", day: "numeric", month: "long" }).format(now.start))}, ${timeOf(tz, now.start)}`);
}
