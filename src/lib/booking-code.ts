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
 *   - a new number of a country outside CODE_COUNTRIES: refused
 *     («country»: call the salon), never booked;
 *   - a new number, no code in the request: a 4-digit code goes to it by
 *     SMS, and the answer is «sent» (nothing is booked, the time is not
 *     held). The same «Book» again within a minute sends nothing new;
 *     after a minute («Send again») a new code replaces that request's old
 *     one. Another request's code for the number stays alive: nobody locks
 *     a stranger out by asking for codes to his number;
 *   - a new number with a code: right, and the visit is written with the
 *     code used up in its own transaction; wrong, «wrong» with the tries
 *     left; the fifth wrong try kills the code, «tries»; none alive (ten
 *     minutes passed, a newer one sent, or none ever sent), «expired». That
 *     answer costs the address one of its codes (a «probe» row): asking
 *     whether a number is a client's is not free.
 *
 * The code is tied to the number and to the request it was sent for: the
 * Idempotency-Key of that «Book» (the id the client holds) and its
 * services, barber and start. A code for one request books no other. It is
 * kept only as an HMAC keyed with review_salt (035), as the addresses are;
 * the number itself only as an HMAC too. Neither the code nor the SMS text
 * is ever logged here, and the code never goes to the outbox.
 *
 * Spend (the code is public and every SMS costs money; security review,
 * 13.12.2026): a number gets at most 3 codes an hour and 5 a day, an
 * address 5 an hour and 10 a day (its probes included), the salon 60 a day;
 * every window rolls. Past any of them nothing is sent and nothing is
 * booked: the client is asked to call the salon («limit», «cap»). The
 * salon's 60 used up mails its owner logins, once a day.
 *
 * When the SMS does not go:
 *   - the provider refuses this number (SmsRejected: a junk number, one it
 *     cannot text): refused («rejected»: check the number or call the
 *     salon), nothing booked, and the attempt counts toward every limit;
 *   - a failure that would hit every number: SMS not set up, or unable to
 *     reach a phone from here (smsReaches in src/lib/sms.ts: a deployed site
 *     that would only print it), the provider's 401/403/429/5xx, no answer
 *     at all: booked all the same, marked «phone_unconfirmed», so a dead
 *     SMS provider never costs the salon a real client. Nothing went, so
 *     the row is given back;
 *   - the provider timed out (SmsTimeout): the SMS may have gone; booked,
 *     marked, and the row is kept, so it counts.
 */
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { addressHash, isLoopback } from "./address-hash";
import type { Business } from "./availability";
import { withTx, type Querier } from "./db";
import { EmailDisabled, sendEmail } from "./email";
import { isLocale } from "./i18n";
import { codeCapLetter } from "./letters";
import { staffUrl } from "./site";
import { oneSmsPart, sendSms, SmsDisabled, SmsRejected, SmsTimeout, smsReaches } from "./sms";
import { addDays, todayIn } from "./tz";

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
  perPhoneDay: 5,
  /** an address's codes and probes */
  perAddressHour: 5,
  perAddressDay: 10,
  /** the salon's codes in 24 hours; then new numbers are refused and the owner is mailed */
  perBusinessDay: 60,
} as const;

/**
 * The countries a code is sent to, by calling code (E.164, without «+»):
 * Estonia and the rest of the EU and the EEA, the United Kingdom,
 * Switzerland and Ukraine, where REMPIRE's clients come from. An SMS to
 * many other countries costs many times as much, and «SMS pumping» lives
 * on exactly that: fake sign-ups that text premium-rate numbers in
 * expensive countries, the sender paying. A new number from elsewhere is
 * asked to call the salon (never booked unconfirmed); a known client books
 * from any number. Calling codes never begin one another, so a prefix
 * match is exact. docs/client-flow.md, «The code for a new number».
 */
export const CODE_COUNTRIES: Readonly<Record<string, string>> = {
  "372": "Estonia",
  "371": "Latvia",
  "370": "Lithuania",
  "358": "Finland (with Åland)",
  "46": "Sweden",
  "45": "Denmark",
  "47": "Norway",
  "354": "Iceland",
  "353": "Ireland",
  "44": "United Kingdom",
  "49": "Germany",
  "48": "Poland",
  "420": "Czechia",
  "421": "Slovakia",
  "43": "Austria",
  "41": "Switzerland",
  "423": "Liechtenstein",
  "36": "Hungary",
  "386": "Slovenia",
  "385": "Croatia",
  "40": "Romania",
  "359": "Bulgaria",
  "30": "Greece",
  "357": "Cyprus",
  "356": "Malta",
  "39": "Italy",
  "34": "Spain",
  "351": "Portugal",
  "33": "France",
  "32": "Belgium",
  "31": "Netherlands",
  "352": "Luxembourg",
  "380": "Ukraine",
};

/** A number (E.164) a code may be sent to: its country is one of CODE_COUNTRIES. */
export function codeCountry(phone: string): boolean {
  return Object.keys(CODE_COUNTRIES).some((cc) => phone.startsWith(`+${cc}`));
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** How long a row is kept: past every window above. */
const KEEP_MS = 2 * DAY;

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
  /** no live code for this request: ten minutes passed, a newer one replaced it, or none was sent */
  | { kind: "expired" }
  /** five wrong tries: that code is dead */
  | { kind: "tries" }
  /** too many codes for this number or from this address in the hour or the day */
  | { kind: "limit" }
  /** the salon's codes for the day are used up */
  | { kind: "cap" }
  /** the provider refused this number */
  | { kind: "rejected" }
  /** a country codes are not sent to (CODE_COUNTRIES) */
  | { kind: "country" };

/** Book (marked, when no code could be sent; with the code to use up, when one was right), or answer. */
export type PhoneCheck = { go: true; unconfirmed: boolean; codeId: string | null } | { go: false; answer: CodeAnswer };

export type CheckOptions = {
  /** what the client typed; absent: «send me a code» */
  code?: string | null;
  /** the sender's address (requestAddress); none, or this machine, is not counted */
  ip: string;
  /** the booking page's language: the WhatsApp code's, where it goes first (src/lib/sms.ts) */
  locale?: string;
  env?: Env;
  now?: number;
  /** the SMS door (tests stand in a provider that refuses) */
  send?: typeof sendSms;
  /** the mail door, for the owner's letter when the salon's codes are used up */
  mail?: typeof sendEmail;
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

const GO = { go: true, unconfirmed: false, codeId: null } as const;
const UNCONFIRMED = { go: true, unconfirmed: true, codeId: null } as const;
const say = (answer: CodeAnswer): PhoneCheck => ({ go: false, answer });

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
  if (!business.settings.sms_code_on || (await knownPhone(q, business.id, r.phone))) return GO;
  // a country codes do not go to: the salon books it by phone
  if (!codeCountry(r.phone)) return say({ kind: "country" });
  const now = o.now ?? Date.now();
  const key = await keyOf(q);
  // an address is kept hashed with the day (address-hash.ts), so its rolling 24 hours span two hashes: today's, which
  // a new row carries, and yesterday's, which the counts take too; else its day's limit would start again at midnight
  const day = todayIn(business.timezone, now);
  const ip: Addr = counted(o.ip) ? { hash: await addressHash(q, o.ip, day), prev: await addressHash(q, o.ip, addDays(day, -1)) } : null;
  const typed = String(o.code ?? "").replace(/\s/g, "");
  if (typed) return verify(q, business.id, key, r, typed, ip, now);
  // no SMS can reach any number from here: booked, marked
  if (!smsReaches(r.phone, o.env ?? process.env)) return UNCONFIRMED;
  return sendCode(q, business, key, r, ip, o, now);
}

/** The client's address as hashed today (what a new row keeps) and yesterday (what the counts also take); null: not counted. */
type Addr = { hash: string; prev: string } | null;

/** One code of this salon at a time, until the transaction ends: requests sent at once are counted one by one. */
const lockSalon = (tx: Querier, businessId: string) => tx("select pg_advisory_xact_lock(hashtext('booking-code:' || $1))", [businessId]);

/** The spend so far, in the rolling windows of BOOKING_CODE: a number's codes, an address's codes and probes, the salon's codes. */
async function spent(tx: Querier, businessId: string, ph: string, ip: Addr, now: number) {
  const [n] = await tx<{ phone_hour: number; phone_day: number; address_hour: number; address_day: number; salon: number }>(
    `select count(*) filter (where kind = 'code' and phone_hash = $2 and created_at > $4)::int as phone_hour,
            count(*) filter (where kind = 'code' and phone_hash = $2)::int as phone_day,
            count(*) filter (where $3::text is not null and ip_hash in ($3::text, $6::text) and created_at > $4)::int as address_hour,
            count(*) filter (where $3::text is not null and ip_hash in ($3::text, $6::text))::int as address_day,
            count(*) filter (where kind = 'code')::int as salon
       from booking_codes where business_id = $1 and created_at > $5`,
    [businessId, ph, ip?.hash ?? null, new Date(now - HOUR), new Date(now - DAY), ip?.prev ?? null],
  );
  return n;
}
const addressOver = (n: { address_hour: number; address_day: number }) => n.address_hour >= BOOKING_CODE.perAddressHour || n.address_day >= BOOKING_CODE.perAddressDay;

async function verify(q: Querier, businessId: string, key: string, r: CodeRequest, typed: string, ip: Addr, now: number): Promise<PhoneCheck> {
  const ph = phoneHash(key, r.phone);
  // Claim one try in one statement: parallel requests each take their own
  // try, so a code never gets more than `tries` comparisons.
  const [c] = await q<{ id: string; code_hash: string; attempts: number }>(
    `update booking_codes set attempts = attempts + 1
      where id = (select id from booking_codes
                   where business_id = $1 and kind = 'code' and phone_hash = $2 and request_key = $3 and dead_at is null and used_at is null
                   order by created_at desc limit 1 for update)
        and expires_at > $4 and attempts < $5
      returning id, code_hash, attempts`,
    [businessId, ph, r.key, new Date(now), BOOKING_CODE.tries],
  );
  if (!c) {
    const [last] = await q<{ attempts: number }>(
      "select attempts from booking_codes where business_id = $1 and kind = 'code' and phone_hash = $2 and request_key = $3 order by created_at desc limit 1",
      [businessId, ph, r.key],
    );
    if (last && last.attempts >= BOOKING_CODE.tries) return say({ kind: "tries" });
    // No live code. «Expired» is not free: it is one of the address's
    // codes, so nobody learns for nothing whether a number is a client's
    // (a client's number books, a new one answers this).
    if (ip) {
      const over = await withTx(async (tx) => {
        await lockSalon(tx, businessId);
        if (addressOver(await spent(tx, businessId, ph, ip, now))) return true;
        await tx(
          `insert into booking_codes (business_id, kind, phone_hash, ip_hash, request_key, code_hash, created_at, expires_at, dead_at)
           values ($1, 'probe', $2, $3, $4, null, $5, $5, $5)`,
          [businessId, ph, ip.hash, r.key, new Date(now)],
        );
        return false;
      });
      if (over) return say({ kind: "limit" });
    }
    return say({ kind: "expired" });
  }
  if (/^\d{4}$/.test(typed) && same(codeHash(key, r, typed), c.code_hash)) return { go: true, unconfirmed: false, codeId: c.id };
  if (c.attempts >= BOOKING_CODE.tries) {
    await q("update booking_codes set dead_at = $2 where id = $1 and dead_at is null", [c.id, new Date(now)]);
    return say({ kind: "tries" });
  }
  return say({ kind: "wrong", left: BOOKING_CODE.tries - c.attempts });
}

async function sendCode(
  q: Querier,
  business: Pick<Business, "id" | "name" | "timezone">,
  key: string,
  r: CodeRequest,
  ip: Addr,
  o: CheckOptions,
  now: number,
): Promise<PhoneCheck> {
  const ph = phoneHash(key, r.phone);
  const resendMs = BOOKING_CODE.resendSec * 1000;
  const code = String(randomInt(0, 10 ** BOOKING_CODE.digits)).padStart(BOOKING_CODE.digits, "0");
  const step = await withTx(async (tx): Promise<{ resendIn: number } | { id: string } | "limit" | "cap"> => {
    await lockSalon(tx, business.id);
    await tx("delete from booking_codes where created_at < $1", [new Date(now - KEEP_MS)]);
    // The same «Book» again within the minute: the code sent is still the
    // one. Asked under the lock, so a double «Book» sends one SMS.
    const [recent] = await tx<{ created_at: Date }>(
      `select created_at from booking_codes
        where business_id = $1 and kind = 'code' and phone_hash = $2 and request_key = $3 and dead_at is null and used_at is null and created_at > $4
        order by created_at desc limit 1`,
      [business.id, ph, r.key, new Date(now - resendMs)],
    );
    if (recent) return { resendIn: Math.max(1, Math.ceil((new Date(recent.created_at).getTime() + resendMs - now) / 1000)) };
    const n = await spent(tx, business.id, ph, ip, now);
    if (n.phone_hour >= BOOKING_CODE.perPhoneHour || n.phone_day >= BOOKING_CODE.perPhoneDay || (ip && addressOver(n))) return "limit";
    if (n.salon >= BOOKING_CODE.perBusinessDay) return "cap";
    // «Send again»: the new code replaces this request's old one, and no other request's
    await tx(
      "update booking_codes set dead_at = $4 where business_id = $1 and kind = 'code' and phone_hash = $2 and request_key = $3 and dead_at is null and used_at is null",
      [business.id, ph, r.key, new Date(now)],
    );
    const [row] = await tx<{ id: string }>(
      `insert into booking_codes (business_id, phone_hash, ip_hash, request_key, code_hash, created_at, expires_at)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [business.id, ph, ip?.hash ?? null, r.key, codeHash(key, r, code), new Date(now), new Date(now + BOOKING_CODE.ttlMin * MIN)],
    );
    return { id: row.id };
  });
  if (step === "limit") return say({ kind: "limit" });
  if (step === "cap") {
    await alertCap(q, business, now, o);
    return say({ kind: "cap" });
  }
  if ("resendIn" in step) return say({ kind: "sent", to: r.phone, resendIn: step.resendIn });
  try {
    // WhatsApp first where it is set up (Meta's code template), this SMS after it
    await (o.send ?? sendSms)(r.phone, codeSms(business.name, code), o.env ?? process.env, {
      secret: true,
      whatsapp: { template: "code", locale: o.locale ?? "en", params: [code], code },
    });
  } catch (err) {
    // Never the number, the code or the text in the log: the kind of failure only.
    if (err instanceof SmsRejected) {
      // this number: refused, and the try counts toward every limit
      await q("update booking_codes set dead_at = $2 where id = $1", [step.id, new Date(now)]);
      console.error("booking code SMS not sent: the provider refused the number");
      return say({ kind: "rejected" });
    }
    if (err instanceof SmsTimeout) {
      // it may have gone: kept, so it counts; booked, marked
      await q("update booking_codes set dead_at = $2 where id = $1", [step.id, new Date(now)]);
      console.error("booking code SMS: the provider did not answer in time");
      return UNCONFIRMED;
    }
    // every number would fail the same: nothing went, its place is given back; booked, marked
    await q("delete from booking_codes where id = $1", [step.id]);
    console.error("booking code SMS not sent:", err instanceof SmsDisabled ? "SMS not set up" : "the provider failed");
    return UNCONFIRMED;
  }
  return say({ kind: "sent", to: r.phone, resendIn: BOOKING_CODE.resendSec });
}

/**
 * The salon's codes for the day are used up: its owner logins hear of it by
 * e-mail, once a salon day (booking_code_alerts). There is no alert address
 * of the developers' own, so the owner is the one told; a letter that fails
 * is logged by its kind and never stops the answer to the client.
 */
async function alertCap(q: Querier, business: Pick<Business, "id" | "name" | "timezone">, now: number, o: CheckOptions): Promise<void> {
  try {
    const [first] = await q<{ day: string }>(
      "insert into booking_code_alerts (business_id, day, sent_at) values ($1, $2, $3) on conflict do nothing returning day",
      [business.id, todayIn(business.timezone, now), new Date(now)],
    );
    if (!first) return;
    const env = o.env ?? process.env;
    const owners = await q<{ email: string; locale: string }>(
      "select email, locale from users where business_id = $1 and role = 'owner' and active and deleted_at is null order by created_at",
      [business.id],
    );
    const link = new URL("/admin/settings/online", staffUrl(env)).toString();
    for (const u of owners) {
      const letter = codeCapLetter(isLocale(u.locale) ? u.locale : "ru", business.name, BOOKING_CODE.perBusinessDay, link);
      try {
        await (o.mail ?? sendEmail)(u.email, letter.subject, letter.text, env, { fromName: business.name });
      } catch (err) {
        console.error("booking code alert not sent:", err instanceof EmailDisabled ? "e-mail not set up" : "the provider failed");
      }
    }
  } catch {
    console.error("booking code alert failed");
  }
}

/** The code booked this visit: used up in the visit's own transaction (src/lib/booking.ts, insertVisit). */
export async function useCode(tx: Querier, codeId: string, appointmentId: string, now: number): Promise<void> {
  await tx("update booking_codes set used_at = $2, appointment_id = $3 where id = $1 and used_at is null", [codeId, new Date(now), appointmentId]);
}
