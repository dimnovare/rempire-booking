/**
 * Renat's changes to the calendar: add, move, edit, cancel a visit; mark it
 * arrived, done or no-show, or confirmed by the client; block time.
 *
 * Rules (the admin is the salon's own decision, so fewer than online):
 *   - two visits never share a chair: refused, always (the database's
 *     appointments_no_overlap backs the check);
 *   - outside the barber's hours or over his blocked time: allowed, but only
 *     after a second «yes» (force), as Altegio warns;
 *   - no minimum notice and no horizon: Renat may book a walk-in for now;
 *   - the price is the barber's own, or the one somebody set in this visit
 *     (as in Altegio, 29.12.2026); a visit that starts in his special
 *     time gets that window's extra: its amount, or its percent of the
 *     visit's own price (the sum of its service lines);
 *   - a visit is as long as its services, or as long as somebody set it
 *     (src/lib/visit-length.ts): a move keeps that length, and the price
 *     does not follow it.
 * Every change takes the barber's staff row lock first (as src/lib/booking.ts)
 * and leaves an audit row with who did it.
 *
 * The barber app (Phase B) calls the same functions with a Scope: its
 * barber's staff id. A visit in another column is «not found», checked
 * under the row lock. A new, moved or cancelled visit is told by push to
 * the barber whose column it is (never to the one who made the change);
 * a barber's own move or cancel also to Renat (src/lib/push.ts).
 *
 * Rights (src/lib/auth/rights.ts): a Scope with `who` is asked at the door
 * for each thing the change does, under the visit's row lock where the
 * answer depends on the visit as it is (its column, its day, «пришёл»).
 * Without `who` nothing is asked: the caller is the system or a test.
 */
import { can, historyFrom, type Holder } from "../auth/rights";
import type { Business } from "../availability";
import { queueChangeLetter, queueConfirmation } from "../booking";
import { isAnonName } from "../client-anon";
import { queueClientPush } from "../client-push";
import { query, withTx, type Querier } from "../db";
import { planNoShow, sendPushSoon } from "../outbox";
import { pushVisitChange } from "../push";
import { isLocale } from "../i18n";
import { normalizePhone } from "../phone";
import { extraFor, pricedWindows, workWindows, type HoursRow, type Interval, type Special } from "../slots";
import { addDays, localParts, startOfDay, todayIn } from "../tz";
import { isVisitLength, usualLength } from "../visit-length";
import { clientSeen } from "./client-scope";

/** «forbidden»: the login has no right to it (src/lib/auth/rights.ts). */
export type AdminProblem = "invalid" | "overlap" | "outside_hours" | "time_off" | "not_offered" | "not_found" | "cancelled" | "forbidden";

export type AdminOutcome =
  | { ok: true; id: string; start: number; end: number; totalCents: number; extraCents: number; replay?: boolean }
  | { ok: false; code: AdminProblem; field?: string };

export type AdminVisitInput = {
  staffId: string;
  start: number;
  serviceIds: string[];
  /** an existing client, or name (+ phone) for a new one; a walk-in may have no phone */
  clientId?: string | null;
  name?: string | null;
  phone?: string | null;
  /**
   * a new client's e-mail. It goes on a client this visit adds, never on one
   * that is already there (picked, or found by the phone): his card is
   * changed on his card, with its own rights.
   */
  email?: string | null;
  comment?: string | null;
  staffNote?: string | null;
  smsReminder?: boolean;
  idempotencyKey: string;
  /** set by hand: how long the visit is, in minutes; left out, its services' own time */
  durationMin?: number;
  /** yes, outside the hours / over the block */
  force?: boolean;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// as the client card and the online booking (src/lib/admin/clients.ts, src/lib/booking.ts)
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isUuid = (s: unknown): s is string => typeof s === "string" && UUID_RE.test(s);
const MIN = 60_000;
// visits still to come; only these get a moved or cancelled letter
const LIVE_STATUSES = new Set(["pending", "booked"]);
// «Клиент пришел» of the rights' list: the client came, whether the visit is still running or over
const CAME = new Set(["arrived", "done"]);

class Problem extends Error {
  constructor(
    public code: AdminProblem,
    public field?: string,
  ) {
    super(code);
  }
}

const pgCode = (err: unknown) => (err as { code?: string })?.code;

type Line = { serviceId: string; name: unknown; durationMin: number; priceCents: number; bufferMin: number };

/** The barber's own time and price for each service, in the order asked. */
async function quoteLines(tx: Querier, businessId: string, staffId: string, serviceIds: string[]): Promise<Line[]> {
  const rows = await tx<{ id: string; name: unknown; duration_min: number; price_cents: number; buffer_after_min: number }>(
    `select sv.id, sv.name, coalesce(ss.duration_min, sv.duration_min) as duration_min,
            coalesce(ss.price_cents, sv.price_cents) as price_cents, sv.buffer_after_min
       from services sv join staff_services ss on ss.service_id = sv.id and ss.staff_id = $2 and ss.active
      where sv.business_id = $1 and sv.active and sv.id = any($3::uuid[])`,
    [businessId, staffId, serviceIds],
  );
  const out: Line[] = [];
  for (const id of serviceIds) {
    const r = rows.find((x) => x.id === id);
    if (!r) throw new Problem("not_offered", "services");
    out.push({ serviceId: r.id, name: r.name, durationMin: r.duration_min, priceCents: r.price_cents, bufferMin: r.buffer_after_min });
  }
  return out;
}

/** One barber's working windows and special time on the local date of `at`. */
export async function staffDay(tx: Querier, business: Business, staffId: string, at: number): Promise<{ windows: Interval[]; special: Special[] }> {
  const tz = business.timezone;
  const date = localParts(at, tz).date;
  const d0 = startOfDay(date, tz);
  const d1 = startOfDay(addDays(date, 1), tz);
  const [hours, ov, sp] = await Promise.all([
    tx<HoursRow>(
      `select weekday, to_char(starts, 'HH24:MI') as starts, to_char(ends, 'HH24:MI') as ends,
              valid_from::text as valid_from, valid_to::text as valid_to from staff_hours where staff_id = $1`,
      [staffId],
    ),
    tx<{ intervals: [string, string][] }>("select intervals from staff_day_overrides where staff_id = $1 and day = $2::date", [staffId, date]),
    tx<{ starts_at: Date; ends_at: Date; extra_cents: number; extra_pct: number }>(
      "select starts_at, ends_at, extra_cents, extra_pct from special_time where staff_id = $1 and starts_at < $3 and ends_at > $2 order by starts_at, created_at",
      [staffId, new Date(d0), new Date(d1)],
    ),
  ]);
  return {
    windows: workWindows(date, tz, hours, ov[0] ? ov[0].intervals : null),
    special: sp.map((x) => ({
      from: Math.max(new Date(x.starts_at).getTime(), d0),
      to: Math.min(new Date(x.ends_at).getTime(), d1),
      extraCents: x.extra_cents,
      extraPct: x.extra_pct,
    })),
  };
}

/**
 * Can the chair take [start, start + duration + buffer)? Throws «overlap»
 * always, «outside_hours» and «time_off» unless forced. Returns the extra
 * in cents: the amount of the special window the visit starts in, or its
 * percent of `baseCents` (the visit's price without it: its service lines).
 */
async function checkPlace(tx: Querier, business: Business, staffId: string, start: number, durationMin: number, bufferMin: number, baseCents: number, ignoreId: string | null, force: boolean): Promise<number> {
  const end = start + durationMin * MIN;
  const chairEnd = end + bufferMin * MIN;
  const [clash] = await tx<{ id: string }>(
    `select id from appointments where staff_id = $1 and status <> 'cancelled' and ($4::uuid is null or id <> $4::uuid)
        and starts_at < $3 and blocked_until > $2 limit 1`,
    [staffId, new Date(start), new Date(chairEnd), ignoreId],
  );
  if (clash) throw new Problem("overlap");
  const day = await staffDay(tx, business, staffId, start);
  const priced = pricedWindows(day.windows, day.special);
  const at = priced.find((w) => start >= w.from && start < w.to);
  const extra = at ? extraFor(at, baseCents) : 0;
  if (force) return extra;
  const [off] = await tx<{ id: string }>(
    "select id from time_off where staff_id = $1 and status <> 'declined' and starts_at < $3 and ends_at > $2 limit 1",
    [staffId, new Date(start), new Date(end)],
  );
  if (off) throw new Problem("time_off");
  const fits = priced.some((w) => start >= w.from && end <= w.to) || [...day.windows, ...day.special.map((s) => [s.from, s.to] as Interval)].some(([a, b]) => start >= a && end <= b);
  if (!fits) throw new Problem("outside_hours");
  return extra;
}

async function lockStaff(tx: Querier, businessId: string, staffIds: string[]) {
  for (const id of [...new Set(staffIds)].sort()) {
    const [row] = await tx<{ id: string }>("select id from staff where id = $1 and business_id = $2 for update", [id, businessId]);
    if (!row) throw new Problem("invalid", "staff");
  }
}

async function audit(tx: Querier, actor: string, id: string, action: string, before: unknown, after: unknown) {
  await tx(`insert into audit (actor, entity, entity_id, action, before, after) values ($1, 'appointment', $2, $3, $4::jsonb, $5::jsonb)`, [
    actor,
    id,
    action,
    before == null ? null : JSON.stringify(before),
    after == null ? null : JSON.stringify(after),
  ]);
}

async function insertLines(tx: Querier, id: string, lines: Line[]) {
  for (const [position, l] of lines.entries()) {
    await tx(
      `insert into appointment_services (appointment_id, position, service_id, name, duration_min, price_cents)
       values ($1, $2, $3, $4::jsonb, $5, $6)`,
      [id, position, l.serviceId, JSON.stringify(l.name), l.durationMin, l.priceCents],
    );
  }
}

function cleanIds(ids: unknown): string[] | null {
  if (!Array.isArray(ids)) return null;
  const out = [...new Set(ids.map(String))];
  return out.length >= 1 && out.length <= 8 && out.every(isUuid) ? out : null;
}

const text = (s: unknown, max: number) => String(s ?? "").trim().slice(0, max);

async function wrap(fn: () => Promise<AdminOutcome>): Promise<AdminOutcome> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Problem) return { ok: false, code: err.code, field: err.field };
    if (pgCode(err) === "23P01") return { ok: false, code: "overlap" };
    throw err;
  }
}

/**
 * What a change may touch. The barber app (Phase B) passes its barber's
 * staff id: a visit in another column is «not found», checked under the
 * row lock, whatever id the phone sent.
 */
export type Scope = {
  onlyStaffId?: string;
  /**
   * The barber who works from his own app, always with `who`. As in Altegio
   * (Dim, 29.12.2026) his login's rights go for every visit of the columns
   * it sees, his or a colleague's, back to its history limit.
   */
  byStaffId?: string;
  /** the login that asks: its rights are checked for what the change does */
  who?: Holder;
};

/** The visit's local day and today's, for a right that has a period or a history limit. */
const days = (business: Business, at: Date | number) => ({ date: localParts(new Date(at).getTime(), business.timezone).date, today: todayIn(business.timezone) });

/** Is this visit one the caller may touch at all? A barber: his own column's, or one of those his login sees. */
function reaches(scope: Scope, business: Business, v: { staff_id: string; starts_at: Date }): boolean {
  if (scope.onlyStaffId && v.staff_id !== scope.onlyStaffId) return false;
  const who = scope.who;
  if (!who) return true;
  if (!can(who, "journal.staff", { staffId: v.staff_id })) return false;
  if (!scope.byStaffId) return true;
  const at = days(business, v.starts_at);
  const from = historyFrom(who, at.today);
  return from === null || at.date >= from;
}

/** A new visit from the admin (or a barber in his own column). */
export async function adminCreateVisit(business: Business, input: AdminVisitInput, actor: string, scope: Scope = {}): Promise<AdminOutcome> {
  if (!isUuid(input.staffId)) return { ok: false, code: "invalid", field: "staff" };
  if (scope.onlyStaffId && input.staffId !== scope.onlyStaffId) return { ok: false, code: "invalid", field: "staff" };
  if (!Number.isFinite(input.start)) return { ok: false, code: "invalid", field: "start" };
  const serviceIds = cleanIds(input.serviceIds);
  if (!serviceIds) return { ok: false, code: "invalid", field: "services" };
  if (input.durationMin !== undefined && !isVisitLength(input.durationMin)) return { ok: false, code: "invalid", field: "duration" };
  const key = String(input.idempotencyKey ?? "");
  if (key.length < 16 || key.length > 200) return { ok: false, code: "invalid", field: "idempotencyKey" };
  const phoneRaw = text(input.phone, 40);
  const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
  if (phoneRaw && !phone) return { ok: false, code: "invalid", field: "phone" };
  const clientId = input.clientId && isUuid(input.clientId) ? input.clientId : null;
  const name = text(input.name, 120).replace(/\s+/g, " ");
  if (!clientId && !name && !phone) return { ok: false, code: "invalid", field: "name" };
  // the anonymised clients' mark is nobody's name (src/lib/client-anon.ts)
  if (!clientId && isAnonName(name)) return { ok: false, code: "invalid", field: "name" };
  const emailRaw = clientId ? "" : String(input.email ?? "").trim();
  if (emailRaw && (emailRaw.length > 254 || !EMAIL_RE.test(emailRaw))) return { ok: false, code: "invalid", field: "email" };
  const email = emailRaw ? emailRaw.toLowerCase() : null;
  const start = Math.round(input.start / MIN) * MIN;
  const who = scope.who;
  if (who) {
    // «Создавать записи», in a column he sees; a new client needs its own right, an old one must be his to see
    if (!can(who, "visit.create") || !can(who, "journal.staff", { staffId: input.staffId })) return { ok: false, code: "forbidden" };
    if (!clientId && !can(who, "visit.client_create")) return { ok: false, code: "forbidden" };
    if (clientId && !(await clientSeen(query, business.id, who, clientId))) return { ok: false, code: "invalid", field: "client" };
  }

  const replay = async (): Promise<AdminOutcome | null> => {
    const [r] = await query<{ id: string; starts_at: Date; ends_at: Date; total_cents: number; extra_cents: number }>(
      "select id, starts_at, ends_at, total_cents, extra_cents from appointments where idempotency_key = $1 and business_id = $2",
      [key, business.id],
    );
    return r ? { ok: true, id: r.id, start: new Date(r.starts_at).getTime(), end: new Date(r.ends_at).getTime(), totalCents: r.total_cents, extraCents: r.extra_cents, replay: true } : null;
  };
  const prior = await replay();
  if (prior) return prior;

  try {
    return await wrap(() =>
      withTx(async (tx) => {
        await lockStaff(tx, business.id, [input.staffId]);
        const [loc] = await tx<{ location_id: string }>("select location_id from staff where id = $1", [input.staffId]);
        const lines = await quoteLines(tx, business.id, input.staffId, serviceIds);
        const usual = lines.reduce((n, l) => n + l.durationMin, 0);
        const duration = input.durationMin ?? usual;
        if (who && duration !== usual && !can(who, "visit.edit.duration", days(business, start))) throw new Problem("forbidden");
        const buffer = Math.max(0, ...lines.map((l) => l.bufferMin));
        const base = lines.reduce((n, l) => n + l.priceCents, 0);
        const extra = await checkPlace(tx, business, input.staffId, start, duration, buffer, base, null, !!input.force);

        let cid = clientId;
        if (cid) {
          // an anonymised client gets no new visit (clients.ts, anonymiseClient); the lock waits for one being anonymised now
          const [c] = await tx<{ id: string }>("select id from clients where id = $1 and business_id = $2 and anonymised_at is null for key share", [cid, business.id]);
          if (!c) throw new Problem("invalid", "client");
        } else if (phone) {
          // a phone another client has: the visit is his, and his card (e-mail and all) stays as it is
          const [c] = await tx<{ id: string }>(
            `insert into clients (business_id, name, phone_e164, email, source) values ($1, $2, $3, $4, 'admin')
             on conflict (business_id, phone_e164) do update set updated_at = now() returning id`,
            [business.id, name || phone, phone, email],
          );
          cid = c.id;
        } else {
          const [c] = await tx<{ id: string }>("insert into clients (business_id, name, email, source) values ($1, $2, $3, 'admin') returning id", [business.id, name, email]);
          cid = c.id;
        }
        // the visit's reminder lead, only with a phone: a card without one has no proven address (no online booking), so no reminder letter could follow
        const [reach] = await tx<{ phone_e164: string | null }>("select phone_e164 from clients where id = $1", [cid]);
        const end = start + duration * MIN;
        const total = base + extra;
        const [row] = await tx<{ id: string }>(
          `insert into appointments (business_id, location_id, staff_id, client_id, starts_at, ends_at, blocked_until, source,
                                     client_comment, staff_note, reminder_min, total_cents, extra_cents, idempotency_key)
           values ($1, $2, $3, $4, $5, $6, $7, 'admin', $8, $9, $10, $11, $12, $13) returning id`,
          [
            business.id,
            loc.location_id,
            input.staffId,
            cid,
            new Date(start),
            new Date(end),
            new Date(end + buffer * MIN),
            text(input.comment, 1000),
            text(input.staffNote, 2000),
            input.smsReminder !== false && reach?.phone_e164 ? business.settings.reminder_min : null,
            total,
            extra,
            key,
          ],
        );
        await insertLines(tx, row.id, lines);
        await audit(tx, actor, row.id, "create", null, { staff_id: input.staffId, starts_at: new Date(start).toISOString(), forced: !!input.force, ...(duration !== usual ? { minutes: duration } : {}) });
        // The confirmation letter (Dim, 17.11.2026), only to an e-mail from an
        // online booking this client then came to. Anyone can book online with
        // any phone and their own e-mail, and clients.email keeps the first one,
        // so the stored address proves nothing; until SMS proves the phone (A8),
        // a visit the client turned up to is the proof. The 5-minute cron sends
        // it, in the language of that booking.
        const [mail] = await tx<{ recipient: string; locale: string }>(
          `select n.recipient, n.locale
             from notifications n join appointments a on a.id = n.appointment_id
            where a.client_id = $1 and a.business_id = $2 and a.status in ('arrived', 'done')
              and n.kind = 'confirmation' and n.channel = 'email'
            order by a.starts_at desc limit 1`,
          [cid, business.id],
        );
        if (mail) await queueConfirmation(tx, business.id, row.id, mail.recipient, isLocale(mail.locale) ? mail.locale : "ru");
        // a phone of his that is signed in («Мои записи») hears of a visit still ahead at once
        if (start > Date.now()) await queueClientPush(tx, business.id, row.id, "confirmation");
        await pushVisitChange(tx, { businessId: business.id, appointmentId: row.id, staffIds: [input.staffId], kind: "visit_new", actor });
        return { ok: true as const, id: row.id, start, end, totalCents: total, extraCents: extra };
      }),
    ).then(pushed);
  } catch (err) {
    if (pgCode(err) === "23505") {
      const again = await replay();
      if (again) return again;
    }
    throw err;
  }
}

export type VisitPatch = {
  staffId?: string;
  start?: number;
  serviceIds?: string[];
  /** set by hand: how long the visit is, in minutes (src/lib/visit-length.ts) */
  durationMin?: number;
  /** set by hand: what a service costs in this visit, in cents, by its id; the price list stays as it is */
  prices?: Record<string, number>;
  staffNote?: string | null;
  comment?: string | null;
  force?: boolean;
  /** the client moved it himself, less than late_change_min before it was to start (src/lib/late.ts) */
  late?: boolean;
};

/** A price somebody may set in a visit: nothing to 1000 € (`null`: not one). */
const MAX_LINE_CENTS = 100_000;
export function cleanPrices(prices: unknown): Record<string, number> | null {
  if (typeof prices !== "object" || prices === null || Array.isArray(prices)) return null;
  const all = Object.entries(prices);
  if (all.length > 8 || !all.every(([id, c]) => isUuid(id) && Number.isInteger(c) && c >= 0 && c <= MAX_LINE_CENTS)) return null;
  return Object.fromEntries(all) as Record<string, number>;
}

/** A visit's line as the history keeps it when the services, their prices or the barber change. */
type LoggedLine = { id: string; minutes: number; cents: number };
const lineLog = (l: Line): LoggedLine => ({ id: l.serviceId, minutes: l.durationMin, cents: l.priceCents });

/**
 * The visit's lines before the last change of them, if this barber had it
 * then; and how long it was with him, when that change made it `now` minutes.
 */
async function linesBefore(tx: Querier, visitId: string, staffId: string, now: number): Promise<{ lines: LoggedLine[]; minutes: number | null }> {
  const [row] = await tx<{ staff_id: string | null; lines: LoggedLine[] | null; was: number | null; became: number | null }>(
    `select before ->> 'staff_id' as staff_id, before -> 'lines' as lines, (before ->> 'minutes')::int as was, (after ->> 'minutes')::int as became from audit
      where entity = 'appointment' and entity_id = $1 and before ? 'lines' order by at desc, id desc limit 1`,
    [visitId],
  );
  if (row?.staff_id !== staffId || !Array.isArray(row.lines)) return { lines: [], minutes: null };
  return { lines: row.lines, minutes: row.became === now ? row.was : null };
}

/** Move a visit (time, barber) or change its services, their prices, its length or notes, in one step. */
export async function adminUpdateVisit(business: Business, id: string, patch: VisitPatch, actor: string, scope: Scope = {}): Promise<AdminOutcome> {
  if (!isUuid(id)) return { ok: false, code: "not_found" };
  if (patch.staffId !== undefined && !isUuid(patch.staffId)) return { ok: false, code: "invalid", field: "staff" };
  if (patch.start !== undefined && !Number.isFinite(patch.start)) return { ok: false, code: "invalid", field: "start" };
  const newIds = patch.serviceIds === undefined ? null : cleanIds(patch.serviceIds);
  if (patch.serviceIds !== undefined && !newIds) return { ok: false, code: "invalid", field: "services" };
  if (patch.durationMin !== undefined && !isVisitLength(patch.durationMin)) return { ok: false, code: "invalid", field: "duration" };
  const prices = patch.prices === undefined ? {} : cleanPrices(patch.prices);
  if (!prices) return { ok: false, code: "invalid", field: "price" };

  return wrap(() =>
    withTx(async (tx) => {
      const [cur] = await tx<{ id: string; staff_id: string; starts_at: Date; ends_at: Date; status: string; total_cents: number; extra_cents: number; staff_note: string; client_comment: string }>(
        `select id, staff_id, starts_at, ends_at, status, total_cents, extra_cents, staff_note, client_comment
           from appointments where id = $1 and business_id = $2 for update`,
        [id, business.id],
      );
      if (!cur || !reaches(scope, business, cur)) throw new Problem("not_found");
      if (scope.onlyStaffId && patch.staffId !== undefined && patch.staffId !== scope.onlyStaffId) throw new Problem("invalid", "staff");
      if (cur.status === "cancelled") throw new Problem("cancelled");
      const staffId = patch.staffId ?? cur.staff_id;
      const start = patch.start !== undefined ? Math.round(patch.start / MIN) * MIN : new Date(cur.starts_at).getTime();
      await lockStaff(tx, business.id, [cur.staff_id, staffId]);

      const oldLines = await tx<{ service_id: string; name: unknown; duration_min: number; price_cents: number; buffer_after_min: number }>(
        `select l.service_id, l.name, l.duration_min, l.price_cents, sv.buffer_after_min
           from appointment_services l join services sv on sv.id = l.service_id
          where l.appointment_id = $1 order by l.position`,
        [id],
      );
      const kept: Line[] = oldLines.map((l) => ({ serviceId: l.service_id, name: l.name, durationMin: l.duration_min, priceCents: l.price_cents, bufferMin: l.buffer_after_min }));
      const services = newIds !== null && newIds.join() !== kept.map((l) => l.serviceId).join();
      const was = Math.round((new Date(cur.ends_at).getTime() - new Date(cur.starts_at).getTime()) / MIN);
      let given: number | null = null;
      const requote = staffId !== cur.staff_id || services;
      let lines = kept;
      if (requote) {
        // the same barber: a service that stays keeps the price it was booked at; one added is at his own
        const stay = staffId === cur.staff_id ? kept : [];
        const ids = newIds ?? kept.map((l) => l.serviceId);
        const added = ids.filter((x) => !stay.some((l) => l.serviceId === x));
        const fresh = added.length ? await quoteLines(tx, business.id, staffId, added) : [];
        // one put back, or a visit given back to its barber («Вернуть», or by hand), is as it was before the last change
        const { lines: before, minutes } = added.length ? await linesBefore(tx, id, staffId, was) : { lines: [], minutes: null };
        if (!services) given = minutes;
        const lineOf = (x: string): Line => {
          const now = fresh.find((l) => l.serviceId === x)!;
          const old = before.find((l) => l.id === x);
          return old ? { ...now, durationMin: old.minutes, priceCents: old.cents } : now;
        };
        lines = ids.map((x) => stay.find((l) => l.serviceId === x) ?? lineOf(x));
      }
      if (Object.keys(prices).some((x) => !lines.some((l) => l.serviceId === x))) throw new Problem("invalid", "price");
      const asked = lines.map((l) => ({ ...l, priceCents: prices[l.serviceId] ?? l.priceCents }));
      const repriced = asked.some((l, i) => l.priceCents !== lines[i].priceCents);
      lines = asked;
      const sum = (a: Line[]) => a.reduce((n, l) => n + l.durationMin, 0);
      const usual = given ?? usualLength({ now: was, kept: sum(kept), next: sum(lines), services, staff: staffId !== cur.staff_id });
      const duration = patch.durationMin ?? usual;
      const buffer = Math.max(0, ...lines.map((l) => l.bufferMin));
      const moved = staffId !== cur.staff_id || start !== new Date(cur.starts_at).getTime();
      const who = scope.who;
      if (who) {
        const at = days(business, cur.starts_at);
        // a barber's app: only to somebody who works there (salonBarbers)
        if (scope.byStaffId && staffId !== cur.staff_id && !(await tx("select 1 from staff where id = $1 and active", [staffId])).length) throw new Problem("invalid", "staff");
        const notes = (patch.staffNote != null && text(patch.staffNote, 2000) !== cur.staff_note) || (patch.comment != null && text(patch.comment, 1000) !== cur.client_comment);
        if (CAME.has(cur.status) && !can(who, "visit.edit.arrived", at)) throw new Problem("forbidden");
        // a move: by the calendar («Перенос записи») or from the window («Изменять сотрудника и время записи»)
        if (moved && (!can(who, "journal.staff", { staffId }) || !(can(who, "journal.move") || can(who, "visit.edit.staff_time", at)))) throw new Problem("forbidden");
        if (services && !can(who, "visit.edit.services", at)) throw new Problem("forbidden");
        if (repriced && !can(who, "visit.edit.price", at)) throw new Problem("forbidden");
        // only a length set by hand: one that follows the services is theirs
        if (duration !== usual && !can(who, "visit.edit.duration", at)) throw new Problem("forbidden");
        if (notes && !can(who, "visit.edit.comment", at)) throw new Problem("forbidden");
        if (!moved && !services && !repriced && !notes && duration === usual && !can(who, "visit.edit", at)) throw new Problem("forbidden");
      }
      // the extra follows the visit: a new time, barber or services ask the
      // window at the new start again, and a percent window answers for the
      // lines as they are now (kept as booked, or the new barber's prices)
      const base = lines.reduce((n, l) => n + l.priceCents, 0);
      // a visit made shorter where it stands takes no new time: his hours were answered for when it was booked
      const priced = moved || requote || duration !== was ? await checkPlace(tx, business, staffId, start, duration, buffer, base, id, !!patch.force || (!moved && duration <= was)) : cur.extra_cents;
      const extra = moved || requote ? priced : cur.extra_cents;
      const end = start + duration * MIN;
      const total = base + extra;
      await tx(
        `update appointments set staff_id = $2, starts_at = $3, ends_at = $4, blocked_until = $5, total_cents = $6, extra_cents = $7,
                any_staff = any_staff and staff_id = $2, staff_note = $8, client_comment = $9, updated_at = now()
          where id = $1`,
        [id, staffId, new Date(start), new Date(end), new Date(end + buffer * MIN), total, extra, patch.staffNote == null ? cur.staff_note : text(patch.staffNote, 2000), patch.comment == null ? cur.client_comment : text(patch.comment, 1000)],
      );
      if (requote || repriced) {
        await tx("delete from appointment_services where appointment_id = $1", [id]);
        await insertLines(tx, id, lines);
      }
      // with another barber the length is kept in the log even when it is the same: «Вернуть» needs what it was
      const timed = duration !== was || staffId !== cur.staff_id;
      await audit(
        tx,
        actor,
        id,
        moved ? "move" : "edit",
        { staff_id: cur.staff_id, starts_at: new Date(cur.starts_at).toISOString(), total_cents: cur.total_cents, ...(timed ? { minutes: was } : {}), ...(requote || repriced ? { lines: kept.map(lineLog) } : {}) },
        { staff_id: staffId, starts_at: new Date(start).toISOString(), total_cents: total, forced: !!patch.force, ...(timed ? { minutes: duration } : {}), ...(requote || repriced ? { lines: lines.map(lineLog) } : {}), ...(patch.late && moved ? { late: true } : {}) },
      );
      // a new time or barber for a visit still ahead: the client hears of it
      // (only at the address its confirmation went to; src/lib/booking.ts)
      const now = Date.now();
      if (moved && LIVE_STATUSES.has(cur.status) && new Date(cur.starts_at).getTime() > now && start > now) {
        const from = { startsAt: new Date(cur.starts_at), staffId: cur.staff_id };
        await queueChangeLetter(tx, business.id, id, "moved", from, now);
        // his own move is on his screen already
        if (actor !== "client") await queueClientPush(tx, business.id, id, "moved", from, now);
      }
      if (moved) {
        const [left] = staffId === cur.staff_id ? [] : await tx<{ name: string }>("select display_name as name from staff where id = $1", [cur.staff_id]);
        await pushVisitChange(tx, {
          businessId: business.id,
          appointmentId: id,
          staffIds: [cur.staff_id, staffId],
          kind: "visit_moved",
          // Renat hears of a barber's own move, and of a client's (online,
          // src/lib/client-move.ts), as «Уведомления» says
          owners: scope.onlyStaffId || scope.byStaffId ? { kind: "own_barber", action: "moved" } : actor === "client" ? { kind: "own_client", action: "moved" } : null,
          actor,
          extra: { fromStart: new Date(cur.starts_at).toISOString(), ...(left ? { fromStaff: left.name } : {}), ...(patch.late ? { late: true } : {}) },
          now,
        });
      }
      return { ok: true as const, id, start, end, totalCents: total, extraCents: extra };
    }),
  ).then(pushed);
}

/** After a change that may have queued a push: send it right after the response. */
function pushed<T extends { ok: boolean }>(out: T): T {
  if (out.ok) sendPushSoon();
  return out;
}

/**
 * Cancel a visit. From the barber app (scope set) it is an emergency
 * cancel: the reason is kept in the audit row and goes to Renat by push.
 */
export async function adminCancelVisit(
  business: Business,
  id: string,
  actor: string,
  scope: Scope & { reason?: string | null } = {},
): Promise<"cancelled" | "already" | "not_found" | "forbidden"> {
  if (!isUuid(id)) return "not_found";
  const reason = text(scope.reason, 300);
  const out = await withTx(async (tx) => {
    const [cur] = await tx<{ status: string; starts_at: Date; staff_id: string }>(
      "select status, starts_at, staff_id from appointments where id = $1 and business_id = $2 for update",
      [id, business.id],
    );
    if (!cur || !reaches(scope, business, cur)) return "not_found";
    if (cur.status === "cancelled") return "already";
    // a visit is never deleted here: cancelling it is the list's «Удалять записи»
    if (scope.who && !can(scope.who, CAME.has(cur.status) ? "visit.delete.arrived" : "visit.delete")) return "forbidden";
    await tx("update appointments set status = 'cancelled', cancelled_at = now(), cancelled_by = $2, updated_at = now() where id = $1", [id, actor]);
    await audit(tx, actor, id, "cancel", { status: cur.status }, reason ? { status: "cancelled", reason } : { status: "cancelled" });
    if (LIVE_STATUSES.has(cur.status) && new Date(cur.starts_at).getTime() > Date.now()) {
      await queueChangeLetter(tx, business.id, id, "cancelled", null);
      await queueClientPush(tx, business.id, id, "cancelled");
    }
    await pushVisitChange(tx, {
      businessId: business.id,
      appointmentId: id,
      staffIds: [cur.staff_id],
      kind: "visit_cancelled",
      owners: scope.onlyStaffId || scope.byStaffId ? { kind: "own_barber", action: "cancelled" } : null,
      actor,
      extra: reason ? { reason } : {},
    });
    return "cancelled" as const;
  });
  if (out === "cancelled") sendPushSoon();
  return out;
}

export const VISIT_STATUSES = ["booked", "arrived", "done", "no_show"] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

/**
 * A visit's status, and with it «Клиент подтвердил» (021_visit_confirmed.sql):
 * a flag on a visit that waits, not a status of its own, so nothing that
 * reads status = 'booked' changes.
 *
 *   confirmed true   «Подтвердил»: booked, confirmed (the first moment is kept);
 *   confirmed false  «Ожидание»: booked, not confirmed;
 *   left out         the flag stays as it is (the barber app, the phone sheet's
 *                    three marks);
 * and any status other than booked clears it. The rights are the status's
 * own: «Изменять записи», or for a visit the client has come to «…со
 * статусом визита «Клиент пришел»».
 */
export async function adminSetStatus(business: Business, id: string, status: string, actor: string, scope: Scope = {}, confirmed?: boolean): Promise<boolean> {
  if (!isUuid(id) || !(VISIT_STATUSES as readonly string[]).includes(status)) return false;
  return withTx(async (tx) => {
    const [cur] = await tx<{ status: string; staff_id: string; starts_at: Date; confirmed: boolean }>(
      "select status, staff_id, starts_at, confirmed_at is not null as confirmed from appointments where id = $1 and business_id = $2 for update",
      [id, business.id],
    );
    if (!cur || cur.status === "cancelled" || !reaches(scope, business, cur)) return false;
    const next = status === "booked" ? (confirmed ?? (cur.status === "booked" ? cur.confirmed : false)) : false;
    if (cur.status === status && cur.confirmed === next) return true;
    const who = scope.who;
    if (who && !can(who, CAME.has(cur.status) ? "visit.edit.arrived" : "visit.edit", days(business, cur.starts_at))) return false;
    await tx(
      `update appointments set status = $2, confirmed_at = case when $3::boolean then coalesce(confirmed_at, now()) end, updated_at = now() where id = $1`,
      [id, status, next],
    );
    await audit(tx, actor, id, "status", { status: cur.status, confirmed: cur.confirmed }, { status, confirmed: next });
    // «Не пришёл» invites the client to book again; any other status takes a queued invitation back (src/lib/outbox.ts)
    if (status !== cur.status) await planNoShow(tx, business, id, status);
    return true;
  });
}

export const BLOCK_KINDS = ["block", "vacation", "sick"] as const;

export type BlockResult = { ok: true; id: string; visitsInside: number } | { ok: false; field: string };

/** Blocked time: a break, a vacation, sick days. Visits inside it stay; the answer counts them. */
export async function addTimeOff(
  business: Business,
  input: { staffId: string; from: number; to: number; kind: string; note?: string | null },
  actor: string,
): Promise<BlockResult> {
  if (!isUuid(input.staffId)) return { ok: false, field: "staff" };
  if (!Number.isFinite(input.from) || !Number.isFinite(input.to) || input.to <= input.from) return { ok: false, field: "to" };
  if (input.to - input.from > 366 * 86_400_000) return { ok: false, field: "to" };
  if (!(BLOCK_KINDS as readonly string[]).includes(input.kind)) return { ok: false, field: "kind" };
  return withTx(async (tx) => {
    const [st] = await tx<{ id: string }>("select id from staff where id = $1 and business_id = $2 for update", [input.staffId, business.id]);
    if (!st) return { ok: false as const, field: "staff" };
    const [row] = await tx<{ id: string }>(
      `insert into time_off (staff_id, starts_at, ends_at, kind, status, note, created_by)
       values ($1, $2, $3, $4, 'approved', $5, null) returning id`,
      [input.staffId, new Date(input.from), new Date(input.to), input.kind, text(input.note, 300)],
    );
    const [n] = await tx<{ n: number }>(
      "select count(*)::int as n from appointments where staff_id = $1 and status <> 'cancelled' and starts_at < $3 and blocked_until > $2",
      [input.staffId, new Date(input.from), new Date(input.to)],
    );
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'time_off', $2, 'create', $3::jsonb)`, [
      actor,
      row.id,
      JSON.stringify({ staff_id: input.staffId, from: new Date(input.from).toISOString(), to: new Date(input.to).toISOString(), kind: input.kind }),
    ]);
    return { ok: true as const, id: row.id, visitsInside: n.n };
  });
}

export async function removeTimeOff(business: Business, id: string, actor: string, scope: Pick<Scope, "who"> = {}): Promise<boolean> {
  if (!isUuid(id)) return false;
  return withTx(async (tx) => {
    const [row] = await tx<{ staff_id: string; starts_at: Date; ends_at: Date; kind: string }>(
      `select t.staff_id, t.starts_at, t.ends_at, t.kind from time_off t join staff s on s.id = t.staff_id
        where t.id = $1 and s.business_id = $2`,
      [id, business.id],
    );
    if (!row) return false;
    if (scope.who && !can(scope.who, "journal.staff", { staffId: row.staff_id })) return false;
    await tx("select id from staff where id = $1 for update", [row.staff_id]);
    await tx("delete from time_off where id = $1", [id]);
    await tx(`insert into audit (actor, entity, entity_id, action, before, business_id) values ($1, 'time_off', $2, 'delete', $3::jsonb, $4)`, [actor, id, JSON.stringify(row), business.id]);
    return true;
  });
}
