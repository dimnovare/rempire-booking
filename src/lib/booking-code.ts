/**
 * The SMS code for a number the salon has not seen (Renat, 12.12.2026:
 * fake online bookings block the barbers' time; a code only for new
 * numbers, regulars notice nothing, about three cents a new client).
 * Migration 051; docs/client-flow.md, «The code for a new number».
 *
 * POST /api/bookings asks checkPhone once the time is known to be free,
 * just before the visit is written (src/lib/booking.ts, `phoneCheck`):
 *
 *   - the salon's switch «Код по SMS для новых номеров» off
 *     (settings.sms_code_on), or a number of a client of this salon
 *     (knownPhone): booked as before;
 *   - a new number, no code in the request: a 4-digit code goes to it by
 *     SMS, and the answer is «sent» (nothing is booked, the time is not
 *     held). The same «Book» again within a minute sends nothing new;
 *     after a minute («Send again») a new code replaces the old one;
 *   - a new number with a code: right, and the visit is written with the
 *     code used up in its own transaction; wrong, «wrong» with the tries
 *     left; the fifth wrong try kills the code, «tries»; none alive (ten
 *     minutes passed, a newer one sent), «expired».
 *
 * The code is tied to the number and to the request it was sent for: the
 * Idempotency-Key of that «Book» (the id the client holds) and its
 * services, barber and start. A code for one request books no other. It is
 * kept only as an HMAC keyed with review_salt (035), as the addresses are;
 * the number itself only as an HMAC too. Neither the code nor the SMS text
 * is ever logged here, and the code never goes to the outbox.
 *
 * Spend (the code is public and every SMS costs money): at most 3 codes a
 * number and 5 an address an hour, 60 a salon a day. Past the first two the
 * client is refused («limit»: call the salon). The salon's day used up, SMS
 * not able to reach the number (smsReaches in src/lib/sms.ts: not set up,
 * or a deployed site that would only print it) or the provider refusing:
 * the booking goes through all the same, marked «phone_unconfirmed», so a
 * dead SMS provider never costs the salon a real client.
 */
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { addressHash, isLoopback } from "./address-hash";
import type { Business } from "./availability";
import { withTx, type Querier } from "./db";
import { oneSmsPart, sendSms, SmsDisabled, SmsRejected, smsReaches } from "./sms";
import { todayIn } from "./tz";

type Env = Record<string, string | undefined>;

export const BOOKING_CODE = {
  digits: 4,
  /** minutes a code lives */
  ttlMin: 10,
  /** wrong tries per code; the last one kills it */
  tries: 5,
  /** «Send again» after this many seconds */
  resendSec: 60,
  perPhoneHour: 3,
  perAddressHour: 5,
  perBusinessDay: 60,
} as const;

const MIN = 60_000;
const HOUR = 60 * MIN;
/** How long a row is kept: past every window above. */
const KEEP_MS = 2 * 24 * HOUR;

/** The booking request a code is for: the number, and the «Book» it was sent for. */
export type CodeRequest = {
  /** E.164, as the booking normalised it */
  phone: string;
  serviceIds: string[];
  /** null: «anyone» */
  staffId: string | null;
  start: number;
  /** the request's Idempotency-Key */
  key: string;
};

/** What the client is told instead of a booking. */
export type CodeAnswer =
  /** a code is on its way to `to`; «Send again» in `resendIn` seconds */
  | { kind: "sent"; to: string; resendIn: number }
  | { kind: "wrong"; left: number }
  /** no live code for this request: ten minutes passed, or a newer one replaced it */
  | { kind: "expired" }
  /** five wrong tries: that code is dead */
  | { kind: "tries" }
  /** too many codes for this number or from this address in the hour */
  | { kind: "limit" };

/** Book (marked, when no code could be sent; with the code to use up, when one was right), or answer. */
export type PhoneCheck = { go: true; unconfirmed: boolean; codeId: string | null } | { go: false; answer: CodeAnswer };

export type CheckOptions = {
  /** what the client typed; absent: «send me a code» */
  code?: string | null;
  /** the sender's address (requestAddress); none, or this machine, is not counted */
  ip: string;
  env?: Env;
  now?: number;
  /** the SMS door (tests stand in a provider that refuses) */
  send?: typeof sendSms;
};

/**
 * A number of a client of this salon: his first or second phone, not
 * anonymised (an anonymised row has no phone anyway). Every client the
 * staff added or the Altegio import brought counts. One who exists only
 * through online visits booked unconfirmed (no code could be sent then)
 * does not, until one of his visits is confirmed, booked by the staff, or
 * attended: otherwise a fake number booked once while SMS was down would
 * never be asked again.
 */
export async function knownPhone(q: Querier, businessId: string, phone: string): Promise<boolean> {
  const [row] = await q(
    `select 1 from clients c
      where c.business_id = $1 and (c.phone_e164 = $2 or c.phone2_e164 = $2) and c.anonymised_at is null
        and (c.source <> 'online'
             or exists (select 1 from appointments a
                         where a.client_id = c.id and (not a.phone_unconfirmed or a.status in ('arrived', 'done'))))
      limit 1`,
    [businessId, phone],
  );
  return !!row;
}

async function keyOf(q: Querier): Promise<string> {
  const [row] = await q<{ salt: string }>("select salt from review_salt limit 1");
  if (!row) throw new Error("review_salt is empty: migration 035 makes it");
  return row.salt;
}
const hmac = (key: string, text: string) => createHmac("sha256", key).update(text).digest("hex");
const phoneHash = (key: string, phone: string) => hmac(key, `booking-code:phone\n${phone}`);
/** The request a code is for, in one line: the same «Book» gives the same line. */
const requestLine = (r: CodeRequest) => `${r.phone}\n${r.key}\n${r.serviceIds.join(",")}\n${r.staffId ?? "any"}\n${r.start}`;
const codeHash = (key: string, r: CodeRequest, code: string) => hmac(key, `booking-code:code\n${requestLine(r)}\n${code}`);
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** An address that is counted, as booking-limit.ts counts one: not empty, not this machine. */
const counted = (ip: string) => !!ip.trim() && !isLoopback(ip);

/** The SMS, in English like every client SMS, one GSM-7 part: «REMPIRE: your booking code is 1234. Valid for 10 minutes.» */
export function codeSms(businessName: string, code: string): string {
  const tail = `booking code is ${code}. Valid for ${BOOKING_CODE.ttlMin} minutes.`;
  const name = businessName.trim();
  return oneSmsPart(name ? `${name}: your ${tail}` : "", `Your ${tail}`);
}

/** The phone check of one online booking request (see the top of this file). */
export async function checkPhone(
  q: Querier,
  business: Pick<Business, "id" | "name" | "timezone" | "settings">,
  r: CodeRequest,
  o: CheckOptions,
): Promise<PhoneCheck> {
  if (!business.settings.sms_code_on || (await knownPhone(q, business.id, r.phone))) return { go: true, unconfirmed: false, codeId: null };
  const now = o.now ?? Date.now();
  const key = await keyOf(q);
  const typed = String(o.code ?? "").replace(/\s/g, "");
  if (typed) return verify(q, business.id, key, r, typed, now);
  // no SMS can reach the number from here: booked, marked
  if (!smsReaches(r.phone, o.env ?? process.env)) return { go: true, unconfirmed: true, codeId: null };
  return sendCode(q, business, key, r, o, now);
}

async function verify(q: Querier, businessId: string, key: string, r: CodeRequest, typed: string, now: number): Promise<PhoneCheck> {
  const ph = phoneHash(key, r.phone);
  // Claim one try in one statement: parallel requests each take their own
  // try, so a code never gets more than `tries` comparisons.
  const [c] = await q<{ id: string; code_hash: string; attempts: number }>(
    `update booking_codes set attempts = attempts + 1
      where id = (select id from booking_codes
                   where business_id = $1 and phone_hash = $2 and request_key = $3 and dead_at is null and used_at is null
                   order by created_at desc limit 1 for update)
        and expires_at > $4 and attempts < $5
      returning id, code_hash, attempts`,
    [businessId, ph, r.key, new Date(now), BOOKING_CODE.tries],
  );
  if (!c) {
    const [last] = await q<{ attempts: number }>(
      "select attempts from booking_codes where business_id = $1 and phone_hash = $2 and request_key = $3 order by created_at desc limit 1",
      [businessId, ph, r.key],
    );
    return { go: false, answer: last && last.attempts >= BOOKING_CODE.tries ? { kind: "tries" } : { kind: "expired" } };
  }
  if (/^\d{4}$/.test(typed) && same(codeHash(key, r, typed), c.code_hash)) return { go: true, unconfirmed: false, codeId: c.id };
  if (c.attempts >= BOOKING_CODE.tries) {
    await q("update booking_codes set dead_at = $2 where id = $1 and dead_at is null", [c.id, new Date(now)]);
    return { go: false, answer: { kind: "tries" } };
  }
  return { go: false, answer: { kind: "wrong", left: BOOKING_CODE.tries - c.attempts } };
}

async function sendCode(q: Querier, business: Pick<Business, "id" | "name" | "timezone">, key: string, r: CodeRequest, o: CheckOptions, now: number): Promise<PhoneCheck> {
  const ph = phoneHash(key, r.phone);
  const resendMs = BOOKING_CODE.resendSec * 1000;
  // the same «Book» again within the minute: the code sent is still the one
  const [recent] = await q<{ created_at: Date }>(
    `select created_at from booking_codes
      where business_id = $1 and phone_hash = $2 and request_key = $3 and dead_at is null and used_at is null and created_at > $4
      order by created_at desc limit 1`,
    [business.id, ph, r.key, new Date(now - resendMs)],
  );
  if (recent) {
    const left = Math.max(1, Math.ceil((new Date(recent.created_at).getTime() + resendMs - now) / 1000));
    return { go: false, answer: { kind: "sent", to: r.phone, resendIn: left } };
  }
  const ip = counted(o.ip) ? await addressHash(q, o.ip, todayIn(business.timezone, now)) : null;
  const code = String(randomInt(0, 10 ** BOOKING_CODE.digits)).padStart(BOOKING_CODE.digits, "0");
  const taken = await withTx(async (tx) => {
    // one code of this salon at a time, until this transaction ends: requests sent at once are counted one by one
    await tx("select pg_advisory_xact_lock(hashtext('booking-code:' || $1))", [business.id]);
    await tx("delete from booking_codes where created_at < $1", [new Date(now - KEEP_MS)]);
    const [n] = await tx<{ phone: number; address: number; salon: number }>(
      `select count(*) filter (where phone_hash = $2 and created_at > $4)::int as phone,
              count(*) filter (where $3::text is not null and ip_hash = $3::text and created_at > $4)::int as address,
              count(*)::int as salon
         from booking_codes where business_id = $1 and created_at > $5`,
      [business.id, ph, ip, new Date(now - HOUR), new Date(now - 24 * HOUR)],
    );
    if (n.phone >= BOOKING_CODE.perPhoneHour || (ip && n.address >= BOOKING_CODE.perAddressHour)) return "limit" as const;
    if (n.salon >= BOOKING_CODE.perBusinessDay) return "cap" as const;
    // one live code per number: a new one replaces the old
    await tx("update booking_codes set dead_at = $3 where business_id = $1 and phone_hash = $2 and dead_at is null and used_at is null", [business.id, ph, new Date(now)]);
    const [row] = await tx<{ id: string }>(
      `insert into booking_codes (business_id, phone_hash, ip_hash, request_key, code_hash, created_at, expires_at)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [business.id, ph, ip, r.key, codeHash(key, r, code), new Date(now), new Date(now + BOOKING_CODE.ttlMin * MIN)],
    );
    return row.id;
  });
  if (taken === "limit") return { go: false, answer: { kind: "limit" } };
  // the salon's codes for the day are used up: booked, marked
  if (taken === "cap") return { go: true, unconfirmed: true, codeId: null };
  try {
    await (o.send ?? sendSms)(r.phone, codeSms(business.name, code), o.env ?? process.env, { secret: true });
  } catch (err) {
    // not sent: its place is given back, and the booking goes through, marked. Never the number, the code or the text in the log
    await q("delete from booking_codes where id = $1", [taken]);
    console.error("booking code SMS not sent:", err instanceof SmsDisabled ? "SMS not set up" : err instanceof SmsRejected ? "refused by the provider" : "the provider failed");
    return { go: true, unconfirmed: true, codeId: null };
  }
  return { go: false, answer: { kind: "sent", to: r.phone, resendIn: BOOKING_CODE.resendSec } };
}

/** The code booked this visit: used up in the visit's own transaction (src/lib/booking.ts, insertVisit). */
export async function useCode(tx: Querier, codeId: string, appointmentId: string, now: number): Promise<void> {
  await tx("update booking_codes set used_at = $2, appointment_id = $3 where id = $1 and used_at is null", [codeId, new Date(now), appointmentId]);
}
