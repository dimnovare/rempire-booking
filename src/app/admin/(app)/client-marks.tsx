"use client";

/**
 * A client's marks on a visit and on his card (Renat, 23.12.2026;
 * src/lib/client-marks.ts), drawn once for the admin and the barber app,
 * each handing in its own words (`marks` in its copy):
 *
 *   BlackTag      after his name on a visit's tile: the sign alone, or with
 *                 «В чёрном списке» where there is room;
 *   BlackBand     on top of a visit: the reason, who added him and when; a
 *                 light strip, the sign alone in red (Dim, 23.12.2026: a
 *                 dark one was too prominent);
 *   BlacklistCard on his card: the band with «Убрать из списка», or «Добавить
 *                 в чёрный список», which opens the reason's field;
 *   CountChips    «Не пришёл: 1», «Отменял: 2», «Переносил: 1», «Поздно: 1»;
 *                 a zero is not drawn.
 */
import { useId, useState } from "react";
import type { Blacklisted, ClientCounts } from "@/lib/client-marks";
import type { MarkWords } from "@/lib/client-marks-text";
import { fmt } from "./visit-kit";
import "./client-marks.css";

/** The reason: at most this many characters (REASON_MAX of src/lib/blacklist.ts, which is the server's). */
const REASON_MAX = 300;

function Ban({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M5.7 5.7l12.6 12.6" />
    </svg>
  );
}

export function BlackTag({ w, wide = false }: { w: MarkWords; wide?: boolean }) {
  return (
    <span className={`cm-tag${wide ? " is-wide" : ""}`} role="img" aria-label={w.listed} title={w.listed}>
      <Ban size={12} />
      {wide && <span>{w.listed}</span>}
    </span>
  );
}

type When = { w: MarkWords; intl: string; tz: string };

export function BlackBand({ w, intl, tz, b, action, children }: When & { b: Blacklisted; action?: React.ReactNode; children?: React.ReactNode }) {
  const year = (ms: number) => fmt("en-GB", tz, { year: "numeric" }).format(ms);
  const date = fmt(intl, tz, { day: "numeric", month: "short", ...(year(b.at) !== year(Date.now()) ? { year: "numeric" } : {}) }).format(b.at);
  return (
    <div className="cm-band">
      <Ban size={16} />
      <div className="cm-band-txt">
        <b>{w.listed}</b>
        {b.reason && <p>{b.reason}</p>}
        <small>{w.by(b.by, date)}</small>
        {children}
      </div>
      {action}
    </div>
  );
}

export function BlacklistCard({
  w,
  intl,
  tz,
  listed,
  mayAdd,
  onSet,
  error,
}: When & {
  /** `mine`: this login may take him off */
  listed: (Blacklisted & { mine: boolean }) | null;
  mayAdd: boolean;
  /** the reason, or null to take him off; true once written */
  onSet: (reason: string | null) => Promise<boolean>;
  /** what is said when it was not */
  error: string;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState(false);
  const field = useId();
  const set = async (reason: string | null) => {
    setBusy(true);
    setBad(false);
    const ok = await onSet(reason).catch(() => false);
    setBusy(false);
    setBad(!ok);
    if (!ok) return;
    setOpen(false);
    setText("");
  };
  const problem = bad && (
    <p className="cm-err" role="alert">
      {error}
    </p>
  );

  if (listed)
    return (
      <BlackBand
        w={w}
        intl={intl}
        tz={tz}
        b={listed}
        action={
          listed.mine &&
          !open && (
            <button type="button" className="cm-link" aria-label={w.remove} onClick={() => setOpen(true)}>
              {w.removeShort}
            </button>
          )
        }
      >
        {listed.mine && open && (
          <div className="cm-off" role="group" aria-label={w.removeSure}>
            <span>{w.removeSure}</span>
            <div className="cm-btns">
              <button type="button" className="cm-btn" disabled={busy} onClick={() => void set(null)}>
                {w.removeYes}
              </button>
              <button type="button" className="cm-btn is-dark" disabled={busy} onClick={() => setOpen(false)}>
                {w.keep}
              </button>
            </div>
          </div>
        )}
        {problem}
      </BlackBand>
    );
  if (!mayAdd) return null;
  if (!open)
    return (
      <button type="button" className="cm-open" onClick={() => setOpen(true)}>
        <Ban size={18} />
        {w.add}
      </button>
    );
  return (
    <form
      className="cm-box"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim() && !busy) void set(text);
      }}
    >
      <b className="cm-box-t">
        <Ban size={20} />
        {w.add}
      </b>
      <p>{w.lead}</p>
      <label htmlFor={field}>{w.reason}</label>
      <input id={field} type="text" maxLength={REASON_MAX} value={text} placeholder={w.hint} autoComplete="off" autoFocus onChange={(e) => setText(e.target.value)} />
      {problem}
      <div className="cm-btns">
        <button type="submit" className="cm-btn is-dark" disabled={busy || !text.trim()}>
          {w.go}
        </button>
        <button type="button" className="cm-btn" disabled={busy} onClick={() => setOpen(false)}>
          {w.no}
        </button>
      </div>
    </form>
  );
}

/** What else he did, for the visit's page: «Отменял: 2», «Переносил: 1», «Поздно: 1»; how often he did not come stands apart there. */
export const countWords = (w: MarkWords, c: ClientCounts | null): string[] =>
  c
    ? (
        [
          [c.cancelled, w.cancelled],
          [c.moved, w.moved],
          [c.late, w.late],
        ] as const
      )
        .filter(([n]) => n > 0)
        .map(([n, say]) => say(n))
    : [];

export function CountChips({ w, c }: { w: MarkWords; c: ClientCounts | null }) {
  const chips: [string, boolean][] = c
    ? ([
        [c.noShows, w.noShow, true],
        [c.cancelled, w.cancelled, false],
        [c.moved, w.moved, false],
        [c.late, w.late, true],
      ] as const)
        .filter(([n]) => n > 0)
        .map(([n, say, red]) => [say(n), red])
    : [];
  if (!chips.length) return null;
  return (
    <ul className="cm-counts" aria-label={w.counts}>
      {chips.map(([text, red]) => (
        <li key={text} className={red ? "is-red" : undefined}>
          {text}
        </li>
      ))}
    </ul>
  );
}
