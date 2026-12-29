"use client";

/**
 * «Изменить запись» on a phone (Renat, 28.12.2026: as in Altegio, where a
 * pencil opens the time, the length and the services of a visit together;
 * Dim approved the drawing the same day). One window for the barber's day
 * and Renat's phone journal, in three screens:
 *
 *   edit    the time as it will be, with «Перенести»; a strip of the day
 *           with who is before and after; «Длительность» − and + by 15
 *           minutes (+ stops at the next client), a tap on it for the exact
 *           time on a wheel; the services with their prices (a tap on one
 *           types another for this visit, where the login may; Dim,
 *           29.12.2026: as in Altegio), the sum, and one «Сохранить»;
 *   add     the barber's services, ticked on and off;
 *   when    whose visit it is to be, where the side hands in `barbers` (the
 *           barber app; Dim, 29.12.2026: as in Altegio); a month whose days
 *           with room for this visit are bold, and the free times of a day.
 *           A tap on a time goes back to «edit».
 *
 * Nothing is written before «Сохранить». It writes nothing itself: each
 * side hands it what to look a day up with and how to save (`look`,
 * `freeDays`, `save`), and says so afterwards with «Вернуть»
 * (edit-toast.tsx). What the login may not do is not drawn.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { momentAt } from "@/lib/admin/grid";
import type { AdminOutcome } from "@/lib/admin/visits";
import type { FreeStart } from "@/lib/barber/gaps";
import { INTL, type Locale } from "@/lib/i18n";
import { addDays, startOfDay } from "@/lib/tz";
import { lengthAfter, longer, MIN_VISIT_MIN, shorter } from "@/lib/visit-length";
import { eur } from "../copy.shared";
import { XIcon } from "../icons";
import { EDIT_WORDS, lengthText, type EditWords } from "./edit-words";
import { usePull } from "./use-pull";
import { cap, dayOf, MIN, minutesOf, timeOf } from "./visit-kit";
import { roomAt, type Busy, type Room } from "./visit-room";
import type { SheetLine } from "./visit-sheet";
import "./visit-sheet.css";
import "./edit-visit.css";

/** What is changed: only what differs from the visit is there. */
export type EditPatch = { staffId?: string; start?: number; serviceIds?: string[]; durationMin?: number; prices?: Record<string, number> };
/**
 * What a day looks like for the visit as it is being changed. `other`: with another barber, how long the visit is with
 * him, and his own time and price for each service.
 */
export type DayLook = { starts: FreeStart[]; busy: Busy[]; tidy: number; other?: { minutes: number; lines: { id: string; minutes: number; cents: number }[] } };
/** «not_offered»: that barber does not do one of its services. */
export type Looked = DayLook | "not_offered" | null;
export type What = { staffId?: string; serviceIds?: string[]; durationMin?: number; prices?: Record<string, number> };

export type EditVisitProps = {
  lang: Locale;
  tz: string;
  today: string;
  clientName: string;
  start: number;
  end: number;
  /** the visit's services as booked: a price or a time of old stays with its line */
  lines: SheetLine[];
  extraCents: number;
  /** what stands around it on its own day, known already */
  near: Busy[];
  /** the services to choose from; null: the login may not change them */
  offers: SheetLine[] | null;
  canLength: boolean;
  canMove: boolean;
  /** what a service costs in this visit, typed over the price */
  canPrice?: boolean;
  /** whose visit it is, and who it can go to; left out, it stays with its barber */
  staffId?: string;
  barbers?: { id: string; name: string }[];
  /** a colleague's visit: his name stands with its time */
  named?: boolean;
  /** «Перенести» in the visit opens the day and time at once */
  first?: "edit" | "when";
  look: (date: string, what: What) => Promise<Looked>;
  freeDays: (month: string, what: What) => Promise<string[]>;
  save: (patch: EditPatch, force: boolean) => Promise<AdminOutcome>;
  /** saved: what was written, how the visit was before, and the barber it went to when that is another one */
  onSaved: (now: { start: number; end: number }, undo: EditPatch, to?: string) => void;
  onClose: () => void;
};

const svg = (size: number, width = 2.2) =>
  ({ width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: width, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true }) as const;
const Back = () => (
  <svg {...svg(22)}>
    <path d="M15 5l-7 7 7 7" />
  </svg>
);
const sum = (a: SheetLine[]) => a.reduce((n, l) => n + l.minutes, 0);
const monthOf = (date: string) => date.slice(0, 7);
const nextMonth = (m: string, by: 1 | -1) => monthOf(addDays(`${m}-01`, by > 0 ? 31 : -1));
/** «Пн, 28 декабря» */
const dayText = (intl: string, date: string, o: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "long" }) =>
  new Intl.DateTimeFormat(intl, { ...o, timeZone: "UTC" }).format(Date.parse(`${date}T12:00:00Z`));

/** The words for a refused change: a question to answer «anyway», or a problem to say. */
export function refusal(w: EditWords, r: Extract<AdminOutcome, { ok: false }>): { warn?: string; problem?: string } {
  if (r.code === "outside_hours") return { warn: w.outside };
  if (r.code === "time_off") return { warn: w.pause };
  const say: Record<string, string> = { overlap: w.overlap, not_offered: w.notOffered, not_found: w.gone, cancelled: w.gone, forbidden: w.refused, invalid: w.invalid };
  return { problem: say[r.code] ?? w.error };
}

export function EditVisit(p: EditVisitProps) {
  const w = EDIT_WORDS[p.lang];
  const intl = INTL[p.lang];
  const { tz } = p;
  const wasLen = Math.round((p.end - p.start) / MIN);
  const wasIds = p.lines.map((l) => l.id);
  const [scr, setScr] = useState<"edit" | "add" | "when">(p.first === "when" && p.canMove ? "when" : "edit");
  const mine = p.staffId ?? "";
  // `typed`: the prices set by hand here, by service; with another barber they are his own again
  const [d, setD] = useState({ start: p.start, len: wasLen, ids: wasIds, sid: mine, typed: {} as Record<string, number> });
  const [wheel, setWheel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const put = (x: Partial<typeof d>) => {
    setD((cur) => ({ ...cur, ...x }));
    setWarn(null);
    setProblem(null);
  };

  const [looks, setLooks] = useState<Record<string, DayLook | "not_offered" | "failed">>({});
  // another barber: his own time and price for each service, as the first day looked up with him said
  const other = d.sid !== mine;
  const forHim = `|${d.sid}|${d.ids.join()}|`;
  const typedKey = d.ids.flatMap((id) => (id in d.typed ? [`${id}=${d.typed[id]}`] : [])).join();
  const his = other ? Object.entries(looks).flatMap(([k, l]) => (k.includes(forHim) && typeof l === "object" && l.other ? [l.other] : []))[0] : undefined;
  const lineOf = (id: string): SheetLine => {
    const l = p.lines.find((x) => x.id === id) ?? p.offers?.find((o) => o.id === id) ?? { id, name: "", minutes: 0, cents: 0 };
    const h = his?.lines.find((x) => x.id === id);
    return h ? { ...l, minutes: h.minutes, cents: h.cents } : l;
  };
  const lines = d.ids.map((id) => ({ ...lineOf(id), cents: d.typed[id] ?? lineOf(id).cents }));
  const usual = sum(lines);
  const prices = Object.fromEntries(d.ids.flatMap((id) => (id in d.typed && d.typed[id] !== lineOf(id).cents ? [[id, d.typed[id]]] : [])));
  const repriced = Object.keys(prices).length > 0;
  /** the price list's price for him, to say beside another one */
  const listed = (id: string) => (other ? his?.lines.find((x) => x.id === id)?.cents : p.offers?.find((o) => o.id === id)?.cents);
  const sameIds = d.ids.join() === wasIds.join();
  // a length nobody set in this window follows the barber
  const set = d.len !== wasLen && p.canLength;
  const len = his && !set ? his.minutes : d.len;
  const what: What = { ...(other ? { staffId: d.sid } : {}), ...(sameIds ? {} : { serviceIds: d.ids }), ...(p.canLength && (set || !other) ? { durationMin: d.len } : {}), ...(repriced ? { prices } : {}) };
  // his list of services is not here: with another barber they stay as they are
  const offers = other ? null : p.offers;

  /* ---- the days looked up: the free times for the visit as it is now, and who else is there ---- */
  const date = dayOf(tz, d.start);
  const [shown, setShown] = useState(date < p.today ? p.today : date);
  const wanted = scr === "when" ? shown : date;
  const forPrice = `${forHim}${typedKey}|`;
  const keyOf = (day: string) => `${day}${forPrice}${d.len}`;
  const wantedKey = keyOf(wanted);
  // the free times are for one length; who else is there, and the extra of a place, are the same for any: asked once
  const anyLook = (day: string): DayLook | null => {
    const l = looks[keyOf(day)];
    if (typeof l === "object") return l;
    return (Object.entries(looks).find(([k, x]) => k.startsWith(`${day}${forPrice}`) && typeof x === "object")?.[1] as DayLook | undefined) ?? null;
  };
  // while a new price is looked up, the extra stays the one shown a moment ago
  const lastLook = (day: string) => anyLook(day) ?? (Object.entries(looks).findLast(([k, x]) => k.startsWith(`${day}${forHim}`) && typeof x === "object")?.[1] as DayLook | undefined);
  const ask = scr === "when" ? !looks[wantedKey] : !anyLook(date) && !looks[wantedKey];
  const { look, freeDays } = p;
  const whatKey = JSON.stringify(what);
  useEffect(() => {
    if (!ask) return;
    let live = true;
    const t = setTimeout(
      () =>
        look(wanted, JSON.parse(whatKey) as What).then(
          (r) => live && setLooks((all) => ({ ...all, [wantedKey]: r ?? "failed" })),
          () => live && setLooks((all) => ({ ...all, [wantedKey]: "failed" })),
        ),
      scr === "when" ? 0 : 200,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
    // the keys say everything the call takes; the side's own functions are made anew at each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, wantedKey, whatKey]);
  // who else is there that day: the same whatever the visit's length is
  const known = Object.entries(looks).filter(([k, l]) => k.startsWith(`${date}|${d.sid}|`) && typeof l === "object");
  const last = known.at(-1)?.[1] as DayLook | undefined;
  const around = last ?? (date === dayOf(tz, p.start) && !other ? { busy: p.near, tidy: 0 } : null);
  const room: Room | null = around && roomAt(d.start, around.busy, startOfDay(addDays(date, 1), tz), around.tidy);
  const over = !!room && len > room.max;

  const shifted = d.start !== p.start;
  const moved = shifted || other;
  const same = !moved && d.len === wasLen && sameIds && !repriced;
  // the special time's extra of the new place; for the same place and services it stays as it was booked
  const extra = !moved && sameIds ? p.extraCents : (lastLook(date)?.starts.find((s) => s.start === d.start)?.extraCents ?? (moved ? 0 : p.extraCents));

  const setIds = (ids: string[]) => put({ ids, len: lengthAfter(d.len, usual, sum(ids.map(lineOf))) });
  const nameOf = (id: string) => p.barbers?.find((b) => b.id === id)?.name;

  const save = async (force: boolean) => {
    setBusy(true);
    setProblem(null);
    const patch: EditPatch = {
      ...(other ? { staffId: d.sid } : {}),
      ...(shifted ? { start: d.start } : {}),
      ...(sameIds ? {} : { serviceIds: d.ids }),
      ...(p.canLength && (d.len !== wasLen || !sameIds) ? { durationMin: d.len } : {}),
      ...(repriced ? { prices } : {}),
    };
    // back with its barber the visit has its old prices by itself (src/lib/admin/visits.ts, linesBefore)
    const wasPrices = other ? {} : Object.fromEntries(p.lines.flatMap((l) => (l.id in prices ? [[l.id, l.cents]] : [])));
    try {
      const r = await p.save(patch, force);
      if (r.ok)
        return p.onSaved(
          { start: r.start, end: r.end },
          {
            ...(other ? { staffId: mine } : {}),
            ...(shifted ? { start: p.start } : {}),
            ...(sameIds ? {} : { serviceIds: wasIds }),
            ...(p.canLength && (d.len !== wasLen || !sameIds || other) ? { durationMin: wasLen } : {}),
            ...(Object.keys(wasPrices).length ? { prices: wasPrices } : {}),
          },
          other ? nameOf(d.sid) : undefined,
        );
      const no = refusal(w, r);
      setWarn(no.warn ?? null);
      setProblem(no.problem ?? null);
    } catch {
      setProblem(w.error);
    } finally {
      setBusy(false);
    }
  };

  /* ---- the frame: Escape and the arrow go one screen back, the page under it stays put ---- */
  const { onClose } = p;
  const { box, pull } = usePull<HTMLDivElement>(onClose);
  useEffect(() => {
    const k = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (scr === "edit") onClose();
      else setScr("edit");
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [scr, onClose]);
  useEffect(() => {
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      html.style.overflow = before;
    };
  }, []);

  const frame = (title: string, sub: string | null, body: ReactNode, foot: ReactNode) => (
    <div className="vs-wrap" onClick={onClose}>
      <div ref={box} className={`vs-sheet ev is-${scr}`} role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header className="vs-head" {...pull}>
          <div className="vs-grab" aria-hidden="true" />
          <div className="vs-title">
            {scr !== "edit" && (
              <button type="button" className="ev-back" aria-label={w.back} onClick={() => setScr("edit")}>
                <Back />
              </button>
            )}
            <span className="ev-ttl">
              <h2>{title}</h2>
              {sub && <small>{sub}</small>}
            </span>
            {scr === "edit" && (
              <button type="button" className="vs-x" aria-label={w.closeNoSave} onClick={onClose}>
                <XIcon />
              </button>
            )}
          </div>
        </header>
        <div className="vs-body">{body}</div>
        {foot && <footer className="ev-foot">{foot}</footer>}
      </div>
    </div>
  );

  if (scr === "when")
    return frame(
      w.when,
      null,
      <When
        w={w}
        intl={intl}
        tz={tz}
        today={p.today}
        start={d.start}
        barbers={p.barbers ?? []}
        barber={d.sid}
        onBarber={(sid) => put({ sid, typed: {} })}
        shown={shown}
        onShow={(day) => {
          setShown(day);
          // a day that did not load is asked again by a tap on it
          setLooks((all) => Object.fromEntries(Object.entries(all).filter(([, l]) => l !== "failed")));
        }}
        look={looks[keyOf(shown)] ?? null}
        freeDays={(m) => freeDays(m, what)}
        freeKey={`${forHim}${d.len}`}
        onPick={(start) => {
          put({ start });
          setScr("edit");
        }}
      />,
      null,
    );

  const money = lines.reduce((n, l) => n + l.cents, 0) + extra;
  if (scr === "add")
    return frame(
      w.add,
      null,
      <div className="vs-box">
        {(p.offers ?? []).map((o) => {
          const on = d.ids.includes(o.id);
          return (
            <button key={o.id} type="button" className={`ev-offer${on ? " is-on" : ""}`} aria-pressed={on} disabled={on && d.ids.length === 1} onClick={() => setIds(on ? d.ids.filter((x) => x !== o.id) : [...d.ids, o.id])}>
              <span className="txt">
                <b>{o.name}</b>
                <small>{lengthText(w, lineOf(o.id).minutes)}</small>
              </span>
              <span className="sum">{eur(d.typed[o.id] ?? lineOf(o.id).cents)}</span>
              <span className="mark" aria-hidden="true">
                <svg {...svg(16, 2.6)}>
                  <path d={on ? "M5 12.5l4.5 4.5L19 7.5" : "M5 12h14M12 5v14"} />
                </svg>
              </span>
            </button>
          );
        })}
      </div>,
      <>
        <span className="ev-sum">
          <small>{lengthText(w, len)}</small>
          <b>{eur(money)}</b>
        </span>
        <button type="button" className="ev-go is-dark" onClick={() => setScr("edit")}>
          {w.done}
        </button>
      </>,
    );

  const range = `${timeOf(tz, d.start)}–${timeOf(tz, d.start + len * MIN)}`;
  const when = (
    <span className="ev-range">
      <b>{range}</b>
      <span>{cap(dayText(intl, date))}</span>
      {(other || p.named) && nameOf(d.sid) && <span className="ev-whose">{nameOf(d.sid)}</span>}
    </span>
  );
  return frame(
    w.title,
    p.clientName,
    <>
      <div className="vs-box ev-time">
        {p.canMove ? (
          <button type="button" className="ev-when" onClick={() => setScr("when")}>
            {when}
            <span className="ev-chip">
              <svg {...svg(18, 2)}>
                <path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4" />
              </svg>
              {w.move}
            </span>
          </button>
        ) : (
          <div className="ev-when">{when}</div>
        )}
        <Strip w={w} tz={tz} date={date} start={d.start} len={len} name={p.clientName} busy={around?.busy ?? []} over={over} />
        {p.canLength && <LengthRow w={w} len={len} usual={usual} max={room && !room.taken ? room.max : undefined} wheel={wheel} onWheel={setWheel} onChange={(len) => put({ len })} />}
        <RoomNote w={w} tz={tz} len={len} room={room} />
      </div>
      <div className="vs-box">
        {lines.map((l) => (
          <div key={l.id} className="ev-line">
            <span className="txt">
              <b>{l.name}</b>
              <small>
                {lengthText(w, l.minutes)}
                {p.canPrice && listed(l.id) !== undefined && listed(l.id) !== l.cents && ` · ${w.listed(eur(listed(l.id)!))}`}
              </small>
            </span>
            {p.canPrice ? (
              // the key: another barber, or «Сохранить» refused, never leaves an old number in the box
              <Price key={`${l.id}${d.sid}`} w={w} name={l.name} cents={l.cents} onChange={(cents) => put({ typed: cents === null ? Object.fromEntries(Object.entries(d.typed).filter(([id]) => id !== l.id)) : { ...d.typed, [l.id]: cents } })} />
            ) : (
              <b className="sum">{eur(l.cents)}</b>
            )}
            {offers && d.ids.length > 1 ? (
              <button type="button" className="ev-x" aria-label={w.drop(l.name)} onClick={() => setIds(d.ids.filter((x) => x !== l.id))}>
                <svg {...svg(18)}>
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            ) : (
              <i className="ev-gap" />
            )}
          </div>
        ))}
        {extra > 0 && (
          <div className="ev-line is-sp">
            <span className="txt">{w.special}</span>
            <b className="sum">+{eur(extra)}</b>
            <i className="ev-gap" />
          </div>
        )}
        {offers && (
          <button type="button" className="ev-add" onClick={() => setScr("add")}>
            <svg {...svg(20, 2.3)}>
              <path d="M12 5v14M5 12h14" />
            </svg>
            {w.add}
          </button>
        )}
      </div>
    </>,
    warn ? (
      <div className="ev-ask" role="alert">
        <p>{warn}</p>
        <button type="button" className="ev-go is-plain" onClick={() => setWarn(null)}>
          {w.cancel}
        </button>
        <button type="button" className="ev-go" disabled={busy} onClick={() => void save(true)}>
          {w.anyway}
        </button>
      </div>
    ) : (
      <>
        {problem && (
          <p className="ev-err" role="alert">
            {problem}
          </p>
        )}
        <span className="ev-sum">
          <small>{w.total}</small>
          <b>{eur(money)}</b>
        </span>
        <button type="button" className="ev-go" disabled={busy || same || over} onClick={() => void save(false)}>
          {w.save}
        </button>
      </>
    ),
  );
}

/* ---------- a service's price in this visit: a tap on it types another ---------- */

/** «35», «35,5» or «35.50» in cents, up to 1000 €; null: not a price yet. */
export function centsOf(text: string): number | null {
  const m = /^(\d{1,4})(?:[.,](\d{0,2}))?$/.exec(text.trim());
  const cents = m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : NaN;
  return cents <= 100_000 ? cents : null;
}

/** `onChange(null)`: the box was emptied, the price is as it was. */
function Price({ w, name, cents, onChange }: { w: EditWords; name: string; cents: number; onChange: (cents: number | null) => void }) {
  const [text, setText] = useState<string | null>(null);
  if (text === null)
    return (
      <button type="button" className="ev-price" aria-label={w.price(name, eur(cents))} onClick={() => setText(cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100))}>
        <b>{eur(cents)}</b>
      </button>
    );
  return (
    <label className="ev-price is-on">
      <input
        type="text"
        inputMode="decimal"
        autoFocus
        aria-label={w.priceOf(name)}
        value={text}
        maxLength={7}
        style={{ width: `${Math.max(2, text.length)}ch` }}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          const t = e.target.value.replace(/[^\d.,]/g, "");
          setText(t);
          const c = centsOf(t);
          if (c !== null || !t) onChange(c);
        }}
        onBlur={() => setText(null)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== "Escape") return;
          // Escape leaves the box, not the window
          e.stopPropagation();
          e.nativeEvent.stopImmediatePropagation();
          e.currentTarget.blur();
        }}
      />
      <span aria-hidden="true">€</span>
    </label>
  );
}

/* ---------- the strip of the day: who is before and after ---------- */

function Strip({ w, tz, date, start, len, name, busy, over }: { w: EditWords; tz: string; date: string; start: number; len: number; name: string; busy: Busy[]; over: boolean }) {
  const day0 = startOfDay(date, tz);
  const min = (ms: number) => Math.round((ms - day0) / MIN);
  // four hours, from a full hour at least 45 minutes before the visit
  const from = Math.max(0, Math.min(20 * 60, Math.floor((min(start) - 45) / 60) * 60));
  const span = 240;
  const pc = (m: number) => `${(m / span) * 100}%`;
  const cut = (a: number, b: number) => {
    const x = Math.max(a, from);
    const y = Math.min(b, from + span);
    return y > x ? { left: pc(x - from), width: `calc(${pc(y - x)} - 1px)`, min: y - x } : null;
  };
  const me = cut(min(start), min(start) + len);
  return (
    <div className="ev-strip" role="img" aria-label={w.day}>
      <div className="bar">
        {[0, 1, 2, 3, 4].map((i) => (
          <i key={i} className="tick" style={{ left: `${i * 25}%` }} />
        ))}
        {busy.map((b) => {
          const at = cut(min(b.from), min(b.to));
          return at && (
            <span key={`${b.from}-${b.to}-${b.name ?? ""}`} className={b.name === null ? "off" : "who"} style={{ left: at.left, width: at.width }}>
              {b.name !== null && at.min > 25 ? b.name : ""}
            </span>
          );
        })}
        {me && (
          <span className={`me${over ? " is-over" : ""}`} style={{ left: me.left, width: me.width }}>
            {name}
          </span>
        )}
      </div>
      <div className="hours">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} style={{ left: `${i * 25}%` }}>
            {`${String((from / 60 + i) % 24).padStart(2, "0")}:00`}
          </span>
        ))}
      </div>
    </div>
  );
}

/** «До следующей записи ещё 45 мин»: what stops the visit, in words. */
export function RoomNote({ w, tz, len, room }: { w: EditWords; tz: string; len: number; room: Room | null }) {
  if (!room) return null;
  const t = room.next === null ? "" : timeOf(tz, room.next);
  const over = len > room.max;
  const full = len === room.max;
  const text = room.taken ? w.taken : room.next === null ? w.free : over ? w.over(t) : full ? w.full(t) : w.room(lengthText(w, room.max - len));
  return (
    <p className={`ev-note${over ? " is-over" : full && room.next !== null ? " is-full" : ""}`} role="status">
      <svg {...svg(16)}>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7.5V12l3 2" />
      </svg>
      {text}
    </p>
  );
}

/* ---------- «Длительность» ---------- */

/**
 * − and + by a quarter of an hour, and the wheel for the exact time. Also in
 * the new visit's sheet and the computer's windows. `max`: the room there is;
 * the wheel may go past it, and then the visit cannot be saved.
 */
export function LengthRow({
  w,
  len,
  usual,
  max,
  wheel,
  onWheel,
  onChange,
  disabled = false,
}: {
  w: EditWords;
  len: number;
  usual: number;
  max?: number;
  wheel: boolean;
  onWheel: (open: boolean) => void;
  onChange: (len: number) => void;
  disabled?: boolean;
}) {
  const down = shorter(len);
  const up = longer(len, max);
  return (
    <div className="ev-len" role="group" aria-label={w.length}>
      <div className="ev-len-row">
        <span className="txt">
          <b>{w.length}</b>
          <small>{len === usual ? w.usual : w.usually(lengthText(w, usual))}</small>
        </span>
        <span className="ev-step">
          <button type="button" aria-label={w.shorter} disabled={disabled || down === len} onClick={() => onChange(down)}>
            <svg {...svg(20, 2.5)}>
              <path d="M5 12h14" />
            </svg>
          </button>
          <button type="button" className="val" aria-expanded={wheel} aria-label={w.exact(lengthText(w, len))} disabled={disabled} onClick={() => onWheel(!wheel)}>
            <span>{lengthText(w, len)}</span>
          </button>
          <button type="button" aria-label={w.longer} disabled={disabled || up === len} onClick={() => onChange(up)}>
            <svg {...svg(20, 2.5)}>
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </span>
      </div>
      {wheel && !disabled && (
        <div className="ev-wheel">
          <i aria-hidden="true" />
          <Spin label={w.hours} unit={w.h} rows={HOURS} value={Math.floor(len / 60)} onChange={(h) => onChange(Math.max(MIN_VISIT_MIN, h * 60 + (h === 12 ? 0 : len % 60)))} />
          <Spin label={w.minutes} unit={w.min} rows={MINUTES} value={Math.floor((len % 60) / 5) * 5} onChange={(m) => onChange(Math.max(MIN_VISIT_MIN, Math.min(720, Math.floor(len / 60) * 60 + m)))} />
        </div>
      )}
    </div>
  );
}

const HOURS = Array.from({ length: 13 }, (_, i) => i);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);
const ROW = 34;

/** One column of the wheel: turned with a finger, a tap on a row, or the arrow keys. */
function Spin({ label, unit, rows, value, onChange }: { label: string; unit: string; rows: number[]; value: number; onChange: (n: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const at = Math.max(0, rows.indexOf(value));
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  // turned by − and +, or by the other column's change: the row follows without a turn of its own
  useEffect(() => {
    const el = ref.current;
    if (el && Math.round(el.scrollTop / ROW) !== at) el.scrollTop = at * ROW;
  }, [at]);
  useEffect(() => () => void (settle.current && clearTimeout(settle.current)), []);
  const turned = () => {
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      const i = Math.max(0, Math.min(rows.length - 1, Math.round(el.scrollTop / ROW)));
      if (i !== at) onChange(rows[i]);
    }, 90);
  };
  const key = (e: KeyboardEvent) => {
    const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const n = rows[at + by];
    if (n !== undefined) onChange(n);
  };
  return (
    <div className="ev-spin" ref={ref} role="listbox" aria-label={label} tabIndex={0} onScroll={turned} onKeyDown={key}>
      {rows.map((n, i) => (
        <div key={n} role="option" aria-selected={i === at} className={i === at ? "is-on" : Math.abs(i - at) === 1 ? "is-near" : undefined} onClick={() => onChange(n)}>
          {rows === MINUTES ? String(n).padStart(2, "0") : n}
          {i === at && <small> {unit}</small>}
        </div>
      ))}
    </div>
  );
}

/* ---------- «День и время» ---------- */

function When({
  w,
  intl,
  tz,
  today,
  start,
  barbers,
  barber,
  onBarber,
  shown,
  onShow,
  look,
  freeDays,
  freeKey,
  onPick,
}: {
  w: EditWords;
  intl: string;
  tz: string;
  today: string;
  start: number;
  barbers: { id: string; name: string }[];
  barber: string;
  onBarber: (id: string) => void;
  shown: string;
  onShow: (date: string) => void;
  look: DayLook | "not_offered" | "failed" | null;
  freeDays: (month: string) => Promise<string[]>;
  freeKey: string;
  onPick: (start: number) => void;
}) {
  const [month, setMonth] = useState(monthOf(shown));
  const [free, setFree] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState(false);
  const [time, setTime] = useState("");
  const key = `${month}|${freeKey}`;
  useEffect(() => {
    let live = true;
    freeDays(month).then(
      (days) => live && setFree((all) => ({ ...all, [key]: days })),
      () => {},
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const open = free[key];
  const cells = useMemo(() => {
    const first = `${month}-01`;
    const blanks = (new Date(`${first}T12:00:00Z`).getUTCDay() + 6) % 7;
    const days = Array.from({ length: 31 }, (_, i) => addDays(first, i)).filter((x) => x.startsWith(month));
    return [...Array.from({ length: blanks }, () => null), ...days];
  }, [month]);
  const weekdays = useMemo(() => Array.from({ length: 7 }, (_, i) => dayText(intl, addDays("2027-01-04", i), { weekday: "short" })), [intl]);
  const typed = minutesOf(time);
  const starts = typeof look === "object" && look ? look.starts : [];
  return (
    <>
      {barbers.length > 1 && (
        <label className="vs-box ev-barber">
          <span>{w.barber}</span>
          <select value={barber} onChange={(e) => onBarber(e.target.value)}>
            {barbers.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <svg {...svg(18)}>
            <path d="M6 9l6 6 6-6" />
          </svg>
        </label>
      )}
      <div className="vs-box ev-month">
        <div className="ev-month-head">
          <button type="button" aria-label={w.prevMonth} disabled={month <= monthOf(today)} onClick={() => setMonth(nextMonth(month, -1))}>
            <svg {...svg(20)}>
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
          <b aria-live="polite">{cap(dayText(intl, `${month}-01`, { month: "long", year: "numeric" }))}</b>
          <button type="button" aria-label={w.nextMonth} onClick={() => setMonth(nextMonth(month, 1))}>
            <svg {...svg(20)}>
              <path d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
        <div className={`ev-days${open ? "" : " is-asking"}`}>
          {weekdays.map((n) => (
            <span key={n}>{n}</span>
          ))}
          {cells.map((x, i) =>
            x === null ? (
              <i key={`b${i}`} />
            ) : (
              // a day without room can still be looked at: «Другое время» is there too
              <button
                key={x}
                type="button"
                className={open?.includes(x) ? "is-free" : undefined}
                aria-pressed={x === shown}
                aria-label={`${dayText(intl, x, { weekday: "long", day: "numeric", month: "long" })}${open && x >= today && !open.includes(x) ? `, ${w.noRoom}` : ""}`}
                disabled={x < today}
                onClick={() => {
                  setOther(false);
                  setTime("");
                  onShow(x);
                }}
              >
                {Number(x.slice(8))}
              </button>
            ),
          )}
        </div>
      </div>
      <div className="ev-times-box">
        <b className="ev-free">{w.freeOn(dayText(intl, shown, { day: "numeric", month: "long" }))}</b>
        {look === null ? (
          <p className="ev-dim" role="status">
            {w.looking}
          </p>
        ) : look === "failed" ? (
          <p className="ev-dim" role="alert">
            {w.error}
          </p>
        ) : look === "not_offered" ? (
          <p className="ev-dim" role="alert">
            {w.notOffered}
          </p>
        ) : starts.length === 0 ? (
          <p className="ev-dim">{w.noTimes}</p>
        ) : (
          <div className="ev-times" role="group" aria-label={w.freeOn(dayText(intl, shown, { day: "numeric", month: "long" }))}>
            {starts.map((s) => (
              <button key={s.start} type="button" aria-pressed={s.start === start} onClick={() => onPick(s.start)}>
                <b>{timeOf(tz, s.start)}</b>
                {s.extraCents > 0 && <small>+{eur(s.extraCents)}</small>}
              </button>
            ))}
          </div>
        )}
        {look === "not_offered" ? null : other ? (
          <div className="ev-other">
            <input type="time" step={300} value={time} aria-label={w.otherTime} autoFocus onChange={(e) => setTime(e.target.value)} />
            <button type="button" className="ev-go" disabled={!Number.isFinite(typed)} onClick={() => onPick(momentAt(shown, typed, tz))}>
              {w.done}
            </button>
          </div>
        ) : (
          <button type="button" className="ev-link" onClick={() => setOther(true)}>
            {w.otherTime}
          </button>
        )}
        <p className="ev-dim">{w.letter}</p>
      </div>
    </>
  );
}
