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
 *
 * WhatsApp first (src/lib/whatsapp.ts, docs/whatsapp.md; 057_whatsapp.sql):
 * where it is set up and reaches the number, the code goes as Meta's
 * authentication template in the page's language, and the answer says so
 * (`via` «whatsapp»: «Код отправлен в WhatsApp»). The same code, with its
 * number, is kept sealed on the row (code_box) for the SMS, which goes once:
 *   - at once, when the send fails (then the SMS rules above apply as
 *     ever), or the webhook says «failed»;
 *   - when it is not delivered within WHATSAPP_WAIT_CODE_SEC (60): the
 *     code step asks codeStatus every few seconds, and the first ask past
 *     the wait sends it;
 *   - when the client taps «Не пришло? Отправить SMS» (codeStatus with
 *     `asked`), whatever WhatsApp says.
 * One conditional update claims it (codeFallback), so polls, the webhook
 * and the link never send two. «Send again» after a WhatsApp that was not
 * delivered sends the new code by SMS alone.
 *
 * The same machine signs a client in to «Мои записи» (signInCode; Dim,
 * 29.12.2026; docs/client-app.md), with rows of their own purpose
 * («signin», 068), so a code of one never does for the other:
 *   - the code goes whatever the number is, a client's or nobody's, so the
 *     answer never says which;
 *   - by SMS alone, and never «booked all the same»: no SMS, no sign-in
 *     («unavailable»);
 *   - three wrong tries a code, not five, and past the salon's 40 wrong
 *     tries of the last 24 hours (signinWrongDay) no code is sent and none
 *     is compared, the right one neither: a right guess here opens
 *     somebody's visits, it does not only book a chair;
 *   - a booking's code signs its client in as well (`signs`; the booking
 *     route) only when it would have passed as a sign-in's: right within
 *     three tries, and the salon's wrong booking tries below the same 40.
 *     Past that it still books;
 *   - the number's and the address's limits are one with the bookings'; the
 *     salon's day has its own count (signinPerDay), which mails nobody, so
 *     signing in never uses up new clients' codes.
 */
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { addressHash, limitExempt } from "./address-hash";
import type { Business } from "./availability";
import { withTx, type Querier } from "./db";
import { EmailDisabled, sendEmail } from "./email";
import { codeSite } from "./hosts";
import { isLocale } from "./i18n";
import { codeCapLetter } from "./letters";
import { staffUrl } from "./site";
import { oneSmsPart, sendSms, SmsDisabled, SmsRejected, SmsTimeout, smsReaches } from "./sms";
import { addDays, todayIn } from "./tz";
import { fallbackDueSql, fallbackReason, fallbackReasonSql, openCode, sealCode, sendWhatsApp, waDelivered, whatsappRoute, whatsappWaitSec, type SmsFallback, type WaStatus } from "./whatsapp";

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
  /** «Мои записи»: wrong tries per code, the salon's codes in 24 hours, and its wrong tries in 24 hours */
  signinTries: 3,
  signinPerDay: 60,
  signinWrongDay: 40,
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

/** What a code is for: one booking, or a sign-in to «Мои записи» (booking_codes.purpose, 068). */
type Purpose = "book" | "signin";

/** The request behind a code, as both kinds are kept: the number, the request's key, and the line its hash is made of. */
type Ask = { purpose: Purpose; phone: string; key: string; line: string };

const triesOf = (p: Purpose) => (p === "signin" ? BOOKING_CODE.signinTries : BOOKING_CODE.tries);

/** What the client is told instead of a booking. */
export type CodeAnswer =
  /** a code is on its way to `to`; «Send again» in `resendIn` seconds; `via` «whatsapp»: by WhatsApp first, else by SMS */
  | { kind: "sent"; to: string; resendIn: number; via?: "whatsapp" }
  | { kind: "wrong"; left: number }
  /** no live code for this request: ten minutes passed, a newer one replaced it, or none was sent */
  | { kind: "expired" }
  /** the last wrong try of a code (five; three for a sign-in): that code is dead */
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
export type PhoneCheck =
  /** `signs`: the code was right within a sign-in's limits, so this browser may be signed in with the number */
  { go: true; unconfirmed: boolean; codeId: string | null; signs?: boolean } | { go: false; answer: CodeAnswer };

export type CheckOptions = {
  /** what the client typed; absent: «send me a code» */
  code?: string | null;
  /** the sender's address (requestAddress); none, or this machine, is not counted, except on Vercel (limitExempt) */
  ip: string;
  /** the booking page's language: the WhatsApp code's, where it goes first (src/lib/sms.ts) */
  locale?: string;
  /** the address the page is open on, for the SMS's last line (codeLine; src/lib/hosts.ts, codeSite) */
  site?: string | null;
  env?: Env;
  now?: number;
  /** the SMS door (tests stand in a provider that refuses) */
  send?: typeof sendSms;
  /** the WhatsApp door (src/lib/whatsapp.ts) */
  whatsapp?: typeof sendWhatsApp;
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
const codeHash = (key: string, r: Ask, code: string) => hmac(key, `booking-code:code\n${r.line}\n${code}`);
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const GO = { go: true, unconfirmed: false, codeId: null } as const;
const UNCONFIRMED = { go: true, unconfirmed: true, codeId: null } as const;
const say = (answer: CodeAnswer): PhoneCheck => ({ go: false, answer });

/**
 * The SMS's last line, for the phone and not for him: «@booking.rempire.ee
 * #1234», the page's own address and the code. By it Android fills the code
 * in after one «Allow», and an iPhone offers it above the keyboard on that
 * address and on no other (src/app/[biz]/[locale]/sms-code.ts). '' without
 * an address: he types the code, as always.
 */
const codeLine = (code: string, site?: string | null) => (site && /^[a-z0-9](?:[a-z0-9.-]{0,60}[a-z0-9])?$/.test(site) ? `\n\n@${site} #${code}` : "");

/** The SMS, in English like every client SMS, one GSM-7 part: «REMPIRE: your booking code is 1234. Valid for 10 minutes.» and its last line. */
export function codeSms(businessName: string, code: string, site?: string | null): string {
  return codeText(businessName, `booking code is ${code}. Valid for ${BOOKING_CODE.ttlMin} minutes.${codeLine(code, site)}`);
}

/** The sign-in's: «REMPIRE: your code is 1234. Valid for 10 minutes.» */
export function signInSms(businessName: string, code: string, site?: string | null): string {
  return codeText(businessName, `code is ${code}. Valid for ${BOOKING_CODE.ttlMin} minutes.${codeLine(code, site)}`);
}

function codeText(businessName: string, tail: string): string {
  const name = businessName.trim();
  return oneSmsPart(name ? `${name}: your ${tail}` : "", `Your ${tail}`);
}

/** The address as the counts take it: hashed with today and with yesterday (see checkPhone); null when it is not counted. */
async function addrOf(q: Querier, business: Pick<Business, "timezone">, o: CheckOptions, now: number): Promise<Addr> {
  if (limitExempt(o.ip, o.env)) return null;
  const day = todayIn(business.timezone, now);
  return { hash: await addressHash(q, o.ip, day), prev: await addressHash(q, o.ip, addDays(day, -1)) };
}

/** A sign-in: the code was right (use it up with useSignInCode, in the session's transaction), or what to tell him. */
export type SignInCheck = { ok: true; codeId: string } | { ok: false; answer: CodeAnswer | { kind: "unavailable" } };

/**
 * «Мои записи»: a code to this number, or the code he typed (`o.code`).
 * `key` is the request's Idempotency-Key: the code works for that request
 * alone. Nothing here looks the number up among the clients.
 */
export async function signInCode(
  q: Querier,
  business: Pick<Business, "id" | "name" | "timezone">,
  r: { phone: string; key: string },
  o: CheckOptions,
): Promise<SignInCheck> {
  if (!codeCountry(r.phone)) return { ok: false, answer: { kind: "country" } };
  const now = o.now ?? Date.now();
  const key = await keyOf(q);
  const ip = await addrOf(q, business, o, now);
  const ask: Ask = { purpose: "signin", phone: r.phone, key: r.key, line: `${r.phone}\n${r.key}\nsignin` };
  const typed = String(o.code ?? "").replace(/\s/g, "");
  if (!typed && !smsReaches(r.phone, o.env ?? process.env)) return { ok: false, answer: { kind: "unavailable" } };
  const c = typed ? await verify(q, business.id, key, ask, typed, ip, now) : await sendCode(q, business, key, ask, ip, o, now);
  if (!c.go) return { ok: false, answer: c.answer };
  // «go» with no code is a booking's «book him all the same»: here no code went, so nobody signs in
  return c.codeId ? { ok: true, codeId: c.codeId } : { ok: false, answer: { kind: "unavailable" } };
}

/** The code signed him in: used up, once. False when another request took it first. */
export async function useSignInCode(tx: Querier, codeId: string, now: number): Promise<boolean> {
  const rows = await tx("update booking_codes set used_at = $2 where id = $1 and purpose = 'signin' and used_at is null and dead_at is null returning id", [codeId, new Date(now)]);
  return rows.length > 0;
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
  // (counted as booking-limit.ts counts one: not on a machine of our own, always on Vercel)
  const ip = await addrOf(q, business, o, now);
  const ask: Ask = { purpose: "book", phone: r.phone, key: r.key, line: requestLine(r) };
  const typed = String(o.code ?? "").replace(/\s/g, "");
  if (typed) return verify(q, business.id, key, ask, typed, ip, now);
  // no SMS can reach any number from here: booked, marked
  if (!smsReaches(r.phone, o.env ?? process.env)) return UNCONFIRMED;
  return sendCode(q, business, key, ask, ip, o, now);
}

/** The client's address as hashed today (what a new row keeps) and yesterday (what the counts also take); null: not counted. */
type Addr = { hash: string; prev: string } | null;

/** One code of this salon at a time, until the transaction ends: requests sent at once are counted one by one. */
const lockSalon = (tx: Querier, businessId: string) => tx("select pg_advisory_xact_lock(hashtext('booking-code:' || $1))", [businessId]);

/**
 * The spend so far, in the rolling windows of BOOKING_CODE: a number's codes
 * and an address's codes and probes, for bookings and sign-ins together; the
 * salon's codes of this purpose, and their wrong tries.
 */
async function spent(tx: Querier, businessId: string, ph: string, ip: Addr, now: number, purpose: Purpose) {
  const [n] = await tx<{ phone_hour: number; phone_day: number; address_hour: number; address_day: number; salon: number; wrong: number }>(
    `select count(*) filter (where kind = 'code' and phone_hash = $2 and created_at > $4)::int as phone_hour,
            count(*) filter (where kind = 'code' and phone_hash = $2)::int as phone_day,
            count(*) filter (where $3::text is not null and ip_hash in ($3::text, $6::text) and created_at > $4)::int as address_hour,
            count(*) filter (where $3::text is not null and ip_hash in ($3::text, $6::text))::int as address_day,
            count(*) filter (where kind = 'code' and purpose = $7)::int as salon,
            coalesce(sum(attempts - case when used_at is null then 0 else 1 end) filter (where kind = 'code' and purpose = $7), 0)::int as wrong
       from booking_codes where business_id = $1 and created_at > $5`,
    [businessId, ph, ip?.hash ?? null, new Date(now - HOUR), new Date(now - DAY), ip?.prev ?? null, purpose],
  );
  return n;
}
const addressOver = (n: { address_hour: number; address_day: number }) => n.address_hour >= BOOKING_CODE.perAddressHour || n.address_day >= BOOKING_CODE.perAddressDay;

async function verify(q: Querier, businessId: string, key: string, r: Ask, typed: string, ip: Addr, now: number): Promise<PhoneCheck> {
  const ph = phoneHash(key, r.phone);
  const tries = triesOf(r.purpose);
  // Claim one try in one statement: parallel requests each take their own
  // try, so a code never gets more than `tries` comparisons.
  const claim = async (on: Querier) =>
    (
      await on<{ id: string; code_hash: string; attempts: number }>(
        `update booking_codes set attempts = attempts + 1
          where id = (select id from booking_codes
                       where business_id = $1 and kind = 'code' and purpose = $6 and phone_hash = $2 and request_key = $3 and dead_at is null and used_at is null
                       order by created_at desc limit 1 for update)
            and expires_at > $4 and attempts < $5
          returning id, code_hash, attempts`,
        [businessId, ph, r.key, new Date(now), tries, r.purpose],
      )
    )[0];
  // A sign-in's try is counted under the salon's lock, so tries sent at once cannot pass its day's limit together.
  const c =
    r.purpose === "signin"
      ? await withTx(async (tx) => {
          await lockSalon(tx, businessId);
          return (await spent(tx, businessId, ph, ip, now, "signin")).wrong >= BOOKING_CODE.signinWrongDay ? "cap" : claim(tx);
        })
      : await claim(q);
  if (c === "cap") return say({ kind: "cap" });
  if (!c) {
    const [last] = await q<{ attempts: number }>(
      "select attempts from booking_codes where business_id = $1 and kind = 'code' and purpose = $4 and phone_hash = $2 and request_key = $3 order by created_at desc limit 1",
      [businessId, ph, r.key, r.purpose],
    );
    if (last && last.attempts >= tries) return say({ kind: "tries" });
    // No live code. «Expired» is not free: it is one of the address's
    // codes, so nobody learns for nothing whether a number is a client's
    // (a client's number books, a new one answers this).
    if (ip) {
      const over = await withTx(async (tx) => {
        await lockSalon(tx, businessId);
        if (addressOver(await spent(tx, businessId, ph, ip, now, r.purpose))) return true;
        await tx(
          `insert into booking_codes (business_id, kind, purpose, phone_hash, ip_hash, request_key, code_hash, created_at, expires_at, dead_at)
           values ($1, 'probe', $6, $2, $3, $4, null, $5, $5, $5)`,
          [businessId, ph, ip.hash, r.key, new Date(now), r.purpose],
        );
        return false;
      });
      if (over) return say({ kind: "limit" });
    }
    return say({ kind: "expired" });
  }
  if (/^\d{4}$/.test(typed) && same(codeHash(key, r, typed), c.code_hash)) {
    const signs = c.attempts <= BOOKING_CODE.signinTries && (r.purpose === "signin" || (await spent(q, businessId, ph, ip, now, "book")).wrong <= BOOKING_CODE.signinWrongDay);
    return { go: true, unconfirmed: false, codeId: c.id, signs };
  }
  if (c.attempts >= tries) {
    await q("update booking_codes set dead_at = $2, code_box = null where id = $1 and dead_at is null", [c.id, new Date(now)]);
    return say({ kind: "tries" });
  }
  return say({ kind: "wrong", left: tries - c.attempts });
}

async function sendCode(
  q: Querier,
  business: Pick<Business, "id" | "name" | "timezone">,
  key: string,
  r: Ask,
  ip: Addr,
  o: CheckOptions,
  now: number,
): Promise<PhoneCheck> {
  const ph = phoneHash(key, r.phone);
  const resendMs = BOOKING_CODE.resendSec * 1000;
  const code = String(randomInt(0, 10 ** BOOKING_CODE.digits)).padStart(BOOKING_CODE.digits, "0");
  const step = await withTx(async (tx): Promise<{ resendIn: number; whatsapp: boolean } | { id: string; whatsapp: boolean } | "limit" | "cap"> => {
    await lockSalon(tx, business.id);
    await tx("delete from booking_codes where created_at < $1", [new Date(now - KEEP_MS)]);
    // a sealed code whose ten minutes are over is of no use to anyone
    await tx("update booking_codes set code_box = null where code_box is not null and expires_at < $1", [new Date(now)]);
    // The same «Book» again within the minute: the code sent is still the
    // one. Asked under the lock, so a double «Book» sends one SMS.
    const [recent] = await tx<{ created_at: Date; via: string | null; sms_fallback: string | null }>(
      `select created_at, via, sms_fallback from booking_codes
        where business_id = $1 and kind = 'code' and purpose = $5 and phone_hash = $2 and request_key = $3 and dead_at is null and used_at is null and created_at > $4
        order by created_at desc limit 1`,
      [business.id, ph, r.key, new Date(now - resendMs), r.purpose],
    );
    if (recent)
      return { resendIn: Math.max(1, Math.ceil((new Date(recent.created_at).getTime() + resendMs - now) / 1000)), whatsapp: recent.via === "whatsapp" && !recent.sms_fallback };
    // «Send again» after a WhatsApp that was not delivered (or whose SMS went): this one by SMS alone
    const [prev] = await tx<{ via: string | null; wa_status: string | null; sms_fallback: string | null }>(
      `select via, wa_status, sms_fallback from booking_codes
        where business_id = $1 and kind = 'code' and purpose = $4 and phone_hash = $2 and request_key = $3 order by created_at desc limit 1`,
      [business.id, ph, r.key, r.purpose],
    );
    // a sign-in's code goes by SMS alone
    const whatsapp = r.purpose === "book" && !(prev?.via === "whatsapp" && (prev.sms_fallback || !waDelivered(prev.wa_status)));
    const n = await spent(tx, business.id, ph, ip, now, r.purpose);
    if (n.phone_hour >= BOOKING_CODE.perPhoneHour || n.phone_day >= BOOKING_CODE.perPhoneDay || (ip && addressOver(n))) return "limit";
    if (r.purpose === "signin" ? n.salon >= BOOKING_CODE.signinPerDay || n.wrong >= BOOKING_CODE.signinWrongDay : n.salon >= BOOKING_CODE.perBusinessDay) return "cap";
    // «Send again»: the new code replaces this request's old one, and no other request's
    await tx(
      "update booking_codes set dead_at = $4, code_box = null where business_id = $1 and kind = 'code' and purpose = $5 and phone_hash = $2 and request_key = $3 and dead_at is null and used_at is null",
      [business.id, ph, r.key, new Date(now), r.purpose],
    );
    const [row] = await tx<{ id: string }>(
      `insert into booking_codes (business_id, phone_hash, ip_hash, request_key, code_hash, created_at, expires_at, purpose)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [business.id, ph, ip?.hash ?? null, r.key, codeHash(key, r, code), new Date(now), new Date(now + BOOKING_CODE.ttlMin * MIN), r.purpose],
    );
    return { id: row.id, whatsapp };
  });
  if (step === "limit") return say({ kind: "limit" });
  if (step === "cap") {
    if (r.purpose === "book") await alertCap(q, business, now, o);
    return say({ kind: "cap" });
  }
  if ("resendIn" in step) return say({ kind: "sent", to: r.phone, resendIn: step.resendIn, ...(step.whatsapp ? { via: "whatsapp" as const } : {}) });
  const env = o.env ?? process.env;
  // WhatsApp first where it reaches this number (Meta's code template); the SMS is its fallback
  if (step.whatsapp && (await codeByWhatsApp(q, step.id, r.phone, code, o, env, now))) return say({ kind: "sent", to: r.phone, resendIn: BOOKING_CODE.resendSec, via: "whatsapp" });
  try {
    await (o.send ?? sendSms)(r.phone, (r.purpose === "signin" ? signInSms : codeSms)(business.name, code, o.site), env, { secret: true });
  } catch (err) {
    // Never the number, the code or the text in the log: the kind of failure only.
    if (err instanceof SmsRejected) {
      // this number: refused, and the try counts toward every limit
      await q("update booking_codes set dead_at = $2, code_box = null where id = $1", [step.id, new Date(now)]);
      console.error("booking code SMS not sent: the provider refused the number");
      return say({ kind: "rejected" });
    }
    if (err instanceof SmsTimeout) {
      // it may have gone: kept, so it counts; booked, marked
      await q("update booking_codes set dead_at = $2, code_box = null where id = $1", [step.id, new Date(now)]);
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
 * The code by WhatsApp: true when it went (its wamid kept, the code sealed
 * for its SMS, due at wa_wait_until unless delivered by then). False when
 * it is not for WhatsApp here, or the send failed: then the row says so
 * (sms_fallback «failed») and the caller sends the SMS at once.
 */
async function codeByWhatsApp(q: Querier, id: string, phone: string, code: string, o: CheckOptions, env: Env, now: number): Promise<boolean> {
  if (!whatsappRoute("code", phone, env)) return false;
  const box = sealCode(phone, code, id, env);
  if (!box) return false;
  try {
    const r = await (o.whatsapp ?? sendWhatsApp)(phone, { kind: "code", locale: o.locale ?? "en", params: [code], code }, env);
    await q(
      `update booking_codes set via = 'whatsapp', wa_id = $2, wa_status = 'accepted', wa_status_at = $3, wa_wait_until = $4, code_box = $5 where id = $1`,
      [id, r.wamid, new Date(now), new Date(now + whatsappWaitSec("code", env) * 1000), box],
    );
    return true;
  } catch (err) {
    // the kind of failure only: never the number or the code
    const why = (err instanceof Error ? err.message : String(err)).slice(0, 160);
    await q(
      `update booking_codes set via = 'whatsapp', wa_status = 'failed', wa_status_at = $2, wa_error = $3, sms_fallback = 'failed', sms_fallback_at = $2 where id = $1`,
      [id, new Date(now), why],
    );
    console.error(`booking code WhatsApp not sent (${why}); the SMS instead`);
    return false;
  }
}

/** Where one request's code stands, for the code step's poll: by WhatsApp (its status) or by SMS, and whether its SMS went. */
export type CodeStatus = { via: "whatsapp"; status: WaStatus | null; sms: boolean } | { via: "sms"; sms: true };

/**
 * The code step asks every few seconds while a code went by WhatsApp
 * (POST /api/bookings/code): where the live code of this number and this
 * «Book» (its Idempotency-Key) stands. The first ask past its wait, or
 * after Meta said «failed», sends its SMS; `asked` (the client's «Не
 * пришло? Отправить SMS») sends it now, whatever WhatsApp says. Once,
 * however many ask (codeFallback). Null: no live code for them.
 */
export async function codeStatus(
  q: Querier,
  business: Pick<Business, "id" | "name">,
  r: { phone: string; key: string },
  o: { asked?: boolean; env?: Env; now?: number; send?: typeof sendSms; site?: string } = {},
): Promise<CodeStatus | null> {
  const now = o.now ?? Date.now();
  const ph = phoneHash(await keyOf(q), r.phone);
  const read = () =>
    q<{ id: string; via: string | null; wa_status: WaStatus | null; wa_wait_until: Date | null; sms_fallback: string | null }>(
      `select id, via, wa_status, wa_wait_until, sms_fallback from booking_codes
        where business_id = $1 and kind = 'code' and purpose = 'book' and phone_hash = $2 and request_key = $3 and dead_at is null and used_at is null and expires_at > $4
        order by created_at desc limit 1`,
      [business.id, ph, r.key, new Date(now)],
    );
  let [c] = await read();
  if (!c) return null;
  if (c.via !== "whatsapp") return { via: "sms", sms: true };
  const why = fallbackReason({ via: c.via, waStatus: c.wa_status, waitUntil: c.wa_wait_until ? new Date(c.wa_wait_until).getTime() : null, smsFallback: c.sms_fallback }, now, !!o.asked);
  if (why) {
    await codeFallback(q, c.id, why, o);
    [c] = await read();
    if (!c) return null;
  }
  return { via: "whatsapp", status: c.wa_status, sms: !!c.sms_fallback };
}

/**
 * The SMS of a code that went by WhatsApp, once: one conditional update
 * claims it (no SMS gone yet, the code alive, and due: asked, failed, or
 * past its wait undelivered), then the sealed code and number go by SMS.
 * A provider that fails for every number gives the claim back, so the next
 * ask tries again; a timeout keeps it (it may have gone). A number the
 * provider refuses, or a sealed code that cannot be opened (another
 * WHATSAPP_APP_SECRET), kills the code: the step says it no longer works,
 * and «Send again» sends a new one by SMS. True when the SMS went.
 */
export async function codeFallback(q: Querier, codeId: string, reason: SmsFallback, o: { env?: Env; now?: number; send?: typeof sendSms; site?: string | null } = {}): Promise<boolean> {
  const env = o.env ?? process.env;
  const now = o.now ?? Date.now();
  const asked = reason === "asked";
  const [c] = await q<{ id: string; code_box: string | null; name: string; slug: string }>(
    `update booking_codes k set sms_fallback = ${fallbackReasonSql("$3::boolean")}, sms_fallback_at = $2
       from businesses b
      where k.id = $1 and b.id = k.business_id and k.kind = 'code' and k.used_at is null and k.dead_at is null and k.expires_at > $2
        and ${fallbackDueSql("$3::boolean", "$2")}
      returning k.id, k.code_box, b.name, b.slug`,
    [codeId, new Date(now), asked],
  );
  if (!c) return false;
  const sealed = openCode(c.code_box, c.id, env);
  // the code can no longer reach him: dead, so the step says so and «Send again» gives a new one by SMS
  const kill = () => q("update booking_codes set dead_at = $2, code_box = null where id = $1", [c.id, new Date(now)]);
  if (!sealed) {
    // sealed under another WHATSAPP_APP_SECRET
    await kill();
    console.error("booking code SMS after WhatsApp: the sealed code could not be opened");
    return false;
  }
  try {
    await (o.send ?? sendSms)(sealed.phone, codeSms(c.name, sealed.code, o.site === undefined ? codeSite(c.slug, null, env) : o.site), env, { secret: true });
  } catch (err) {
    if (err instanceof SmsRejected) {
      await kill();
      console.error("booking code SMS after WhatsApp: the provider refused the number");
      return false;
    }
    if (err instanceof SmsTimeout) {
      // it may have gone: kept, never sent again
      await q("update booking_codes set code_box = null where id = $1", [c.id]);
      console.error("booking code SMS after WhatsApp: the provider did not answer in time");
      return false;
    }
    // nothing went: the claim back, so the next ask tries again
    await q("update booking_codes set sms_fallback = null, sms_fallback_at = null where id = $1 and sms_fallback_at = $2", [c.id, new Date(now)]);
    console.error("booking code SMS after WhatsApp not sent:", err instanceof SmsDisabled ? "SMS not set up" : "the provider failed");
    return false;
  }
  await q("update booking_codes set code_box = null where id = $1", [c.id]);
  return true;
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
      "select email, locale from member_logins where business_id = $1 and role = 'owner' and active and deleted_at is null order by created_at",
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
  await tx("update booking_codes set used_at = $2, appointment_id = $3, code_box = null where id = $1 and used_at is null", [codeId, new Date(now), appointmentId]);
}
