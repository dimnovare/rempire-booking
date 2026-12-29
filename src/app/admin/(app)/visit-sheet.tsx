"use client";

/**
 * A visit on a phone and a tablet: ONE page for Renat's phone journal
 * (visit-window.tsx, VisitPanel below 900px) and for the barber's day on any
 * screen (src/app/b/(app)/visit-sheet.tsx), in the order of the phone app we
 * follow (Dim, 29.12.2026: calmer, as in Altegio; the design board «Visit
 * page, calmer», B1). On a phone it fills the screen; from 600px it is a
 * window in the middle.
 *
 *   head      dark: ✕ and the day, a calendar («Перенести») and a bin
 *             («Отменить запись») while they may be used; the time, large,
 *             and where the visit came from; the four statuses, written at a
 *             tap. A visit marked «done» before is «Пришёл»;
 *   client    «В чёрном списке» with the reason, when he is on it; his name
 *             (in the admin «new» after it on his first visit), his number,
 *             call, WhatsApp, and «…»: his card, «Записать снова»;
 *   counts    his visits, how often he did not come, cancelled or moved
 *             (client-marks.tsx): a tap opens his card;
 *   notes     «Заметка о клиенте» and the client's comment;
 *   visit     the barber, the services (a tap on one: its price, or out of
 *             the visit; edit-visit.tsx), «+ Добавить услугу», which opens
 *             the barber's own services, and «Заметка к этой записи»;
 *   foot      «Итого», and «Изменить»: the time, the length, the barber and
 *             the services together (edit-visit.tsx; Renat, 28.12.2026).
 *
 * No payment here: Renat wants it only for the barbers who ask for it
 * (16.12.2026), and a greyed «Наличные» and «Карта» read as something broken
 * (Dim, 27.12.2026).
 *
 * On a phone it is pulled down by its head to close it (use-pull.ts).
 *
 * It reads and writes nothing itself: each side hands it the visit as it
 * has it, its own words and handlers, and a handler left out is a control
 * not drawn (a chip without one cannot be pressed). What the login may do
 * is the side's to decide; the server asks the same rights again.
 */
import Link from "next/link";
import { phoneText } from "@/lib/phone";
import { useEffect, useState, type ReactNode } from "react";
import { eur, minsText } from "../copy.shared";
import { Ava, XIcon } from "../icons";
import { usePageLock } from "./page-lock";
import { Find, FootSum, found, Go, OfferRow, SheetFrame, svg } from "./sheet-frame";
import { usePull } from "./use-pull";
import { cap, CHIPS, fmt, MIN, timeOf, type Chip } from "./visit-kit";
import "./visit-sheet.css";

/** A service of the visit, or one the barber does: its name in the login's language. */
export type SheetLine = { id: string; name: string; minutes: number; cents: number };
/** What a change of the services came to: done, the «anyway» question, or a problem to say. */
export type SheetAnswer = { ok: true } | { ok: false; warn: string } | { ok: false; problem: string };

/** The sheet's words: the same shape in the admin's copy and the barber app's (`vs`). */
export type SheetWords = {
  phone: string;
  call: string;
  noPhone: string;
  /** under the number of a visit booked online with no SMS code (051): «номер не подтверждён» */
  phoneUnconfirmed: string;
  card: string;
  /** «…» beside his number */
  more: string;
  visits: (n: number) => string;
  noShows: (n: number) => string;
  clientNote: string;
  clientNoteHint: string;
  comment: string;
  staffNote: string;
  addNote: string;
  editNote: string;
  noteSaved: string;
  save: string;
  cancel: string;
  status: string;
  chips: Record<Chip, string>;
  cancelled: string;
  services: string;
  add: string;
  lineOf: (name: string) => string;
  special: string;
  total: string;
  move: string;
  edit: string;
  cancelVisit: string;
  cancelSure: string;
  cancelYes: string;
  keep: string;
  again: string;
  close: string;
  addTitle: string;
  addLead: (staff: string) => string;
  find: string;
  inVisit: string;
  addGo: string;
  noneFound: string;
  added: string;
  anyway: string;
  error: string;
  h: string;
  min: string;
};

export type VisitSheetViewProps = {
  w: SheetWords;
  /** for the day's words: «ru-RU» */
  intl: string;
  tz: string;
  clientName: string;
  /** right after the name: the admin's «new» on his first visit (new-tag.tsx); none in the barber's day */
  nameTag?: ReactNode;
  start: number;
  end: number;
  /** the visit's barber; `own`: it is the login's own column (the barber's day) */
  staff: { name: string; photoUrl: string | null } | null;
  own?: boolean;
  phone: string | null;
  /** the number is whole and the login may call it: a «tel:» link */
  callable: boolean;
  /** booked online for a number that got no SMS code, as none could be sent (051): a small label under it */
  phoneUnconfirmed?: boolean;
  /** «Без телефона» when there is none (only for a login that sees the client's data) */
  showNoPhone?: boolean;
  /** «Карточка клиента»: a page to go to, or a sheet to open; `visits`: his count, null when it is not for this login. Neither `href` nor
   *  `open`: not known yet */
  card?: { href?: string; open?: () => void; visits?: number | null } | null;
  /** on top of the sheet: the blacklist's band (client-marks.tsx) */
  band?: ReactNode;
  /** how often he did not come, and in words what else he did (client-marks.tsx, `countWords`); null: the login may not see it */
  marks?: { noShows: number; rest: string[] } | null;
  clientNote: string;
  saveClientNote?: (text: string) => Promise<boolean>;
  comment: string;
  staffNote: string;
  saveStaffNote?: (text: string) => Promise<boolean>;
  /** a cancelled visit («Записи» opens one): only shown */
  gone: boolean;
  /** under «Запись отменена»: who cancelled it and when («Отменил: Слава (администратор) · 12.12 14:03»); the side's own words */
  goneNote?: string;
  chip: Chip;
  /** a chip pressed: true once written */
  onChip?: (c: Chip) => Promise<boolean>;
  lines: SheetLine[];
  extraCents: number;
  totalCents: number;
  /** the services «+» adds from (the visit's barber's); null: the login may not change the services */
  offers: SheetLine[] | null;
  onServices?: (ids: string[], force: boolean) => Promise<SheetAnswer>;
  onMove?: () => void;
  /** «Изменить»: the window of the time, the length and the services (edit-visit.tsx); none: the login may change none of them */
  onEdit?: () => void;
  /** a tap on a service: that window at its services, for a price or to take one out; none: neither may be changed */
  onLines?: () => void;
  /** «Отменить запись» asked here, «Да, отменить» runs this (the admin) … */
  onCancelYes?: () => Promise<void>;
  /** … or a sheet of its own opens (the barber's, with a reason) */
  onCancelOpen?: () => void;
  onAgain?: () => void;
  /** where the visit came from: «Онлайн» */
  source: string;
  /** the small line at the end: the reminder */
  meta?: string;
  /** another window lies over it (its change, its cancel): it is only seen */
  under?: boolean;
  onClose: () => void;
  /** a toast: the side's own */
  say: (text: string, bad?: boolean) => void;
};

/**
 * The client's number and the round «Позвонить» beside it, on his card in
 * the barber app (client-sheet.tsx).
 */
export function PhoneRow({ w, phone, callable, unconfirmed }: { w: Pick<SheetWords, "phone" | "call" | "noPhone" | "phoneUnconfirmed">; phone: string | null; callable: boolean; unconfirmed?: boolean }) {
  return (
    <div className="vs-phone">
      <span className="txt">
        <small>{w.phone}</small>
        <b className={phone && phoneText(phone).length > 14 ? "is-long" : undefined}>{phone ? phoneText(phone) : w.noPhone}</b>
        {phone && unconfirmed && <span className="vs-unconf">{w.phoneUnconfirmed}</span>}
      </span>
      {phone && callable && (
        <a className="vs-call" href={`tel:${phone}`}>
          <svg {...svg(18, 2)}>
            <path d="M5 4h3.5l1.8 4.5-2.3 1.4a11 11 0 0 0 6.1 6.1l1.4-2.3L20 15.5V19a2 2 0 0 1-2 2C10.3 21 3 13.7 3 6a2 2 0 0 1 2-2z" />
          </svg>
          {w.call}
        </a>
      )}
      {/* as in Altegio's visit (Dim, 29.12.2026); the computer's window has had it (visit-window.tsx) */}
      {phone && callable && (
        <a className="vs-call is-wa" href={`https://wa.me/${phone.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp" title="WhatsApp">
          <svg {...svg(19, 2)}>
            <path d="M4 20l1.5-4A8 8 0 1112 20a8 8 0 01-4-1z" />
          </svg>
        </a>
      )}
    </div>
  );
}

const TEL = "M6.2 4h3l1.5 4-2 1.5a11 11 0 0 0 5.8 5.8l1.5-2 4 1.5v3a1.7 1.7 0 0 1-1.8 1.7A15.5 15.5 0 0 1 4.5 5.8 1.7 1.7 0 0 1 6.2 4z";

export function VisitSheetView(p: VisitSheetViewProps) {
  const { w, tz } = p;
  const mins = (n: number) => minsText(n, w.h, w.min);
  /** what lies over the page: the services to add, «…», the cancel question */
  const [over, setOver] = useState<"add" | "more" | "sure" | null>(null);
  const [busy, setBusy] = useState(false);
  // the chip as it is now: written here at once, and taken anew when the visit comes again
  const [cur, setCur] = useState(p.chip);
  const [seen, setSeen] = useState(p.chip);
  if (seen !== p.chip) {
    setSeen(p.chip);
    setCur(p.chip);
  }

  // Escape closes the window on top; the page under them stays put
  const { onClose } = p;
  const under = !!p.under || over !== null;
  const { box, pull } = usePull<HTMLDivElement>(onClose);
  usePageLock();
  useEffect(() => {
    if (under) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [under, onClose]);

  const chip = async (c: Chip) => {
    if (!p.onChip || c === cur || busy) return;
    setBusy(true);
    try {
      if (await p.onChip(c)) {
        setCur(c);
        p.say(w.chips[c]);
      } else p.say(w.error, true);
    } catch {
      p.say(w.error, true);
    } finally {
      setBusy(false);
    }
  };

  const add = async (ids: string[], force: boolean): Promise<SheetAnswer> => {
    if (!p.onServices) return { ok: false, problem: w.error };
    try {
      const r = await p.onServices([...p.lines.map((l) => l.id), ...ids], force);
      if (r.ok) {
        setOver(null);
        p.say(w.added);
      } else if ("problem" in r) p.say(r.problem, true);
      return r;
    } catch {
      p.say(w.error, true);
      return { ok: false, problem: w.error };
    }
  };

  const cancelYes = async () => {
    if (!p.onCancelYes) return;
    setBusy(true);
    try {
      await p.onCancelYes();
    } finally {
      setBusy(false);
    }
  };

  const length = Math.round((p.end - p.start) / MIN);
  const day = cap(fmt(p.intl, tz, { weekday: "short", day: "numeric", month: "long" }).format(p.start));
  const canChange = !p.gone && p.offers !== null && !!p.onServices;
  const canCancel = !p.gone && (!!p.onCancelYes || !!p.onCancelOpen);
  const canMove = !p.gone && !!p.onMove;
  const canLines = !p.gone && !!p.onLines;
  const callable = !!p.phone && p.callable;
  // all at once: until his visits are counted, the row stands empty
  const asking = !!p.card && p.card.visits === undefined;
  const counts = asking ? [] : [...(p.card?.visits != null ? [w.visits(p.card.visits)] : []), ...(p.marks ? [w.noShows(p.marks.noShows)] : [])];

  return (
    <>
      <div className="vs-wrap" inert={under} aria-hidden={under || undefined} onClick={p.onClose}>
        <div ref={box} className="vs-sheet vs-visit" role="dialog" aria-label={p.clientName} onClick={(e) => e.stopPropagation()}>
          <header className="vs-top" {...pull}>
            <div className="vs-grab" aria-hidden="true" />
            <div className="vs-top-row">
              <button type="button" className="vs-i" aria-label={w.close} onClick={p.onClose}>
                <XIcon size={24} />
              </button>
              <span className="vs-day">{day}</span>
              {canMove && (
                <button type="button" className="vs-i" aria-label={w.move} title={w.move} onClick={p.onMove}>
                  <svg {...svg(23)}>
                    <path d="M4 6h16v14H4zM4 10h16M8 3v5M16 3v5" />
                  </svg>
                </button>
              )}
              {canCancel && (
                <button type="button" className="vs-i" aria-label={w.cancelVisit} title={w.cancelVisit} onClick={() => (p.onCancelYes ? setOver("sure") : p.onCancelOpen?.())}>
                  <svg {...svg(23)}>
                    <path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13M10.5 11v5.5M13.5 11v5.5" />
                  </svg>
                </button>
              )}
            </div>
            <div className="vs-when">
              <b className="vs-time">
                {timeOf(tz, p.start)}–{timeOf(tz, p.end)}
              </b>
              <span className="vs-source">{p.source}</span>
            </div>
            {p.gone ? (
              <p className="vs-gone">
                {w.cancelled}
                {p.goneNote && <small className="vs-gone-by">{p.goneNote}</small>}
              </p>
            ) : (
              <div className="vs-chips" role="group" aria-label={w.status}>
                {CHIPS.map((c) => (
                  <button key={c} type="button" aria-pressed={cur === c} disabled={!p.onChip || busy} onClick={() => void chip(c)}>
                    {w.chips[c]}
                  </button>
                ))}
              </div>
            )}
          </header>

          <div className="vs-body">
            {p.band}
            <div className="vs-client">
              <span className="txt">
                <span className="vs-name">
                  <h2>{p.clientName}</h2>
                  {p.nameTag}
                </span>
                {(p.phone || p.showNoPhone) && <span className="vs-number">{p.phone ? phoneText(p.phone) : w.noPhone}</span>}
                {p.phone && p.phoneUnconfirmed && <span className="vs-unconf">{w.phoneUnconfirmed}</span>}
              </span>
              {callable && (
                <a className="vs-tile" href={`tel:${p.phone}`} aria-label={w.call} title={w.call}>
                  <svg {...svg(22)}>
                    <path d={TEL} />
                  </svg>
                </a>
              )}
              {/* as in Altegio's visit (Dim, 29.12.2026) */}
              {callable && (
                <a className="vs-tile" href={`https://wa.me/${p.phone!.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp" title="WhatsApp">
                  <svg {...svg(22)}>
                    <path d="M4 20l1.3-3.9A8 8 0 1 1 8.2 19L4 20zM9 9.2c.2 2.9 2.9 5.6 5.8 5.8l.9-1.5-1.8-1-.9.9c-1-.4-1.9-1.3-2.3-2.3l.9-.9-1-1.8L9 9.2z" />
                  </svg>
                </a>
              )}
              {(p.card || p.onAgain) && (
                <button type="button" className="vs-tile" aria-label={w.more} title={w.more} aria-haspopup="dialog" onClick={() => setOver("more")}>
                  <svg {...svg(22)} fill="currentColor" stroke="none">
                    <circle cx="5.5" cy="12" r="1.7" />
                    <circle cx="12" cy="12" r="1.7" />
                    <circle cx="18.5" cy="12" r="1.7" />
                  </svg>
                </button>
              )}
            </div>
            {(p.card || counts.length > 0) && (
              <ToCard card={p.card ?? null} className="vs-counts" label={counts.length ? w.card : undefined}>
                {/* no counts for this login: the row says what it opens */}
                {!counts.length && p.card?.visits === null && <span className="vs-count">{w.card}</span>}
                {counts.map((t) => (
                  <Count key={t} text={t} />
                ))}
                {(asking ? [] : (p.marks?.rest ?? [])).map((t) => (
                  <span key={t} className="vs-count">
                    {t}
                  </span>
                ))}
              </ToCard>
            )}
            {(p.saveClientNote || p.clientNote || p.comment) && (
              <div className="vs-notes">
                <Note w={w} kind="client" label={w.clientNote} hint={w.clientNoteHint} text={p.clientNote} save={p.saveClientNote} say={p.say} />
                {p.comment && (
                  <div className="vs-note is-comment">
                    <span className="txt">
                      <small>{w.comment}</small>
                      <p>{p.comment}</p>
                    </span>
                  </div>
                )}
              </div>
            )}

            <hr className="vs-cut" />
            {p.staff && (
              <div className="vs-staff">
                <Ava src={p.staff.photoUrl} name={p.staff.name} />
                <b>{p.staff.name}</b>
              </div>
            )}
            <div className="vs-lines" role="group" aria-label={w.services}>
              {p.lines.map((l) => {
                const body = (
                  <>
                    <span className="txt">
                      <b>{l.name}</b>
                      <small>{mins(l.minutes)}</small>
                    </span>
                    <span className="sum">{eur(l.cents)}</span>
                  </>
                );
                return canLines ? (
                  <button key={l.id} type="button" className="vs-line" aria-label={`${w.lineOf(l.name)}, ${mins(l.minutes)}, ${eur(l.cents)}`} onClick={p.onLines}>
                    {body}
                    <Go />
                  </button>
                ) : (
                  <div key={l.id} className="vs-line">
                    {body}
                  </div>
                );
              })}
              {p.extraCents > 0 && (
                <div className={`vs-line is-sp${canLines ? " has-go" : ""}`}>
                  <span className="txt">
                    <b>{w.special}</b>
                  </span>
                  <span className="sum">+{eur(p.extraCents)}</span>
                </div>
              )}
              {canChange && (
                <button type="button" className="vs-add" onClick={() => setOver("add")}>
                  <svg {...svg(20, 2)}>
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                  {w.add}
                </button>
              )}
            </div>
            <Note w={w} kind="visit" label={w.staffNote} text={p.staffNote} save={p.saveStaffNote} say={p.say} />
            {p.meta && <p className="vs-meta">{p.meta}</p>}
          </div>

          <footer className="vs-foot">
            <FootSum label={`${w.total} · ${mins(length)}`} sum={eur(p.totalCents)} />
            {p.onEdit && !p.gone && (
              <button type="button" className="vs-btn vs-edit" onClick={p.onEdit}>
                {w.edit}
              </button>
            )}
          </footer>
        </div>
      </div>

      {over === "more" && (
        <SheetFrame bare title={w.more} close={w.close} onClose={() => setOver(null)}>
          {p.card && (
            <ToCard card={p.card} className="vs-act" onGo={() => setOver(null)}>
              <span className="vs-lead">
                <svg {...svg(20)}>
                  <path d="M3 5h18v14H3zM7 10h4M7 14h3M14 9h4M14 13h4" />
                </svg>
              </span>
              <b>{w.card}</b>
              {p.card.visits != null && <small>{w.visits(p.card.visits)}</small>}
            </ToCard>
          )}
          {p.onAgain && (
            <button type="button" className="vs-act" onClick={p.onAgain}>
              <span className="vs-lead">
                <svg {...svg(20)}>
                  <path d="M4 12a8 8 0 1 0 2.6-5.9M4 4v4.5h4.5" />
                </svg>
              </span>
              <b>{w.again}</b>
              <Go />
            </button>
          )}
        </SheetFrame>
      )}

      {over === "sure" && (
        <SheetFrame
          bare
          title={w.cancelSure}
          close={w.close}
          onClose={() => setOver(null)}
          foot={
            <>
              <button type="button" className="vs-btn is-plain" disabled={busy} onClick={() => setOver(null)}>
                {w.keep}
              </button>
              <button type="button" className="vs-btn is-red" disabled={busy} onClick={() => void cancelYes()}>
                {w.cancelYes}
              </button>
            </>
          }
        >
          <p className="vs-sure">
            <b>{w.cancelSure}</b>
            <small>
              {p.clientName}, {fmt(p.intl, tz, { weekday: "short", day: "numeric", month: "long" }).format(p.start)}, {timeOf(tz, p.start)}
            </small>
          </p>
        </SheetFrame>
      )}

      {over === "add" && p.offers && (
        <AddSheet w={w} mins={mins} offers={p.offers} have={p.lines.map((l) => l.id)} staffName={p.own ? "" : (p.staff?.name ?? "")} totalCents={p.totalCents} minutes={length} onClose={() => setOver(null)} onAdd={add} />
      )}
    </>
  );
}

/** «8 визитов»: the number stands out, the word is quiet. */
function Count({ text }: { text: string }) {
  const [n, ...word] = text.split(" ");
  return (
    <span className="vs-count">
      <b>{n}</b> {word.join(" ")}
    </span>
  );
}

/** A row that opens the client's card: a page of the admin, or a sheet of the barber app; without a card it is only read. */
function ToCard({ card, className, label, onGo, children }: { card: VisitSheetViewProps["card"]; className: string; label?: string; onGo?: () => void; children: ReactNode }) {
  if (!card?.href && !card?.open) return <div className={className}>{children}</div>;
  const body = (
    <>
      {label && <span className="vs-sr">{label}: </span>}
      {children}
      <Go />
    </>
  );
  return card.href ? (
    <Link className={`${className} vs-card`} href={card.href} prefetch={false}>
      {body}
    </Link>
  ) : (
    <button
      type="button"
      className={`${className} vs-card`}
      onClick={() => {
        onGo?.();
        card.open?.();
      }}
    >
      {body}
    </button>
  );
}

/** A note: shown, and with `save` changed in place. Nothing at all when there is none and it cannot be written. */
function Note({ w, kind, label, hint, text, save, say }: { w: SheetWords; kind: "client" | "visit"; label: string; hint?: string; text: string; save?: (t: string) => Promise<boolean>; say: (t: string, bad?: boolean) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const [busy, setBusy] = useState(false);
  if (!save && !text) return null;
  const write = () => {
    setDraft(text);
    setEditing(true);
  };
  const store = async () => {
    if (!save) return;
    setBusy(true);
    try {
      if (await save(draft)) {
        setEditing(false);
        say(w.noteSaved);
      } else say(w.error, true);
    } catch {
      say(w.error, true);
    } finally {
      setBusy(false);
    }
  };
  if (editing)
    return (
      <div className={`vs-note is-${kind} is-open`}>
        <small>{label}</small>
        <textarea rows={3} maxLength={2000} value={draft} autoFocus aria-label={label} onChange={(e) => setDraft(e.target.value)} />
        {hint && <small className="vs-hint">{hint}</small>}
        <div className="vs-note-btns">
          <button type="button" className="vs-btn is-small is-plain" disabled={busy} onClick={() => setEditing(false)}>
            {w.cancel}
          </button>
          <button type="button" className="vs-btn is-small is-dark" disabled={busy} onClick={() => void store()}>
            {w.save}
          </button>
        </div>
      </div>
    );
  if (!text)
    return (
      <div className={`vs-note is-${kind}`}>
        <button type="button" className="vs-link is-empty" onClick={write}>
          {label} <span>{w.addNote}</span>
        </button>
      </div>
    );
  return (
    <div className={`vs-note is-${kind}`}>
      <span className="txt">
        <small>{label}</small>
        <p>{text}</p>
      </span>
      {save && (
        <button type="button" className="vs-link" aria-label={`${w.editNote}: ${label}`} title={w.editNote} onClick={write}>
          <svg {...svg(18)}>
            <path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5 4 20zM14.5 6l3.5 3.5" />
          </svg>
        </button>
      )}
    </div>
  );
}

/** «Добавить услугу»: the barber's own services, his prices and times, over the visit's page or in its change (edit-visit.tsx). */
export function AddSheet({
  w,
  mins,
  offers,
  have,
  staffName,
  totalCents,
  minutes,
  back,
  onClose,
  onAdd,
}: {
  w: SheetWords;
  mins: (n: number) => string;
  offers: SheetLine[];
  have: string[];
  staffName: string;
  totalCents: number;
  minutes: number;
  /** opened from another window: an arrow back to it */
  back?: { label: string; go: () => void };
  onClose: () => void;
  onAdd: (ids: string[], force: boolean) => Promise<SheetAnswer>;
}) {
  const [find, setFind] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [warn, setWarn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = found(offers, find);
  const extra = offers.filter((o) => picked.includes(o.id));
  const toggle = (id: string) => {
    setWarn(null);
    setPicked((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  };
  const go = async (force: boolean) => {
    setBusy(true);
    try {
      const r = await onAdd(picked, force);
      if (!r.ok && "warn" in r) setWarn(r.warn);
    } finally {
      setBusy(false);
    }
  };
  return (
    <SheetFrame
      className="vs-add-sheet"
      title={w.addTitle}
      sub={w.addLead(staffName)}
      close={w.close}
      onClose={onClose}
      back={back}
      head={<Find label={w.find} value={find} onChange={setFind} />}
      foot={
        warn ? (
          <div className="vs-ask" role="alert">
            <p>{warn}</p>
            <button type="button" className="vs-btn is-plain" disabled={busy} onClick={() => setWarn(null)}>
              {w.cancel}
            </button>
            <button type="button" className="vs-btn vs-add-go" disabled={busy} onClick={() => void go(true)}>
              {w.anyway}
            </button>
          </div>
        ) : (
          <>
            <FootSum label={`${w.total} · ${mins(minutes + extra.reduce((n, o) => n + o.minutes, 0))}`} sum={eur(totalCents + extra.reduce((n, o) => n + o.cents, 0))} />
            <button type="button" className="vs-btn vs-add-go" disabled={busy || !picked.length} onClick={() => void go(false)}>
              {w.addGo}
            </button>
          </>
        )
      }
    >
      {list.length ? (
        <div className="vs-offers" role="group" aria-label={w.services}>
          {list.map((o) => {
            const there = have.includes(o.id);
            return <OfferRow key={o.id} name={o.name} small={there ? `${mins(o.minutes)} · ${w.inVisit}` : mins(o.minutes)} sum={eur(o.cents)} on={picked.includes(o.id)} there={there} disabled={there || busy} onClick={() => toggle(o.id)} />;
          })}
        </div>
      ) : (
        <p className="vs-meta">{w.noneFound}</p>
      )}
    </SheetFrame>
  );
}
