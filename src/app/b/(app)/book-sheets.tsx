"use client";

/**
 * Booking from the barber's phone (B3), in his own column: a new visit (a
 * walk-in, or the client's next visit), and an emergency cancel; a move is
 * edit-sheet.tsx. The free times come from the server for the chosen
 * services, their length and the day; «Другое время» takes any time, and
 * outside his hours or over his break the server asks for a second «yes», as
 * in the admin. The length is the services' own, and − and + change it where
 * the login may (Renat, 28.12.2026).
 */
import { useEffect, useRef, useState } from "react";
import type { AdminOutcome } from "@/lib/admin/visits";
import { momentAt } from "@/lib/admin/grid";
import type { Offer } from "@/lib/barber/book";
import type { BVisit } from "@/lib/barber/day";
import type { FreeStart } from "@/lib/barber/gaps";
import { addDays, localParts, startOfDay } from "@/lib/tz";
import { lengthAfter } from "@/lib/visit-length";
import { LengthRow, RoomNote } from "../../admin/(app)/edit-visit";
import { EDIT_WORDS } from "../../admin/(app)/edit-words";
import { SheetFrame } from "../../admin/(app)/sheet-frame";
import { roomAt, type Busy } from "../../admin/(app)/visit-room";
import { NextIcon, PrevIcon, TickIcon } from "../../admin/icons";
import { cap, dateWords, eur, hm, minsText, pick3 } from "../copy.shared";
import { useB } from "../lang";
import { BSheet } from "./sheet";
import { useMay } from "./may";
import { bookVisit, cancelVisit, findMyClients, freeStarts } from "./visit-actions";

const MIN = 60_000;
const newKey = () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}-${Math.random()}`);
const isTime = (t: string) => /^\d{2}:\d{2}$/.test(t);
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

export type Picked = { id: string; name: string; phone: string | null };
export type NewPrefill = { date: string; start?: number; client?: Picked; serviceIds?: string[] };

type B = ReturnType<typeof useB>;

/** The words for a refused booking or move: an error line, or the «anyway» question. */
function problemOf(B: B, r: Extract<AdminOutcome, { ok: false }>): { warn?: string; problem?: string } {
  if (r.code === "outside_hours") return { warn: B.book.outsideHours };
  if (r.code === "time_off") return { warn: B.book.overBlock };
  if (r.code === "overlap") return { problem: B.book.overlap };
  if (r.code === "not_offered") return { problem: B.book.notOffered };
  if (r.code === "not_found" || r.code === "cancelled") return { problem: B.book.gone };
  if (r.field === "phone") return { problem: B.book.badPhone };
  if (r.field === "name" || r.field === "client") return { problem: B.book.needClient };
  return { problem: B.book.invalid };
}

/** The day picker: one day back, the date, one day on. */
function DayPick({ date, today, onChange }: { date: string; today: string; onChange: (d: string) => void }) {
  const B = useB();
  return (
    <div className="adm-field">
      <span>{B.book.day}</span>
      <div className="bx-daypick">
        <button type="button" className="adm-ibtn" aria-label={B.book.prevDay} disabled={date <= today} onClick={() => onChange(addDays(date, -1))}>
          <PrevIcon />
        </button>
        <label>
          <b>{cap(dateWords(date, B.lang, { weekday: "short", day: "numeric", month: "long" }))}</b>
          <input type="date" value={date} min={today} aria-label={B.book.day} onChange={(e) => e.target.value && onChange(e.target.value < today ? today : e.target.value)} />
        </label>
        <button type="button" className="adm-ibtn" aria-label={B.book.nextDay} onClick={() => onChange(addDays(date, 1))}>
          <NextIcon />
        </button>
      </div>
    </div>
  );
}

/**
 * The free times as buttons, and «another time» for anything else. Returns
 * the chosen moment through onChange (null: nothing chosen).
 */
function TimePick({
  date,
  tz,
  starts,
  value,
  onChange,
}: {
  date: string;
  tz: string;
  starts: FreeStart[] | null;
  value: number | null;
  onChange: (start: number | null, typed: boolean) => void;
}) {
  const B = useB();
  const [other, setOther] = useState(false);
  const [time, setTime] = useState("");
  const pickOther = (t: string) => {
    setTime(t);
    onChange(isTime(t) ? momentAt(date, toMin(t), tz) : null, true);
  };
  return (
    <div className="adm-field">
      <span>{B.book.time}</span>
      {starts === null ? (
        <p className="adm-meta">{B.book.looking}</p>
      ) : starts.length === 0 ? (
        <p className="adm-meta">{B.book.noTimes}</p>
      ) : (
        <div className="bx-times" role="group" aria-label={B.book.time}>
          {starts.map((s) => (
            <button
              key={s.start}
              type="button"
              aria-pressed={!other && value === s.start}
              className={s.extraCents ? "is-sp" : undefined}
              onClick={() => {
                setOther(false);
                onChange(s.start, false);
              }}
            >
              <b>{hm(s.start, tz)}</b>
              {s.extraCents > 0 && <small>+{eur(s.extraCents)}</small>}
            </button>
          ))}
        </div>
      )}
      {other ? (
        <input type="time" step={300} value={time} aria-label={B.book.otherTime} autoFocus onChange={(e) => pickOther(e.target.value)} />
      ) : (
        <button
          type="button"
          className="adm-txt lime bx-other"
          onClick={() => {
            setOther(true);
            onChange(isTime(time) ? momentAt(date, toMin(time), tz) : null, true);
          }}
        >
          {B.book.otherTime}
        </button>
      )}
    </div>
  );
}

type Got = { key: string; date: string; starts: FreeStart[]; busy: Busy[]; tidy: number };
/** Ask the server for the free times (null while asking), and for who else is there that day. */
function useStarts(date: string, what: { serviceIds: string[]; durationMin?: number } | null): { starts: FreeStart[] | null; around: Got | null } {
  const [got, setGot] = useState<Got | null>(null);
  const key = what ? `${date}|${what.serviceIds.join(",")}|${what.durationMin ?? ""}` : "";
  useEffect(() => {
    if (!what) return;
    let live = true;
    freeStarts(date, what).then(
      (r) => live && setGot(r.ok ? { key, date, starts: r.starts, busy: r.busy, tidy: r.bufferMin } : { key, date, starts: [], busy: [], tidy: 0 }),
      () => live && setGot({ key, date, starts: [], busy: [], tidy: 0 }),
    );
    return () => {
      live = false;
    };
    // the key says everything `what` does
  }, [key]);
  return { starts: got && got.key === key ? got.starts : null, around: got?.date === date ? got : null };
}

export function NewVisitSheet({
  offers,
  tz,
  today,
  prefill,
  onClose,
  onDone,
}: {
  offers: Offer[];
  tz: string;
  today: string;
  prefill: NewPrefill;
  onClose: () => void;
  onDone: (text: string, date: string) => void;
}) {
  const B = useB();
  const may = useMay();
  const [day, setDay] = useState(prefill.date < today ? today : prefill.date);
  // the length set by hand; null: the services' own
  const [len, setLen] = useState<number | null>(null);
  const [wheel, setWheel] = useState(false);
  const [picked, setPicked] = useState<string[]>(() => (prefill.serviceIds ?? []).filter((id) => offers.some((o) => o.id === id)));
  const [pick, setPick] = useState<{ at: number; typed: boolean } | null>(prefill.start != null ? { at: prefill.start, typed: false } : null);
  const [client, setClient] = useState<Picked | null>(prefill.client ?? null);
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [hits, setHits] = useState<Awaited<ReturnType<typeof findMyClients>>>([]);
  const [note, setNote] = useState("");
  const [sms, setSms] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  const key = useRef(newKey());

  const { starts, around } = useStarts(day, picked.length ? { serviceIds: picked, ...(len === null ? {} : { durationMin: len }) } : null);
  // a time from the list counts while it is still in the list (the services may change); a typed one always
  const chosen = pick && (pick.typed || !!starts?.some((s) => s.start === pick.at)) ? pick.at : null;
  const extra = starts?.find((s) => s.start === chosen)?.extraCents ?? 0;

  // look up his clients as he types (a phone or a name)
  const lookFor = client ? "" : phone.replace(/\D/g, "").length >= 3 ? phone : name.trim().length >= 2 ? name : "";
  useEffect(() => {
    if (!lookFor) return;
    let live = true;
    const t = setTimeout(() => {
      findMyClients(lookFor).then(
        (r) => live && setHits(r),
        () => live && setHits([]),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [lookFor]);
  const shown = lookFor ? hits : [];

  const lines = picked.map((id) => offers.find((o) => o.id === id)).filter((o): o is Offer => !!o);
  const usual = lines.reduce((n, o) => n + o.durationMin, 0);
  const minutes = len ?? usual;
  const room = around && pick ? roomAt(pick.at, around.busy, startOfDay(addDays(day, 1), tz), around.tidy) : null;
  /** Other services: a length set by hand grows and shrinks with them. */
  const pickServices = (ids: string[]) => {
    const next = ids.reduce((n, id) => n + (offers.find((o) => o.id === id)?.durationMin ?? 0), 0);
    setLen(len === null || !ids.length ? null : lengthAfter(len, usual, next));
    setPicked(ids);
    setWarn(null);
  };
  /** − and +: the time tapped stays, also past his hours (the server asks then). */
  const setLength = (n: number) => {
    setLen(n === usual ? null : n);
    setPick((p) => p && { ...p, typed: true });
    setWarn(null);
    setProblem(null);
  };
  const cents = lines.reduce((n, o) => n + o.priceCents, 0) + extra;
  const hasClient = !!client || !!phone.trim() || !!name.trim();

  const changeDay = (d: string) => {
    setDay(d);
    setPick(null);
    setWarn(null);
    setProblem(null);
  };

  const book = async (force: boolean) => {
    if (chosen === null) return;
    setBusy(true);
    setProblem(null);
    try {
      const r = await bookVisit({
        start: chosen,
        serviceIds: picked,
        ...(len === null ? {} : { durationMin: len }),
        clientId: client?.id ?? null,
        name: client ? "" : name,
        phone: client ? "" : phone,
        note,
        sms,
        key: key.current,
        force,
      });
      if (r.ok) return onDone(B.book.booked(`${dateWords(day, B.lang, { weekday: "short", day: "numeric", month: "short" })}, ${hm(r.start, tz)}`), day);
      const p = problemOf(B, r);
      setWarn(p.warn ?? null);
      setProblem(p.problem ?? null);
    } catch {
      setProblem(B.error);
    } finally {
      setBusy(false);
    }
  };

  const bar = (
    <>
      {(warn || problem) && (
        <p className="adm-err" role="alert">
          {warn ?? problem}
        </p>
      )}
      {warn ? (
        <div className="adm-bar-row">
          <button type="button" className="adm-btn adm-btn-ghost adm-btn-auto" onClick={() => setWarn(null)}>
            {B.cancel}
          </button>
          <button type="button" className="adm-btn adm-btn-lime adm-btn-auto" disabled={busy} onClick={() => void book(true)}>
            {B.book.anyway}
          </button>
        </div>
      ) : (
        <div className="adm-bar-row">
          <div className="sum">
            {lines.length ? (
              <>
                <b>{eur(cents)}</b>
                <small>
                  {minsText(minutes, B.h, B.min)}
                  {chosen !== null && ` · ${hm(chosen, tz)}–${hm(chosen + minutes * MIN, tz)}`}
                </small>
              </>
            ) : (
              <small>{B.book.pickServices}</small>
            )}
          </div>
          <button type="button" className="adm-btn adm-btn-lime" disabled={busy || !lines.length || chosen === null || !hasClient} onClick={() => void book(false)}>
            {B.book.book}
          </button>
        </div>
      )}
    </>
  );

  return (
    <BSheet title={B.book.new} onClose={onClose} bar={bar}>
      <div className="adm-field">
        <span>{B.book.services}</span>
        <div className="adm-svcs" role="group" aria-label={B.book.services}>
          {offers.map((o) => {
            const on = picked.includes(o.id);
            return (
              <button
                key={o.id}
                type="button"
                aria-pressed={on}
                onClick={() => pickServices(on ? picked.filter((x) => x !== o.id) : [...picked, o.id])}
              >
                <span className="bx-tick">
                  <TickIcon />
                </span>
                <span className="n">{pick3(o.name, B.lang)}</span>
                <small>
                  {minsText(o.durationMin, B.h, B.min)} · {eur(o.priceCents)}
                </small>
              </button>
            );
          })}
        </div>
      </div>

      <DayPick date={day} today={today} onChange={changeDay} />
      {picked.length > 0 && (
        <TimePick
          key={day}
          date={day}
          tz={tz}
          starts={starts}
          value={chosen}
          onChange={(at, typed) => {
            setPick(at === null ? null : { at, typed });
            setWarn(null);
          }}
        />
      )}

      {picked.length > 0 && may.length && (
        <div className="ev-card">
          <LengthRow w={EDIT_WORDS[B.lang]} len={minutes} usual={usual} max={room && !room.taken ? room.max : undefined} wheel={wheel} onWheel={setWheel} onChange={setLength} />
          <RoomNote w={EDIT_WORDS[B.lang]} tz={tz} len={minutes} room={room} />
        </div>
      )}

      {client ? (
        <div className="adm-field">
          <span>{B.book.client}</span>
          <div className="adm-client">
            <span className="n">
              <b>{client.name}</b>
              <small>{client.phone ?? B.book.walkIn}</small>
            </span>
            <button type="button" className="adm-txt lime" onClick={() => setClient(null)}>
              {B.book.pickAnother}
            </button>
          </div>
        </div>
      ) : (
        <>
          <label className="adm-field">
            <span>{B.book.phone}</span>
            <input type="tel" inputMode="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </label>
          {shown.length > 0 && (
            <ul className="adm-hits">
              {shown.map((h) => (
                <li key={h.id}>
                  <button type="button" onClick={() => setClient({ id: h.id, name: h.name, phone: h.phone })}>
                    <span className="n">
                      <b>{h.name}</b>
                      <small>
                        {h.phone ?? B.book.walkIn} · {B.book.visitsN(h.visits)}
                      </small>
                    </span>
                    <TickIcon />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <label className="adm-field">
            <span>{shown.length ? B.book.newClientName : B.book.name}</span>
            <input autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </label>
        </>
      )}

      <label className="adm-field">
        <span>{B.book.note}</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
      </label>
      <label className="adm-toggle">
        <span>{B.book.sms}</span>
        <input type="checkbox" role="switch" className="adm-sw" checked={sms} onChange={(e) => setSms(e.target.checked)} />
      </label>
    </BSheet>
  );
}

/** «Отменить запись»: the reason first, one of three or his own; the owner reads it. Over the visit's page. */
export function CancelSheet({ v, tz, onClose, onDone }: { v: BVisit; tz: string; onClose: () => void; onDone: (text: string) => void }) {
  const B = useB();
  /** the reason chosen; `null`: «Своя причина», written below */
  const [pick, setPick] = useState<string | null | undefined>(undefined);
  const [own, setOwn] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const reason = (pick === null ? own : (pick ?? "")).trim();

  const cancel = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const r = await cancelVisit(v.id, reason);
      if (r === "cancelled" || r === "already") return onDone(B.book.cancelled);
      setProblem(r === "reason" ? B.book.needReason : B.book.gone);
    } catch {
      setProblem(B.error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetFrame
      title={B.book.cancelTitle}
      sub={`${v.clientName} · ${cap(dateWords(localParts(v.start, tz).date, B.lang, { weekday: "short", day: "numeric", month: "long" }))}, ${hm(v.start, tz)}`}
      close={B.close}
      onClose={onClose}
      foot={
        <>
          {problem && (
            <p className="ev-err" role="alert">
              {problem}
            </p>
          )}
          <button type="button" className="vs-btn is-red" disabled={busy || reason.length < 3} onClick={() => void cancel()}>
            {B.book.cancelGo}
          </button>
        </>
      }
    >
      <p className="vs-say">{B.book.reasonHint}</p>
      <div role="group" aria-label={B.book.reason}>
        {[...B.book.reasons, null].map((r) => (
          <button key={r ?? ""} type="button" className="vs-pick" aria-pressed={pick === r} onClick={() => setPick(r)}>
            {r ?? B.book.ownReason}
            <i aria-hidden="true" />
          </button>
        ))}
      </div>
      {pick === null && <textarea className="vs-own" rows={2} maxLength={300} value={own} aria-label={B.book.ownReason} autoFocus onChange={(e) => setOwn(e.target.value)} />}
      <p className="vs-say">{B.book.letterHint}</p>
    </SheetFrame>
  );
}
