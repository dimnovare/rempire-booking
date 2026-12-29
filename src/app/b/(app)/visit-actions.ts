"use server";

/**
 * What a barber does to visits. Every action asks requireStaff() whose
 * column this login has and passes it down. As in Altegio (Dim,
 * 29.12.2026) a visit that is there may be any of the columns the login
 * sees: it is opened, changed, moved and cancelled by the login's rights,
 * and one of a column it does not see is refused under the row lock, as if
 * it did not exist. A new visit goes into his own column only, and his list
 * of clients is his own. The rules for a booking, a move and a cancel are
 * the admin's (src/lib/admin/visits.ts, via src/lib/barber/book.ts); the
 * client gets the same letters. The login goes down with each call: its
 * rights are asked where the change is made (src/lib/auth/rights.ts).
 */
import { refresh } from "next/cache";
import { adminSetStatus, adminUpdateVisit, isUuid, type AdminOutcome } from "@/lib/admin/visits";
import { requireStaff } from "@/lib/auth/current";
import { can } from "@/lib/auth/rights";
import { setBlacklist } from "@/lib/blacklist";
import { barberBook, barberCancel, barberChange, barberFreeDays, barberFreeStarts, searchMyClients, seenVisit, type MyClient, type NewVisitInput, type StartsAnswer, type StartsFor, type VisitChange } from "@/lib/barber/book";
import { clientCard, setClientNote, setVisitNote, type ClientCard } from "@/lib/barber/clients";
import { openVisit, type OpenVisit } from "@/lib/barber/salon";
import { query } from "@/lib/db";
import { sendVisitSoon } from "@/lib/outbox";

/** A colleague's visit from «Весь салон», whole; null: gone, or not one this login may open. */
export async function loadVisit(visitId: string): Promise<OpenVisit | null> {
  const { user, business } = await requireStaff();
  return openVisit(query, business, user, String(visitId ?? ""));
}

/**
 * A visit's status. `confirmed` is «Подтвердил» on a visit that waits
 * (true: «Подтвердил», false: «Ожидание»); left out, it stays as it is. Any
 * other status clears it (src/lib/admin/visits.ts).
 */
export async function setVisitStatus(visitId: string, status: string, confirmed?: boolean): Promise<boolean> {
  const { user, business, staff } = await requireStaff();
  const ok = await adminSetStatus(business, String(visitId), String(status), user.id, { byStaffId: staff.id, who: user }, confirmed === undefined ? undefined : confirmed === true);
  if (ok) refresh();
  return ok;
}

/**
 * The services of a visit («+ Добавить услугу», «Убрать услугу» in the
 * visit sheet): at its barber's prices and times, as the admin's window
 * (adminUpdateVisit, with the right «visit.edit.services»). `force`: the
 * «anyway» answer to the barber's hours or a break.
 */
export async function setVisitServices(visitId: string, serviceIds: string[], force = false): Promise<AdminOutcome> {
  const { user, business, staff } = await requireStaff();
  const ids = Array.isArray(serviceIds) ? serviceIds.map(String) : [];
  if (!ids.length || !ids.every(isUuid)) return { ok: false, code: "invalid", field: "services" };
  const out = await adminUpdateVisit(business, String(visitId), { serviceIds: ids, force: force === true }, user.id, { byStaffId: staff.id, who: user });
  if (out.ok) refresh();
  return out;
}

/** `staffId`: the barber the visit goes to, when it is another one. */
export type FreeFor = { serviceIds?: string[]; visitId?: string; staffId?: string; durationMin?: number; prices?: Record<string, number> };

/** What the browser asked for, checked; null: nothing a time can be found for. */
function startsFor(what: FreeFor): StartsFor | null {
  const ids = what?.serviceIds === undefined ? undefined : Array.isArray(what.serviceIds) ? what.serviceIds.map(String) : null;
  if (ids === null || (ids && !ids.every(isUuid))) return null;
  const length = what?.durationMin === undefined ? {} : { durationMin: Number(what.durationMin) };
  if (what?.visitId === undefined) return ids ? { serviceIds: ids, ...length } : null;
  if (!isUuid(what.visitId) || (what.staffId !== undefined && !isUuid(what.staffId))) return null;
  return { visitId: what.visitId, ...(what.staffId === undefined ? {} : { staffId: what.staffId }), ...(ids ? { serviceIds: ids } : {}), ...(what.prices === undefined ? {} : { prices: what.prices }), ...length };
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

/** «Изменить запись», and a visit carried over the grid: the barber, the time, the services, their prices and the length, in one step. */
export async function changeVisit(visitId: string, c: VisitChange): Promise<AdminOutcome> {
  const { user, business, staff } = await requireStaff();
  if (!isUuid(String(visitId))) return { ok: false, code: "not_found" };
  if (c?.staffId !== undefined && !isUuid(String(c.staffId))) return { ok: false, code: "invalid", field: "staff" };
  if (c?.serviceIds !== undefined && !(Array.isArray(c.serviceIds) && c.serviceIds.every((id) => isUuid(String(id))))) return { ok: false, code: "invalid", field: "services" };
  const out = await barberChange(business, staff.id, user.id, String(visitId), c, user);
  if (out.ok) refresh();
  return out;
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

/** Whose client it is: his own column's, or with `visitId` that of the barber of a visit he has open. Null: not that visit's client. */
async function clientAt(clientId: string, visitId?: string) {
  const { user, business, staff } = await requireStaff();
  if (visitId === undefined) return { user, business, staffId: staff.id, opened: false };
  const at = await seenVisit(query, business, String(visitId), user);
  return at && at.clientId === clientId ? { user, business, staffId: at.staffId, opened: true } : null;
}

/** The client's card (B6): of his own column's visits, or from a colleague's visit he has open (`visitId`) of that barber's. */
export async function loadClientCard(clientId: string, visitId?: string): Promise<ClientCard | null> {
  const c = await clientAt(String(clientId ?? ""), visitId);
  return c && clientCard(query, c.business, c.staffId, String(clientId ?? ""), Date.now(), c.user, c.opened);
}

/** The one shared note about a client; every barber and Renat see it. */
export async function saveClientNote(clientId: string, note: string, visitId?: string): Promise<boolean> {
  const c = await clientAt(String(clientId ?? ""), visitId);
  const ok = !!c && (await setClientNote(c.business, c.staffId, c.user.id, String(clientId ?? ""), String(note ?? ""), c.user, c.opened));
  if (ok) refresh();
  return ok;
}

/** The salon's blacklist (src/lib/blacklist.ts): a client put on it with a reason, or taken off (null). */
export async function setClientBlacklist(clientId: string, reason: string | null, visitId?: string): Promise<boolean> {
  const c = await clientAt(String(clientId ?? ""), visitId);
  const ok = !!c && (await setBlacklist(c.business, c.user, String(clientId ?? ""), reason === null ? null : String(reason ?? ""), c.staffId, Date.now(), c.opened)) === "ok";
  if (ok) refresh();
  return ok;
}

/** The note on a visit. */
export async function saveVisitNote(visitId: string, note: string): Promise<boolean> {
  const { user, business, staff } = await requireStaff();
  const ok = await setVisitNote(business, staff.id, user.id, String(visitId ?? ""), String(note ?? ""), user);
  if (ok) refresh();
  return ok;
}
