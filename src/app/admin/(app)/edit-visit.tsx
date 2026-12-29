"use client";

/**
 * «Изменить запись» (Renat, 28.12.2026: as in Altegio, where the services,
 * the specialist, the time and the length of a visit are a list; the list as
 * Dim approved it on 29.12.2026, the design board «Visit page, calmer», B1).
 * One window for the barber's day and Renat's phone journal, over the
 * visit's page. Its screens:
 *
 *   edit      the list: «Услуги», «Специалист», «День и время», each opening
 *             its own screen, and «Длительность» with − and + by 15 minutes
 *             (+ stops at the next client; beside it, how far it can go);
 *   services  the visit's services: a tap on a price types another for this
 *             visit, where the login may (Dim, 29.12.2026: as in Altegio), ✕
 *             takes one out, «+ Добавить услугу» opens «add». A tap on a
 *             service in the visit opens this screen at once;
 *   length    the exact length on a wheel, over a strip of the day with who
 *             is before and after;
 *   who       whose visit it is to be, where the side hands in `barbers`
 *             (the barber app; Dim, 29.12.2026: as in Altegio);
 *   when      a month whose days with room for this visit are bold, and the
 *             free times of a day. A tap on a time goes back to the list.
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
import { Ava, XIcon } from "../icons";
import { EDIT_WORDS, lengthText, type EditWords } from "./edit-words";
import { FootSum, Go, SheetFrame, svg } from "./sheet-frame";
import { cap, dayOf, MIN, minutesOf, timeOf } from "./visit-kit";
import { roomAt, type Busy, type Room } from "./visit-room";
import { AddSheet, type SheetLine, type SheetWords } from "./visit-sheet";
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

type Barber = { id: string; name: string; photoUrl: string | null };
type Screen = "edit" | "services" | "add" | "length" | "who" | "when";

export type EditVisitProps = {
  lang: Locale;
  /** the visit's own words, for «Добавить услугу» */
  vs: SheetWords;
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
  /** whose visit it is; `own`: the login's */
  staff: Barber | null;
  own?: boolean;
  /** who it can go to; left out, it stays with its barber */
  barbers?: Barber[];
  /** «Перенести» in the visit opens the day and time at once, a tap on a service the services */
  first?: "edit" | "when" | "services";
  look: (date: string, what: What) => Promise<Looked>;
  freeDays: (month: string, what: What) => Promise<string[]>;
  save: (patch: EditPatch, force: boolean) => Promise<AdminOutcome>;
  /** saved: what was written, how the visit was before, and the barber it went to when that is another one */
  onSaved: (now: { start: number; end: number }, undo: EditPatch, to?: string) => void;
  onClose: () => void;
};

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
  // the screen it goes back to in the end: a tap on a service opened the services alone
  const root: Screen = p.first === "services" ? "services" : "edit";
  const [scr, setScr] = useState<Screen>(p.first === "when" && p.canMove ? "when" : root);
  /** «Специалист» was opened from the list, or from «День и время» */
  const [whoFrom, setWhoFrom] = useState<"edit" | "when">("edit");
  const mine = p.staff?.id ?? "";
  // `typed`: the prices set by hand here, by service; with another barber they are his own again
  const [d, setD] = useState({ start: p.start, len: wasLen, ids: wasIds, sid: mine, typed: {} as Record<string, number> });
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

  // another barber: whether he does these services, how long and for how much, is known once his day is looked up
  const state = looks[wantedKey];
  const unsure = other && !his ? (state === "not_offered" ? w.notOffered : state === "failed" ? w.error : "") : null;

  const shifted = d.start !== p.start;
  const moved = shifted || other;
  const same = !moved && d.len === wasLen && sameIds && !repriced;
  // the special time's extra of the new place; for the same place and services it stays as it was booked
  const extra = !moved && sameIds ? p.extraCents : (lastLook(date)?.starts.find((s) => s.start === d.start)?.extraCents ?? (moved ? 0 : p.extraCents));

  const setIds = (ids: string[]) => put({ ids, len: lengthAfter(d.len, usual, sum(ids.map(lineOf))) });
  const barberOf = (id: string) => p.barbers?.find((b) => b.id === id) ?? (id === mine ? p.staff : null);
  const many = p.canMove && (p.barbers?.length ?? 0) > 1;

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
          other ? barberOf(d.sid)?.name : undefined,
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

  /* ---- the screens ---- */
  const { onClose } = p;
  const go = (to: Screen) => {
    // what did not load is asked again
    setLooks((all) => (Object.values(all).includes("failed") ? Object.fromEntries(Object.entries(all).filter(([, l]) => l !== "failed")) : all));
    setScr(to);
  };
  const toWho = (from: "edit" | "when") => {
    setWhoFrom(from);
    go("who");
  };
  const backTo: Partial<Record<Screen, Screen>> = { services: root, add: "services", length: "edit", who: whoFrom, when: "edit" };
  const backFrom = (from: Screen) => (from === root ? null : { label: w.back, go: () => go(backTo[from] ?? root) });
  // «Добавить услугу» is a window over the services, which stay as they were
  const under: Screen = scr === "add" ? "services" : scr;
  const frame = { close: w.closeNoSave, onClose, back: backFrom(under), screen: under, under: scr === "add" };

  const money = lines.reduce((n, l) => n + l.cents, 0) + extra;
  const total = <FootSum label={w.total} sum={eur(money)} />;
  const why = problem ?? (unsure || (over && scr === "services" ? (room.taken ? w.taken : w.over(timeOf(tz, room.next!))) : null));
  const saving = warn ? (
    <div className="vs-ask" role="alert">
      <p>{warn}</p>
      <button type="button" className="vs-btn is-plain" onClick={() => setWarn(null)}>
        {w.cancel}
      </button>
      <button type="button" className="vs-btn" disabled={busy} onClick={() => void save(true)}>
        {w.anyway}
      </button>
    </div>
  ) : (
    <>
      {why && (
        <p className="ev-err" role="alert">
          {why}
        </p>
      )}
      {total}
      <button type="button" className="vs-btn" disabled={busy || same || over || unsure !== null} onClick={() => void save(false)}>
        {w.save}
      </button>
    </>
  );
  const done = (
    <button type="button" className="vs-btn" onClick={() => go(root)}>
      {w.done}
    </button>
  );

  if (scr === "when")
    return (
      <SheetFrame key="w" {...frame} className="ev is-tall" title={w.when} sub={p.clientName}>
        <When
          w={w}
          intl={intl}
          tz={tz}
          today={p.today}
          start={d.start}
          barber={many ? barberOf(d.sid) : null}
          onBarber={() => toWho("when")}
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
            go("edit");
          }}
        />
      </SheetFrame>
    );

  if (scr === "who")
    return (
      <SheetFrame key="w" {...frame} className="ev" title={w.barber} sub={p.clientName}>
        <div role="group" aria-label={w.barber}>
          {(p.barbers ?? []).map((b) => (
            <button
              key={b.id}
              type="button"
              className="ev-who"
              aria-pressed={b.id === d.sid}
              onClick={() => {
                if (b.id !== d.sid) put({ sid: b.id, typed: {} });
                go(whoFrom);
              }}
            >
              <Ava src={b.photoUrl} name={b.name} />
              <b>{b.name}</b>
              {b.id === d.sid ? (
                <svg {...svg(22, 2.4)}>
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              ) : (
                <Go />
              )}
            </button>
          ))}
        </div>
      </SheetFrame>
    );

  const services = (
    <SheetFrame
      key="w"
      {...frame}
      className="ev"
      title={w.services}
      sub={p.clientName}
      foot={
        root === "services" ? (
          saving
        ) : (
          <>
            {total}
            {done}
          </>
        )
      }
    >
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
          {offers && d.ids.length > 1 && (
            <button type="button" className="ev-x" aria-label={w.drop(l.name)} onClick={() => setIds(d.ids.filter((x) => x !== l.id))}>
              <XIcon size={18} />
            </button>
          )}
        </div>
      ))}
      {extra > 0 && (
        <div className="ev-line is-sp">
          <span className="txt">{w.special}</span>
          <b className="sum">+{eur(extra)}</b>
        </div>
      )}
      {offers && (
        <button type="button" className="ev-add" onClick={() => go("add")}>
          <svg {...svg(20, 2)}>
            <path d="M12 5v14M5 12h14" />
          </svg>
          {w.add}
        </button>
      )}
    </SheetFrame>
  );
  if (scr === "services" || scr === "add")
    return (
      <>
        {services}
        {scr === "add" && (
          <AddSheet
            key="add"
            w={p.vs}
            mins={(n) => lengthText(w, n)}
            offers={p.offers ?? []}
            have={d.ids}
            staffName={p.own ? "" : (p.staff?.name ?? "")}
            totalCents={money}
            minutes={len}
            back={backFrom("add") ?? undefined}
            onClose={onClose}
            onAdd={(ids) => {
              setIds([...d.ids, ...ids]);
              go("services");
              return Promise.resolve({ ok: true });
            }}
          />
        )}
      </>
    );

  if (scr === "length")
    return (
      <SheetFrame key="w" {...frame} className="ev" title={w.length} sub={`${timeOf(tz, d.start)}–${timeOf(tz, d.start + len * MIN)}, ${w.usually(lengthText(w, usual))}`} foot={done}>
        <Strip w={w} tz={tz} date={date} start={d.start} len={len} name={p.clientName} busy={around?.busy ?? []} over={over} />
        <RoomNote w={w} tz={tz} len={len} room={room} />
        <Wheel w={w} len={len} onChange={(len) => put({ len })} row={40} />
      </SheetFrame>
    );

  const who = barberOf(d.sid);
  const down = shorter(len);
  const up = longer(len, room && !room.taken ? room.max : undefined);
  const full = !!room && !over && len === room.max && room.next !== null;
  const free = room && (room.taken ? w.taken : over ? w.noFit : full ? w.noMore : room.next === null ? w.open : w.upTo(lengthText(w, room.max)));
  return (
    <SheetFrame key="w" {...frame} className="ev" title={w.title} sub={p.clientName} foot={saving}>
      <Row
        label={w.services}
        value={lines.map((l) => l.name).join(", ")}
        lead={
          <svg {...svg(20)}>
            <circle cx="6.5" cy="7" r="2.5" />
            <circle cx="6.5" cy="17" r="2.5" />
            <path d="M8.6 8.4L20 17.5M8.6 15.6L20 6.5" />
          </svg>
        }
        onClick={offers || p.canPrice ? () => go("services") : undefined}
      />
      {who && <Row label={w.barber} value={who.name} photo={who} onClick={many ? () => toWho("edit") : undefined} />}
      <Row
        label={w.when}
        value={`${cap(dayText(intl, date))}, ${timeOf(tz, d.start)}`}
        lead={
          <svg {...svg(20)}>
            <path d="M4 6h16v14H4zM4 10h16M8 3v5M16 3v5" />
          </svg>
        }
        onClick={p.canMove ? () => go("when") : undefined}
      />
      {p.canLength ? (
        <div className="ev-row ev-long" role="group" aria-label={w.length}>
          <span className="vs-lead">
            <svg {...svg(20)}>
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7.5V12l3 2" />
            </svg>
          </span>
          <span className="txt">
            <small>{w.length}</small>
            <span className={`ev-room${over || full || room?.taken ? " is-stop" : ""}`} role="status">
              {free ?? w.usually(lengthText(w, usual))}
            </span>
          </span>
          <span className="ev-by">
            <button type="button" aria-label={w.shorter} disabled={down === len} onClick={() => put({ len: down })}>
              <svg {...svg(20, 2)}>
                <path d="M5 12h14" />
              </svg>
            </button>
            <button type="button" className="val" aria-label={w.exact(lengthText(w, len))} onClick={() => go("length")}>
              <span>{lengthText(w, len)}</span>
            </button>
            <button type="button" aria-label={w.longer} disabled={up === len} onClick={() => put({ len: up })}>
              <svg {...svg(20, 2)}>
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
          </span>
        </div>
      ) : (
        <Row
          label={w.length}
          value={lengthText(w, len)}
          lead={
            <svg {...svg(20)}>
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7.5V12l3 2" />
            </svg>
          }
        />
      )}
    </SheetFrame>
  );
}

/** A row of the list: what it is, what it is now; without a handler it is only read. */
function Row({ label, value, lead, photo, onClick }: { label: string; value: string; lead?: ReactNode; photo?: Barber; onClick?: () => void }) {
  const body = (
    <>
      {photo ? <Ava src={photo.photoUrl} name={photo.name} /> : <span className="vs-lead">{lead}</span>}
      <span className="txt">
        <small>{label}</small>
        <b>{value}</b>
      </span>
    </>
  );
  return onClick ? (
    <button type="button" className="ev-row" onClick={onClick}>
      {body}
      <Go />
    </button>
  ) : (
    <div className="ev-row">{body}</div>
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
        <svg {...svg(16)}>
          <path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5 4 20zM14.5 6l3.5 3.5" />
        </svg>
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
          // Escape leaves the box, not the window (use-closer.ts)
          e.preventDefault();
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
      <svg {...svg(16, 2.2)}>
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
        <Wheel w={w} len={len} onChange={onChange} />
      )}
    </div>
  );
}

const HOURS = Array.from({ length: 13 }, (_, i) => i);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);
const ROW = 34;

/** The two columns: the hours and the minutes, by five. `row`: how tall a row is, in px. */
function Wheel({ w, len, onChange, row = ROW }: { w: EditWords; len: number; onChange: (len: number) => void; row?: number }) {
  return (
    <div className={`ev-wheel${row > ROW ? " is-big" : ""}`}>
      <i aria-hidden="true" />
      <Spin label={w.hours} unit={w.h} rows={HOURS} row={row} value={Math.floor(len / 60)} onChange={(h) => onChange(Math.max(MIN_VISIT_MIN, h * 60 + (h === 12 ? 0 : len % 60)))} />
      <Spin label={w.minutes} unit={w.min} rows={MINUTES} row={row} value={Math.floor((len % 60) / 5) * 5} onChange={(m) => onChange(Math.max(MIN_VISIT_MIN, Math.min(720, Math.floor(len / 60) * 60 + m)))} />
    </div>
  );
}

/** One column of the wheel: turned with a finger, a tap on a row, or the arrow keys. */
function Spin({ label, unit, rows, row, value, onChange }: { label: string; unit: string; rows: number[]; row: number; value: number; onChange: (n: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const at = Math.max(0, rows.indexOf(value));
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  // turned by − and +, or by the other column's change: the row follows without a turn of its own
  useEffect(() => {
    const el = ref.current;
    if (el && Math.round(el.scrollTop / row) !== at) el.scrollTop = at * row;
  }, [at, row]);
  useEffect(() => () => void (settle.current && clearTimeout(settle.current)), []);
  const turned = () => {
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      const i = Math.max(0, Math.min(rows.length - 1, Math.round(el.scrollTop / row)));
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
  /** whose visit it is to be, where it can be another's */
  barber: Barber | null;
  onBarber: () => void;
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
      {barber && <Row label={w.barber} value={barber.name} photo={barber} onClick={onBarber} />}
      <div className="ev-month">
        <div className="ev-month-head">
          <button type="button" aria-label={w.prevMonth} disabled={month <= monthOf(today)} onClick={() => setMonth(nextMonth(month, -1))}>
            <svg {...svg(20)}>
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
          <b aria-live="polite">{cap(dayText(intl, `${month}-01`, { month: "long", year: "numeric" })).replace(/ г\.$/, "")}</b>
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
            <button type="button" className="vs-btn" disabled={!Number.isFinite(typed)} onClick={() => onPick(momentAt(shown, typed, tz))}>
              {w.done}
            </button>
          </div>
        ) : (
          <button type="button" className="ev-link" onClick={() => setOther(true)}>
            <svg {...svg(20)}>
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7.5V12l3 2" />
            </svg>
            {w.otherTime}
          </button>
        )}
        <p className="ev-dim">{w.letter}</p>
      </div>
    </>
  );
}
