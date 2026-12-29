"use client";

/**
 * The barber's day on his phone (B2), as the salon's journal on a phone
 * (board MyDay-Grid): the dark bar with the day (a ▾ opens a date) and
 * «День | Неделя», a row with him, the day's visits and money and how busy
 * it is, then his one column of the journal's grid (journal-grid.tsx, the
 * admin's own): his hours white on grey, breaks and time off hatched,
 * special time with its extra, the visits in the journal's colours, the
 * clock line; the week floats at the bottom above the tabs. Pull down (or
 * come back to the app) to refresh. Round 22 (board 17): over that row,
 * today, who is next («Дальше 14:45 · client · через 12 мин»); a tap opens
 * the visit.
 *
 * B3: a tap on free time books a visit in his column at the time tapped
 * (the bar «Новый сеанс» stays there while the sheet is open), so does
 * «+»; a visit's sheet (visit-sheet.tsx: the app's one visit sheet)
 * changes its time, length and services («Изменить», edit-sheet.tsx),
 * cancels it (with a reason) and books the client again. After a change the
 * toast has «Вернуть» (Renat, 28.12.2026). On a computer a visit is dragged
 * with the mouse and pulled by its bottom edge too, as in the journal.
 * B6: the visit's sheet edits the client's shared note and the visit's own
 * note, and opens the client's card (his visits with this client).
 *
 * `own`: the same day as «Мой день» of an owner or the front desk who cuts
 * too (docs/apps.md, «One app for Renat»), a tab of the one app.
 *
 * `salon`: «Мой день | Весь салон» under the bar of a barber whose login
 * sees a colleague (round 20; salon-view.tsx): the whole salon's columns
 * on the day chosen, his own first. There any visit is opened, changed and
 * carried to another time or barber, his or not, over or not, as in Altegio
 * (Dim, 29.12.2026). A colleague's comes whole from the server when it is
 * opened (`other`; src/lib/barber/salon.ts, openVisit); its page opens at
 * once with what its block says (`blockOnly`).
 */
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { daySpan, minutesInDay, momentAt, snap } from "@/lib/admin/grid";
import type { Offer } from "@/lib/barber/book";
import type { BDay, BMay, BVisit } from "@/lib/barber/day";
import { COUNTED, coversDay, freeGaps, hoursText } from "@/lib/barber/gaps";
import type { OpenVisit, SalonBarber, SalonDay } from "@/lib/barber/salon";
import { extraText } from "@/lib/slots";
import { addDays, localParts } from "@/lib/tz";
import { JournalGrid, minuteAt, PhoneBar, WeekStrip, type GridCol, type GridVisit } from "../../admin/(app)/journal-grid";
import { BlackTag } from "../../admin/(app)/client-marks";
import { SAID_MS, SayToast, UNDO_MS } from "../../admin/(app)/edit-toast";
import { refusal, type EditPatch } from "../../admin/(app)/edit-visit";
import { EDIT_WORDS, lengthText } from "../../admin/(app)/edit-words";
import { useMouse, useWide } from "../../admin/(app)/tab-state";
import { LiftBar } from "../../admin/(app)/lift-bar";
import { useVisitDrag } from "../../admin/(app)/use-drag";
import { useVisitLift } from "../../admin/(app)/use-lift";
import { CAME } from "../../admin/(app)/visit-kit";
import { Ava, PlusIcon, StatusMark } from "../../admin/icons";
import { cap, dateWords, eur, hm, minsText, pick3 } from "../copy.shared";
import { useB, useTitle } from "../lang";
import { CancelSheet, NewVisitSheet, type NewPrefill } from "./book-sheets";
import { ClientSheet } from "./client-sheet";
import { EditSheet } from "./edit-sheet";
import { HolidayTag } from "./holiday-tag";
import { MayProvider } from "./may";
import { OwnSeg } from "./own-head";
import { BSheet } from "./sheet";
import "./day-grid.css";
import { BlockPhone, rememberSalon, SalonGrid, SalonSwitch, useSalon, type SVisit } from "./salon-view";
import { changeVisit, loadVisit } from "./visit-actions";
import { VisitSheet } from "./visit-sheet";

const MIN = 60_000;
/** how far to pull (px, after the drag is halved) before letting go refreshes */
const PULL = 64;

type Props = {
  days: BDay[];
  date: string;
  today: string;
  now: number;
  tz: string;
  step: number;
  offers: Offer[];
  /** who a visit can be moved to; empty: it stays with him */
  barbers: SalonBarber[];
  may: BMay;
  own?: boolean;
  /** whose column it is: the row above the grid */
  me: { id: string; name: string; photoUrl: string | null };
  /** «Мой день | Весь салон»: shown or not, and the week's salon (null until it is shown) */
  salon?: { on: boolean; days: SalonDay[] | null } | null;
};
/** «Мой день» is 60px an hour (board 11; day-grid.css, --ppm): a visit under 45 minutes is one line. */
const SHORT_MIN = 45;

/** A visit as it is carried: his own, or any in «Весь салон». */
type Card = GridVisit & { clientName: string };
/** What is open over the day: a visit, a new visit, or a visit being changed, moved or cancelled. */
type Open = { kind: "visit" | "edit" | "move" | "lines" | "cancel" | "client"; id: string } | { kind: "new"; prefill: NewPrefill };
/** The toast; `back`: «Вернуть» puts that visit back as it was. */
type Toast = { text: string; bad?: boolean; back?: { id: string; patch: EditPatch } };
/** «Всё равно?» after a visit was dragged or pulled past his hours or over his break. */
type Ask = { text: string; run: () => void };

/**
 * The toast outlives this screen: a visit booked or moved into another week
 * loads that week as a new page (page.tsx, `key`), and what was said, with
 * its «Вернуть», is still to be read there. In the browser only.
 */
let kept: { toast: Toast; until: number } | null = null;
const keep = (toast: Toast) => {
  kept = { toast, until: Date.now() + (toast.back ? UNDO_MS : SAID_MS) };
};

/** The barber's day, with what the login may do in it handed down to its sheets. */
export function DayView(props: Props) {
  return (
    <MayProvider value={props.may}>
      <Day {...props} />
    </MayProvider>
  );
}

function Day({ days, date, today, now: serverNow, tz, step, offers, barbers, may, own = false, me, salon = null }: Props) {
  const B = useB();
  useTitle(own ? B.own.title : B.nav.day);
  const router = useRouter();
  const [sel, setSel] = useState(days.some((d) => d.date === date) ? date : days[0].date);
  const [sheet, setSheet] = useState<Open | null>(null);
  const [inSalon, setInSalon] = useState(!!salon?.on);
  const w = EDIT_WORDS[B.lang];
  // a computer: a phone may say that it has a mouse
  const wide = useWide();
  const mouse = useMouse() && wide;
  const [ask, setAsk] = useState<Ask | null>(null);
  const [toast, setToastNow] = useState<Toast | null>(null);
  const setToast = useCallback((t: Toast) => {
    keep(t);
    setToastNow(t);
  }, []);
  // what was said before this week was loaded
  useEffect(() => {
    if (kept && kept.until > Date.now()) setToastNow(kept.toast);
  }, []);
  const now = useNow(serverNow);
  // offline, or the copy the service worker kept (a weak connection says it is online)
  const onLine = useOnline();
  const cached = useCached(serverNow);
  const online = onLine && !cached;
  const [refreshing, startRefresh] = useTransition();
  const reload = useCallback(() => startRefresh(() => router.refresh()), [router]);
  // «Весь салон» scrolls in its own box (sideways too): no pull there, the refresh comes by itself
  const [lifting, setLifting] = useState(false);
  const pulled = usePullRefresh(reload, sheet === null && !inSalon && !lifting);
  useAutoRefresh(reload, !lifting);
  /** «Мой день | Весь салон»: the device remembers it; the salon comes from the server the first time it is shown. */
  const toSalon = (on: boolean) => {
    setInSalon(on);
    setSheet(null);
    rememberSalon(on);
    if (on && !salon?.days) reload();
  };

  useEffect(() => {
    if (!toast) return;
    // only this one: the next may be on the screen already when its time runs out
    const t = setTimeout(() => setToastNow((x) => (x === toast ? null : x)), Math.max(0, (kept?.until ?? 0) - Date.now()));
    return () => clearTimeout(t);
  }, [toast]);

  const choose = (d: string) => {
    setSel(d);
    setSheet(null);
    // the address follows the strip: a reload, «back» or the refresh land on this day
    window.history.replaceState(null, "", d === today ? "/b" : `/b?d=${d}`);
  };
  /** Any day: one of this week at once, another week from the server. */
  const goTo = (d: string) => (days.some((x) => x.date === d) ? choose(d) : router.replace(d === today ? "/b" : `/b?d=${d}`));

  const day = days.find((d) => d.date === sel) ?? days[0];
  const visitOf = (id: string) => days.flatMap((d) => d.visits).find((v) => v.id === id) ?? null;
  const openId = sheet && sheet.kind !== "new" ? sheet.id : null;
  const mineOpen = openId ? visitOf(openId) : null;
  // a colleague's visit, whole: loaded when it is opened, and again when the salon's data comes anew (after a change, or
  // by itself); until then its page shows what the block says
  const [other, setOther] = useState<{ id: string; got: OpenVisit | "gone" | "failed" } | null>(null);
  const otherId = openId && !mineOpen ? openId : null;
  const salonDays = salon?.days;
  useEffect(() => {
    if (!otherId) return;
    let live = true;
    loadVisit(otherId).then(
      (r) => live && setOther({ id: otherId, got: r ?? "gone" }),
      // one that is there already stays: the next refresh asks again
      () => live && setOther((x) => (x?.id === otherId && typeof x.got === "object" ? x : { id: otherId, got: "failed" })),
    );
    return () => {
      live = false;
    };
  }, [otherId, salonDays]);
  const his = otherId && other?.id === otherId ? other.got : null;
  const theirs = his && typeof his === "object" ? his : null;
  const open = mineOpen ?? theirs?.v ?? null;
  const openVisit = (id: string) => setSheet({ kind: "visit", id });
  const photoOf = (staffId: string) => salonDays?.flatMap((d) => d.columns).find((c) => c.staffId === staffId)?.photoUrl ?? null;
  // the server lists a start only where the visit and its tidy-up fit (startsIn)
  const shortest = offers.length ? Math.min(...offers.map((o) => o.durationMin + o.bufferMin)) * MIN : Infinity;
  const book = (prefill: Partial<NewPrefill>) => setSheet({ kind: "new", prefill: { date: sel < today ? today : sel, ...prefill } });
  /** «Записать снова»: the usual four weeks on from that visit, the same client and services. */
  const again = (v: BVisit) => {
    const later = addDays(localParts(v.start, tz).date, 28);
    book({
      date: later < today ? today : later,
      client: { id: v.clientId, name: v.clientName, phone: v.clientPhone },
      serviceIds: v.services.map((x) => x.serviceId),
    });
  };

  /** After a booking or a move: say so, and show that day (a day of another week loads it). */
  const done = (text: string, date?: string, back?: Toast["back"]) => {
    setSheet(null);
    lift.drop();
    setToast({ text, back });
    if (!date || date === sel) return;
    goTo(date);
  };
  const dateOf = (ms: number) => localParts(ms, tz).date;
  /** A change made here and now (a drag, a pull, «Вернуть»): written, or asked once more, or the reason why not. */
  const change = async (v: Card | BVisit, patch: EditPatch, said: (now: { start: number; end: number }) => string, back?: EditPatch, force = false): Promise<void> => {
    try {
      const r = await changeVisit(v.id, { ...patch, force });
      if (r.ok) return done(said(r), dateOf(r.start), back && { id: v.id, patch: back });
      const no = refusal(w, r);
      if (no.warn) setAsk({ text: no.warn, run: () => void change(v, patch, said, back, true) });
      else setToast({ text: no.problem ?? w.error, bad: true });
    } catch {
      setToast({ text: w.error, bad: true });
    }
  };
  /** «Вернуть»: as it was a moment ago, so nothing is asked. The visit may be in a week that is not loaded: only its id is needed. */
  const undo = async (b: NonNullable<Toast["back"]>) => {
    try {
      const r = await changeVisit(b.id, { ...b.patch, force: true });
      if (r.ok) return done(w.undone, dateOf(r.start));
      setToast({ text: refusal(w, r).problem ?? w.error, bad: true });
    } catch {
      setToast({ text: w.error, bad: true });
    }
  };
  const rel = sel === today ? B.day.today : sel === addDays(today, 1) ? B.day.tomorrow : sel === addDays(today, -1) ? B.day.yesterday : null;
  const words = cap(dateWords(sel, B.lang));
  const wholeDay = day.blocks.find((b) => coversDay(b, sel, tz));
  const hours = hoursText(day.windows, tz);
  const thisWeek = days.some((d) => d.date === today);
  // a new visit is offered only with the right to make one
  const canBook = offers.length > 0 && may.create;

  /* ---- the grid: his one column ---- */
  const col: GridCol = { key: sel, staffId: me.id, date: sel };
  const visits = useMemo(() => day.visits.map((v) => ({ ...v, staffId: me.id })), [day, me.id]);
  const blocks = useMemo(() => day.blocks.map((b) => ({ ...b, staffId: me.id })), [day, me.id]);
  const special = useMemo(() => day.special.map((x) => ({ ...x, staffId: me.id })), [day, me.id]);
  // the day runs over his hours, his visits, his special time, and time off of a part of the day (a break he
  // set after his hours shows); a whole day off does not stretch it to midnight
  const [lo, hi] = useMemo(
    () =>
      daySpan([sel], tz, [
        ...day.windows.map(([from, to]) => ({ from, to })),
        ...day.visits.map((v) => ({ from: v.start, to: v.end })),
        ...day.special.map((x) => ({ from: x.from, to: x.to })),
        ...day.blocks.filter((b) => !coversDay(b, sel, tz) && b.from >= momentAt(sel, 0, tz) && b.to <= momentAt(sel, 24 * 60, tz)),
      ]),
    [sel, tz, day],
  );
  // free time to book: a piece long enough for his shortest service
  const gaps = freeGaps(day, { now, stepMin: step }).filter((g) => canBook && g.to - g.from >= shortest);
  const workMin = day.windows.reduce((n, [a, b]) => n + (b - a) / MIN, 0);
  const busyMin = day.visits.filter((v) => COUNTED.has(v.status)).reduce((n, v) => n + (v.end - v.start) / MIN, 0);
  const load = workMin ? Math.min(100, Math.round((busyMin / workMin) * 100)) : 0;
  // a mouse: a visit still to come is dragged to another time, and any visit's bottom edge is pulled
  const editable = (v: { status: string }) => may.edit && (!CAME.has(v.status) || may.editCame);
  const movable = (v: { status: string }) => editable(v) && may.move;
  // what is carried: his own visits in his column, or in «Весь салон» anybody's among the columns there. One whose time
  // has passed as well, as in Altegio; the client hears only of a visit still ahead (src/lib/admin/visits.ts)
  const everyone = useSalon((inSalon && salon?.days?.find((d) => d.date === sel)) || null, sel, tz);
  const cards: Card[] = inSalon ? everyone.visits : visits;
  const cardCols = inSalon ? everyone.cols : [col];
  /** Where it goes: the time, and the barber when he is another one. */
  const place = (v: Card, sid: string, start: number) => [hm(start, tz), sid === v.staffId ? "" : (everyone.columns.find((c) => c.staffId === sid)?.name ?? "")].filter(Boolean).join(", ");
  const carry = async (v: Card, sid: string, start: number) => {
    if (sid === v.staffId && start === v.start) return;
    await change(v, { ...(sid === v.staffId ? {} : { staffId: sid }), ...(start === v.start ? {} : { start }) }, () => w.carried(v.clientName, place(v, sid, start)), { staffId: v.staffId, start: v.start });
  };
  const drag = useVisitDrag({
    cols: cardCols,
    visits: cards,
    lo: inSalon ? everyone.lo : lo,
    hi: inSalon ? everyone.hi : hi,
    step,
    tz,
    can: movable,
    onDrop: (v, sid, start) => void carry(v, sid, start),
    onNoRoom: () => setToast({ text: w.overlap, bad: true }),
  });
  // a finger: held on a visit it lifts it; carried to another time it is written with «Сохранить» (use-lift.ts)
  const lift = useVisitLift({ cols: cardCols, visits: cards, tz, can: movable, onSave: carry });
  const liftedVisit = lift.on && cards.find((v) => v.id === lift.on!.id);
  // a colleague's visit on its way from the server: what its block says; `lost`: it did not come
  const waiting: SVisit | null = otherId && !theirs ? (everyone.visits.find((v) => v.id === otherId) ?? null) : null;
  const lost = his === "gone" || his === "failed";
  const page = open ?? (waiting && !lost ? blockOnly(waiting) : null);
  useEffect(() => setLifting(lift.on !== null), [lift.on]);
  const marked = sheet?.kind === "new" && sheet.prefill.date === sel && sheet.prefill.start ? sheet.prefill.start : null;
  // who is next (round 22, board 17): today, his first visit still to begin; a tap opens it
  const next = sel === today ? (day.visits.filter((v) => v.start > now && COUNTED.has(v.status)).sort((x, y) => x.start - y.start)[0] ?? null) : null;

  // open at the clock (today) or an hour before his day starts; the page scrolls, so pulling down at its top refreshes
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const colEl = gridRef.current?.querySelector<HTMLElement>("[data-col]");
    if (!colEl) return;
    const first = day.windows.length ? minutesInDay(day.windows[0][0], sel, tz) - 30 : lo;
    const target = sel === today ? minutesInDay(Date.now(), sel, tz) - 60 : first;
    const r = colEl.getBoundingClientRect();
    // under the bar, and under «Мой день | Весь салон» when it is there
    const bar = Math.max(0, ...[".bx-cal .cal-bar", ".bx-cal .bx-salon"].map((s) => document.querySelector(s)?.getBoundingClientRect().bottom ?? 0));
    const y = window.scrollY + r.top + ((Math.max(lo, target) - lo) / (hi - lo)) * r.height - bar - 72;
    window.scrollTo({ top: Math.max(0, y) });
    // a day chosen in the strip opens the same way, and so does his day back from «Весь салон»; not on every refresh
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, inSalon]);

  /** A tap on free time: the time under the finger on the step grid, inside the piece; the keyboard: its start. */
  const tapFree = (from: number, to: number, e: React.MouseEvent<HTMLButtonElement>) => {
    const colEl = e.currentTarget.closest<HTMLElement>("[data-col]");
    let start = from;
    if (colEl && e.detail > 0) {
      const at = momentAt(sel, snap(minuteAt(colEl, e.clientY, lo, hi), step), tz);
      start = Math.max(from, Math.min(at, to - shortest));
    }
    book({ start });
  };

  const sp = (x: (typeof special)[number]) => {
    const free = !day.visits.some((v) => v.status !== "cancelled" && v.start < x.to && v.end > x.from);
    return (
      <>
        <i className="bx-cal-sp-i" aria-hidden="true">
          %
        </i>
        <span>
          <b>{B.day.spTitle(extraText(x))}</b>
          <small>
            {hm(x.from, tz)}–{hm(x.to, tz)}
            {free && ` · ${B.day.spFree}`}
          </small>
        </span>
      </>
    );
  };

  return (
    <main className={`bx-cal${own ? " is-own" : ""}${inSalon ? " is-salon" : ""}`}>
      <PhoneBar
        title={cap(dateWords(sel, B.lang))}
        titleShort={cap(dateWords(sel, B.lang, { weekday: "short", day: "numeric", month: "short" }))}
        date={sel}
        pickLabel={B.day.pickDate}
        onPick={goTo}
        // «Сегодня» when today is not in the strip already
        today={thisWeek ? null : { label: B.day.today, go: () => router.replace("/b") }}
      >
        <OwnSeg view="day" date={sel} today={today} words={B.own} />
      </PhoneBar>
      {salon && <SalonSwitch on={inSalon} onChange={toSalon} />}
      <h1 className="bx-cal-h1">{own ? B.own.title : (rel ?? words)}</h1>
      <HolidayTag date={sel} lang={B.lang} />
      <div className="bx-pull" style={{ height: pulled }} aria-hidden={pulled === 0}>
        {pulled > 0 && <span>{pulled >= PULL ? B.day.release : B.day.pull}</span>}
      </div>
      {(refreshing || !online) && (
        <p className={`bx-state${online ? "" : " is-off"}`} role="status">
          {online ? B.day.refresh + "…" : B.offline}
        </p>
      )}

      {next && (
        <button type="button" className="bx-next" onClick={() => openVisit(next.id)}>
          <b>{B.day.next(hm(next.start, tz))}</b>
          <span className="who">· {next.clientName}</span>
          <span className="in">{B.day.inMin(Math.max(1, Math.ceil((next.start - now) / MIN)))}</span>
        </button>
      )}

      {/* him, the day's visits and money (the sum: «Показывать статистику»), and how full the day is */}
      <section className="bx-cal-sum" aria-label={words}>
        <Ava src={me.photoUrl} name={me.name} className="bx-cal-ava" />
        <div>
          <b>{me.name}</b>
          <p>
            {wholeDay ? `${B.day.kinds[wholeDay.kind] ?? wholeDay.kind} · ${B.day.allDay}` : !hours && !day.count ? B.day.off : [B.day.visits(day.count), may.stats ? eur(day.totalCents) : null, !hours ? B.day.off : null].filter(Boolean).join(" · ")}
          </p>
          {hours && !wholeDay && (
            <div className="bx-cal-load">
              <span aria-hidden="true">
                <i style={{ width: `${load}%` }} />
              </span>
              <small>{B.day.busy(load)}</small>
            </div>
          )}
        </div>
      </section>

      {inSalon ? (
        <SalonGrid
          salon={everyone}
          date={sel}
          tz={tz}
          today={today}
          now={now}
          step={step}
          onOpen={(v) => openVisit(v.id)}
          lift={lift.grid}
          drag={drag}
          freshId={toast?.back?.id}
        />
      ) : (
        <div ref={gridRef}>
          <JournalGrid
            cols={[col]}
            lo={lo}
            hi={hi}
            tz={tz}
            today={today}
            now={now}
            work={() => day.windows}
            visits={visits}
            blocks={blocks}
            special={special}
            shortMin={SHORT_MIN}
            step={step}
            visitLabel={(v) => `${hm(v.start, tz)}–${hm(v.end, tz)}, ${v.clientName}, ${v.blacklist ? `${B.marks.listed}, ` : ""}${services(v, B.lang)}${v.status !== "booked" ? `, ${B.visit.status[v.status] ?? v.status}` : ""}`}
            visitBody={(v) => (
              <>
                <span className="t">
                  <span>
                    {hm(v.start, tz)}–{hm(v.end, tz)}
                  </span>
                  <StatusMark status={v.status} size={12} />
                </span>
                <span className="bx-cv">
                  <span className="bx-cv-txt">
                    <span className="bx-nm">
                      <b>{v.clientName}</b>
                      {v.blacklist && <BlackTag w={B.marks} wide />}
                    </span>
                    <BlockPhone v={{ start: v.start, end: v.end, phone: v.clientPhone }} />
                    <span className="s">{services(v, B.lang)}</span>
                  </span>
                  <span className="bx-cv-sum">{eur(v.totalCents)}</span>
                </span>
              </>
            )}
            blockBody={(b) => (
              <>
                <b>{B.day.kinds[b.kind] ?? b.kind}</b>
                <small>
                  {b.note ? `${b.note} · ` : ""}
                  {coversDay(b, sel, tz) ? B.day.allDay : `${hm(b.from, tz)}–${hm(b.to, tz)}`}
                </small>
                {b.status === "requested" && <small className="adm-tag">{B.day.requested}</small>}
              </>
            )}
            specialBody={sp}
            onVisit={(v) => !drag.justDropped() && openVisit(v.id)}
            onVisitDown={drag.onDown}
            lift={lift.grid}
            ghost={drag.ghost}
            visitClass={(v) => (toast?.back?.id === v.id ? "is-fresh" : "")}
            stretch={
              mouse && may.length
                ? {
                    can: editable,
                    label: (v, m) => w.grip(v.clientName, lengthText(w, m)),
                    tip: (v, m, next) => (next === null ? w.till(lengthText(w, m), hm(v.start + m * MIN, tz)) : w.nextAt(hm(next, tz))),
                    onDone: (v, m) => change(v, { durationMin: m }, (x) => w.stretched(v.clientName, lengthText(w, m), hm(x.end, tz)), { durationMin: Math.round((v.end - v.start) / MIN) }),
                  }
                : null
            }
            colExtra={() =>
              gaps.map((g) => {
                const top = minutesInDay(g.from, sel, tz) - lo;
                const len = (g.to - g.from) / MIN;
                const free = B.day.gap(minsText(Math.round(len), B.h, B.min));
                return (
                  <button
                    key={`g${g.from}`}
                    type="button"
                    className="cal-free"
                    style={{ "--t": top, "--m": len } as React.CSSProperties}
                    aria-label={`${B.book.addAt(hm(g.from, tz))}. ${free}`}
                    onClick={(e) => tapFree(g.from, g.to, e)}
                  />
                );
              })
            }
            mark={
              marked
                ? {
                    col: col.key,
                    min: minutesInDay(marked, sel, tz),
                    body: (
                      <>
                        <PlusIcon size={14} />
                        <b>{hm(marked, tz)}</b>
                        <span>{B.day.newSlot}</span>
                      </>
                    ),
                  }
                : null
            }
          />
        </div>
      )}

      {lift.on && liftedVisit ? (
        // a visit is lifted: «Отмена» and «Сохранить» stand where the week was
        <LiftBar w={w} said={w.carried(liftedVisit.clientName, place(liftedVisit, lift.on.staffId, lift.on.start))} bad={!!lift.on.bad} saving={lift.saving} onCancel={lift.drop} onSave={() => void lift.save()} />
      ) : (
        <WeekStrip
          days={days.map((d) => d.date)}
          date={sel}
          today={today}
          label={B.day.days}
          dayName={(d) => cap(dateWords(d, B.lang, { weekday: "short" }))}
          dayLabel={(d) => `${cap(dateWords(d, B.lang, { weekday: "long", day: "numeric", month: "long" }))}${days.find((x) => x.date === d)?.count ? `, ${B.day.visits(days.find((x) => x.date === d)!.count)}` : ""}`}
          onPick={choose}
          onSwipe={(by) => router.replace(`/b?d=${addDays(sel, 7 * by)}`)}
        />
      )}
      {canBook && !lift.on && (
        <button type="button" className="cal-add" aria-label={B.book.new} onClick={() => book({})}>
          <PlusIcon size={24} />
        </button>
      )}

      {/* the visit's page stays under what opens from it */}
      {page && sheet && sheet.kind !== "new" && (
        <VisitSheet
          key={page.id}
          under={sheet.kind !== "visit" && !!open}
          coming={!open}
          v={page}
          tz={tz}
          offers={mineOpen ? offers : (theirs?.offers ?? [])}
          staff={mineOpen ? me : theirs ? { name: theirs.staffName, photoUrl: photoOf(theirs.staffId) } : { name: waiting?.who ?? "", photoUrl: waiting && photoOf(waiting.staffId) }}
          colleague={!mineOpen}
          canBook={canBook && !!mineOpen}
          onClose={() => setSheet(null)}
          // one pressed while the visit is on its way opens when it is here
          onMove={() => setSheet({ kind: "move", id: page.id })}
          onEdit={() => setSheet({ kind: "edit", id: page.id })}
          onLines={() => setSheet({ kind: "lines", id: page.id })}
          onCancel={() => setSheet({ kind: "cancel", id: page.id })}
          onAgain={() => again(page)}
          onClient={() => setSheet({ kind: "client", id: page.id })}
          onSaved={(text, bad) => setToast({ text, bad })}
        />
      )}
      {open && sheet?.kind === "client" && (
        <ClientSheet
          clientId={open.clientId}
          name={open.clientName}
          from={theirs && { visitId: open.id, barber: theirs.staffName }}
          tz={tz}
          canBook={canBook && !theirs}
          onClose={() => openVisit(open.id)}
          onBack={() => openVisit(open.id)}
          onAgain={() => again(open)}
          onSaved={(text) => setToast({ text })}
        />
      )}
      {open && (sheet?.kind === "edit" || sheet?.kind === "move" || sheet?.kind === "lines") && (
        <EditSheet
          key={sheet.kind}
          v={open}
          staff={theirs ? { id: theirs.staffId, name: theirs.staffName, photoUrl: photoOf(theirs.staffId) } : me}
          own={!theirs}
          barbers={barbers}
          near={theirs?.near ?? nearOf(days.find((d) => d.visits.some((v) => v.id === open.id)) ?? day, open.id)}
          tz={tz}
          today={today}
          offers={theirs?.offers ?? offers}
          first={sheet.kind === "move" ? "when" : sheet.kind === "lines" ? "services" : "edit"}
          onClose={() => openVisit(open.id)}
          onDone={(text, start, patch) => done(text, dateOf(start), { id: open.id, patch })}
        />
      )}
      {waiting && lost && (
        <BSheet title={B.salon.at(waiting.who.trim().split(/\s+/)[0] || waiting.who)} onClose={() => setSheet(null)}>
          <p className="bx-ro-time">
            {hm(waiting.start, tz)}–{hm(waiting.end, tz)} · {waiting.clientName}
          </p>
          <p className="adm-meta" role="status">
            {his === "gone" ? B.salon.gone : online ? B.error : B.offline}
          </p>
        </BSheet>
      )}
      {open && sheet?.kind === "cancel" && <CancelSheet v={open} tz={tz} onClose={() => openVisit(open.id)} onDone={(t) => done(t)} />}
      {sheet?.kind === "new" && <NewVisitSheet offers={offers} tz={tz} today={today} prefill={sheet.prefill} onClose={() => setSheet(null)} onDone={done} />}
      {ask && (
        <BSheet
          title={w.title}
          onClose={() => setAsk(null)}
          bar={
            <div className="adm-bar-row">
              <button type="button" className="adm-btn adm-btn-ghost adm-btn-auto" onClick={() => setAsk(null)}>
                {w.cancel}
              </button>
              <button
                type="button"
                className="adm-btn adm-btn-lime adm-btn-auto"
                onClick={() => {
                  setAsk(null);
                  ask.run();
                }}
              >
                {w.anyway}
              </button>
            </div>
          }
        >
          <p>{ask.text}</p>
        </BSheet>
      )}
      {toast && <SayToast text={toast.text} bad={toast.bad} act={toast.back && w.undo} onAct={() => toast.back && void undo(toast.back)} />}
    </main>
  );
}

/** Who is before and after a visit of his own. */
const nearOf = (day: BDay, id: string) => [
  ...day.visits.filter((x) => x.id !== id).map((x) => ({ from: x.start, to: x.end, name: x.clientName })),
  ...day.blocks.map((b) => ({ from: b.from, to: b.to, name: null })),
];

/** A colleague's visit as its block has it, for its page while the rest is on its way. */
const blockOnly = (s: SVisit): BVisit => ({
  id: s.id,
  start: s.start,
  end: s.end,
  blockedUntil: s.blockedUntil,
  status: s.status,
  confirmed: s.v.confirmed,
  source: s.source,
  clientId: "",
  clientName: s.clientName,
  clientPhone: s.v.phone,
  clientNote: "",
  blacklist: null,
  counts: null,
  clientVisits: null,
  comment: "",
  staffNote: "",
  reminder: true,
  totalCents: 0,
  extraCents: 0,
  services: s.v.services.map((name, i) => ({ serviceId: String(i), name, durationMin: 0, priceCents: 0 })),
});

const services = (v: BVisit, lang: Parameters<typeof pick3>[1]) => v.services.map((s) => pick3(s.name, lang)).join(" + ");

/** The clock, ticking every half minute (the next client's «in 25 min», the free time). */
function useNow(initial: number): number {
  const [now, setNow] = useState(initial);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);
  return now;
}

const subscribeOnline = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};

function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

/**
 * The page is the service worker's kept copy (public/b/sw.js): the server
 * made it more than five minutes before it opened. A fresh page from the
 * server, after a refresh, clears it.
 */
const CACHED_MS = 5 * 60_000;
function useCached(serverNow: number): boolean {
  const [cached, setCached] = useState(false);
  useEffect(() => {
    setCached(Date.now() - serverNow > CACHED_MS);
  }, [serverNow]);
  return cached;
}

/** Fresh data when the barber comes back to the app, and every two minutes while it is open; not under a visit he has lifted. */
function useAutoRefresh(reload: () => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const seen = () => {
      if (document.visibilityState === "visible" && navigator.onLine) reload();
    };
    document.addEventListener("visibilitychange", seen);
    const t = setInterval(seen, 120_000);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      clearInterval(t);
    };
  }, [reload, enabled]);
}

/**
 * Pull down at the top of the page to refresh: an installed app on an
 * iPhone has no pull-to-refresh of its own. Returns how far it is pulled.
 */
function usePullRefresh(onRefresh: () => void, enabled: boolean): number {
  const [dist, setDist] = useState(0);
  const on = useRef(enabled);
  useEffect(() => {
    on.current = enabled;
  }, [enabled]);
  useEffect(() => {
    let y0: number | null = null;
    let d = 0;
    const start = (e: TouchEvent) => {
      y0 = on.current && window.scrollY <= 0 && e.touches.length === 1 ? e.touches[0].clientY : null;
      d = 0;
    };
    const move = (e: TouchEvent) => {
      if (y0 === null) return;
      // the finger has lifted a visit meanwhile: it carries that now
      if (!on.current) {
        y0 = null;
        d = 0;
        return setDist(0);
      }
      d = Math.max(0, Math.min(110, (e.touches[0].clientY - y0) / 2));
      setDist(d);
    };
    const end = () => {
      if (y0 !== null && d >= PULL) onRefresh();
      y0 = null;
      d = 0;
      setDist(0);
    };
    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", end);
    window.addEventListener("touchcancel", end);
    return () => {
      window.removeEventListener("touchstart", start);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", end);
      window.removeEventListener("touchcancel", end);
    };
  }, [onRefresh]);
  return dist;
}
