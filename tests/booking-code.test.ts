/**
 * The SMS code for a number the salon has not seen (Renat, 12.12.2026;
 * src/lib/booking-code.ts, migration 051): who is asked, the code itself,
 * what it costs at most, what happens when no SMS can go, and that a
 * staff-made visit or a client's own move never asks. Fake numbers only
 * (+372 5555 0xxx).
 */
import { createHmac } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as bookRoute } from "@/app/api/bookings/route";
import { adminCreateVisit } from "@/lib/admin/visits";
import { anonymiseClient, saveClient } from "@/lib/admin/clients";
import { loadCalendar, loadVisitData } from "@/lib/admin/calendar";
import { getBusiness, loadAvailability } from "@/lib/availability";
import { barberBook } from "@/lib/barber/book";
import { loadBarberDays } from "@/lib/barber/day";
import { book, type BookingInput } from "@/lib/booking";
import { BOOKING_CODE, checkPhone, CODE_COUNTRIES, codeCountry, codeSms, knownPhone, signInSms, type CheckOptions, type CodeRequest } from "@/lib/booking-code";
import { moveByClient } from "@/lib/client-move";
import { closeDb, query } from "@/lib/db";
import { sentToConsole } from "@/lib/email";
import { deployed, sentSms, sendSms, smsReaches, smsSegments, SmsDisabled, SmsRejected, SmsTimeout, type SmsOptions } from "@/lib/sms";
import { zonedToUtc } from "@/lib/tz";
import { freshDemo, type Demo } from "./helpers";

// the routes are called outside a request: the confirmation letter after the response has nothing to send here
vi.mock("next/server", () => ({ connection: async () => {}, after: () => {} }));

const TZ = "Europe/Tallinn";
const MIN = 60_000;
const at = (date: string, time: string) => zonedToUtc(date, time, TZ);
// Monday 16.11.2026, 10:00 in Tallinn; Renat works the Tuesday after, 10:00–19:00
const NOW = at("2026-11-16", "10:00");
const TUE = "2026-11-17";
const IP = "203.0.113.7";
/** A local run: the console transport stands in for the SMS, and nothing is printed under Vitest. */
const LOCAL = { NODE_ENV: "test", VITEST: "true" };

let demo: Demo;
beforeEach(async () => {
  demo = await freshDemo();
  sentSms.length = 0;
  sentToConsole.length = 0;
});
afterAll(closeDb);

let n = 0;
const req =(o: Partial<CodeRequest> = {}): CodeRequest => ({
  phone: o.phone ?? "+37255550201",
  serviceIds: o.serviceIds ?? [demo.services.clip],
  staffId: o.staffId === undefined ? demo.staff.renat : o.staffId,
  start: o.start ?? at(TUE, "12:00"),
  key: o.key ?? "booking-code-key-0001",
});
const check = (r: CodeRequest, o: Partial<CheckOptions> = {}) => checkPhone(query, demo.business, r, { ip: IP, env: LOCAL, now: NOW, ...o });
/** The code in the newest SMS to this number. */
const codeTo = (to: string) => {
  const m = [...sentSms].reverse().find((s) => s.to === to);
  const code = /booking code is (\d{4})/.exec(m?.text ?? "")?.[1];
  if (!code) throw new Error(`no code went to ${to}`);
  return code;
};
const wrongOf = (code: string) => String((Number(code) + 1) % 10_000).padStart(4, "0");
const codes = () =>
  query<{ id: string; attempts: number; dead_at: Date | null; used_at: Date | null; appointment_id: string | null }>(
    "select id, attempts, dead_at, used_at, appointment_id from booking_codes where kind = 'code' order by created_at",
  );
const probes = () => query<{ id: string; ip_hash: string | null; code_hash: string | null }>("select id, ip_hash, code_hash from booking_codes where kind = 'probe' order by created_at");
const visits = () => query<{ id: string; phone_unconfirmed: boolean }>("select id, phone_unconfirmed from appointments order by created_at");

/** An online booking, as the booking page sends it, with the route's phone check in front of the write. */
const input = (o: Partial<BookingInput> & { time?: string } = {}): BookingInput => ({
  serviceIds: [demo.services.clip],
  staffId: demo.staff.renat,
  startsAt: new Date(at(TUE, o.time ?? "12:00")).toISOString(),
  name: "Test Client",
  phone: o.phone ?? "+372 5555 0201",
  email: null,
  comment: "",
  locale: "ru",
  smsReminder: false,
  idempotencyKey: o.idempotencyKey ?? `booking-code-book-${++n}-${Math.random()}`,
  ...o,
});
const bookChecked = (i: BookingInput, o: Partial<CheckOptions> = {}) =>
  book(query, demo.business, i, {
    now: o.now ?? NOW,
    phoneCheck: (x) => checkPhone(query, demo.business, { phone: x.phone, serviceIds: x.serviceIds, staffId: x.staffId, start: x.start, key: x.idempotencyKey }, { ip: IP, env: LOCAL, now: NOW, ...o }),
  });
const switchOff = async () => {
  await query(`update businesses set settings = settings || '{"sms_code_on": false}'::jsonb where id = $1`, [demo.business.id]);
  demo.business = (await getBusiness(query, "rempire"))!;
};
async function client(o: { phone: string; phone2?: string }) {
  const r = await saveClient(demo.business, null, { name: "Test Client", phone: o.phone, phone2: o.phone2 ?? null }, "test-admin");
  if (!r.ok) throw new Error(`client not added: ${r.field}`);
  return r.id;
}

describe("who is asked for a code", () => {
  it("a client of the salon, by his first or his second phone, or one the Altegio import brought, is not; a new number is", async () => {
    await client({ phone: "+372 5555 0301", phone2: "+372 5555 0302" });
    await query("insert into clients (business_id, name, phone_e164, source) values ($1, 'Imported Client', '+37255550303', 'import')", [demo.business.id]);
    for (const known of ["+37255550301", "+37255550302", "+37255550303"]) {
      expect(await knownPhone(query, demo.business.id, known), known).toBe(true);
      expect(await check(req({ phone: known })), known).toEqual({ go: true, unconfirmed: false, codeId: null });
    }
    expect(await knownPhone(query, demo.business.id, "+37255550304")).toBe(false);
    expect(await check(req({ phone: "+37255550304" }))).toEqual({ go: false, answer: { kind: "sent", to: "+37255550304", resendIn: 60 } });
    expect(sentSms.map((s) => s.to)).toEqual(["+37255550304"]);
  });

  it("an anonymised client's old number is a new number again", async () => {
    const id = await client({ phone: "+372 5555 0311" });
    expect(await knownPhone(query, demo.business.id, "+37255550311")).toBe(true);
    expect(await anonymiseClient(demo.business, id, "test-admin")).toEqual({ ok: true });
    expect(await knownPhone(query, demo.business.id, "+37255550311")).toBe(false);
  });

  it("a number known only from an online visit booked without a code (none could go) is asked again, until he comes or a visit is confirmed", async () => {
    const r = await bookChecked(input({ phone: "+372 5555 0321" }), { env: { NODE_ENV: "production" } });
    if (!r.ok) throw new Error("not booked");
    expect((await visits())[0].phone_unconfirmed).toBe(true);
    expect(await knownPhone(query, demo.business.id, "+37255550321")).toBe(false);
    // he came
    await query("update appointments set status = 'arrived' where id = $1", [r.visit.id]);
    expect(await knownPhone(query, demo.business.id, "+37255550321")).toBe(true);
    // a visit of an online client from before the code (never marked) counts as it always did
    const old = await book(query, demo.business, input({ phone: "+372 5555 0322", time: "14:00" }), { now: NOW });
    expect(old.ok).toBe(true);
    expect(await knownPhone(query, demo.business.id, "+37255550322")).toBe(true);
  });

  it("the switch off: nobody is asked and nothing is sent, through the route too", async () => {
    await switchOff();
    expect(await check(req({ phone: "+37255550331" }))).toEqual({ go: true, unconfirmed: false, codeId: null });
    const r = await bookChecked(input({ phone: "+372 5555 0332" }));
    expect(r.ok).toBe(true);
    expect(sentSms).toHaveLength(0);
    expect(await codes()).toHaveLength(0);
    expect((await visits()).map((v) => v.phone_unconfirmed)).toEqual([false]);
  });
});

describe("the code", () => {
  it("is 4 digits, in English in one GSM-7 part, and kept only as hashes keyed with the salon's salt", async () => {
    const r = req({ phone: "+37255550401", key: "booking-code-hash-0001" });
    await check(r);
    expect(sentSms).toHaveLength(1);
    const text = sentSms[0].text;
    expect(text).toMatch(new RegExp(`^${demo.business.name}: your booking code is \\d{4}\\. Valid for 10 minutes\\.$`));
    expect(smsSegments(text)).toMatchObject({ encoding: "gsm7", segments: 1 });
    const code = codeTo(r.phone);
    const [row] = await query<Record<string, unknown>>("select *, row_to_json(b)::text as whole from booking_codes b");
    const [{ salt }] = await query<{ salt: string }>("select salt from review_salt");
    const hmac = (s: string) => createHmac("sha256", salt).update(s).digest("hex");
    expect(row.phone_hash).toBe(hmac(`booking-code:phone\n${r.phone}`));
    expect(row.code_hash).toBe(hmac(`booking-code:code\n${r.phone}\n${r.key}\n${r.serviceIds.join(",")}\n${r.staffId}\n${r.start}\n${code}`));
    // neither the number nor the code in clear, in any column
    expect(String(row.whole)).not.toContain("55550401");
    for (const [k, v] of Object.entries(row)) if (k !== "whole") expect(String(v), k).not.toBe(code);
    expect(Number(new Date(row.expires_at as Date)) - Number(new Date(row.created_at as Date))).toBe(10 * MIN);
    // a long salon name: the text without it, still one part
    expect(codeSms("A".repeat(150), "0042")).toBe("Your booking code is 0042. Valid for 10 minutes.");
  });

  it("the page's own address and the code are the SMS's last line: by it the phone fills the code in (Dim, 30.12.2026)", async () => {
    const site = "booking.rempire.ee";
    expect(codeSms("REMPIRE", "0042", site)).toBe("REMPIRE: your booking code is 0042. Valid for 10 minutes.\n\n@booking.rempire.ee #0042");
    expect(signInSms("REMPIRE", "0042", site)).toBe("REMPIRE: your code is 0042. Valid for 10 minutes.\n\n@booking.rempire.ee #0042");
    // still one part, on the longer test address too; a long salon name goes, the last line stays
    for (const host of [site, "book-rempire.diipsolutions.eu"]) for (const text of [codeSms("REMPIRE", "0042", host), signInSms("REMPIRE", "0042", host)]) expect(smsSegments(text)).toMatchObject({ encoding: "gsm7", segments: 1 });
    expect(codeSms("A".repeat(150), "0042", site)).toBe("Your booking code is 0042. Valid for 10 minutes.\n\n@booking.rempire.ee #0042");
    // no address, or something that is none: the text as it was
    for (const none of [undefined, null, "", "booking.rempire.ee/ru", "a b"]) expect(codeSms("REMPIRE", "0042", none)).toBe("REMPIRE: your booking code is 0042. Valid for 10 minutes.");
    // as the booking sends it
    await check(req({ phone: "+37255550422", key: "booking-code-site-0001" }), { site });
    expect(sentSms[0].text).toBe(codeSms(demo.business.name, codeTo("+37255550422"), site));
  });

  it("without WhatsApp set up (WHATSAPP_*), the code goes by SMS alone, as a secret; the answer names no channel (docs/whatsapp.md)", async () => {
    const seen: SmsOptions[] = [];
    const send: typeof sendSms = async (to, text, env, opts = {}) => {
      seen.push(opts);
      return sendSms(to, text, env, opts);
    };
    // the old Messaggio cascade's names mean nothing now
    const env = { ...LOCAL, MESSAGGIO_WA_FROM: "TEST-WA-SENDER", MESSAGGIO_WA_TEMPLATE_CODE: "test_code_template" };
    expect(await check(req({ phone: "+37255550421", key: "booking-code-wa-0001" }), { locale: "et", send, env })).toEqual({
      go: false,
      answer: { kind: "sent", to: "+37255550421", resendIn: 60 },
    });
    const code = codeTo("+37255550421");
    expect(seen).toEqual([{ secret: true }]);
    expect(sentSms).toEqual([{ to: "+37255550421", text: codeSms(demo.business.name, code) }]);
    const [row] = await query<{ via: string | null; wa_id: string | null; code_box: string | null }>("select via, wa_id, code_box from booking_codes where kind = 'code'");
    expect(row).toEqual({ via: null, wa_id: null, code_box: null });
  });

  it("books with the right code, which is used up in the visit", async () => {
    const i = input({ phone: "+372 5555 0411" });
    expect(await bookChecked(i)).toMatchObject({ ok: false, code: "phone_code", answer: { kind: "sent", to: "+37255550411" } });
    expect(await visits()).toHaveLength(0);
    const r = await bookChecked(i, { code: codeTo("+37255550411") });
    if (!r.ok) throw new Error(`not booked: ${JSON.stringify(r)}`);
    expect(await visits()).toEqual([{ id: r.visit.id, phone_unconfirmed: false }]);
    const [c] = await codes();
    expect(c.appointment_id).toBe(r.visit.id);
    expect(c.used_at).not.toBeNull();
    // a number that booked with a code is known now: the next booking asks nothing
    expect(await knownPhone(query, demo.business.id, "+37255550411")).toBe(true);
  });

  it("a card that is there takes the e-mail typed only from a booking whose code proved the phone; a new card takes it always", async () => {
    const cardEmail = async (phone: string) => (await query<{ email: string | null }>("select email from clients where phone_e164 = $1", [phone]))[0]?.email;
    const letterTo = async (id: string) => (await query<{ recipient: string }>("select recipient from notifications where appointment_id = $1 and kind = 'confirmation'", [id]))[0]?.recipient;
    // a client of the salon books with no code: his card keeps what it had, here nothing
    await client({ phone: "+372 5555 0421" });
    const known = await bookChecked(input({ phone: "+372 5555 0421", email: "typed@example.test" }));
    if (!known.ok) throw new Error(`not booked: ${JSON.stringify(known)}`);
    expect(await cardEmail("+37255550421")).toBeNull();
    expect(await letterTo(known.visit.id)).toBe("typed@example.test");

    // a new number booked while no SMS could go: a new card, with the address typed
    const prod = { env: { NODE_ENV: "production" } };
    const fresh = await bookChecked(input({ phone: "+372 5555 0422", email: "first@example.test", time: "10:00" }), prod);
    if (!fresh.ok) throw new Error("not booked");
    expect(await cardEmail("+37255550422")).toBe("first@example.test");

    // a card with no e-mail, its number still unproved: a booking without a code leaves it empty
    const bare = await bookChecked(input({ phone: "+372 5555 0423", time: "17:00" }), prod);
    if (!bare.ok) throw new Error("not booked");
    const unproved = await bookChecked(input({ phone: "+372 5555 0423", email: "stranger@example.test", time: "13:00" }), prod);
    if (!unproved.ok) throw new Error("not booked");
    expect(await cardEmail("+37255550423")).toBeNull();
    expect(await letterTo(unproved.visit.id)).toBe("stranger@example.test");
    // the same number with the code from its own phone: now the card takes it
    const i = input({ phone: "+372 5555 0423", email: "proved@example.test", time: "15:00" });
    expect(await bookChecked(i)).toMatchObject({ ok: false, code: "phone_code" });
    const proved = await bookChecked(i, { code: codeTo("+37255550423") });
    if (!proved.ok) throw new Error(`not booked: ${JSON.stringify(proved)}`);
    expect(await cardEmail("+37255550423")).toBe("proved@example.test");
  });

  it("lives ten minutes", async () => {
    const r = req({ phone: "+37255550421" });
    await check(r);
    const code = codeTo(r.phone);
    expect(await check(r, { code, now: NOW + 9 * MIN })).toMatchObject({ go: true, unconfirmed: false });
    expect(await check(r, { code, now: NOW + 10 * MIN + 1000 })).toEqual({ go: false, answer: { kind: "expired" } });
  });

  it("five wrong tries kill it: the right code after them is refused too, and nothing is booked", async () => {
    const i = input({ phone: "+372 5555 0431" });
    await bookChecked(i);
    const code = codeTo("+37255550431");
    for (const left of [4, 3, 2, 1]) {
      expect(await bookChecked(i, { code: wrongOf(code) })).toEqual({ ok: false, code: "phone_code", answer: { kind: "wrong", left } });
    }
    expect(await bookChecked(i, { code: wrongOf(code) })).toEqual({ ok: false, code: "phone_code", answer: { kind: "tries" } });
    expect(await bookChecked(i, { code })).toEqual({ ok: false, code: "phone_code", answer: { kind: "tries" } });
    expect(await visits()).toHaveLength(0);
    const [c] = await codes();
    expect(c.attempts).toBe(5);
    expect(c.dead_at).not.toBeNull();
  });

  it("is tied to its request: another key, other services, barber or start, or another number does not take it", async () => {
    const r = req({ phone: "+37255550441" });
    await check(r);
    const code = codeTo(r.phone);
    expect(await check({ ...r, key: "booking-code-key-other" }, { code })).toEqual({ go: false, answer: { kind: "expired" } });
    expect(await check({ ...r, phone: "+37255550442" }, { code })).toEqual({ go: false, answer: { kind: "expired" } });
    expect(await check({ ...r, start: r.start + 30 * MIN }, { code })).toEqual({ go: false, answer: { kind: "wrong", left: 4 } });
    expect(await check({ ...r, staffId: null }, { code })).toEqual({ go: false, answer: { kind: "wrong", left: 3 } });
    expect(await check({ ...r, serviceIds: [demo.services.clip, demo.services.beard] }, { code })).toEqual({ go: false, answer: { kind: "wrong", left: 2 } });
    expect(await check(r, { code })).toMatchObject({ go: true, unconfirmed: false });
  });

  it("«Send again»: within the minute nothing new goes; after it a new code replaces the old one", async () => {
    const r = req({ phone: "+37255550451" });
    expect(await check(r)).toEqual({ go: false, answer: { kind: "sent", to: r.phone, resendIn: 60 } });
    const first = codeTo(r.phone);
    expect(await check(r, { now: NOW + 25_000 })).toEqual({ go: false, answer: { kind: "sent", to: r.phone, resendIn: 35 } });
    expect(sentSms).toHaveLength(1);
    expect(await check(r, { now: NOW + 61_000 })).toEqual({ go: false, answer: { kind: "sent", to: r.phone, resendIn: 60 } });
    expect(sentSms).toHaveLength(2);
    const second = codeTo(r.phone);
    const rows = await codes();
    expect(rows).toHaveLength(2);
    expect(rows[0].dead_at).not.toBeNull();
    expect(rows[1].dead_at).toBeNull();
    if (first !== second) expect(await check(r, { code: first, now: NOW + 70_000 })).toEqual({ go: false, answer: { kind: "wrong", left: 4 } });
    expect(await check(r, { code: second, now: NOW + 80_000 })).toMatchObject({ go: true, unconfirmed: false });
  });

  it("a double «Book» at once sends one SMS: the minute's check is made under the salon's lock", async () => {
    const r = req({ phone: "+37255550461" });
    const both = await Promise.all([check(r), check(r), check(r)]);
    for (const a of both) expect(a).toMatchObject({ go: false, answer: { kind: "sent", to: r.phone } });
    expect(sentSms).toHaveLength(1);
    expect(await codes()).toHaveLength(1);
  });

  it("another request for the number does not kill this one's code: nobody locks a stranger out", async () => {
    const mine = req({ phone: "+37255550471", key: "booking-code-mine-0001" });
    await check(mine);
    const code = codeTo(mine.phone);
    // somebody else asks for codes to the same number, from another «Book», again and again
    await check({ ...mine, key: "booking-code-theirs-0001" }, { now: NOW + 61_000, ip: "198.51.100.9" });
    await check({ ...mine, key: "booking-code-theirs-0002" }, { now: NOW + 122_000, ip: "198.51.100.9" });
    expect(sentSms).toHaveLength(3);
    expect((await codes()).map((c) => c.dead_at)).toEqual([null, null, null]);
    expect(await check(mine, { code, now: NOW + 3 * MIN })).toMatchObject({ go: true, unconfirmed: false });
  });
});

describe("what it may cost", () => {
  it("3 codes a number an hour: the 4th is refused (call the salon), nothing is booked; an hour on, it goes again", async () => {
    for (let i = 0; i < BOOKING_CODE.perPhoneHour; i++) {
      expect((await check(req({ phone: "+37255550501", key: `booking-code-phone-${i}-x` }), { now: NOW + i * MIN })).go).toBe(false);
    }
    expect(sentSms).toHaveLength(3);
    const over = await bookChecked(input({ phone: "+372 5555 0501" }), { now: NOW + 5 * MIN });
    expect(over).toEqual({ ok: false, code: "phone_code", answer: { kind: "limit" } });
    expect(await visits()).toHaveLength(0);
    expect(sentSms).toHaveLength(3);
    expect(await check(req({ phone: "+37255550501", key: "booking-code-phone-later" }), { now: NOW + 61 * MIN })).toMatchObject({ go: false, answer: { kind: "sent" } });
  });

  it("5 codes an address an hour, whatever the numbers; no address, or this machine, is not counted", async () => {
    for (let i = 0; i < BOOKING_CODE.perAddressHour; i++) {
      expect(await check(req({ phone: `+3725555051${i}` }), { now: NOW + i * 1000 })).toMatchObject({ go: false, answer: { kind: "sent" } });
    }
    expect(await check(req({ phone: "+37255550519" }), { now: NOW + 10_000 })).toEqual({ go: false, answer: { kind: "limit" } });
    // another address books on
    expect(await check(req({ phone: "+37255550519" }), { now: NOW + 11_000, ip: "198.51.100.4" })).toMatchObject({ answer: { kind: "sent" } });
    for (const ip of ["", "127.0.0.1"]) {
      expect(await check(req({ phone: `+3725555052${ip ? 1 : 0}` }), { now: NOW + 12_000, ip }), ip).toMatchObject({ answer: { kind: "sent" } });
    }
    // on Vercel this machine's address is counted like any other (src/lib/address-hash.ts, limitExempt)
    const vercel = { ...LOCAL, VERCEL: "1" };
    for (let i = 0; i < BOOKING_CODE.perAddressHour; i++) {
      expect(await check(req({ phone: `+3725555053${i}` }), { now: NOW + 20_000 + i * 1000, ip: "127.0.0.1", env: vercel })).toMatchObject({ answer: { kind: "sent" } });
    }
    expect(await check(req({ phone: "+37255550539" }), { now: NOW + 30_000, ip: "127.0.0.1", env: vercel })).toEqual({ go: false, answer: { kind: "limit" } });
  });

  it("5 codes a number a day, the hours apart: the 6th is refused; a day after the first, it goes again", async () => {
    const hours = [0, 0, 0, 2, 2];
    for (const [i, h] of hours.entries()) {
      expect(await check(req({ phone: "+37255550506", key: `booking-code-day-${i}-xx` }), { now: NOW + h * 60 * MIN + i * MIN })).toMatchObject({ answer: { kind: "sent" } });
    }
    expect(await check(req({ phone: "+37255550506", key: "booking-code-day-6-xx" }), { now: NOW + 5 * 60 * MIN })).toEqual({ go: false, answer: { kind: "limit" } });
    expect(sentSms).toHaveLength(5);
    expect(await check(req({ phone: "+37255550506", key: "booking-code-day-7-xx" }), { now: NOW + 24 * 60 * MIN + 2 * MIN })).toMatchObject({ answer: { kind: "sent" } });
  });

  it("10 an address a day, the hours apart: the 11th is refused, whatever the number", async () => {
    for (let i = 0; i < BOOKING_CODE.perAddressDay; i++) {
      const h = i < 5 ? 0 : 2;
      expect(await check(req({ phone: `+372555505${40 + i}` }), { now: NOW + h * 60 * MIN + i * 1000 }), String(i)).toMatchObject({ answer: { kind: "sent" } });
    }
    expect(await check(req({ phone: "+37255550599" }), { now: NOW + 4 * 60 * MIN })).toEqual({ go: false, answer: { kind: "limit" } });
    expect(sentSms).toHaveLength(10);
  });

  it("the address's day does not start again at midnight: 10 in the evening, the 11th after midnight is refused", async () => {
    // its hash changes with the salon's day; the rolling 24 hours count yesterday's hash too
    for (let i = 0; i < BOOKING_CODE.perAddressDay; i++) {
      const t = i < 5 ? at("2026-11-16", "21:00") : at("2026-11-16", "23:00");
      expect(await check(req({ phone: `+372555505${40 + i}` }), { now: t + i * 1000 }), String(i)).toMatchObject({ answer: { kind: "sent" } });
    }
    expect(await check(req({ phone: "+37255550599" }), { now: at("2026-11-17", "00:30") })).toEqual({ go: false, answer: { kind: "limit" } });
    expect(sentSms).toHaveLength(10);
    // a day after the first five, the address may again
    expect(await check(req({ phone: "+37255550598" }), { now: at("2026-11-17", "21:01") })).toMatchObject({ answer: { kind: "sent" } });
  });

  it("60 a salon a day: then a new number is refused (call the salon), nothing booked, and the owner is mailed once a day", async () => {
    await query("insert into users (business_id, email, role, locale) values ($1, 'owner-one@example.test', 'owner', 'et'), ($1, 'owner-two@example.test', 'owner', 'ru')", [demo.business.id]);
    // an admin, an owner switched off and a deleted one hear nothing
    await query("insert into users (business_id, email, role) values ($1, 'desk@example.test', 'admin')", [demo.business.id]);
    await query("insert into users (business_id, email, role, active) values ($1, 'owner-off@example.test', 'owner', false)", [demo.business.id]);
    await query(
      "insert into users (business_id, email, role, active, deleted_at, deleted_was) values ($1, 'deleted-x@deleted.invalid', 'owner', false, now(), '{}'::jsonb)",
      [demo.business.id],
    );
    await query(
      `insert into booking_codes (business_id, phone_hash, request_key, code_hash, created_at, expires_at)
       select $1, md5(i::text) || md5(i::text), 'booking-code-cap-' || i, md5('c' || i) || md5('c' || i), $2, $3 from generate_series(1, 60) i`,
      [demo.business.id, new Date(NOW - 23 * 60 * MIN), new Date(NOW - 23 * 60 * MIN + 10 * MIN)],
    );
    const r = await bookChecked(input({ phone: "+372 5555 0531" }));
    expect(r).toEqual({ ok: false, code: "phone_code", answer: { kind: "cap" } });
    expect(await visits()).toHaveLength(0);
    expect(sentSms).toHaveLength(0);
    // the owner logins, each in his own language, the salon's name in front; never the number
    expect(sentToConsole.map((m) => m.to).sort()).toEqual(["owner-one@example.test", "owner-two@example.test"]);
    const et = sentToConsole.find((m) => m.to === "owner-one@example.test")!;
    const ru = sentToConsole.find((m) => m.to === "owner-two@example.test")!;
    expect(et.subject).toBe(`${demo.business.name}: uute numbrite SMS-koodid on tänaseks otsas`);
    expect(ru.subject).toBe(`${demo.business.name}: коды по SMS для новых номеров на сегодня закончились`);
    expect(ru.text).toContain("60 кодов");
    expect(ru.text).toContain("/admin/settings/online");
    for (const m of sentToConsole) expect(m.text).not.toContain("55550531");
    // more refusals the same day: no second letter
    expect(await check(req({ phone: "+37255550532" }), { now: NOW + 5 * MIN })).toEqual({ go: false, answer: { kind: "cap" } });
    expect(sentToConsole).toHaveLength(2);
    // a day after the first of the 60, the salon's codes go again
    expect(await check(req({ phone: "+37255550533" }), { now: NOW + 61 * MIN })).toMatchObject({ answer: { kind: "sent" } });
  });

  it("a code for a number with no live code answers «expired», and costs the address: 10 a day, then «limit»", async () => {
    for (let i = 0; i < BOOKING_CODE.perAddressDay; i++) {
      const h = i < 5 ? 0 : 2;
      expect(await check(req({ phone: `+372555506${50 + i}` }), { code: "1234", now: NOW + h * 60 * MIN + i * 1000 })).toEqual({ go: false, answer: { kind: "expired" } });
    }
    expect(await check(req({ phone: "+37255550670" }), { code: "1234", now: NOW + 3 * 60 * MIN })).toEqual({ go: false, answer: { kind: "limit" } });
    const kept = await probes();
    expect(kept).toHaveLength(10);
    expect(kept.every((p) => p.code_hash === null && /^[0-9a-f]{64}$/.test(p.ip_hash ?? ""))).toBe(true);
    // the probes are the address's codes too: no code goes from it now
    expect(await check(req({ phone: "+37255550671" }), { now: NOW + 3 * 60 * MIN })).toEqual({ go: false, answer: { kind: "limit" } });
    expect(sentSms).toHaveLength(0);
    // nor the number's nor the salon's: another address gets a code for the same number at once
    expect(await check(req({ phone: "+37255550650" }), { now: NOW + 3 * 60 * MIN, ip: "198.51.100.5" })).toMatchObject({ answer: { kind: "sent" } });
    // no address, or this machine: nothing to count, and nothing kept
    for (const ip of ["", "127.0.0.1"]) expect(await check(req({ phone: "+37255550672" }), { code: "1234", ip }), ip).toEqual({ go: false, answer: { kind: "expired" } });
    expect(await probes()).toHaveLength(10);
  });
});

describe("only to the countries of CODE_COUNTRIES (SMS pumping)", () => {
  it("Estonia, the EU, the EEA, the UK, Switzerland and Ukraine; nowhere else", () => {
    expect(Object.keys(CODE_COUNTRIES)).toHaveLength(33);
    for (const yes of ["+37255550101", "+37120000000", "+37060000000", "+358401234567", "+46701234567", "+4520123456", "+4791234567", "+3546111234", "+353851234567", "+447700900123", "+491511234567", "+48501234567", "+420601123456", "+421901123456", "+436641234567", "+41781234567", "+4237811234", "+36201234567", "+38640123456", "+385911234567", "+40721234567", "+359881234567", "+306912345678", "+35799123456", "+35679123456", "+393123456789", "+34612345678", "+351912345678", "+33612345678", "+32470123456", "+31612345678", "+352621123456", "+380501234567"]) {
      expect(codeCountry(yes), yes).toBe(true);
    }
    for (const no of ["+12025550123", "+79161234567", "+77011234567", "+375291234567", "+905321234567", "+381641234567", "+2348012345678", "+8823123456", "+992901234567", "+298211234", "+262692123456"]) {
      expect(codeCountry(no), no).toBe(false);
    }
  });

  it("a new number from elsewhere is refused before anything else (call the salon), never booked unconfirmed; a client of the salon from there books", async () => {
    const r = await bookChecked(input({ phone: "+1 202 555 0123" }), { env: { NODE_ENV: "production" } });
    expect(r).toEqual({ ok: false, code: "phone_code", answer: { kind: "country" } });
    expect(await check(req({ phone: "+12025550123" }))).toEqual({ go: false, answer: { kind: "country" } });
    expect(await visits()).toHaveLength(0);
    expect(sentSms).toHaveLength(0);
    expect(await query("select id from booking_codes")).toHaveLength(0);
    await client({ phone: "+1 202 555 0124" });
    expect(await check(req({ phone: "+12025550124" }))).toEqual({ go: true, unconfirmed: false, codeId: null });
  });
});

describe("when SMS cannot go to any number, the visit is booked all the same, marked", () => {
  const fails = (err: Error): Partial<CheckOptions> => ({
    send: async () => {
      throw err;
    },
  });
  const cases: [string, Partial<CheckOptions>][] = [
    ["SMS not set up (production, no Messaggio)", { env: { NODE_ENV: "production" } }],
    ["a deployed site that would only print it", { env: { NODE_ENV: "production", SMS_TRANSPORT: "console", VERCEL_ENV: "production" } }],
    ["a production build with no VERCEL_ENV that would only print it", { env: { NODE_ENV: "production", SMS_TRANSPORT: "console" } }],
    ["staging's test run, a number outside SMS_TEST_TO", { env: { NODE_ENV: "production", VERCEL_ENV: "preview", MESSAGGIO_LOGIN: "test-login", MESSAGGIO_SENDER: "TEST", SMS_TEST_TO: "+372 5555 0999" } }],
    ["the provider says SMS is not set up", fails(new SmsDisabled())],
    ["the provider cannot be reached", fails(new Error("Messaggio could not be reached"))],
    ["the provider refuses our account (401, 403)", fails(new Error("Messaggio answered 403: Forbidden"))],
    ["the provider fails (5xx)", fails(new Error("Messaggio answered 502"))],
  ];
  for (const [i, [what, o]] of cases.entries()) {
    it(what, async () => {
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const r = await bookChecked(input({ phone: `+372 5555 060${i}` }), o);
        if (!r.ok) throw new Error(`not booked: ${JSON.stringify(r)}`);
        expect(await visits()).toEqual([{ id: r.visit.id, phone_unconfirmed: true }]);
        expect(sentSms).toHaveLength(0);
        // a code that did not go is not kept, and counts toward no limit
        expect(await codes()).toHaveLength(0);
        // the log never holds the number
        for (const call of errors.mock.calls) expect(call.join(" ")).not.toContain("5555060");
      } finally {
        errors.mockRestore();
      }
    });
  }

  it("the provider timed out: it may have gone, so the row is kept and counts; booked, marked", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = await bookChecked(input({ phone: "+372 5555 0621" }), fails(new SmsTimeout("Messaggio did not answer in 10 s")));
      if (!r.ok) throw new Error(`not booked: ${JSON.stringify(r)}`);
      expect(await visits()).toEqual([{ id: r.visit.id, phone_unconfirmed: true }]);
      const [c, ...more] = await codes();
      expect(more).toHaveLength(0);
      expect(c.dead_at).not.toBeNull();
      for (const call of errors.mock.calls) expect(call.join(" ")).not.toContain("55550621");
    } finally {
      errors.mockRestore();
    }
  });

  it("the provider refuses this number: refused (check it or call the salon), nothing booked, and every try counts", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const refuses = fails(new SmsRejected("Messaggio refused the number"));
    try {
      // the review's junk number: «+3721234567» is a number to us, not to the network
      for (let i = 0; i < BOOKING_CODE.perPhoneHour; i++) {
        expect(await bookChecked(input({ phone: "+3721234567" }), { ...refuses, now: NOW + i * MIN })).toEqual({ ok: false, code: "phone_code", answer: { kind: "rejected" } });
      }
      expect(await visits()).toHaveLength(0);
      const rows = await codes();
      expect(rows).toHaveLength(3);
      expect(rows.every((c) => c.dead_at !== null)).toBe(true);
      // the number's hour is used up by them: no fourth try reaches the provider
      const send = vi.fn(async () => {
        throw new SmsRejected("Messaggio refused the number");
      });
      expect(await bookChecked(input({ phone: "+3721234567" }), { send, now: NOW + 4 * MIN })).toEqual({ ok: false, code: "phone_code", answer: { kind: "limit" } });
      expect(send).not.toHaveBeenCalled();
      for (const call of errors.mock.calls) expect(call.join(" ")).not.toContain("1234567");
    } finally {
      errors.mockRestore();
    }
  });

  it("the admin's visit card and the barber's day carry the mark; a visit booked with a code or by the staff does not", async () => {
    const marked = await bookChecked(input({ phone: "+372 5555 0611" }), { env: { NODE_ENV: "production" } });
    const staff = await adminCreateVisit(
      demo.business,
      { staffId: demo.staff.renat, start: at(TUE, "15:00"), serviceIds: [demo.services.clip], clientId: null, name: "Walk In", phone: "+372 5555 0612", idempotencyKey: `booking-code-staff-${Math.random()}` },
      "test-admin",
    );
    if (!marked.ok || !staff.ok) throw new Error("not booked");
    const one = await loadVisitData(query, demo.business, marked.visit.id);
    expect(one?.visits.find((v) => v.id === marked.visit.id)?.phoneUnconfirmed).toBe(true);
    const cal = await loadCalendar(query, demo.business, TUE, 1);
    const by = new Map(cal.visits.map((v) => [v.id, v.phoneUnconfirmed]));
    expect(by.get(marked.visit.id)).toBe(true);
    expect(by.get(staff.id)).toBe(false);
    const [day] = await loadBarberDays(query, demo.business, demo.staff.renat, TUE, 1);
    expect(day.visits.find((v) => v.id === marked.visit.id)?.phoneUnconfirmed).toBe(true);
  });
});

describe("deliverability: a code is asked for only when an SMS can reach the number (docs/client-flow.md)", () => {
  it("smsReaches: Messaggio and an allowed number, or a local run's printed SMS; never a deployed site that would only print it", () => {
    const messaggio = { NODE_ENV: "production", MESSAGGIO_LOGIN: "test-login", MESSAGGIO_SENDER: "TEST" };
    expect(smsReaches("+37255550701", LOCAL)).toBe(true);
    expect(smsReaches("+37255550701", { ...LOCAL, SMS_TRANSPORT: "console" })).toBe(true);
    // `vercel env pull` writes «development»: a local run all the same
    expect(smsReaches("+37255550701", { ...LOCAL, VERCEL_ENV: "development" })).toBe(true);
    expect(smsReaches("+37255550701", { NODE_ENV: "production" })).toBe(false);
    expect(smsReaches("+37255550701", { NODE_ENV: "production", SMS_TRANSPORT: "console", VERCEL_ENV: "production" })).toBe(false);
    expect(smsReaches("+37255550701", { ...LOCAL, SMS_TRANSPORT: "console", VERCEL_ENV: "preview" })).toBe(false);
    // the live site: every number
    expect(smsReaches("+37255550701", { ...messaggio, ALLOW_INDEXING: "yes", VERCEL_ENV: "production" })).toBe(true);
    // staging's test run: only SMS_TEST_TO
    const staging = { ...messaggio, VERCEL_ENV: "production", SMS_TEST_TO: "+372 5555 0702; +372 5555 0703" };
    expect(smsReaches("+37255550702", staging)).toBe(true);
    expect(smsReaches("+37255550703", staging)).toBe(true);
    expect(smsReaches("+37255550701", staging)).toBe(false);
    expect([deployed({ VERCEL_ENV: "production" }), deployed({ VERCEL_ENV: "preview" }), deployed({ VERCEL_ENV: "development" }), deployed({})]).toEqual([true, true, false, false]);
  });

  it("«deployed» fails closed: any production build is, unless it is the e2e server, which says so itself", () => {
    expect(deployed({ NODE_ENV: "production" })).toBe(true);
    expect(deployed({ NODE_ENV: "production", VERCEL_ENV: "" })).toBe(true);
    expect(deployed({ NODE_ENV: "production", E2E_SERVER: "yes" })).toBe(false);
    // the flag never undoes Vercel's own word
    expect(deployed({ NODE_ENV: "production", VERCEL_ENV: "preview", E2E_SERVER: "yes" })).toBe(true);
    expect(deployed({ NODE_ENV: "production", E2E_SERVER: "1" })).toBe(true);
    expect([deployed({ NODE_ENV: "development" }), deployed({ NODE_ENV: "test" })]).toEqual([false, false]);
    // so a production build without VERCEL_ENV asks no code it could only print, and prints none
    const build = { NODE_ENV: "production", SMS_TRANSPORT: "console", VITEST: "true" };
    expect(smsReaches("+37255550701", build)).toBe(false);
    expect(smsReaches("+37255550701", { ...build, E2E_SERVER: "yes" })).toBe(true);
  });

  it("a code is never printed on a deployed site: sendSms refuses it there", async () => {
    await expect(sendSms("+37255550711", "REMPIRE: your booking code is 1234. Valid for 10 minutes.", { SMS_TRANSPORT: "console", VERCEL_ENV: "preview", VITEST: "true" }, { secret: true })).rejects.toBeInstanceOf(SmsDisabled);
    expect(sentSms).toHaveLength(0);
    // nor on a production build that lost its VERCEL_ENV
    await expect(sendSms("+37255550711", "REMPIRE: your booking code is 1234. Valid for 10 minutes.", { SMS_TRANSPORT: "console", NODE_ENV: "production", VITEST: "true" }, { secret: true })).rejects.toBeInstanceOf(SmsDisabled);
    expect(sentSms).toHaveLength(0);
    // other texts print there as before
    await sendSms("+37255550711", "Hello", { SMS_TRANSPORT: "console", VERCEL_ENV: "preview", VITEST: "true" });
    expect(sentSms).toHaveLength(1);
  });

  it("the e2e server's stand-ins: a number «down» fails as a provider that is down, one «refused» as a junk number; never on a deployed site", async () => {
    const env = { SMS_TRANSPORT: "console", VITEST: "true", SMS_CONSOLE_DOWN_TO: "+372 5555 0721", SMS_CONSOLE_REFUSE_TO: "+372 5555 0722" };
    const down = await sendSms("+37255550721", "Hello", env).catch((e: unknown) => e);
    expect(down).toBeInstanceOf(Error);
    expect(down).not.toBeInstanceOf(SmsRejected);
    await expect(sendSms("+37255550722", "Hello", env)).rejects.toBeInstanceOf(SmsRejected);
    expect(sentSms).toHaveLength(0);
    await sendSms("+37255550721", "Hello", { ...env, VERCEL_ENV: "preview" });
    expect(sentSms).toHaveLength(1);
  });
});

describe("staff-made visits and a client's own move never ask", () => {
  it("the admin, the barber app and the visit's own link book and move without a code", async () => {
    const admin = await adminCreateVisit(
      demo.business,
      { staffId: demo.staff.renat, start: at(TUE, "10:00"), serviceIds: [demo.services.clip], clientId: null, name: "Walk In", phone: "+372 5555 0801", idempotencyKey: `booking-code-admin-${Math.random()}` },
      "test-admin",
    );
    expect(admin.ok).toBe(true);
    const barber = await barberBook(demo.business, demo.staff.renat, "test-barber", {
      start: at(TUE, "11:00"),
      serviceIds: [demo.services.clip],
      name: "Walk In",
      phone: "+372 5555 0802",
      key: `booking-code-barber-${Math.random()}`,
    });
    expect(barber.ok).toBe(true);
    // a client whose number is new to nobody but who books with the switch off, then moves his visit himself
    await switchOff();
    const online = await bookChecked(input({ phone: "+372 5555 0803", time: "13:00" }));
    if (!online.ok || !online.manageToken) throw new Error("not booked");
    await query(`update businesses set settings = settings || '{"sms_code_on": true}'::jsonb where id = $1`, [demo.business.id]);
    demo.business = (await getBusiness(query, "rempire"))!;
    const free = await loadAvailability(query, { business: demo.business, serviceIds: [demo.services.clip], staffId: demo.staff.renat, from: TUE, days: 1, now: NOW });
    const to = free.days[0].slots.find((s) => s.start >= at(TUE, "16:00"))!.start;
    expect(await moveByClient(demo.business, online.manageToken, { startsAt: new Date(to).toISOString(), extraCents: 0 }, NOW)).toMatchObject({ ok: true });
    expect(sentSms).toHaveLength(0);
    expect(await codes()).toHaveLength(0);
    expect((await visits()).every((v) => !v.phone_unconfirmed)).toBe(true);
  });
});

describe("POST /api/bookings", () => {
  // the route reads «now» from the clock: a day the barber works, a week or more ahead; starts two hours
  // apart, so one booked takes none of the others
  const day = async () => {
    const r = await loadAvailability(query, { business: demo.business, serviceIds: [demo.services.clip], staffId: demo.staff.renat, from: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10), days: 21 });
    for (const d of r.days) {
      const out: number[] = [];
      for (const s of d.slots) if (!out.length || s.start - out[out.length - 1] >= 120 * MIN) out.push(s.start);
      if (out.length >= 3) return out;
    }
    throw new Error("no free day");
  };
  const body = (start: number, more: Record<string, unknown> = {}) => ({
    serviceIds: [demo.services.clip],
    staffId: demo.staff.renat,
    startsAt: new Date(start).toISOString(),
    name: "Test Client",
    phone: "+372 5555 0901",
    locale: "ru",
    ...more,
  });
  const post = (b: Record<string, unknown>, key: string) => bookRoute(new Request("http://x/api/bookings", { method: "POST", headers: { "idempotency-key": key }, body: JSON.stringify(b) }));

  it("a known number books at once; a new one gets 202 with the number alone, then 201 with the code", async () => {
    const [s1, s2] = await day();
    await client({ phone: "+372 5555 0902" });
    const known = await post(body(s1, { phone: "+372 5555 0902" }), `booking-code-route-${Math.random()}`);
    expect(known.status).toBe(201);
    expect(sentSms).toHaveLength(0);

    const key = `booking-code-route-${Math.random()}`;
    const asked = await post(body(s2), key);
    expect(asked.status).toBe(202);
    // nothing from the client's card or the request: the number it went to, and when «Send again» opens
    expect(await asked.json()).toEqual({ code: "sent", to: "+37255550901", resendIn: 60 });
    expect(await visits()).toHaveLength(1);
    const code = codeTo("+37255550901");
    const wrong = await post(body(s2, { code: wrongOf(code) }), key);
    expect(wrong.status).toBe(422);
    expect(await wrong.json()).toEqual({ error: "code_wrong", left: 4 });
    const right = await post(body(s2, { code }), key);
    expect(right.status).toBe(201);
    expect((await visits()).map((v) => v.phone_unconfirmed)).toEqual([false, false]);
  });

  it("«Confirm» twice with the right code, one after the other or at once, books one visit", async () => {
    const [s1, , s3] = await day();
    const key = `booking-code-twice-${Math.random()}`;
    expect((await post(body(s1), key)).status).toBe(202);
    // the same «Book» again within the minute: the same code, no second SMS
    const again = await post(body(s1), key);
    expect(again.status).toBe(202);
    expect(sentSms).toHaveLength(1);
    const code = codeTo("+37255550901");
    const first = await post(body(s1, { code }), key);
    const second = await post(body(s1, { code }), key);
    expect([first.status, second.status]).toEqual([201, 200]);
    const a = (await first.json()) as { visit: { id: string } };
    const b = (await second.json()) as { visit: { id: string }; manageUrl: string | null };
    expect(b.visit.id).toBe(a.visit.id);
    expect(b.manageUrl).toBeNull();

    const key2 = `booking-code-at-once-${Math.random()}`;
    expect((await post(body(s3, { phone: "+372 5555 0903" }), key2)).status).toBe(202);
    const code2 = codeTo("+37255550903");
    const both = await Promise.all([post(body(s3, { phone: "+372 5555 0903", code: code2 }), key2), post(body(s3, { phone: "+372 5555 0903", code: code2 }), key2)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(await visits()).toHaveLength(2);
  });

  it("answers the refusals: expired 422, five wrong 429 code_tries, past the number's limit 429 code_limit; none books", async () => {
    const [s1, s2] = await day();
    const expired = await post(body(s1, { code: "1234" }), `booking-code-none-${Math.random()}`);
    expect(expired.status).toBe(422);
    expect(await expired.json()).toEqual({ error: "code_expired" });

    const key = `booking-code-tries-${Math.random()}`;
    await post(body(s1), key);
    const code = codeTo("+37255550901");
    for (let i = 0; i < 4; i++) expect((await post(body(s1, { code: wrongOf(code) }), key)).status).toBe(422);
    const dead = await post(body(s1, { code: wrongOf(code) }), key);
    expect(dead.status).toBe(429);
    expect(await dead.json()).toEqual({ error: "code_tries" });

    // two more codes for this number in the hour, then the limit
    await post(body(s2), `booking-code-limit-a-${Math.random()}`);
    await post(body(s2), `booking-code-limit-b-${Math.random()}`);
    const over = await post(body(s2), `booking-code-limit-c-${Math.random()}`);
    expect(over.status).toBe(429);
    expect(await over.json()).toEqual({ error: "code_limit" });
    expect(await visits()).toHaveLength(0);
    // the booking limit kept no place for any of them
    expect(await query("select id from booking_limit")).toHaveLength(0);
  });

  it("a time taken meanwhile is the usual 409 with the nearest times, before any code is checked", async () => {
    const [s1] = await day();
    const key = `booking-code-taken-${Math.random()}`;
    await post(body(s1), key);
    const code = codeTo("+37255550901");
    // somebody else books that very time
    await client({ phone: "+372 5555 0904" });
    expect((await post(body(s1, { phone: "+372 5555 0904" }), `booking-code-other-${Math.random()}`)).status).toBe(201);
    const late = await post(body(s1, { code }), key);
    expect(late.status).toBe(409);
    expect(await late.json()).toMatchObject({ error: "slot_taken" });
    // the code's tries are untouched
    expect((await codes())[0].attempts).toBe(0);
  });

  it("answers the review's refusals: a refused number and a far country 422 field phone, the salon's day used up 429 code_cap; a code with none alive costs the address", async () => {
    const [s1] = await day();
    vi.stubEnv("SMS_CONSOLE_REFUSE_TO", "+37255550911");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const refused = await post(body(s1, { phone: "+372 5555 0911" }), `booking-code-refused-${Math.random()}`);
      expect(refused.status).toBe(422);
      expect(await refused.json()).toEqual({ error: "phone_unreachable", field: "phone" });
      const far = await post(body(s1, { phone: "+1 202 555 0123" }), `booking-code-far-${Math.random()}`);
      expect(far.status).toBe(422);
      expect(await far.json()).toEqual({ error: "phone_country", field: "phone" });

      // from an address: five codes typed for numbers that never got one, then the sixth is refused (its hour)
      const from = (b: Record<string, unknown>, key: string) =>
        bookRoute(new Request("http://x/api/bookings", { method: "POST", headers: { "idempotency-key": key, "x-real-ip": "203.0.113.50" }, body: JSON.stringify(b) }));
      for (let i = 0; i < BOOKING_CODE.perAddressHour; i++) {
        const r = await from(body(s1, { phone: `+372 5555 09${20 + i}`, code: "1234" }), `booking-code-probe-${i}-${Math.random()}`);
        expect(r.status, String(i)).toBe(422);
        expect(await r.json()).toEqual({ error: "code_expired" });
      }
      const probe = await from(body(s1, { phone: "+372 5555 0940", code: "1234" }), `booking-code-probe-x-${Math.random()}`);
      expect(probe.status).toBe(429);
      expect(await probe.json()).toEqual({ error: "code_limit" });

      await query(
        `insert into booking_codes (business_id, phone_hash, request_key, code_hash, created_at, expires_at)
         select $1, md5(i::text) || md5(i::text), 'booking-code-cap-' || i, md5('c' || i) || md5('c' || i), $2, $2 from generate_series(1, 60) i`,
        [demo.business.id, new Date(Date.now() - 60 * MIN)],
      );
      const cap = await post(body(s1, { phone: "+372 5555 0912" }), `booking-code-cap-${Math.random()}`);
      expect(cap.status).toBe(429);
      expect(await cap.json()).toEqual({ error: "code_cap" });
      expect(await visits()).toHaveLength(0);
      expect(sentSms).toHaveLength(0);
      expect(await query("select id from booking_limit")).toHaveLength(0);
    } finally {
      errors.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});
