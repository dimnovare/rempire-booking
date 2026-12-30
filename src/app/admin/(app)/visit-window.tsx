"use client";

/**
 * A visit's window: what opens on a tap on a visit in the journal
 * (calendar.tsx) and on the pencil of «Записи» (records/).
 *
 * **From 900px** it is the visit window of the product we follow, as the
 * design board «Окно визита» draws it (docs/reference-looks.md, «The visit
 * window: built»): a drawer from the right over the dimmed page, a round
 * «›» on its seam, 1200px of content on #f7f9fc in three columns and a
 * white 64px foot. Escape, the seam and the dark side close it without
 * asking, as there.
 *   left    the barber, the bin (cancel), the day and time, «Изменить»
 *           (barber, date, time in place), «Комментарий к записи» (the staff
 *           note), and three tiles that slide a panel over the column:
 *           «Расширенные поля», «Уведомления о визите», «История изменений»;
 *   centre  the status chips (they write at once), the visit's services,
 *           «К оплате», and «Услуги» / «Товары»: the service cards add and
 *           take away a service, a product is sold to this client;
 *   right   the client («new» after his name on his first visit here,
 *           new-tag.tsx): «Написать:», his card's tiles, «Не посещал N
 *           дней», «Примечание о клиенте», his comments and a new one,
 *           «Статистика», «Данные записи»;
 *   foot    «Запись», and «Сохранить изменения» once something changed,
 *           with the «anyway» question above it.
 * What the columns show beside the visit is read when it opens
 * (visitWindowAction → src/lib/admin/visit-window.ts). The frame, the chips,
 * the tiles and the service cards are visit-parts.tsx's: «Новая запись»
 * (new-visit.tsx) is the same window.
 *
 * **On a phone** it is the one visit sheet the barber's day has too
 * (visit-sheet.tsx; Dim, decision round 11): the phone and the card, the
 * notes, the four chips, the lines with «+ Добавить услугу», «Итого», the
 * payment drawn but not working yet, «Перенести» and the cancel.
 *
 * What the login may do comes as `may` (calendar.ts, CalMay): a control it
 * has no right to is not drawn, and the actions ask the same rights again.
 *
 * A cancelled visit («Записи» opens one) says who cancelled it and when,
 * beside «Отменён» (Dim, round 19): «Отменил: Слава (администратор)» or
 * «Клиент отменил запись», from its history's «cancel» row, in the words
 * the barber's push has (src/lib/cancelled-by.ts).
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { CalendarData, CalMay, CalVisit } from "@/lib/admin/calendar";
import { momentAt } from "@/lib/admin/grid";
import type { RecordMaker } from "@/lib/admin/records";
import type { VisitExtras, WindowLog } from "@/lib/admin/visit-window";
import { cancelledByText } from "@/lib/cancelled-by";
import { shownName } from "@/lib/client-anon";
import type { Locale } from "@/lib/i18n";
import { euroText } from "@/lib/money";
import { addDays, startOfDay } from "@/lib/tz";
import { lengthAfter, usualLength } from "@/lib/visit-length";
import { Ava, BinIcon, CaretIcon, PencilIcon, PlusIcon } from "../icons";
import { useA } from "../lang";
import { cancelVisit, remindNowAction, setVisitStatus, updateVisit, visitFreeDays, visitStarts, visitWindowAction } from "./actions";
import { addCommentAction } from "./clients/actions";
import { useFrame } from "./frame";
import { findProductsAction, sellAction, type FrameProduct } from "./frame-actions";
import { BlackBand, CountChips, countWords } from "./client-marks";
import { euro } from "./journal-bar";
import { NewTag } from "./new-tag";
import { newRef } from "./sale-drawer";
import { Sheet } from "./sheet";
import { EditVisit, LengthRow } from "./edit-visit";
import { savedText } from "./edit-toast";
import { EDIT_WORDS, lengthText } from "./edit-words";
import { useWide } from "./tab-state";
import { useCloser } from "./use-closer";
import { useStatus } from "./use-status";
import { roomAt, type Busy } from "./visit-room";
import { VisitSheetView } from "./visit-sheet";
import { backOf, type VisitBack } from "./visit-undo";
import {
  BarNote,
  CAME,
  Cards,
  CHIP,
  chipOf,
  Chips,
  dayOf,
  fmt,
  initials,
  MayProvider,
  MIN,
  minutesOf,
  offered,
  Slide,
  StaffPicker,
  svg,
  Tiles,
  timeOf,
  useMay,
  VwFrame,
  type Chip,
  type Tile,
} from "./visit-parts";

type PanelProps = {
  v: CalVisit;
  data: CalendarData;
  onClose: () => void;
  /** «Перенести»: the journal's grid takes the new time. Not offered where there is no grid («Записи») */
  onMove?: () => void;
  /** saved or cancelled: the window closes and says so; `back`: how the visit was before, for the toast's «Вернуть» (visit-undo.ts) */
  onDone: (text: string, back?: VisitBack) => void;
  /** a status, a sale or a comment was written while the window stays open */
  onChanged?: () => void;
};

/**
 * The visit's window on its own, for a page that is not the calendar: the
 * pencil of «Записи» (records/) opens the very same window. `data` holds the
 * one visit with the barbers and services its form picks from
 * (src/lib/admin/calendar.ts, loadVisitData). There is no grid to tap a new
 * time on here, so «Перенести» is not offered: «Изменить» moves it.
 */
export function VisitWindow({ may, ...props }: Omit<PanelProps, "onMove"> & { may: CalMay }) {
  return (
    <MayProvider value={may}>
      <VisitPanel {...props} />
    </MayProvider>
  );
}

/** The wide window from 900px, the bottom sheet below it. */
export function VisitPanel(props: PanelProps) {
  return useWide() ? <VisitDrawer {...props} /> : <VisitSheet {...props} />;
}

/* ---------- the window from 900px ---------- */

/**
 * Who cancelled a cancelled visit and when, from its history: «Отменил:
 * Слава (администратор) · 12.12 14:03», «Клиент отменил запись · … ·
 * поздно» (src/lib/late.ts). ''
 * while the history is not read yet, and when nobody is named (a cancel by
 * the system, a row from before the audit named logins).
 */
function cancelledNote(log: readonly WindowLog[] | undefined, lang: Locale, intl: string, tz: string, late: string): string {
  const r = log?.find((x) => x.action === "cancel");
  if (!r) return "";
  const who = cancelledByText(r.by.kind === "client" ? "client" : r.by.kind === "user" ? { name: r.by.name, role: r.role ?? "" } : null, lang);
  return who ? `${who} · ${fmt(intl, tz, { day: "2-digit", month: "2-digit" }).format(r.at)} ${timeOf(tz, r.at)}${r.late ? ` · ${late}` : ""}` : "";
}

type Look = "idle" | "looking" | "nothing" | "shop_down" | "not_configured";
const DELAY = 300;


function VisitDrawer({ v, data, onClose, onMove, onDone, onChanged }: PanelProps) {
  const A = useA();
  const W = A.win;
  const may = useMay();
  const frame = useFrame();
  const tz = data.tz;

  // the status as it is now: written here at once, and taken anew when the journal's data comes again
  const [st, setSt] = useState({ status: v.status, confirmed: v.confirmed });
  const [seen, setSeen] = useState({ status: v.status, confirmed: v.confirmed });
  if (seen.status !== v.status || seen.confirmed !== v.confirmed) {
    setSeen({ status: v.status, confirmed: v.confirmed });
    setSt({ status: v.status, confirmed: v.confirmed });
  }
  // a cancelled visit («Записи» opens one) is only shown: nothing about it can change
  const gone = st.status === "cancelled";
  // a visit the client has come to has rights of its own
  const came = CAME.has(st.status);
  const canEdit = !gone && may.edit && (!came || may.editCame);
  const canMove = !gone && !!onMove && may.move && (!came || may.editCame);
  const canCancel = !gone && (came ? may.cancelCame : may.cancel);
  const staffById = (id: string) => data.staff.find((s) => s.id === id);

  // the form: barber, day, time; services; the staff note
  const [sid, setSid] = useState(v.staffId);
  const [day, setDay] = useState(() => dayOf(tz, v.start));
  const [time, setTime] = useState(() => timeOf(tz, v.start));
  const [picked, setPicked] = useState(() => v.services.map((s) => s.serviceId));
  const [note, setNote] = useState(v.staffNote);
  // a field not touched here follows the journal's data: a visit opened again right after a save can still come as it
  // was before it, and «Сохранить изменения» would write the old services back
  const [read, setRead] = useState(v);
  if (read !== v) {
    const ids = (x: typeof v) => x.services.map((s) => s.serviceId);
    setRead(v);
    if (sid === read.staffId) setSid(v.staffId);
    if (day === dayOf(tz, read.start) && time === timeOf(tz, read.start)) {
      setDay(dayOf(tz, v.start));
      setTime(timeOf(tz, v.start));
    }
    if (picked.join() === ids(read).join()) setPicked(ids(v));
    if (note === read.staffNote) setNote(v.staffNote);
  }
  // the length set by hand here; null: it follows from the rest, as the server counts it (usualLength)
  const [len, setLen] = useState<number | null>(null);
  const [wheel, setWheel] = useState(false);
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [tile, setTile] = useState<Tile | null>(null);
  const [tab, setTab] = useState<"services" | "goods">("services");
  const [find, setFind] = useState("");
  const [openLine, setOpenLine] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  // «Отправить напоминание сейчас» (the test run only, src/lib/remind-now.ts): its answer under the button
  const [remind, setRemind] = useState<{ busy: boolean; say: string }>({ busy: false, say: "" });

  // what the columns show beside the visit, read when the window opens and again after a change here
  const [extras, setExtras] = useState<VisitExtras | "failed" | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    visitWindowAction(v.id).then(
      (r) => live && setExtras(r ?? "failed"),
      () => live && setExtras("failed"),
    );
    return () => {
      live = false;
    };
  }, [v.id, again]);
  const x = extras && extras !== "failed" ? extras : null;
  // a cancelled visit says who cancelled it, once its history is read
  const goneNote = gone ? cancelledNote(x?.log, A.lang, A.intl, tz, A.marks.lateWord) : "";
  const client = x?.client ?? null;
  const changed = () => {
    setAgain((n) => n + 1);
    onChanged?.();
  };
  const sendReminder = async () => {
    setRemind({ busy: true, say: "" });
    const r = await remindNowAction(v.id).catch(() => null);
    if (r?.extras) setExtras(r.extras);
    const res = r?.result;
    const names = (cs: string[]) => cs.map((c) => A.clients.card.channels[c] ?? c).join(", ");
    const say = !res
      ? A.error
      : !res.ok
        ? (W.remindNo[res.code] ?? A.error)
        : [
            res.went.length ? W.remindSent(names(res.went)) : "",
            res.logged.length ? W.remindLogged(names(res.logged)) : "",
            res.failed.length ? W.remindFailed(names(res.failed)) : "",
          ]
            .filter(Boolean)
            .join(" ") || A.error;
    setRemind({ busy: false, say });
  };

  // Escape closes a menu first, then the whole window, without asking (as the tool we follow: VwFrame)
  const escape = () => {
    if (!menu) return false;
    setMenu(false);
    return true;
  };

  /* ---- the visit as the form has it ---- */
  const bookedIds = v.services.map((s) => s.serviceId);
  const lineOf = (id: string) => {
    const booked = sid === v.staffId ? v.services.find((s) => s.serviceId === id) : undefined;
    if (booked) return { id, name: booked.name, cents: booked.priceCents, minutes: booked.durationMin };
    const s = data.services.find((o) => o.id === id);
    const o = s?.offers[sid];
    return { id, name: s?.name ?? {}, cents: o?.[0] ?? s?.priceCents ?? 0, minutes: o?.[1] ?? s?.durationMin ?? 0 };
  };
  const lines = picked.map(lineOf);
  const wasLen = Math.round((v.end - v.start) / MIN);
  const kept = v.services.reduce((n, s) => n + s.durationMin, 0);
  const sumNow = lines.reduce((n, l) => n + l.minutes, 0);
  const follows = usualLength({ now: wasLen, kept, next: sumNow, services: picked.join() !== bookedIds.join(), staff: sid !== v.staffId });
  const length = len ?? follows;
  const startMin = minutesOf(time);
  const start = Number.isFinite(startMin) ? momentAt(day, startMin, tz) : v.start;
  const toPay = lines.reduce((n, l) => n + l.cents, 0) + v.extraCents;

  const lenEdit = canEdit && may.length;
  const dirty =
    canEdit && ((may.moveWindow && (sid !== v.staffId || day !== dayOf(tz, v.start) || time !== timeOf(tz, v.start))) || (may.services && picked.join() !== bookedIds.join()) || (lenEdit && length !== wasLen) || (may.note && note !== v.staffNote));
  const near = useNear(v, data, sid, day, lenEdit);
  const room = near && roomAt(start, near, startOfDay(addDays(day, 1), tz), Math.max(0, (v.blockedUntil - v.end) / MIN));
  const W2 = EDIT_WORDS[A.lang];
  const till = timeOf(tz, start + length * MIN);
  const next = room?.next == null ? "" : timeOf(tz, room.next);
  // what stops it, in a line under − and +
  const lenNote = !room || room.next === null ? W2.ends(till) : room.taken ? W2.taken : length > room.max ? W2.over(next) : length === room.max ? W2.full(next) : W2.endsRoom(till, lengthText(W2, room.max - length));
  const svcEdit = canEdit && may.services;
  const toggle = (id: string) => {
    if (!svcEdit) return;
    const ids = picked.includes(id) ? (picked.length > 1 ? picked.filter((x) => x !== id) : picked) : [...picked, id];
    // a length set by hand grows and shrinks with the services
    if (len !== null) setLen(lengthAfter(len, sumNow, ids.map(lineOf).reduce((n, l) => n + l.minutes, 0)));
    setPicked(ids);
  };

  /* ---- what it writes ---- */
  const problemText = (code: string, field?: string) =>
    code === "overlap" ? A.visit.overlap : code === "not_offered" ? A.visit.notOffered : code === "invalid" ? A.visit.invalid(field) : code === "forbidden" ? A.rights.refused : A.error;

  const chip = async (c: Chip) => {
    if (c === chipOf(st.status, st.confirmed)) return;
    const [status, confirmed] = CHIP[c];
    setBusy(true);
    setProblem(null);
    try {
      if (await setVisitStatus(v.id, status, confirmed)) {
        setSt({ status, confirmed });
        frame.say(W.chips[c]);
        changed();
      } else setProblem(A.error);
    } catch {
      setProblem(A.error);
    } finally {
      setBusy(false);
    }
  };

  // exactly the phone's save: only what this login may change is sent, and the «anyway» question in the foot
  const save = async (force: boolean) => {
    setBusy(true);
    setProblem(null);
    try {
      const r = await updateVisit(v.id, {
        ...(may.moveWindow ? { staffId: sid, start } : {}),
        ...(may.services ? { serviceIds: picked } : {}),
        ...(len !== null && len !== follows ? { durationMin: len } : {}),
        ...(may.note ? { staffNote: note } : {}),
        force,
      });
      if (r.ok) {
        const place = r.start !== v.start || sid !== v.staffId;
        const services = picked.join() !== bookedIds.join();
        const back = backOf(v, may, { place, services, length: r.end - r.start !== v.end - v.start, note: note !== v.staffNote });
        // a comment alone is changed back in its own field
        return onDone(A.saved, place || services || r.end - r.start !== v.end - v.start ? back : undefined);
      }
      if (r.code === "outside_hours" || r.code === "time_off") setWarn(r.code === "time_off" ? A.visit.overBlock : A.visit.outsideHours);
      else setProblem(problemText(r.code, r.field));
    } catch {
      setProblem(A.error);
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    try {
      const r = await cancelVisit(v.id);
      if (r === "cancelled" || r === "already") return onDone(A.cal.cancelled);
      setProblem(r === "forbidden" ? A.rights.refused : A.error);
    } catch {
      setProblem(A.error);
    }
    setBusy(false);
  };

  /* ---- the formats ---- */
  const dayText = fmt(A.intl, tz, { day: "numeric", month: "long" }).format(start);
  const thisYear = new Date().getFullYear();
  /** «16.11 08:51»; another year's with its year */
  const stamp = (ms: number) => {
    const year = Number(fmt("en-GB", tz, { year: "numeric" }).format(ms));
    return `${fmt(A.intl, tz, { day: "2-digit", month: "2-digit", ...(year !== thisYear ? { year: "numeric" } : {}) }).format(ms)} ${timeOf(tz, ms)}`;
  };
  const maker = (by: RecordMaker) => (by.kind === "client" ? A.records.madeByClient : by.kind === "user" ? by.name : by.kind === "import" ? A.records.madeByImport : A.records.madeBySalon);
  const logText = (r: WindowLog) => {
    if (r.action !== "status") return `${W.log[r.action] ?? r.action}${r.late ? ` · ${A.marks.lateWord}` : ""}`;
    const s = r.status ?? "";
    return `${W.log.status}: ${s === "done" ? A.visit.status.done : s === "booked" || s === "pending" ? W.chips[r.confirmed ? "confirmed" : "booked"] : s in CHIP ? W.chips[s as Chip] : (A.visit.status[s] ?? s)}`;
  };

  const staff = staffById(sid) ?? staffById(v.staffId);
  const phone = v.clientPhone;
  const digits = phone && may.call && !phone.includes("•") ? phone.replace(/\D/g, "") : "";
  const cardHref = `/admin/clients/${v.clientId}`;
  const current = chipOf(st.status, st.confirmed);
  const K = A.clients.card;

  const acts = warn ? (
    <>
      <BarNote problem={problem} warn={warn} />
      <button type="button" className="vw-btn" onClick={() => setWarn(null)}>
        {A.cancel}
      </button>
      <button type="button" className="vw-btn vw-btn-main" disabled={busy} onClick={() => void save(true)}>
        {A.visit.anywayMove}
      </button>
    </>
  ) : (
    <>
      <BarNote problem={problem} warn={null} />
      {!gone && canMove && (
        <button type="button" className="vw-btn" onClick={onMove}>
          {A.visit.move}
        </button>
      )}
      {!gone && canEdit && (
        <button type="button" className="vw-btn vw-btn-main" disabled={busy || !dirty || !picked.length} onClick={() => void save(false)}>
          {A.visit.saveChanges}
        </button>
      )}
    </>
  );

  return (
    <VwFrame label={shownName(v.clientName, A.clients.anonName)} title={W.title} acts={acts} onClose={onClose} onEscape={escape}>
      {/* ---------------- left: the barber and the time ---------------- */}
      <section className="vw-col vw-left" aria-label={W.cols.visit}>
        <div className="vw-main" inert={tile !== null}>
          <div className="vw-who">
            <Ava src={staff?.photoUrl} name={staff?.name ?? "?"} />
            <span className="txt">
              <b>{staff?.name}</b>
              <small>{A.pick(staff?.role)}</small>
            </span>
            {canCancel && (
              <button type="button" className="vw-ibtn" aria-label={A.visit.cancelVisit} aria-expanded={asking} onClick={() => setAsking(!asking)}>
                <BinIcon />
              </button>
            )}
          </div>
          {asking && (
            <div className="vw-ask" role="alert">
              <p>{A.visit.cancelSure}</p>
              <button type="button" className="vw-btn vw-btn-warn" disabled={busy} onClick={() => void cancel()}>
                {A.visit.cancelYes}
              </button>
              <button type="button" className="vw-btn" onClick={() => setAsking(false)}>
                {A.visit.keep}
              </button>
            </div>
          )}
          <div className="vw-when">
            <svg {...svg(18)} className="ic">
              <rect x="4" y="5" width="16" height="15" rx="2" />
              <path d="M4 10h16M9 3v4M15 3v4" />
            </svg>
            <span className="txt">
              <b>{dayText}</b>
              <small>
                {timeOf(tz, start)}–{timeOf(tz, start + length * MIN)} · {A.mins(length)}
              </small>
            </span>
          </div>
          {canEdit && may.moveWindow &&
            (editing ? (
              <div className="vw-move">
                <label className="vw-field">
                  <span>{W.barber}</span>
                  <select value={sid} onChange={(e) => setSid(e.target.value)}>
                    {data.staff
                      .filter((s) => s.active || s.id === v.staffId)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="vw-field">
                  <span>{A.visit.date}</span>
                  <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
                </label>
                <label className="vw-field">
                  <span>{A.visit.time}</span>
                  <input type="time" value={time} step={300} onChange={(e) => setTime(e.target.value)} />
                </label>
              </div>
            ) : (
              <button type="button" className="vw-btn vw-wide" onClick={() => setEditing(true)}>
                <PencilIcon size={14} />
                {W.edit}
              </button>
            ))}

          {lenEdit && (
            <div className="vw-field vw-len">
              <span aria-hidden="true">{W2.length}</span>
              <LengthRow w={W2} len={length} usual={sumNow} max={room && !room.taken ? room.max : undefined} wheel={wheel} onWheel={setWheel} onChange={setLen} disabled={busy} />
              <small className={room && length >= room.max && room.next !== null ? (length > room.max ? "is-over" : "is-full") : undefined} role="status">
                {lenNote}
              </small>
            </div>
          )}

          <p className="vw-dim vw-pinned">{W.pinned}</p>
          <label className="vw-field">
            <span>{W.staffNote}</span>
            <textarea rows={4} value={note} maxLength={2000} readOnly={!canEdit || !may.note} onChange={(e) => setNote(e.target.value)} />
          </label>

          <Tiles tiles={TILES} open={tile} onOpen={setTile} />
        </div>

        {tile && (
          <Slide tile={tile} onHide={() => setTile(null)}>
            {tile === "fields" && (
              <>
                <div className="vw-pair">
                  <span className="vw-dim">{W.clientComment}</span>
                  <p>{v.comment || W.none}</p>
                </div>
                <label className="vw-field">
                  <span>{W.staffNote}</span>
                  <textarea rows={6} value={note} maxLength={2000} readOnly={!canEdit || !may.note} onChange={(e) => setNote(e.target.value)} />
                </label>
              </>
            )}
            {tile === "notify" && (
              <>
                <p>{v.reminder ? W.reminderOn : W.reminderOff}</p>
                {x?.remindNow && !gone && (
                  <div className="vw-remind">
                    <button type="button" className="adm-btn adm-btn-line" disabled={remind.busy} onClick={sendReminder}>
                      {W.remindNow}
                    </button>
                    <p className="vw-dim">{W.remindNowHint}</p>
                    {remind.say && <p role="status">{remind.say}</p>}
                  </div>
                )}
                {!x ? (
                  <p className="vw-dim">{extras === "failed" ? A.error : A.loading}</p>
                ) : x.messages.length ? (
                  <ul className="vw-list">
                    {x.messages.map((m) => (
                      <li key={m.id}>
                        <b>{K.kinds[m.kind] ?? m.kind}</b>
                        <small>
                          {K.channels[m.channel] ?? m.channel} · {K.statuses[m.status] ?? m.status} · {stamp(m.at)}
                        </small>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="vw-dim">{W.noMessages}</p>
                )}
              </>
            )}
            {tile === "log" &&
              (!x ? (
                <p className="vw-dim">{extras === "failed" ? A.error : A.loading}</p>
              ) : x.log.length ? (
                <ul className="vw-list">
                  {x.log.map((r, i) => (
                    <li key={i}>
                      <b>{logText(r)}</b>
                      <small>
                        {stamp(r.at)} · {maker(r.by)}
                      </small>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="vw-dim">{W.noLog}</p>
              ))}
          </Slide>
        )}
      </section>

      {/* ---------------- centre: the status, the services, the products ---------------- */}
      <section className="vw-col vw-mid" aria-label={W.cols.services}>
        {gone ? (
          <>
            <p className="vw-gone">
              <span className="adm-tag warn">{A.visit.status.cancelled}</span>
            </p>
            {goneNote && <p className="vw-gone-by">{goneNote}</p>}
          </>
        ) : (
          <Chips current={current} disabled={() => busy || !canEdit} onPick={(c) => void chip(c)} />
        )}

        <ul className="vw-lines">
          {lines.map((l) => (
            <li key={l.id} className={openLine === l.id ? "is-open" : undefined}>
              <button type="button" aria-expanded={openLine === l.id} aria-label={W.serviceOf(A.pick(l.name))} onClick={() => setOpenLine(openLine === l.id ? null : l.id)}>
                <span className="n">{A.pick(l.name)}</span>
                <span className="p">
                  {euro(l.cents)}
                  <CaretIcon />
                </span>
              </button>
              {openLine === l.id && (
                <div className="vw-line-more">
                  <span className="vw-dim">
                    {A.mins(l.minutes)} · {staff?.name}
                  </span>
                  {svcEdit && picked.length > 1 && (
                    <button type="button" className="vw-btn" onClick={() => toggle(l.id)}>
                      {W.removeService}
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
          {v.extraCents > 0 && (
            <li className="is-sp">
              <div>
                <span className="n">{A.visit.special}</span>
                <span className="p">+{euro(v.extraCents)}</span>
              </div>
            </li>
          )}
        </ul>

        {/* «Оплатить» and the «Платёжная политика» banner are not drawn: payments wait for Renat's answer on finance */}
        <div className="vw-pay">
          <span className="vw-dim">{W.toPay}</span>
          <b>{euro(toPay)}</b>
        </div>

        {!gone && may.sell && (
          <div className="vw-tabs" role="group" aria-label={W.tabs}>
            <button type="button" aria-pressed={tab === "services"} onClick={() => setTab("services")}>
              {W.tabServices}
            </button>
            <button type="button" aria-pressed={tab === "goods"} onClick={() => setTab("goods")}>
              {W.tabGoods}
            </button>
          </div>
        )}
        {tab === "goods" && !gone && may.sell ? (
          <Goods v={v} onSold={changed} />
        ) : (
          <Cards
            data={data}
            sid={sid}
            picked={picked}
            last={client?.lastServiceIds ?? []}
            find={find}
            onFind={setFind}
            disabled={!svcEdit}
            onToggle={toggle}
          />
        )}
      </section>

      {/* ---------------- right: the client ---------------- */}
      <section className="vw-col vw-right" aria-label={W.cols.client}>
        {v.blacklist && <BlackBand w={A.marks} intl={A.intl} tz={tz} b={v.blacklist} />}
        <div className="vw-who">
          <span className="vw-ini" aria-hidden="true">
            {initials(shownName(v.clientName, A.clients.anonName))}
          </span>
          <span className="txt">
            {/* «new» on his first visit here, as on the journal's tile (new-tag.tsx) */}
            <span className="vw-name">
              <b>{shownName(v.clientName, A.clients.anonName)}</b>
              {v.firstVisit && <NewTag />}
            </span>
            {phone && <small>{phone}</small>}
            {/* booked online with no SMS code, as none could be sent (051) */}
            {phone && v.phoneUnconfirmed && <span className="vw-tag vw-unconf">{A.vs.phoneUnconfirmed}</span>}
          </span>
          {client?.card && (
            <Link className="vw-txt" href={cardHref} prefetch={false} aria-label={W.editClient}>
              <PencilIcon size={14} />
              {W.edit}
            </Link>
          )}
        </div>

        {digits && (
          <div className="vw-write">
            <span className="vw-dim">{W.write}</span>
            <a className="vw-round wa" href={`https://wa.me/${digits}`} target="_blank" rel="noopener noreferrer" aria-label={W.whatsapp}>
              <svg {...svg(14)} strokeWidth={2}>
                <path d="M4 20l1.5-4A8 8 0 1112 20a8 8 0 01-4-1z" />
              </svg>
            </a>
            <a className="vw-round tg" href={`https://t.me/+${digits}`} target="_blank" rel="noopener noreferrer" aria-label={W.telegram}>
              <svg {...svg(14)} strokeWidth={2}>
                <path d="M21 4L3 11l6 2 2 6 3-4 4 3z" />
              </svg>
            </a>
          </div>
        )}

        {client?.card && (
          <div className="vw-cards3">
            <Link className="vw-tile" href={cardHref} prefetch={false}>
              {W.profile}
            </Link>
            {client.card.history && (
              <Link className="vw-tile" href={`${cardHref}?tab=history`} prefetch={false}>
                {W.history}
              </Link>
            )}
            <div className="vw-menu-wrap">
              <button type="button" className="vw-tile" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
                {W.more}
              </button>
              {menu && (
                <div className="vw-menu" role="menu" aria-label={W.more}>
                  <Link role="menuitem" href={`${cardHref}?tab=messages`} prefetch={false}>
                    {K.tabs.messages}
                  </Link>
                  {client.card.notify && (
                    <Link role="menuitem" href={`${cardHref}?tab=notify`} prefetch={false}>
                      {K.tabs.notify}
                    </Link>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        <CountChips w={A.marks} c={v.counts} />
        {client?.awayDays != null && <span className="vw-tag">{W.away(client.awayDays)}</span>}

        <div className="vw-pair">
          <span className="vw-dim">{W.clientNote}</span>
          <p>{v.clientNote || W.none}</p>
        </div>

        {client && (client.comments.length > 0 || client.commentAdd) && (
          <>
            <h3 className="vw-h">{W.extra}</h3>
            {client.comments.length > 0 && (
              <ul className="vw-list">
                {client.comments.map((c) => (
                  <li key={c.id}>
                    <p>{c.text}</p>
                    <small>
                      {stamp(c.at)}
                      {c.author ? ` · ${c.author}` : ""}
                    </small>
                  </li>
                ))}
              </ul>
            )}
            {client.commentAdd && <AddNote clientId={v.clientId} onAdded={changed} />}
          </>
        )}

        {client?.stats && (
          <>
            <h3 className="vw-h">{W.stats}</h3>
            <dl className="vw-grid">
              <div>
                <dt>{W.statLast}</dt>
                <dd>{client.stats.lastVisit == null ? W.none : stamp(client.stats.lastVisit)}</dd>
              </div>
              <div>
                <dt>{W.statVisits}</dt>
                <dd>{client.stats.visits}</dd>
              </div>
              <div>
                <dt>{W.statNoShow}</dt>
                <dd>{client.stats.noShows}</dd>
              </div>
              <div>
                <dt>{W.statSold}</dt>
                <dd>{euro(client.stats.soldCents)}</dd>
              </div>
            </dl>
          </>
        )}

        <h3 className="vw-h">{W.data}</h3>
        {x ? (
          <dl className="vw-grid">
            <div>
              <dt>{W.created}</dt>
              <dd>{stamp(x.createdAt)}</dd>
            </div>
            <div>
              <dt>{W.source}</dt>
              <dd>{A.records.sources[x.source] ?? x.source}</dd>
            </div>
            <div>
              <dt>{W.by}</dt>
              <dd>{maker(x.by)}</dd>
            </div>
          </dl>
        ) : (
          <p className="vw-dim" role="status">
            {extras === "failed" ? A.error : A.loading}
          </p>
        )}
      </section>
    </VwFrame>
  );
}

/**
 * Who else is in that barber's column that day, for the room a visit has:
 * the journal's own data, and where it has none («Записи», another day) the
 * server's answer for the visit's own barber. null: not known, and then only
 * the server says «занято».
 */
function useNear(v: CalVisit, data: CalendarData, sid: string, day: string, on: boolean): Busy[] | null {
  const tz = data.tz;
  // the journal's data has every visit of its days, and the hours; the data of a window on its own has the one visit
  const here = data.dates.includes(day) && Object.keys(data.work).length > 0;
  const [got, setGot] = useState<{ day: string; busy: Busy[] } | null>(null);
  const ask = on && !here && sid === v.staffId;
  useEffect(() => {
    if (!ask) return;
    let live = true;
    visitStarts(v.id, day, {}).then(
      (r) => live && r.ok && setGot({ day, busy: r.busy }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [ask, v.id, day]);
  if (here) return data.visits.filter((o) => o.id !== v.id && o.staffId === sid && dayOf(tz, o.start) === day).map((o) => ({ from: o.start, to: o.blockedUntil, name: o.clientName }));
  return ask && got?.day === day ? got.busy : null;
}

/** The visit's tiles: its extra fields, its messages, its history. */
const TILES = ["fields", "notify", "log"] as const satisfies readonly Tile[];

/**
 * «Товары»: the shop's products by a name or a barcode, through the shop
 * link (the same search as «Продажа товара»: one list of products, the
 * shop's). A product picked is sold to this client by the visit's barber
 * with the same action as «Продажа товара» (frame-actions.ts, sellAction),
 * after one more press that says the price.
 */
function Goods({ v, onSold }: { v: CalVisit; onSold: () => void }) {
  const A = useA();
  const W = A.win;
  const S = A.sale;
  const frame = useFrame();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<FrameProduct[]>([]);
  const [look, setLook] = useState<Look>("idle");
  const [demo, setDemo] = useState(false);
  const [pick, setPick] = useState<FrameProduct | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const seq = useRef(0);
  // one ref per sale: kept while the same sale is sent again
  const ref = useRef<string | null>(null);

  useEffect(() => {
    const s = q.trim();
    if (s.length < 2) return;
    const n = ++seq.current;
    const t = window.setTimeout(async () => {
      setLook("looking");
      const r = await findProductsAction(s).catch(() => ({ ok: false, code: "shop_down" }) as const);
      if (n !== seq.current) return;
      if (!r.ok) {
        setFound([]);
        return setLook(r.code);
      }
      setDemo(r.demo);
      setFound(r.items);
      setLook(r.items.length ? "idle" : "nothing");
    }, DELAY);
    return () => window.clearTimeout(t);
  }, [q]);

  const sell = async () => {
    if (!pick || busy) return;
    setBusy(true);
    setErr("");
    ref.current ??= newRef();
    const r = await sellAction({ ref: ref.current, staffId: v.staffId, productId: pick.productId, variant: pick.variant, qty: 1, expectCents: pick.priceCents, clientId: v.clientId, at: null }).catch(() => null);
    setBusy(false);
    if (!r) return setErr(A.error);
    if (r.ok) {
      frame.say(W.sold(pick.title));
      ref.current = null;
      setPick(null);
      return onSold();
    }
    ref.current = null;
    if (r.code === "price_changed") {
      setPick({ ...pick, priceCents: r.unitCents });
      return setErr(S.priceChanged(euroText(r.unitCents)));
    }
    if (r.code === "invalid") return setErr(r.field === "forbidden" ? A.rights.refused : r.field === "staff" ? S.needSeller : A.error);
    setErr(r.code === "not_found" ? S.notFound : S.shopDown);
  };

  return (
    <>
      <label className="vw-search">
        <span className="sr">{W.searchGoods}</span>
        <input
          type="search"
          placeholder={S.search}
          autoComplete="off"
          maxLength={80}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            if (e.target.value.trim().length < 2) {
              seq.current++;
              setFound([]);
              setLook("idle");
            }
          }}
        />
      </label>
      {demo && <p className="vw-dim">{S.demo}</p>}
      {pick ? (
        <div className="vw-sell">
          <span className="txt">
            <b>{pick.title}</b>
            <small>{pick.stock == null ? euroText(pick.priceCents) : `${euroText(pick.priceCents)} · ${S.stock(pick.stock)}`}</small>
          </span>
          <button
            type="button"
            className="vw-btn"
            onClick={() => {
              ref.current = null;
              setPick(null);
              setErr("");
            }}
          >
            {A.cancel}
          </button>
          <button type="button" className="vw-btn vw-btn-main" disabled={busy} onClick={() => void sell()}>
            {W.sellFor(euroText(pick.priceCents))}
          </button>
        </div>
      ) : look === "looking" ? (
        <p className="vw-dim" role="status">
          {S.looking}
        </p>
      ) : look === "nothing" || look === "shop_down" || look === "not_configured" ? (
        <p className="vw-dim" role="status">
          {look === "nothing" ? S.nothing : look === "shop_down" ? S.shopDown : S.notConfigured}
        </p>
      ) : (
        found.length > 0 && (
          <ul className="vw-goods" aria-label={S.product}>
            {found.map((p) => (
              <li key={`${p.productId}:${p.variant}`}>
                <button
                  type="button"
                  onClick={() => {
                    ref.current = null;
                    setErr("");
                    setPick(p);
                  }}
                >
                  <span className="txt">
                    <b>{p.title}</b>
                    {p.stock != null && <small>{S.stock(p.stock)}</small>}
                  </span>
                  <span className="end">{euroText(p.priceCents)}</span>
                </button>
              </li>
            ))}
          </ul>
        )
      )}
      {err && (
        <p className="adm-err" role="alert">
          {err}
        </p>
      )}
    </>
  );
}

/** «+ Добавить примечание о клиенте»: a comment on his card, through the card's own action. */
function AddNote({ clientId, onAdded }: { clientId: string; onAdded: () => void }) {
  const A = useA();
  const W = A.win;
  const frame = useFrame();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!open)
    return (
      <button type="button" className="vw-txt vw-add" onClick={() => setOpen(true)}>
        <PlusIcon size={14} />
        {W.addNote}
      </button>
    );
  const add = async () => {
    setBusy(true);
    setErr("");
    const r = await addCommentAction(clientId, text).catch(() => null);
    setBusy(false);
    if (!r) return setErr(A.error);
    if (!r.ok) return setErr(r.field === "forbidden" ? A.rights.refused : A.visit.invalid(r.field));
    frame.say(W.noteAdded);
    setText("");
    setOpen(false);
    onAdded();
  };
  return (
    <div className="vw-note">
      <label className="vw-field">
        <span>{W.noteText}</span>
        <textarea rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {err && (
        <p className="adm-err" role="alert">
          {err}
        </p>
      )}
      <div className="vw-row">
        <button type="button" className="vw-btn" onClick={() => setOpen(false)}>
          {A.cancel}
        </button>
        <button type="button" className="vw-btn vw-btn-main" disabled={busy || !text.trim()} onClick={() => void add()}>
          {A.save}
        </button>
      </div>
    </div>
  );
}

/* ---------- a phone: the one visit sheet (visit-sheet.tsx) ---------- */

/**
 * Renat's phone: the visit page the barber's day has too (visit-sheet.tsx),
 * with the calendar's data and the admin's actions. The status, a service
 * added and the visit's note are written at once, and the page stays open; a
 * cancel or a move closes it. «Изменить» is the window of the services, the
 * time and the length (edit-visit.tsx), over the page. «Перенести» takes the
 * journal's grid, where another barber can be picked too; where there is none
 * («Записи», «Визиты») it is a form of the barber, the day and the time, as
 * before. Neither it nor the cancel is there once the client has come, as in
 * the barber's app (Dim, 29.12.2026): the change moves such a visit.
 */
function VisitSheet({ v, data, onClose, onMove, onDone, onChanged }: PanelProps) {
  const A = useA();
  const may = useMay();
  const frame = useFrame();
  const tz = data.tz;

  // the visit as written here; taken anew when the journal's data comes again
  const fresh = () => ({ status: v.status, confirmed: v.confirmed, ids: v.services.map((s) => s.serviceId), totalCents: v.totalCents, extraCents: v.extraCents, end: v.end, staffNote: v.staffNote });
  const [st, setSt] = useState(fresh);
  const key = `${v.status}|${v.confirmed}|${v.services.map((s) => s.serviceId).join()}|${v.totalCents}|${v.end}|${v.staffNote}`;
  const [seen, setSeen] = useState(key);
  if (seen !== key) {
    setSeen(key);
    setSt(fresh());
  }
  const [moving, setMoving] = useState(false);
  const [editing, setEditing] = useState<"edit" | "services" | null>(null);
  // a status pressed shows at once
  const [pressed, press] = useStatus(
    async (c) => {
      const [status, confirmed] = CHIP[c];
      if (!(await setVisitStatus(v.id, status, confirmed))) return false;
      setSt((x) => ({ ...x, status, confirmed }));
      onChanged?.();
      return true;
    },
    (c) => (c ? frame.say(A.vs.chips[c]) : frame.say(A.vs.error, true)),
  );
  const [status, confirmed] = pressed ? CHIP[pressed] : [st.status, st.confirmed];

  // «Карточка клиента» and his visits come with the journal, so the row stands there when the visit opens. Read apart,
  // as the window reads them, only where that says nothing (a login shown some barbers' clients, and who cancelled it);
  // undefined until it is here
  const counted = may.card && v.clientVisits !== null && v.status !== "cancelled";
  const [extras, setExtras] = useState<VisitExtras | null | undefined>(undefined);
  useEffect(() => {
    if (counted) return;
    let live = true;
    visitWindowAction(v.id).then(
      (r) => live && setExtras(r),
      () => live && setExtras(null),
    );
    return () => {
      live = false;
    };
  }, [v.id, counted]);

  // a cancelled visit («Записи» opens one) is only shown; a visit the client has come to has rights of its own
  const gone = status === "cancelled";
  const came = CAME.has(status);
  const canEdit = !gone && may.edit && (!came || may.editCame);
  const ahead = !gone && !came;
  const canGrid = ahead && !!onMove && may.move;
  const canForm = ahead && !onMove && canEdit && may.moveWindow;
  const canCancel = ahead && may.cancel;
  const staff = data.staff.find((s) => s.id === v.staffId);
  const phone = v.clientPhone;

  const offers = canEdit && may.services
    ? offered(data.services, v.staffId).map((s) => ({ id: s.id, name: A.pick(s.name), cents: s.offers[v.staffId][0], minutes: s.offers[v.staffId][1] }))
    : null;
  // a line as booked keeps its price; one added here is the barber's own
  const lineOf = (id: string) => {
    const booked = v.services.find((s) => s.serviceId === id);
    if (booked) return { id, name: A.pick(booked.name), cents: booked.priceCents, minutes: booked.durationMin };
    const s = data.services.find((o) => o.id === id);
    const o = s?.offers[v.staffId];
    return { id, name: A.pick(s?.name), cents: o?.[0] ?? s?.priceCents ?? 0, minutes: o?.[1] ?? s?.durationMin ?? 0 };
  };
  const problemText = (code: string, field?: string) =>
    code === "overlap" ? A.visit.overlap : code === "not_offered" ? A.visit.notOffered : code === "invalid" ? A.visit.invalid(field) : code === "forbidden" ? A.rights.refused : A.error;

  // one the client has come to as well, as on the grid (canEdit asks the right for it)
  const canPlace = canEdit && may.moveWindow;
  const canLength = canEdit && may.length;
  const client = extras?.client ?? null;
  const page = (
    <VisitSheetView
      w={A.vs}
      intl={A.intl}
      tz={tz}
      clientName={shownName(v.clientName, A.clients.anonName)}
      nameTag={v.firstVisit ? <NewTag /> : null}
      start={v.start}
      end={st.end}
      staff={staff ? { name: staff.name, photoUrl: staff.photoUrl } : null}
      phone={phone}
      callable={!!phone && may.call && !phone.includes("•")}
      phoneUnconfirmed={v.phoneUnconfirmed}
      card={counted ? { href: `/admin/clients/${v.clientId}`, visits: v.clientVisits } : extras === undefined ? {} : client?.card ? { href: `/admin/clients/${v.clientId}`, visits: client.stats?.visits ?? null } : null}
      band={v.blacklist && <BlackBand w={A.marks} intl={A.intl} tz={tz} b={v.blacklist} />}
      marks={v.counts ? { noShows: v.counts.noShows, rest: countWords(A.marks, v.counts) } : counted ? { noShows: 0, rest: [] } : client?.stats ? { noShows: client.stats.noShows, rest: [] } : null}
      clientNote={v.clientNote}
      comment={v.comment}
      staffNote={st.staffNote}
      saveStaffNote={
        canEdit && may.note
          ? async (text) => {
              const r = await updateVisit(v.id, { staffNote: text });
              if (!r.ok) return false;
              setSt((x) => ({ ...x, staffNote: text.trim() }));
              onChanged?.();
              return true;
            }
          : undefined
      }
      gone={gone}
      goneNote={gone ? cancelledNote(extras?.log, A.lang, A.intl, tz, A.marks.lateWord) : ""}
      chip={chipOf(status, confirmed)}
      onChip={canEdit ? press : undefined}
      lines={st.ids.map(lineOf)}
      extraCents={st.extraCents}
      totalCents={st.totalCents}
      offers={offers}
      onServices={async (ids, force) => {
        const r = await updateVisit(v.id, { serviceIds: ids, force });
        if (r.ok) {
          setSt((x) => ({ ...x, ids, totalCents: r.totalCents, extraCents: r.extraCents, end: r.end }));
          onChanged?.();
          return { ok: true };
        }
        if (r.code === "outside_hours" || r.code === "time_off") return { ok: false, warn: r.code === "time_off" ? A.visit.overBlock : A.visit.outsideHours };
        return { ok: false, problem: problemText(r.code, r.field) };
      }}
      onMove={canGrid ? onMove : canForm ? () => setMoving(true) : undefined}
      onEdit={canPlace || canLength || !!offers?.length || (canEdit && may.price) ? () => setEditing("edit") : undefined}
      onLines={!!offers?.length || (canEdit && may.price) ? () => setEditing("services") : undefined}
      onCancelYes={
        canCancel
          ? async () => {
              try {
                const r = await cancelVisit(v.id);
                if (r === "cancelled" || r === "already") return onDone(A.cal.cancelled);
                frame.say(r === "forbidden" ? A.rights.refused : A.error, true);
              } catch {
                frame.say(A.error, true);
              }
            }
          : undefined
      }
      source={A.visit.source[v.source] ?? v.source}
      meta={[v.anyStaff && A.visit.anyStaff, v.reminder && A.visit.sms].filter(Boolean).join(" · ")}
      under={!!editing || moving}
      onClose={onClose}
      say={frame.say}
    />
  );
  return (
    <>
      {page}
      {moving && <MoveForm v={v} data={data} onBack={() => setMoving(false)} onDone={onDone} problemText={problemText} />}
      {editing && (
        <EditVisit
          lang={A.lang}
          vs={A.vs}
          tz={tz}
          today={dayOf(tz, Date.now())}
          clientName={shownName(v.clientName, A.clients.anonName)}
          start={v.start}
          end={st.end}
          lines={st.ids.map(lineOf)}
          extraCents={st.extraCents}
          near={data.visits
            .filter((o) => o.id !== v.id && o.staffId === v.staffId && dayOf(tz, o.start) === dayOf(tz, v.start))
            .map((o): Busy => ({ from: o.start, to: o.end, name: shownName(o.clientName, A.clients.anonName) }))
            .concat(data.blocks.filter((b) => b.staffId === v.staffId).map((b) => ({ from: b.from, to: b.to, name: null })))}
          offers={offers}
          canLength={canLength}
          canMove={canPlace}
          canPrice={canEdit && may.price}
          staff={staff ? { id: staff.id, name: staff.name, photoUrl: staff.photoUrl } : null}
          first={editing}
          look={async (date, what) => {
            const r = await visitStarts(v.id, date, what);
            return r.ok ? { starts: r.starts, busy: r.busy, tidy: r.bufferMin } : null;
          }}
          freeDays={(month, what) => visitFreeDays(v.id, month, what)}
          save={(patch, force) => updateVisit(v.id, { ...patch, force })}
          onSaved={(now, back) => onDone(savedText(A.lang, tz, shownName(v.clientName, A.clients.anonName), { start: v.start, end: st.end }, now), back)}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

/** «Перенести» without the journal's grid: the barber, the day, the time; the «anyway» question above the button. */
function MoveForm({
  v,
  data,
  onBack,
  onDone,
  problemText,
}: {
  v: CalVisit;
  data: CalendarData;
  onBack: () => void;
  onDone: PanelProps["onDone"];
  problemText: (code: string, field?: string) => string;
}) {
  const A = useA();
  const may = useMay();
  const tz = data.tz;
  const [sid, setSid] = useState(v.staffId);
  const [day, setDay] = useState(() => dayOf(tz, v.start));
  const [time, setTime] = useState(() => timeOf(tz, v.start));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  // Back on Android, as from the other windows over the visit; the sheet has Escape itself
  useCloser(onBack, false);
  const save = async (force: boolean) => {
    const m = minutesOf(time);
    if (!Number.isFinite(m)) return setProblem(A.visit.invalid("start"));
    setBusy(true);
    setProblem(null);
    try {
      const r = await updateVisit(v.id, { staffId: sid, start: momentAt(day, m, tz), force });
      if (r.ok) return onDone(A.saved, backOf(v, may, { place: true }));
      if (r.code === "outside_hours" || r.code === "time_off") setWarn(r.code === "time_off" ? A.visit.overBlock : A.visit.outsideHours);
      else setProblem(problemText(r.code, r.field));
    } catch {
      setProblem(A.error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      title={shownName(v.clientName, A.clients.anonName)}
      onClose={onBack}
      bar={
        <>
          <BarNote problem={problem} warn={warn} />
          <div className="adm-bar-row">
            <button type="button" className="adm-btn adm-btn-ghost adm-btn-auto" onClick={warn ? () => setWarn(null) : onBack}>
              {warn ? A.cancel : A.back}
            </button>
            <button type="button" className="adm-btn adm-btn-lime adm-btn-auto" disabled={busy} onClick={() => void save(!!warn)}>
              {warn ? A.visit.anywayMove : A.visit.saveChanges}
            </button>
          </div>
        </>
      }
    >
      <StaffPicker data={data} value={sid} onChange={setSid} />
      <div className="adm-row">
        <label className="adm-field">
          <span>{A.visit.date}</span>
          <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
        </label>
        <label className="adm-field">
          <span>{A.visit.time}</span>
          <input type="time" value={time} step={300} onChange={(e) => setTime(e.target.value)} />
        </label>
      </div>
    </Sheet>
  );
}
