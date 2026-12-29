"use client";

/**
 * «Мой день | Весь салон» in a barber's own app (round 20, item 7; the
 * design board 7, «Whole salon in the barber app»):
 *
 *   - the switch: two tabs in a dark row under the bar, the open one with
 *     a lime line (board 11). The device remembers it (SALON_COOKIE), so
 *     the app opens the same way and the server loads the salon only when
 *     it is shown (page.tsx);
 *   - «Весь салон»: the journal's grid with a column for every barber his
 *     login sees (src/lib/barber/salon.ts), his own first and tinted; a
 *     head is the barber's photo, name and visits, as the journal's. On a
 *     phone the time stays on the left and the columns (96px) scroll
 *     sideways; the app's 640px column holds five or six at once;
 *   - his own visits open his own sheet (day-view.tsx, `onOwn`); a
 *     colleague's opens only to look at it: the time, the services, the
 *     client's name and the status, «Закрыть». No phone: the data has none.
 *     Nothing is booked or moved in a colleague's column from here; his
 *     own visits a finger lifts and carries in his column (`lift`).
 *
 * The week strip, the date in the bar and «Сегодня» are his day's, as in
 * «Мой день».
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { daySpan, minutesInDay, momentAt } from "@/lib/admin/grid";
import { SALON_COOKIE } from "@/lib/auth/side";
import { coversDay } from "@/lib/barber/gaps";
import type { SalonBlock, SalonDay, SalonVisit } from "@/lib/barber/salon";
import { JournalGrid, type GridCol } from "../../admin/(app)/journal-grid";
import type { GridLift } from "../../admin/(app)/use-lift";
import { BlackTag } from "../../admin/(app)/client-marks";
import { Ava, StatusMark } from "../../admin/icons";
import { hm, pick3 } from "../copy.shared";
import { useB } from "../lang";
import { BSheet } from "./sheet";

/** a visit under 45 minutes is one line, as in «Мой день» */
const SHORT_MIN = 45;

/** What this device chose last: "1" the whole salon, "0" his day. Not a secret and not a permission. */
export function rememberSalon(on: boolean): void {
  try {
    document.cookie = `${SALON_COOKIE}=${on ? "1" : "0"}; path=/; max-age=${400 * 86_400}; samesite=lax${window.location.protocol === "https:" ? "; secure" : ""}`;
  } catch {
    /* cookies turned off: the switch still works until the app is closed */
  }
}

/** «Мой день | Весь салон», the open one pressed. */
export function SalonSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const B = useB();
  return (
    <div className="bx-salon">
      <div className="bx-salon-seg" role="group" aria-label={B.salon.view}>
        <button type="button" aria-pressed={!on} onClick={() => on && onChange(false)}>
          {B.salon.mine}
        </button>
        <button type="button" aria-pressed={on} onClick={() => !on && onChange(true)}>
          {B.salon.all}
        </button>
      </div>
    </div>
  );
}

type SVisit = { id: string; staffId: string; start: number; end: number; status: string; source: string; extraCents: number; v: SalonVisit; who: string };
type SBlock = SalonBlock & { staffId: string };

/**
 * The salon's columns on one day. `day` null: the salon is still on its way
 * from the server (just switched on).
 */
export function SalonGrid({ day, date, tz, today, now, step, onOwn, lift }: { day: SalonDay | null; date: string; tz: string; today: string; now: number; step: number; onOwn: (id: string) => void; /** his own visits, carried by a finger */ lift: GridLift }) {
  const B = useB();
  const [open, setOpen] = useState<SVisit | null>(null);
  const columns = useMemo(() => day?.columns ?? [], [day]);
  const cols: GridCol[] = useMemo(() => columns.map((c) => ({ key: c.staffId, staffId: c.staffId, date })), [columns, date]);
  const mineId = columns.find((c) => c.mine)?.staffId ?? null;
  const visits = useMemo<SVisit[]>(
    () => columns.flatMap((c) => c.visits.map((v) => ({ id: v.id, staffId: c.staffId, start: v.from, end: v.to, status: v.status, source: v.source, extraCents: 0, v, who: c.name }))),
    [columns],
  );
  const blocks = useMemo<SBlock[]>(() => columns.flatMap((c) => c.blocks.map((b) => ({ ...b, staffId: c.staffId }))), [columns]);
  // the hours of all the columns and their visits; time off of a part of the day, not a whole day off
  const [lo, hi] = useMemo(
    () =>
      daySpan([date], tz, [
        ...columns.flatMap((c) => c.windows.map(([from, to]) => ({ from, to }))),
        ...visits.map((v) => ({ from: v.start, to: v.end })),
        ...blocks.filter((b) => !coversDay(b, date, tz) && b.from >= momentAt(date, 0, tz) && b.to <= momentAt(date, 24 * 60, tz)),
      ]),
    [columns, visits, blocks, date, tz],
  );

  // open at the clock (today) or half an hour before the first of them starts; on his column, the first
  const scrollRef = useRef<HTMLDivElement>(null);
  const ready = day !== null;
  useEffect(() => {
    const box = scrollRef.current;
    const colEl = box?.querySelector<HTMLElement>("[data-col]");
    if (!box || !colEl) return;
    const first = Math.min(...columns.flatMap((c) => c.windows.map(([a]) => minutesInDay(a, date, tz))), Infinity);
    const target = date === today ? minutesInDay(Date.now(), date, tz) - 60 : Number.isFinite(first) ? first - 30 : lo;
    box.scrollTop = Math.max(0, ((Math.max(lo, target) - lo) / (hi - lo)) * colEl.offsetHeight);
    box.scrollLeft = 0;
    // a day chosen, or the salon just come; not on every refresh
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, ready]);

  if (!day)
    return (
      <p className="bx-state" role="status">
        {B.salon.loading}
      </p>
    );

  const services = (v: SalonVisit) => v.services.map((s) => pick3(s, B.lang)).join(" + ");
  const statusWord = (v: SalonVisit) => (v.status === "booked" ? (v.confirmed ? B.vs.chips.confirmed : B.vs.chips.booked) : (B.visit.status[v.status] ?? v.status));
  const first = (name: string) => name.trim().split(/\s+/)[0] || name;

  return (
    <>
      <JournalGrid
        cols={cols}
        lo={lo}
        hi={hi}
        tz={tz}
        today={today}
        now={now}
        scrollRef={scrollRef}
        mineId={mineId}
        work={(c) => columns.find((x) => x.staffId === c.staffId)?.windows ?? []}
        visits={visits}
        blocks={blocks}
        special={[]}
        shortMin={SHORT_MIN}
        step={step}
        head={(c) => {
          const col = columns.find((x) => x.staffId === c.staffId)!;
          return (
            <div key={c.key} className={`cal-head${col.mine ? " is-mine" : ""}`} data-staff={c.staffId} title={col.name}>
              <Ava src={col.photoUrl} name={col.name} className="cal-ava" />
              <span className="cal-who2">
                <b>{col.mine ? `${first(col.name)} ·\u00a0${B.salon.me}` : first(col.name)}</b>
                <small>{B.day.visits(col.visits.filter((v) => v.status !== "cancelled").length)}</small>
              </span>
            </div>
          );
        }}
        visitLabel={(x) => `${hm(x.start, tz)}–${hm(x.end, tz)}, ${x.who}, ${x.v.clientName}, ${x.v.blacklisted ? `${B.marks.listed}, ` : ""}${services(x.v)}, ${statusWord(x.v)}`}
        visitClass={(x) => (x.v.mine ? "is-mine" : "is-other")}
        visitBody={(x) => (
          <>
            <span className="t">
              <span>{hm(x.start, tz)}</span>
              <StatusMark status={x.status} confirmed={x.v.confirmed} size={12} />
            </span>
            <span className="bx-cv">
              <span className="bx-cv-txt">
                <span className="bx-nm">
                  <b>{x.v.clientName}</b>
                  {x.v.blacklisted && <BlackTag w={B.marks} />}
                </span>
                <span className="s">{services(x.v)}</span>
              </span>
            </span>
          </>
        )}
        blockBody={(b) => (
          <>
            <b>{B.day.kinds[b.kind] ?? b.kind}</b>
            <small>{coversDay(b, date, tz) ? B.day.allDay : `${hm(b.from, tz)}–${hm(b.to, tz)}`}</small>
            {b.requested && <small className="adm-tag">{B.day.requested}</small>}
          </>
        )}
        specialBody={() => null}
        lift={lift}
        onVisit={(x) => (x.v.mine ? onOwn(x.id) : setOpen(x))}
      />
      {open && (
        <BSheet
          title={`${B.salon.at(first(open.who))} · ${B.salon.readOnly}`}
          onClose={() => setOpen(null)}
          bar={
            <button type="button" className="adm-btn adm-btn-ghost" onClick={() => setOpen(null)}>
              {B.close}
            </button>
          }
        >
          <p className="bx-ro-time">
            {hm(open.start, tz)}–{hm(open.end, tz)} · {services(open.v)}
          </p>
          <dl className="bx-ro">
            <div>
              <dt>{B.salon.client}</dt>
              <dd>
                {open.v.clientName}
                {open.v.blacklisted && (
                  <>
                    {" "}
                    <BlackTag w={B.marks} wide />
                  </>
                )}
              </dd>
            </div>
            <div>
              <dt>{B.salon.phone}</dt>
              <dd className="is-mute">{B.salon.hidden}</dd>
            </div>
            <div>
              <dt>{B.salon.status}</dt>
              <dd>{statusWord(open.v)}</dd>
            </div>
          </dl>
        </BSheet>
      )}
    </>
  );
}
