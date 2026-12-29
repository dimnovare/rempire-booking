/**
 * One «Book» tap → one appointment, or a clear reason why not.
 *
 * In one transaction: lock the barber's staff row, re-run the free-slot
 * check (hours, breaks, time off, buffers), find or add the client by phone,
 * insert the visit and its services. The appointments_no_overlap constraint
 * backs the check. The Idempotency-Key makes a double tap or a retry return
 * the first booking instead of a second one.
 *
 * «Запретить записываться через онлайн-запись» (the client's card in the
 * admin, clients.no_online): an online booking with that client's phone is
 * refused as «invalid» with no field, which the booking page shows as its
 * plain «Что-то пошло не так… позвоните в салон». It never says why. The
 * staff still book him (source «admin»).
 *
 * «Онлайн-запись» (the salon's settings, Dim, round 15) holds here too, not
 * only on the page: «anyone» with «Любой специалист» off is «not_offered»
 * (field «staff»), and a start after the barber's «График до»
 * (staff.schedule_until) is no free time of his (loadAvailability leaves
 * those days out), so it is «slot_taken» like any time that is gone.
 *
 * The reminder (Dim, round 19): the booking page sends the lead the client
 * picked, in minutes before the visit, or null for none (`reminderMin`).
 * A lead the page offers is taken as it is (src/lib/reminder-leads.ts: 1,
 * 2, 3 hours, the day before, and the salon's own). A whole number of
 * minutes that is not on the list now (a page opened before the salon
 * changed its own lead) gets the salon's current lead instead of a refusal;
 * anything else (no number, zero, negative, a fraction) is «invalid», field
 * «reminderMin». The visit keeps it in appointments.reminder_min, which the
 * reminders are planned from. A request without it (the admin's and the
 * barber's «Новая запись», a page loaded before the list) says
 * `smsReminder` as before: true is the salon's lead, false none.
 *
 * «Anyone» (staffId null) may name the barber the page showed for it
 * (`preferStaffId`): he is tried first while he is free at that time at the
 * same extra, so a change of the services on the details step does not
 * hand the visit to somebody else. The visit stays an «anyone» visit.
 *
 * The phone check (src/lib/booking-code.ts, `phoneCheck`): only the online
 * booking page's route passes it. It is asked once the time is known to be
 * free, just before the visit is written; it may answer instead of booking
 * (a code was sent, a code was wrong), or let the booking through marked
 * «phone_unconfirmed», or with the right code, used up in the visit's own
 * transaction. The staff's bookings and the client's own move never ask.
 */
import { createHash, randomBytes } from "node:crypto";
import { loadAvailability, type Business } from "./availability";
import { isAnonName } from "./client-anon";
import { visitClientTakes } from "./client-notify";
import { withTx, type Querier } from "./db";
import { useCode, type CodeAnswer, type PhoneCheck } from "./booking-code";
import { isLocale, type Locale } from "./i18n";
import { normalizePhone } from "./phone";
import { pushVisitChange } from "./push";
import { isReminderLead } from "./reminder-leads";
import { localParts } from "./tz";

export type BookingInput = {
  serviceIds: string[];
  /** a staff id, or null for «anyone» */
  staffId: string | null;
  startsAt: string; // ISO moment
  name: string;
  phone: string;
  email?: string | null;
  comment?: string | null;
  locale: Locale;
  /** the reminder on or off, at the salon's lead; read only when `reminderMin` is not sent */
  smsReminder: boolean;
  /**
   * the reminder's lead the client picked, in minutes before the visit, one
   * of those the booking page offers (src/lib/reminder-leads.ts; a whole
   * number off that list is the salon's own); null: no reminder. Not sent
   * (undefined): `smsReminder` decides.
   */
  reminderMin?: number | null;
  /** with «anyone»: the barber the page showed, tried first (see the top of this file) */
  preferStaffId?: string | null;
  idempotencyKey: string;
  /**
   * the special-time extra the client was shown, in cents (for a window
   * priced in percent: that percent of the barber's price for these
   * services, as /api/slots gave it); the booking fails rather than charge another
   */
  extraCents?: number | null;
};

/** What the phone check is asked about: the number and the «Book» it is for. */
export type PhoneCheckRequest = { phone: string; serviceIds: string[]; staffId: string | null; start: number; idempotencyKey: string };

/** Set by the server route, never read from the request body. */
export type BookOptions = {
  source?: "online" | "admin";
  now?: number;
  /** the online booking page's phone check (src/lib/booking-code.ts); left out, nobody is asked for a code */
  phoneCheck?: (r: PhoneCheckRequest) => Promise<PhoneCheck>;
};

export type BookedVisit = {
  id: string;
  staffId: string;
  startsAt: string;
  endsAt: string;
  totalCents: number;
  /** special-time extra, included in totalCents */
  extraCents: number;
  status: string;
};

export type BookingOutcome =
  /** proved: booked with a code sent to the number, right within a sign-in's limits (src/lib/booking-code.ts, `signs`), so this browser holds that phone */
  | { ok: true; visit: BookedVisit; manageToken: string | null; replay: boolean; proved?: true }
  | { ok: false; code: BookingErrorCode; field?: string }
  /** the phone check answered instead of booking (a code was sent, or the one typed did not do) */
  | { ok: false; code: "phone_code"; answer: CodeAnswer; field?: undefined };

export type BookingErrorCode = "invalid" | "slot_taken" | "not_offered";

/** Confirmation letters to one e-mail address in 24 hours, at most. */
export const CONFIRMATIONS_PER_DAY = 5;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * No extra a client was shown is above this. An amount window stops at
 * 1000 €, but a percent window (up to 300 %) of a long visit can come to
 * more: five services at 10 000 € each, three times over. Only a bound on
 * the number sent; the booking still wants exactly the server's own amount.
 */
const MAX_SEEN_EXTRA_CENTS = 15_000_000;

type Clean = {
  serviceIds: string[];
  staffId: string | null;
  start: number;
  name: string;
  phone: string;
  email: string | null;
  comment: string;
  locale: Locale;
  smsReminder: boolean;
  /** the lead picked, null for none; undefined: not sent, smsReminder decides */
  reminderMin: number | null | undefined;
  /** with «anyone»: the barber to try first; null: none named */
  preferStaffId: string | null;
  idempotencyKey: string;
  extraCents: number | null;
  source: "online" | "admin";
};

/** Every field checked and copied by name; nothing else from the body gets through. */
export function validateBooking(input: BookingInput): { ok: true; value: Omit<Clean, "source"> } | { ok: false; field: string } {
  const name = String(input.name ?? "").trim().replace(/\s+/g, " ");
  // the anonymised clients' mark is nobody's name (src/lib/client-anon.ts)
  if (name.length < 1 || name.length > 120 || isAnonName(name)) return { ok: false, field: "name" };
  const phone = normalizePhone(input.phone);
  if (!phone) return { ok: false, field: "phone" };
  const emailRaw = String(input.email ?? "").trim();
  if (emailRaw && (emailRaw.length > 254 || !EMAIL_RE.test(emailRaw))) return { ok: false, field: "email" };
  const comment = String(input.comment ?? "").trim();
  if (comment.length > 1000) return { ok: false, field: "comment" };
  const ids = [...new Set(input.serviceIds ?? [])];
  if (!ids.length || ids.length > 5 || !ids.every((id) => UUID_RE.test(id))) return { ok: false, field: "services" };
  if (input.staffId !== null && !UUID_RE.test(String(input.staffId))) return { ok: false, field: "staff" };
  const prefer = input.preferStaffId ?? null;
  if (prefer !== null && !UUID_RE.test(String(prefer))) return { ok: false, field: "staff" };
  const start = Date.parse(input.startsAt);
  if (!Number.isFinite(start)) return { ok: false, field: "startsAt" };
  if (!isLocale(input.locale)) return { ok: false, field: "locale" };
  const key = String(input.idempotencyKey ?? "");
  if (key.length < 16 || key.length > 200) return { ok: false, field: "idempotencyKey" };
  const extra = input.extraCents ?? null;
  if (extra !== null && !(Number.isInteger(extra) && extra >= 0 && extra <= MAX_SEEN_EXTRA_CENTS)) return { ok: false, field: "extraCents" };
  // a whole number of minutes here; whether the salon offers it is asked in book(), which knows the salon
  const lead = input.reminderMin;
  if (lead !== undefined && lead !== null && !(Number.isInteger(lead) && lead > 0)) return { ok: false, field: "reminderMin" };
  return {
    ok: true,
    value: {
      serviceIds: ids,
      staffId: input.staffId === null ? null : String(input.staffId),
      start,
      name,
      phone,
      email: emailRaw ? emailRaw.toLowerCase() : null,
      comment,
      locale: input.locale,
      smsReminder: input.smsReminder === true,
      reminderMin: lead,
      // a barber named for «anyone» only; a request for one barber books him
      preferStaffId: input.staffId === null && prefer !== null ? String(prefer) : null,
      idempotencyKey: key,
      extraCents: extra,
    },
  };
}

type VisitRow = { id: string; staff_id: string; starts_at: Date; ends_at: Date; total_cents: number; extra_cents: number; status: string };
const visitOf = (r: VisitRow): BookedVisit => ({
  id: r.id,
  staffId: r.staff_id,
  startsAt: new Date(r.starts_at).toISOString(),
  endsAt: new Date(r.ends_at).toISOString(),
  totalCents: r.total_cents,
  extraCents: r.extra_cents,
  status: r.status,
});

/** The visit booked with this key, but only for the same phone: a key is no way to read someone else's visit. */
async function findByKey(q: Querier, businessId: string, key: string, phone: string): Promise<BookedVisit | null> {
  const [row] = await q<VisitRow & { phone_e164: string }>(
    `select a.id, a.staff_id, a.starts_at, a.ends_at, a.total_cents, a.extra_cents, a.status, c.phone_e164
       from appointments a join clients c on c.id = a.client_id
      where a.idempotency_key = $1 and a.business_id = $2`,
    [key, businessId],
  );
  if (!row) return null;
  if (row.phone_e164 !== phone) throw new KeyReused();
  return visitOf(row);
}

class KeyReused extends Error {}

/**
 * The visit's own reminder lead (appointments.reminder_min): the one the
 * client picked, null for none; with nothing picked, the salon's when the
 * reminder is on.
 */
export function reminderLeadOf(c: { reminderMin?: number | null; smsReminder: boolean }, salonMin: number): number | null {
  if (c.reminderMin !== undefined) return c.reminderMin;
  return c.smsReminder ? salonMin : null;
}

/** Is this phone a client's who may not book online (clients.no_online)? */
async function bannedOnline(q: Querier, businessId: string, phone: string): Promise<boolean> {
  const [row] = await q<{ id: string }>(
    "select id from clients where business_id = $1 and no_online and (phone_e164 = $2 or phone2_e164 = $2) limit 1",
    [businessId, phone],
  );
  return !!row;
}

class SlotGone extends Error {}

function pgCode(err: unknown): string | undefined {
  return (err as { code?: string })?.code;
}

/**
 * Book. `q` reads outside the transaction (the idempotency look-up and the
 * «anyone» candidates); the write itself always goes through withTx.
 */
export async function book(q: Querier, business: Business, input: BookingInput, opts: BookOptions = {}): Promise<BookingOutcome> {
  const v = validateBooking(input);
  if (!v.ok) return { ok: false, code: "invalid", field: v.field };
  // a lead that is not on this salon's list now (a page opened before the salon changed its own): the salon's current one
  const lead = v.value.reminderMin;
  const reminderMin = typeof lead === "number" && !isReminderLead(lead, business.settings.reminder_min) ? business.settings.reminder_min : lead;
  const c: Clean = { ...v.value, reminderMin, source: opts.source ?? "online" };
  const now = opts.now ?? Date.now();
  try {
    return await bookClean(q, business, c, now, opts.phoneCheck);
  } catch (err) {
    if (err instanceof KeyReused) return { ok: false, code: "invalid", field: "idempotencyKey" };
    throw err;
  }
}

async function bookClean(q: Querier, business: Business, c: Clean, now: number, phoneCheck?: BookOptions["phoneCheck"]): Promise<BookingOutcome> {
  const replay = async () => {
    const v = await findByKey(q, business.id, c.idempotencyKey, c.phone);
    return v ? ({ ok: true, visit: v, manageToken: null, replay: true } as const) : null;
  };

  const prior = await replay();
  if (prior) return prior;

  // a client the salon does not take online bookings from: either of his two phones.
  // No field and no code of its own: the answer is the one any refused request gets
  if (c.source === "online" && (await bannedOnline(q, business.id, c.phone))) return { ok: false, code: "invalid" };
  // «Любой специалист» off: the page does not offer «anyone», and a request that asks for it anyway is refused
  if (c.staffId === null && !business.settings.any_staff_on) return { ok: false, code: "not_offered", field: "staff" };

  const date = localParts(c.start, business.timezone).date;
  const look = await loadAvailability(q, { business, serviceIds: c.serviceIds, staffId: c.staffId, from: date, days: 1, now });
  if (!look.quotes.length) return { ok: false, code: "not_offered", field: c.staffId ? "staff" : "services" };
  const slot = look.days[0]?.slots.find((s) => s.start === c.start);
  if (!slot) return (await replay()) ?? { ok: false, code: "slot_taken" };

  // The price the client saw stays the price: «anyone» only tries barbers
  // at the same special-time extra. slot.extras are money already: a
  // percent window is worked out per barber, from his price for these
  // services (src/lib/slots.ts), so the same «+50 %» is another amount for
  // a barber with another price, and he is not a candidate.
  const extra = c.extraCents ?? slot.extraCents;
  const able = slot.staffIds.filter((_, i) => slot.extras[i] === extra);
  // the barber the page showed for «anyone» first, while he is one of them
  const candidates = c.preferStaffId && able.includes(c.preferStaffId) ? [c.preferStaffId, ...able.filter((id) => id !== c.preferStaffId)] : able;

  // The time is free: now the number (the online booking page only). It may
  // answer instead (a code sent, a code wrong); the time is not held meanwhile.
  let mark: Mark = { unconfirmed: false, codeId: null };
  let signs = false;
  if (phoneCheck && candidates.length) {
    const check = await phoneCheck({ phone: c.phone, serviceIds: c.serviceIds, staffId: c.staffId, start: c.start, idempotencyKey: c.idempotencyKey });
    // (the same «Confirm» twice: the first one booked, and its code is used up)
    if (!check.go) return (await replay()) ?? { ok: false, code: "phone_code", answer: check.answer };
    mark = { unconfirmed: check.unconfirmed, codeId: check.codeId };
    signs = check.signs === true;
  }

  // «Anyone»: the best barber first, the next one if that chair went in between.
  for (const staffId of candidates) {
    try {
      const out = await withTx((tx) => insertVisit(tx, business, c, staffId, c.staffId === null, now, extra, mark));
      return { ok: true, visit: out.visit, manageToken: out.token, replay: false, ...(mark.codeId && signs ? { proved: true as const } : {}) };
    } catch (err) {
      if (err instanceof SlotGone || pgCode(err) === "23P01") continue;
      if (pgCode(err) === "23505") {
        const again = await replay();
        if (again) return again;
      }
      throw err;
    }
  }
  // The same tap may have won the race on another request.
  return (await replay()) ?? { ok: false, code: "slot_taken" };
}

/** What the phone check said about the visit to write: booked for a number that got no code; the code it was booked with. */
type Mark = { unconfirmed: boolean; codeId: string | null };

async function insertVisit(tx: Querier, business: Business, c: Clean, staffId: string, anyStaff: boolean, now: number, extra: number, mark: Mark = { unconfirmed: false, codeId: null }) {
  // One booking at a time per barber: the check below and the insert see the same chair. A barber who
  // works in another business too (staff.person_id, 061) has all his rows locked, in one order, so
  // two businesses never book him at once.
  await tx(
    `select id from staff
      where (id = $1 and business_id = $2) or (person_id is not null and person_id = (select person_id from staff where id = $1 and business_id = $2))
      order by id for update`,
    [staffId, business.id],
  );
  const date = localParts(c.start, business.timezone).date;
  const look = await loadAvailability(tx, { business, serviceIds: c.serviceIds, staffId, from: date, days: 1, now });
  const quote = look.quotes[0];
  const slot = look.days[0]?.slots.find((s) => s.start === c.start);
  // slot.extraCents is this barber's extra for quote.priceCents, read again
  // inside the lock: a window or a price changed in between is «slot gone»
  if (!quote || !slot || slot.extraCents !== extra) throw new SlotGone();

  const services = await tx<{ id: string; name: unknown; duration_min: number; price_cents: number }>(
    `select sv.id, sv.name,
            coalesce(ss.duration_min, sv.duration_min) as duration_min,
            coalesce(ss.price_cents, sv.price_cents) as price_cents
       from services sv join staff_services ss on ss.service_id = sv.id and ss.staff_id = $1
      where sv.id = any($2::uuid[])`,
    [staffId, c.serviceIds],
  );
  const ordered = c.serviceIds.map((id) => services.find((s) => s.id === id)!);
  const endsAt = c.start + quote.durationMin * 60_000;
  const blockedUntil = endsAt + quote.bufferMin * 60_000;

  // A new card takes the e-mail typed. A card that is there already takes
  // it (when it has none) only from a booking that proved the phone: a
  // known number books online with no code (src/lib/booking-code.ts), so
  // anyone who knows a regular's phone could otherwise put their own
  // address on his card, and the card's letters (birthday, the staff's)
  // would go to them. The address typed still serves this visit: its
  // confirmation is queued to it below, and the visit's reminder letters
  // follow the confirmation's address (src/lib/outbox.ts), not the card's.
  const cardEmail = c.source !== "online" || mark.codeId !== null;
  const [client] = await tx<{ id: string }>(
    `insert into clients (business_id, name, phone_e164, email, locale, source)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (business_id, phone_e164) do update
        set email = case when $7::boolean then coalesce(clients.email, excluded.email) else clients.email end,
            locale = excluded.locale,
            updated_at = now()
     returning id`,
    [business.id, c.name, c.phone, c.email, c.locale, c.source, cardEmail],
  );

  const token = randomBytes(24).toString("base64url");
  const [row] = await tx<VisitRow>(
    `insert into appointments
       (business_id, location_id, staff_id, client_id, starts_at, ends_at, blocked_until, source, any_staff,
        client_comment, reminder_min, total_cents, extra_cents, locale, manage_token_hash, idempotency_key, phone_unconfirmed)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $16, $13, $14, $15, $17)
     returning id, staff_id, starts_at, ends_at, total_cents, extra_cents, status`,
    [
      business.id,
      quote.locationId,
      staffId,
      client.id,
      new Date(c.start),
      new Date(endsAt),
      new Date(blockedUntil),
      c.source,
      anyStaff,
      c.comment,
      reminderLeadOf(c, business.settings.reminder_min),
      quote.priceCents + extra,
      c.locale,
      hashToken(token),
      c.idempotencyKey,
      extra,
      mark.unconfirmed,
    ],
  );
  // the code that booked it is used up with it: one code, one visit
  if (mark.codeId) await useCode(tx, mark.codeId, row.id, now);
  for (const [position, s] of ordered.entries()) {
    await tx(
      `insert into appointment_services (appointment_id, position, service_id, name, duration_min, price_cents)
       values ($1, $2, $3, $4::jsonb, $5, $6)`,
      [row.id, position, s.id, JSON.stringify(s.name), s.duration_min, s.price_cents],
    );
  }
  await tx(
    `insert into audit (actor, entity, entity_id, action, after)
     values ($1, 'appointment', $2, 'create', $3::jsonb)`,
    [c.source === "admin" ? "admin" : "client", row.id, JSON.stringify({ staff_id: staffId, starts_at: new Date(c.start).toISOString(), any_staff: anyStaff, extra_cents: extra })],
  );
  // the route sends it right after the response
  if (c.email) await queueConfirmation(tx, business.id, row.id, c.email, c.locale, now);
  // Phase B: the barber, and Renat if he wants it, hear of an online booking by push
  if (c.source === "online") {
    await pushVisitChange(tx, { businessId: business.id, appointmentId: row.id, staffIds: [staffId], kind: "visit_new", owners: { kind: "own_online" }, actor: null, now });
  }
  return { visit: visitOf(row), token };
}

/**
 * A6: queue the confirmation letter in the visit's own transaction, so
 * neither is ever without the other. Its text, link and .ics are built at
 * send time (src/lib/outbox.ts). Online and admin bookings both use it.
 * The booking form is open to anyone, so one address gets at most
 * CONFIRMATIONS_PER_DAY letters a day; the visit is booked either way.
 * A client who takes no letters, or no confirmations (his card's
 * «Уведомления», src/lib/client-notify.ts), gets none queued.
 */
export async function queueConfirmation(tx: Querier, businessId: string, appointmentId: string, email: string, locale: Locale, now = Date.now()): Promise<boolean> {
  if (!(await visitClientTakes(tx, appointmentId, "email", "confirmation"))) return false;
  // parallel bookings to one address count one after another (held to commit)
  await tx("select pg_advisory_xact_lock(hashtext('confirm:' || $1))", [email]);
  const [recent] = await tx<{ n: number }>(
    // ours only: one Altegio sent for a visit brought over from it (tools/import-altegio.mjs) is not a letter of this form
    "select count(*)::int as n from notifications where kind = 'confirmation' and recipient = $1 and created_at > $2 and provider is distinct from 'altegio'",
    [email, new Date(now - 24 * 3_600_000)],
  );
  if (recent.n >= CONFIRMATIONS_PER_DAY) return false;
  await tx(
    `insert into notifications (business_id, appointment_id, channel, kind, recipient, locale, send_at, created_at)
     values ($1, $2, 'email', 'confirmation', $3, $4, $5, $5)`,
    [businessId, appointmentId, email, locale, new Date(now)],
  );
  return true;
}

/** A moved letter waits this long, so a few quick moves send one letter. */
export const CHANGE_LETTER_DELAY_MS = 2 * 60_000;

/**
 * A6: tell the client the salon moved or cancelled their visit (Dim,
 * 17.11.2026). Call it in the change's own transaction, with the visit row
 * locked. The letter goes only to the address this visit's confirmation
 * went to, in its language: no address learns about a visit it was not
 * already told about. If the confirmation is still queued, it is built at
 * send time and already shows the change (or is skipped when cancelled),
 * so nothing more is queued. Like the confirmation, the letter is built at
 * send time from the visit as it is then (src/lib/outbox.ts). A client who
 * has this kind or all letters switched off gets none queued. The
 * notification on his phone is queued beside it, for the salon's own changes
 * only (src/lib/client-push.ts, queueClientPush).
 */
export async function queueChangeLetter(
  tx: Querier,
  businessId: string,
  appointmentId: string,
  kind: "moved" | "cancelled",
  from: { startsAt: Date; staffId: string } | null,
  now = Date.now(),
): Promise<boolean> {
  if (!(await visitClientTakes(tx, appointmentId, "email", kind))) return false;
  const [conf] = await tx<{ recipient: string; locale: string; status: string }>(
    `select recipient, locale, status from notifications
      where appointment_id = $1 and kind = 'confirmation' and channel = 'email'
      order by created_at limit 1`,
    [appointmentId],
  );
  if (!conf || (conf.status !== "sent" && conf.status !== "sending")) return false;
  if (kind === "moved") {
    // one still waiting is built from the visit as it is when it goes, and
    // keeps the time the client was told first
    const [waiting] = await tx<{ id: string }>(
      "select id from notifications where appointment_id = $1 and kind = 'moved' and channel = 'email' and status = 'queued' limit 1",
      [appointmentId],
    );
    if (waiting) return false;
  } else {
    await tx("update notifications set status = 'cancelled', locked_until = null where appointment_id = $1 and kind = 'moved' and channel = 'email' and status = 'queued'", [appointmentId]);
  }
  const [staff] = from ? await tx<{ display_name: string }>("select display_name from staff where id = $1", [from.staffId]) : [];
  const payload = from ? { fromStart: from.startsAt.toISOString(), fromStaffId: from.staffId, fromStaff: staff?.display_name ?? "" } : {};
  await tx(
    `insert into notifications (business_id, appointment_id, channel, kind, recipient, locale, payload, send_at, created_at)
     values ($1, $2, 'email', $3, $4, $5, $6::jsonb, $7, $8)`,
    [businessId, appointmentId, kind, conf.recipient, conf.locale, JSON.stringify(payload), new Date(now + (kind === "moved" ? CHANGE_LETTER_DELAY_MS : 0)), new Date(now)],
  );
  return true;
}
