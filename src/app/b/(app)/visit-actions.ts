"use server";

/**
 * What a barber does to his own visits. Every action asks requireStaff()
 * which column this login may touch and passes it down: a visit id from
 * another barber's column is refused under the row lock, as if it did not
 * exist. Only a move goes further, as in Altegio (Dim, 29.12.2026): any
 * visit of the columns the login sees, to another time or barber
 * (changeVisit, and the free times for it). The rules for a booking, a move and a cancel are the admin's
 * (src/lib/admin/visits.ts, via src/lib/barber/book.ts); the client gets
 * the same letters. The login goes down with each call: its rights are
 * asked where the change is made (src/lib/auth/rights.ts).
 */
import { refresh } from "next/cache";
import { adminSetStatus, adminUpdateVisit, isUuid, type AdminOutcome } from "@/lib/admin/visits";
import { requireStaff } from "@/lib/auth/current";
import { can } from "@/lib/auth/rights";
import { setBlacklist } from "@/lib/blacklist";
import { barberBook, barberCancel, barberChange, barberFreeDays, barberFreeStarts, searchMyClients, type MyClient, type NewVisitInput, type StartsAnswer, type StartsFor, type VisitChange } from "@/lib/barber/book";
import { clientCard, setClientNote, setVisitNote, type ClientCard } from "@/lib/barber/clients";
import { query } from "@/lib/db";
import { sendVisitSoon } from "@/lib/outbox";

/**
 * A visit's status. `confirmed` is «Подтвердил» on a visit that waits
 * (true: «Подтвердил», false: «Ожидание»); left out, it stays as it is. Any
 * other status clears it (src/lib/admin/visits.ts).
 */
export async function setVisitStatus(visitId: string, status: string, confirmed?: boolean): Promise<boolean> {
  const { user, business, staff } = await requireStaff();
  const ok = await adminSetStatus(business, String(visitId), String(status), user.id, { onlyStaffId: staff.id, who: user }, confirmed === undefined ? undefined : confirmed === true);
  if (ok) refresh();
  return ok;
}

/**
 * The services of one of his visits («+ Добавить услугу», «Убрать услугу»
 * in the visit sheet): his own prices and times, as the admin's window
 * (adminUpdateVisit, with the right «visit.edit.services»). `force`: the
 * «anyway» answer to his hours or a break.
 */
export async function setVisitServices(visitId: string, serviceIds: string[], force = false): Promise<AdminOutcome> {
  const { user, business, staff } = await requireStaff();
  const ids = Array.isArray(serviceIds) ? serviceIds.map(String) : [];
  if (!ids.length || !ids.every(isUuid)) return { ok: false, code: "invalid", field: "services" };
  const out = await adminUpdateVisit(business, String(visitId), { serviceIds: ids, force: force === true }, user.id, { onlyStaffId: staff.id, who: user });
  if (out.ok) refresh();
  return out;
}

/** `staffId`: the barber the visit goes to, when it is another one. */
export type FreeFor = { serviceIds?: string[]; visitId?: string; staffId?: string; durationMin?: number };

/** What the browser asked for, checked; null: nothing a time can be found for. */
function startsFor(what: FreeFor): StartsFor | null {
  const ids = what?.serviceIds === undefined ? undefined : Array.isArray(what.serviceIds) ? what.serviceIds.map(String) : null;
  if (ids === null || (ids && !ids.every(isUuid))) return null;
  const length = what?.durationMin === undefined ? {} : { durationMin: Number(what.durationMin) };
  if (what?.visitId === undefined) return ids ? { serviceIds: ids, ...length } : null;
  if (!isUuid(what.visitId) || (what.staffId !== undefined && !isUuid(what.staffId))) return null;
  return { visitId: what.visitId, ...(what.staffId === undefined ? {} : { staffId: what.staffId }), ...(ids ? { serviceIds: ids } : {}), ...length };
}

/** Free start times on a day: for these services, or for a visit as it is being changed. */
export async function freeStarts(date: string, what: FreeFor): Promise<StartsAnswer> {
  const { user, business, staff } = await requireStaff();
  if (!can(user, "journal.staff", { staffId: staff.id })) return { ok: false, code: "not_found" };
  const f = startsFor(what);
  return f ? barberFreeStarts(query, business, staff.id, String(date), f, Date.now(), user) : { ok: false, code: "invalid" };
}

/** The days of a month with a free time for that visit: what the month calendar offers. */
export async function freeDays(month: string, what: FreeFor): Promise<string[]> {
  const { user, business, staff } = await requireStaff();
  const f = startsFor(what);
  return f && can(user, "journal.staff", { staffId: staff.id }) ? barberFreeDays(query, business, staff.id, String(month), f, Date.now(), user) : [];
}

/** His own clients, by phone digits or name. */
export async function findMyClients(text: string): Promise<MyClient[]> {
  const { user, business, staff } = await requireStaff();
  return searchMyClients(query, business.id, staff.id, String(text ?? ""), user);
}

/** A walk-in or the client's next visit, in his own column. */
export async function bookVisit(v: NewVisitInput): Promise<AdminOutcome> {
  const { user, business, staff } = await requireStaff();
  const out = await barberBook(business, staff.id, user.id, v, user);
  if (out.ok) refresh();
  return out;
}

/**
 * «Изменить запись», and a visit carried over the grid: the barber, the time, the services and the length, in one
 * step. Of a colleague's visit only the first two. What a visit costs does not come back: it may be a colleague's.
 */
export async function changeVisit(visitId: string, c: VisitChange): Promise<AdminOutcome> {
  const { user, business, staff } = await requireStaff();
  if (!isUuid(String(visitId))) return { ok: false, code: "not_found" };
  if (c?.staffId !== undefined && !isUuid(String(c.staffId))) return { ok: false, code: "invalid", field: "staff" };
  if (c?.serviceIds !== undefined && !(Array.isArray(c.serviceIds) && c.serviceIds.every((id) => isUuid(String(id))))) return { ok: false, code: "invalid", field: "services" };
  const out = await barberChange(business, staff.id, user.id, String(visitId), c, user);
  if (!out.ok) return out;
  refresh();
  return { ...out, totalCents: 0, extraCents: 0 };
}

/** The emergency cancel, with a reason. */
export async function cancelVisit(visitId: string, reason: string): Promise<"cancelled" | "already" | "not_found" | "reason" | "forbidden"> {
  const { user, business, staff } = await requireStaff();
  const out = await barberCancel(business, staff.id, user.id, String(visitId), String(reason ?? ""), user);
  if (out === "cancelled") {
    refresh();
    // the client's «cancelled» letter now, not at the next cron run
    sendVisitSoon(String(visitId));
  }
  return out;
}

/** The card of a client of his (B6): null for anyone without a visit in his column. */
export async function loadClientCard(clientId: string): Promise<ClientCard | null> {
  const { user, business, staff } = await requireStaff();
  return clientCard(query, business, staff.id, String(clientId ?? ""), Date.now(), user);
}

/** The one shared note about a client of his; every barber and Renat see it. */
export async function saveClientNote(clientId: string, note: string): Promise<boolean> {
  const { user, business, staff } = await requireStaff();
  const ok = await setClientNote(business, staff.id, user.id, String(clientId ?? ""), String(note ?? ""), user);
  if (ok) refresh();
  return ok;
}

/** The salon's blacklist (src/lib/blacklist.ts): a client of his put on it with a reason, or taken off (null). */
export async function setClientBlacklist(clientId: string, reason: string | null): Promise<boolean> {
  const { user, business, staff } = await requireStaff();
  const ok = (await setBlacklist(business, user, String(clientId ?? ""), reason === null ? null : String(reason ?? ""), staff.id)) === "ok";
  if (ok) refresh();
  return ok;
}

/** The note on one of his own visits. */
export async function saveVisitNote(visitId: string, note: string): Promise<boolean> {
  const { user, business, staff } = await requireStaff();
  const ok = await setVisitNote(business, staff.id, user.id, String(visitId ?? ""), String(note ?? ""), user);
  if (ok) refresh();
  return ok;
}
