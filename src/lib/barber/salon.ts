/**
 * «Весь салон» in the barber app (round 20, item 7; the design board 7):
 * the salon's day as a barber may see it, beside «Мой день». His own column
 * first, then the columns of the journal's day (src/lib/admin/journal.ts,
 * dayStaff: whoever works that day or has a visit on it), in its order.
 *
 * Which columns: «Просматривать расписание и записи сотрудников»
 * (journal.staff, all or chosen barbers), as the salon's journal. What of a
 * column: its hours, its time off by kind (a colleague's note stays his;
 * one he only asked for is not shown), and its visits as time, services,
 * the client's name (Dim, 14.12.2026) and status. Never a phone, a note, a
 * comment or money: those are not in the data at all, so the browser cannot
 * show them. His own visits open his own sheet, from his own day's data
 * (src/lib/barber/day.ts), which the page loads anyway.
 *
 * What he may do with a colleague's visit is what Altegio's «Перенос записи»
 * lets him (Dim, 29.12.2026): take it to another time or barber, among the
 * columns he sees (src/app/b/(app)/visit-actions.ts, changeVisit). Every
 * other barber action works on his own column only.
 *
 * The day comes from the salon's calendar, which the page hands in
 * (src/lib/admin/calendar.ts, loadCalendar), and this cuts it.
 */
import { can, historyFrom, seenStaff, type Holder } from "../auth/rights";
import type { L10n } from "../catalog";
import type { CalendarData } from "../admin/calendar";
import { dayStaff } from "../admin/journal";
import type { Querier } from "../db";
import type { Interval } from "../slots";
import { addDays, startOfDay } from "../tz";

/** A visit in «Весь салон»: what a colleague may know of it. `mine`: it is in his own column (his sheet opens). */
export type SalonVisit = {
  id: string;
  from: number;
  to: number;
  /** until when its barber is busy with it: the end and the tidy-up */
  busyTo: number;
  /** its services' names, in its order */
  services: L10n[];
  clientName: string;
  /** he is on the salon's blacklist: the mark alone, its reason is in the barber's own visit */
  blacklisted: boolean;
  status: string;
  /** «Подтвердил»: a waiting visit the client said he will come to */
  confirmed: boolean;
  /** who made it (the journal's colours): online, the salon, the import */
  source: string;
  mine: boolean;
};

/** Time off in a column: its kind and its times. `requested`: his own, still waiting for an answer. */
export type SalonBlock = { id: string; from: number; to: number; kind: string; requested: boolean };

export type SalonColumn = {
  staffId: string;
  name: string;
  /** the barber's photo for the column's head (the booking page shows it to everyone too) */
  photoUrl: string | null;
  mine: boolean;
  /** the working hours that day */
  windows: Interval[];
  blocks: SalonBlock[];
  visits: SalonVisit[];
};

export type SalonDay = { date: string; columns: SalonColumn[] };

/**
 * Does the barber's day offer «Весь салон»? To a barber's own app (an
 * owner or the front desk has the salon's journal) whose login sees his own
 * column and at least one colleague's. A barber's login starts with every
 * column (src/lib/auth/rights-store.ts, legacyRights; 055 for the logins
 * made before): Renat narrows it in «Доступ».
 */
export function salonOffered(who: Holder, staffId: string): boolean {
  if (who.role !== "staff" || !can(who, "journal.staff", { staffId })) return false;
  const seen = seenStaff(who);
  return seen === "all" || seen.some((id) => id !== staffId);
}

/** A barber a visit can go to. */
export type SalonBarber = { id: string; name: string };

/**
 * The barbers a visit can be moved to from the barber app: those who work
 * in the salon, in its order, whose columns the login sees (one who is only
 * off the online booking too). Empty when there is nobody but
 * himself, or the login may not move a visit.
 */
export async function salonBarbers(q: Querier, businessId: string, who: Holder): Promise<SalonBarber[]> {
  if (!can(who, "journal.move") && !can(who, "visit.edit.staff_time")) return [];
  const rows = await q<{ id: string; name: string }>("select id, display_name as name from staff where business_id = $1 and active order by sort, display_name", [businessId]);
  const seen = rows.filter((s) => can(who, "journal.staff", { staffId: s.id }));
  return seen.length > 1 ? seen : [];
}

/**
 * One local day of the salon as `who`, the barber of `staffId`, may see it.
 * `today` is the salon's, for the login's history limit: a day before it
 * has his own column only, and nothing in it (as his own day, barberDaysFor).
 */
export function salonDayFor(who: Holder, staffId: string, data: CalendarData, day: string, today: string): SalonDay {
  const tz = data.tz;
  const from = historyFrom(who, today);
  const early = from !== null && day < from;
  const sees = (id: string) => can(who, "journal.staff", { staffId: id });
  const d0 = startOfDay(day, tz);
  const d1 = startOfDay(addDays(day, 1), tz);

  const ids = [...(sees(staffId) ? [staffId] : []), ...(early ? [] : dayStaff(data, day).filter((id) => id !== staffId && sees(id)))];
  const columns = ids.flatMap((id): SalonColumn[] => {
    const st = data.staff.find((s) => s.id === id);
    if (!st) return [];
    const mine = id === staffId;
    if (early) return [{ staffId: id, name: st.name, photoUrl: st.photoUrl ?? null, mine, windows: [], blocks: [], visits: [] }];
    return [
      {
        staffId: id,
        name: st.name,
        photoUrl: st.photoUrl ?? null,
        mine,
        windows: data.work[id]?.[day] ?? [],
        blocks: data.blocks
          .filter((b) => b.staffId === id && b.from < d1 && b.to > d0 && (mine || b.status === "approved"))
          .map((b) => ({ id: b.id, from: b.from, to: b.to, kind: b.kind, requested: b.status === "requested" })),
        // only what a colleague may know: the fields are picked, never spread
        visits: data.visits
          .filter((v) => v.staffId === id && v.start >= d0 && v.start < d1)
          .map((v) => ({
            id: v.id,
            from: v.start,
            to: v.end,
            busyTo: v.blockedUntil,
            services: v.services.map((s) => s.name),
            clientName: v.clientName,
            blacklisted: !!v.blacklist && can(who, "visit.client_data"),
            status: v.status,
            confirmed: v.confirmed,
            source: v.source,
            mine,
          })),
      },
    ];
  });
  return { date: day, columns };
}
