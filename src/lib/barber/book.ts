/**
 * Booking from the barber's phone (B3): his services at his prices, the
 * times still free in his column, and his own clients. Everything here is
 * read for ONE barber (the staffId requireStaff() gave). The booking, move
 * and cancel themselves go through src/lib/admin/visits.ts with that
 * column as the scope, so the rules are the admin's. The login (`who`) goes
 * with it: its rights are asked there (src/lib/auth/rights.ts).
 *
 * A visit that is there already goes further than his column, as in Altegio
 * (Dim, 29.12.2026): any visit of the columns his login sees is opened,
 * changed, moved to any of them and cancelled by the login's rights. A new
 * visit, and his list of clients, stay his own column's.
 */
import { adminCancelVisit, adminCreateVisit, adminUpdateVisit, cleanPrices, isUuid, type AdminOutcome } from "../admin/visits";
import { can, historyFrom, maskPhone, seenClients, type Holder } from "../auth/rights";
import type { Business } from "../availability";
import type { L10n } from "../catalog";
import { query, type Querier } from "../db";
import { addDays, isLocalDate, localParts } from "../tz";
import { isVisitLength, usualLength } from "../visit-length";
import { barberDaysFor, loadBarberDays, type BDay } from "./day";
import { freeGaps, startsIn, type FreeStart } from "./gaps";

export type Offer = { id: string; name: L10n; durationMin: number; priceCents: number; bufferMin: number };

/** The services this barber does, with his own time and price, in the salon's order. */
export async function barberOffers(q: Querier, businessId: string, staffId: string): Promise<Offer[]> {
  const rows = await q<{ id: string; name: L10n; duration_min: number; price_cents: number; buffer_after_min: number }>(
    `select sv.id, sv.name, coalesce(ss.duration_min, sv.duration_min) as duration_min,
            coalesce(ss.price_cents, sv.price_cents) as price_cents, sv.buffer_after_min
       from services sv join staff_services ss on ss.service_id = sv.id and ss.staff_id = $2 and ss.active
      where sv.business_id = $1 and sv.active
      order by sv.sort, sv.id`,
    [businessId, staffId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, durationMin: r.duration_min, priceCents: r.price_cents, bufferMin: r.buffer_after_min }));
}

/** What else is in his column that day: another visit (with the client's name), or time off. */
export type BusyPart = { from: number; to: number; name: string | null };
export type StartsAnswer =
  | {
      ok: true;
      durationMin: number;
      bufferMin: number;
      starts: FreeStart[];
      busy: BusyPart[];
      /** the visit goes to another barber: his own time and price for each of its services */
      lines?: { id: string; minutes: number; cents: number }[];
    }
  | { ok: false; code: "invalid" | "not_found" | "not_offered" };

/**
 * What to find a time for: services for a new visit, or a visit being moved
 * with what it is being changed to at the same time (other services, a
 * length set by hand, another barber: `staffId`). Left out, the visit's own
 * stay.
 */
export type StartsFor = { serviceIds: string[]; durationMin?: number } | { visitId: string; staffId?: string; serviceIds?: string[]; durationMin?: number; prices?: Record<string, number> };

type Need = { durationMin: number; bufferMin: number; baseCents: number; skip: string | null; lines: { id: string; minutes: number; cents: number }[] | null };

/**
 * A visit this login may open («Весь салон», as in Altegio; Dim, 29.12.2026): of a column it sees, on a day its history
 * limit lets it look at. Whose it is; null: not one of them.
 */
export async function seenVisit(q: Querier, business: Business, visitId: string, who: Holder, now = Date.now()): Promise<{ staffId: string; clientId: string; date: string } | null> {
  if (!isUuid(visitId)) return null;
  const [v] = await q<{ staff_id: string; client_id: string; starts_at: Date }>("select staff_id, client_id, starts_at from appointments where id = $1 and business_id = $2", [visitId, business.id]);
  if (!v || !can(who, "journal.staff", { staffId: v.staff_id })) return null;
  const date = localParts(new Date(v.starts_at).getTime(), business.timezone).date;
  const early = historyFrom(who, localParts(now, business.timezone).date);
  return early !== null && date < early ? null : { staffId: v.staff_id, clientId: v.client_id, date };
}

/** The columns a move goes between; null: this barber's login may not move that visit there, or nobody works there any more. */
async function placeOf(q: Querier, business: Business, staffId: string, what: StartsFor, now: number, who?: Holder): Promise<{ from: string; to: string } | null> {
  if (!("visitId" in what)) return { from: staffId, to: staffId };
  const [v] = await q<{ staff_id: string }>("select staff_id from appointments where id = $1 and business_id = $2", [what.visitId, business.id]);
  if (!v) return null;
  const from = v.staff_id;
  const to = what.staffId ?? from;
  if (from === staffId && to === staffId) return { from, to };
  if (!who || !(await seenVisit(q, business, what.visitId, who, now))) return null;
  // its own barber's times serve a new length too; another barber's only a move
  const move = can(who, "journal.move") || can(who, "visit.edit.staff_time");
  if (to === from) return move || can(who, "visit.edit.duration") ? { from, to } : null;
  if (!move || !can(who, "journal.staff", { staffId: to })) return null;
  return (await q("select 1 from staff where id = $1 and business_id = $2 and active", [to, business.id])).length ? { from, to } : null;
}

/** How long the visit is, the tidy-up after it, and its price without a special-time extra. */
async function needOf(q: Querier, business: Business, { from, to }: { from: string; to: string }, what: StartsFor): Promise<Need | "invalid" | "not_found" | "not_offered"> {
  if (what.durationMin !== undefined && !isVisitLength(what.durationMin)) return "invalid";
  const ids = what.serviceIds ? [...new Set(what.serviceIds.map(String))] : null;
  if (ids && (!ids.length || ids.length > 8)) return "invalid";
  // a price set in this visit: a special time in percent is of that
  const prices = "visitId" in what && what.prices !== undefined ? cleanPrices(what.prices) : {};
  if (!prices) return "invalid";
  type Line = { id: string; durationMin: number; priceCents: number; bufferMin: number };
  let booked: Line[] = [];
  let now = 0;
  if ("visitId" in what) {
    const rows = await q<{ service_id: string; duration_min: number; price_cents: number; buffer_after_min: number; minutes: number }>(
      `select l.service_id, l.duration_min, l.price_cents, sv.buffer_after_min,
              round(extract(epoch from a.ends_at - a.starts_at) / 60)::int as minutes
         from appointments a join appointment_services l on l.appointment_id = a.id join services sv on sv.id = l.service_id
        where a.id = $1 and a.business_id = $2 and a.staff_id = $3 and a.status <> 'cancelled'`,
      [what.visitId, business.id, from],
    );
    if (!rows.length) return "not_found";
    booked = rows.map((r) => ({ id: r.service_id, durationMin: r.duration_min, priceCents: r.price_cents, bufferMin: r.buffer_after_min }));
    now = rows[0].minutes;
  }
  const other = to !== from;
  let lines = booked;
  if (ids || other) {
    // a service the visit has already stays as it was booked; any other, and all of them with another barber, are at
    // the barber's own time and price
    const stay = other ? [] : booked;
    const want = ids ?? booked.map((b) => b.id);
    const offers = want.every((id) => stay.some((b) => b.id === id)) ? [] : await barberOffers(q, business.id, to);
    lines = [];
    for (const id of want) {
      const l = stay.find((b) => b.id === id) ?? offers.find((o) => o.id === id);
      if (!l) return "not_offered";
      lines.push(l);
    }
  }
  const sum = (a: Line[]) => a.reduce((n, l) => n + l.durationMin, 0);
  const services = !!ids && ids.join() !== booked.map((b) => b.id).join();
  return {
    durationMin: what.durationMin ?? (booked.length ? usualLength({ now, kept: sum(booked), next: sum(lines), services, staff: other }) : sum(lines)),
    bufferMin: Math.max(0, ...lines.map((l) => l.bufferMin)),
    baseCents: lines.reduce((n, l) => n + (prices[l.id] ?? l.priceCents), 0),
    skip: "visitId" in what ? what.visitId : null,
    lines: other ? lines.map((l) => ({ id: l.id, minutes: l.durationMin, cents: l.priceCents })) : null,
  };
}

/** The free starts of one of his days for a visit that needs this much. */
function startsOf(day: BDay, need: Need, now: number, stepMin: number): FreeStart[] {
  const free = freeGaps({ ...day, visits: day.visits.filter((v) => v.id !== need.skip) }, { now, stepMin });
  return startsIn(free, { durationMin: need.durationMin, bufferMin: need.bufferMin, baseCents: need.baseCents, stepMin });
}

/**
 * The free start times on one day in his column, for these services (a new
 * visit) or for this visit's own services (a move; the visit itself is not
 * in the way). Nothing before now. Each start has its special-time extra in
 * money: a window priced in percent takes that percent of the visit's price
 * (his prices for the services; for a move, the lines as the visit keeps
 * them), the amount the booking or the move will then write. `busy`: what
 * else stands in his column that day, for the screen that shows it; with
 * `who` (a login) nothing of a day before its history limit. With `who` also
 * a colleague's visit, and a move to another barber: the times are that
 * barber's.
 */
export async function barberFreeStarts(
  q: Querier,
  business: Business,
  staffId: string,
  date: string,
  what: StartsFor,
  now = Date.now(),
  who?: Holder,
): Promise<StartsAnswer> {
  if (!isLocalDate(date)) return { ok: false, code: "invalid" };
  const place = await placeOf(q, business, staffId, what, now, who);
  if (!place) return { ok: false, code: "not_found" };
  const need = await needOf(q, business, place, what);
  if (typeof need === "string") return { ok: false, code: need };
  const days = await loadBarberDays(q, business, place.to, date, 1, false);
  const [day] = who ? barberDaysFor(who, place.to, days, localParts(now, business.timezone).date) : days;
  const busy: BusyPart[] = [
    ...day.visits.filter((v) => v.id !== need.skip).map((v) => ({ from: v.start, to: v.blockedUntil, name: v.clientName })),
    // time off a colleague has only asked for is his to know (salonDayFor); no start is offered over it, as online
    ...day.blocks.filter((b) => (place.to === staffId ? b.status !== "declined" : b.status === "approved")).map((b) => ({ from: b.from, to: b.to, name: null })),
  ].sort((x, y) => x.from - y.from);
  return { ok: true, durationMin: need.durationMin, bufferMin: need.bufferMin, starts: startsOf(day, need, now, business.settings.slot_step_min), busy, ...(need.lines ? { lines: need.lines } : {}) };
}

/** The days of a month («YYYY-MM») with a free start for this visit: the days the month calendar offers. None in the past. */
export async function barberFreeDays(q: Querier, business: Business, staffId: string, month: string, what: StartsFor, now = Date.now(), who?: Holder): Promise<string[]> {
  if (!/^\d{4}-\d{2}$/.test(month) || !isLocalDate(`${month}-01`)) return [];
  const place = await placeOf(q, business, staffId, what, now, who);
  if (!place) return [];
  const need = await needOf(q, business, place, what);
  if (typeof need === "string") return [];
  const today = localParts(now, business.timezone).date;
  const dates = Array.from({ length: 31 }, (_, i) => addDays(`${month}-01`, i)).filter((d) => d.startsWith(month) && d >= today);
  if (!dates.length) return [];
  const days = await loadBarberDays(q, business, place.to, dates[0], dates.length, false);
  return days.filter((d) => startsOf(d, need, now, business.settings.slot_step_min).length > 0).map((d) => d.date);
}

export type MyClient = { id: string; name: string; phone: string | null; visits: number; lastVisit: number | null };

/**
 * His clients by phone digits or by name: only people who have had a visit
 * in his column. Another barber's clients never show up here. With `who`:
 * only with the right to the clients' list, only if this column's clients
 * are the login's to see, and without the list's phones right the phones
 * are masked and digits find nobody.
 */
export async function searchMyClients(q: Querier, businessId: string, staffId: string, text: string, who?: Holder): Promise<MyClient[]> {
  if (who && !can(who, "visit.client_list")) return [];
  if (who && !columnClientsSeen(who, staffId)) return [];
  const phones = !who || can(who, "visit.client_list.phones");
  const s = String(text ?? "").trim().slice(0, 60);
  if (s.length < 2) return [];
  const digits = s.replace(/\D/g, "");
  const byPhone = digits.length >= 3 && digits.length >= s.replace(/[\s+()-]/g, "").length - 1;
  if (byPhone && !phones) return [];
  const rows = await q<{ id: string; name: string; phone_e164: string | null; visits: number; last_visit: Date | null }>(
    `select c.id, c.name, c.phone_e164,
            count(a.id) filter (where a.status <> 'cancelled')::int as visits,
            max(a.starts_at) filter (where a.status <> 'cancelled') as last_visit
       from clients c join appointments a on a.client_id = c.id and a.staff_id = $3
      where c.business_id = $1 and c.merged_into is null and c.anonymised_at is null
        and (${byPhone ? "replace(coalesce(c.phone_e164, ''), '+', '') like '%' || $2 || '%'" : "c.name ilike '%' || $2 || '%'"})
      group by c.id
      order by max(a.starts_at) desc nulls last, c.name
      limit 8`,
    [businessId, byPhone ? digits : s.replace(/[%_\\]/g, (m) => "\\" + m), staffId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, phone: phones ? r.phone_e164 : maskPhone(r.phone_e164), visits: r.visits, lastVisit: r.last_visit ? new Date(r.last_visit).getTime() : null }));
}

/** Are the clients of this column ones the login sees («Показывать клиентов»: all, or this barber's)? */
export function columnClientsSeen(who: Holder, staffId: string): boolean {
  const seen = seenClients(who);
  return seen === "all" || seen.includes(staffId);
}

/** Has this client had a visit in his column? (A client id from the phone is checked before it is used.) */
export async function isMyClient(q: Querier, businessId: string, staffId: string, clientId: string): Promise<boolean> {
  if (!isUuid(clientId)) return false;
  const rows = await q<{ x: number }>("select 1 as x from appointments where business_id = $1 and staff_id = $2 and client_id = $3 limit 1", [businessId, staffId, clientId]);
  return rows.length > 0;
}

/* ---------- the barber's own changes ---------- */

export type NewVisitInput = {
  start: number;
  serviceIds: string[];
  /** one of his own clients, or name and/or phone for someone new */
  clientId?: string | null;
  name?: string;
  phone?: string;
  note?: string;
  sms?: boolean;
  /** set by hand: how long the visit is, in minutes; left out, the services' own time */
  durationMin?: number;
  key: string;
  /** yes, outside his hours / over his break (the second «yes») */
  force?: boolean;
};

/** A walk-in or the client's next visit, in his own column. */
export async function barberBook(business: Business, staffId: string, actor: string, v: NewVisitInput, who?: Holder): Promise<AdminOutcome> {
  const clientId = v?.clientId ? String(v.clientId) : null;
  // a client id from the phone must be one of his own clients
  if (clientId && !(await isMyClient(query, business.id, staffId, clientId))) return { ok: false, code: "invalid", field: "client" };
  return adminCreateVisit(
    business,
    {
      staffId,
      start: Number(v?.start),
      serviceIds: Array.isArray(v?.serviceIds) ? v.serviceIds.map(String) : [],
      clientId,
      name: clientId ? null : String(v?.name ?? ""),
      phone: clientId ? null : String(v?.phone ?? ""),
      comment: "",
      staffNote: String(v?.note ?? ""),
      smsReminder: v?.sms !== false,
      idempotencyKey: String(v?.key ?? ""),
      durationMin: v?.durationMin === undefined ? undefined : Number(v.durationMin),
      force: v?.force === true,
    },
    actor,
    { onlyStaffId: staffId, who },
  );
}

/** What a barber changes in a visit («Изменить запись», or carried over the grid): its barber, its time, its services, what each costs, how long it is. */
export type VisitChange = { staffId?: string; start?: number; serviceIds?: string[]; durationMin?: number; prices?: Record<string, number>; force?: boolean };

/**
 * Change a visit, in one step: his own, or a colleague's of the columns his
 * login (`who`) sees, as its rights say. Without a login it is his own
 * visit, in his own column.
 */
export async function barberChange(business: Business, staffId: string, actor: string, visitId: string, c: VisitChange, who?: Holder): Promise<AdminOutcome> {
  return adminUpdateVisit(
    business,
    String(visitId),
    {
      ...(c?.staffId === undefined ? {} : { staffId: String(c.staffId) }),
      ...(c?.start === undefined ? {} : { start: Number(c.start) }),
      ...(c?.serviceIds === undefined ? {} : { serviceIds: Array.isArray(c.serviceIds) ? c.serviceIds.map(String) : [] }),
      ...(c?.durationMin === undefined ? {} : { durationMin: Number(c.durationMin) }),
      ...(c?.prices === undefined ? {} : { prices: c.prices }),
      force: c?.force === true,
    },
    actor,
    who ? { byStaffId: staffId, who } : { onlyStaffId: staffId },
  );
}

/** Move a visit to another time, as barberChange. */
export async function barberMove(business: Business, staffId: string, actor: string, visitId: string, start: number, force = false, who?: Holder): Promise<AdminOutcome> {
  return barberChange(business, staffId, actor, visitId, { start: Number(start), force }, who);
}

/** The shortest reason that says something («заболел» and up). */
export const MIN_REASON = 3;

/**
 * The emergency cancel: only with a reason, which Renat gets by push and
 * the audit keeps. The client gets the «cancelled» letter.
 */
export async function barberCancel(business: Business, staffId: string, actor: string, visitId: string, reason: string, who?: Holder): Promise<"cancelled" | "already" | "not_found" | "reason" | "forbidden"> {
  const why = String(reason ?? "").trim().replace(/\s+/g, " ");
  if (why.length < MIN_REASON) return "reason";
  return adminCancelVisit(business, String(visitId), actor, who ? { byStaffId: staffId, reason: why, who } : { onlyStaffId: staffId, reason: why });
}
