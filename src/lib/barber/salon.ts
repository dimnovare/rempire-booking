/**
 * «Весь салон» in the barber app (round 20, item 7; the design board 7):
 * the salon's day as a barber may see it, beside «Мой день». The columns of
 * the journal's day (src/lib/admin/journal.ts, dayStaff: whoever works that
 * day or has a visit on it), his own first. On his day off he has none, as
 * his colleagues have none on theirs (the barbers, 30.12.2026: as in
 * Altegio, so nobody writes a walk-in to somebody who is not there).
 *
 * Which columns: «Просматривать расписание и записи сотрудников»
 * (journal.staff, all or chosen barbers), as the salon's journal. What of a
 * column: its hours, its time off by kind (a colleague's note stays his;
 * one he only asked for is not shown), and its visits as time, services,
 * the client's name and number, and status. No note, comment or money: those
 * come when a visit is opened. His own opens from his own day's data
 * (src/lib/barber/day.ts), which the page loads anyway; a colleague's is
 * loaded then, whole, as it is in Altegio (`openVisit`; Dim, 29.12.2026:
 * «as Altegio», which took back his 14.12 «no phones»).
 *
 * What he may do with it is what his login's rights say of any visit
 * (src/app/b/(app)/visit-actions.ts). Only a new visit goes into his own
 * column alone.
 *
 * The day comes from the salon's calendar, which the page hands in
 * (src/lib/admin/calendar.ts, loadCalendar), and this cuts it.
 */
import { can, historyFrom, seenStaff, type Holder } from "../auth/rights";
import type { Business } from "../availability";
import type { L10n } from "../catalog";
import type { CalendarData } from "../admin/calendar";
import { dayStaff } from "../admin/journal";
import type { Querier } from "../db";
import type { Interval } from "../slots";
import { addDays, startOfDay, todayIn } from "../tz";
import { barberOffers, seenVisit, type BusyPart, type Offer } from "./book";
import { barberDaysFor, loadBarberDays, type BVisit } from "./day";

/** A visit in «Весь салон», as its block shows it. `mine`: it is in his own column (his sheet opens). */
export type SalonVisit = {
  id: string;
  from: number;
  to: number;
  /** until when its barber is busy with it: the end and the tidy-up */
  busyTo: number;
  /** its services' names, in its order */
  services: L10n[];
  clientName: string;
  /** in full, with «Показывать номера телефонов»; null: no number, or no right to it */
  phone: string | null;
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
export type SalonBarber = { id: string; name: string; photoUrl: string | null };

/**
 * The barbers a visit can be moved to from the barber app: those who work
 * in the salon, in its order, whose columns the login sees (one who is only
 * off the online booking too). Empty when there is nobody but
 * himself, or the login may not move a visit.
 */
export async function salonBarbers(q: Querier, businessId: string, who: Holder): Promise<SalonBarber[]> {
  if (!can(who, "journal.move") && !can(who, "visit.edit.staff_time")) return [];
  const rows = await q<SalonBarber>("select id, display_name as name, photo_url as \"photoUrl\" from staff where business_id = $1 and active order by sort, display_name", [businessId]);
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
  const phones = can(who, "visit.client_data") && can(who, "journal.phones");
  const d0 = startOfDay(day, tz);
  const d1 = startOfDay(addDays(day, 1), tz);

  const there = early ? [staffId] : dayStaff(data, day);
  const ids = [...there.filter((id) => id === staffId), ...there.filter((id) => id !== staffId)].filter(sees);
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
            phone: phones ? v.clientPhone : null,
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

/** A colleague's visit, whole: as his own sheet and «Изменить» take one. */
export type OpenVisit = {
  v: BVisit;
  staffId: string;
  staffName: string;
  /** that barber's services, at his prices and times */
  offers: Offer[];
  /** who else is with that barber that day; time off without its note */
  near: BusyPart[];
};

/**
 * Open a visit of «Весь салон»: everything Altegio's visit window shows a
 * barber of any visit in the columns he sees, as his login's rights cut it
 * (the client's data, phones, notes, history). Null: gone, or not his to see.
 */
export async function openVisit(q: Querier, business: Business, who: Holder, visitId: string, now = Date.now()): Promise<OpenVisit | null> {
  const at = await seenVisit(q, business, visitId, who, now);
  if (!at) return null;
  const [all, offers, [st]] = await Promise.all([
    loadBarberDays(q, business, at.staffId, at.date, 1),
    barberOffers(q, business.id, at.staffId),
    q<{ name: string }>("select display_name as name from staff where id = $1", [at.staffId]),
  ]);
  const [day] = barberDaysFor(who, at.staffId, all, todayIn(business.timezone, now));
  const v = day.visits.find((x) => x.id === visitId);
  if (!v || !st) return null;
  // «Визитов: N»: of the client of a visit he has open, whoever's client he is
  const whole = can(who, "visit.client_data") && can(who, "clients.history") ? all[0].visits.find((x) => x.id === visitId) : null;
  return {
    v: { ...v, counts: whole?.counts ?? null, clientVisits: whole?.clientVisits ?? null },
    staffId: at.staffId,
    staffName: st.name,
    offers,
    near: [
      ...day.visits.filter((x) => x.id !== visitId).map((x) => ({ from: x.start, to: x.end, name: x.clientName })),
      // time off a colleague has only asked for is his to know (salonDayFor)
      ...day.blocks.filter((b) => b.status === "approved" || at.staffId === who.staffId).map((b) => ({ from: b.from, to: b.to, name: null })),
    ],
  };
}
