/**
 * «Настройки → Уведомления» (decision page round 11): the rules
 * (src/lib/admin/notifications.ts), the SMS words (notification-text.ts),
 * the save (notification-store.ts) and what the outbox does with them.
 * The first rule of all: nothing stored is today's behaviour, exactly.
 * Fake clients, phones and addresses only; SMS and letters go to the
 * console transports.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { lineOf, pushFacts, pushOnly } from "@/app/admin/(app)/notifications/words";
import { en as copyEn } from "@/app/admin/copy.en";
import { et as copyEt } from "@/app/admin/copy.et";
import { ru as copyRu } from "@/app/admin/copy.ru";
import { notifyMay, loadSample, previews, pushPhones, saveType, transports, typeDetail, typeRows } from "@/lib/admin/notification-store";
import { checkTemplate, DEFAULT_SMS, renderSms, smsCount, smsWords, standardSms, tokensIn } from "@/lib/admin/notification-text";
import {
  applyChange,
  atOf,
  channelOn,
  cleanEmailText,
  cleanStored,
  EMAIL_TEXT_MAX,
  EMAIL_TEXT_TYPES,
  emailText,
  heldByConfirmation,
  NOTIFY_DEFAULTS,
  OFF_BY_DEFAULT,
  OFF_CHANNELS,
  noShowDelay,
  readNotify,
  sends,
  sendsKind,
  timing,
  TYPE_KEYS,
  TYPES,
  typeOn,
  typeOfKind,
} from "@/lib/admin/notifications";
import { adminCreateVisit, type AdminVisitInput } from "@/lib/admin/visits";
import { loadHolder, backfillRights } from "@/lib/auth/rights-store";
import { book, type BookingInput } from "@/lib/booking";
import { closeDb, query } from "@/lib/db";
import { sentToConsole } from "@/lib/email";
import { EXTRA_MARK, extraBlock } from "@/lib/letter-kit";
import { messageText, OUTBOX, planBirthdays, planEveningBell, planEveningPush, planNoShow, planReminders, runOutbox, sendForVisit } from "@/lib/outbox";
import { saveSubscription, setNotify } from "@/lib/push";
import { DEFAULT_SETTINGS, readSettings } from "@/lib/settings";
import { sentSms, smsSegments } from "@/lib/sms";
import { zonedToUtc } from "@/lib/tz";
import { freshDemo, type Demo } from "./helpers";

const TZ = "Europe/Tallinn";
const at = (date: string, time: string) => zonedToUtc(date, time, TZ);
const NOW = at("2026-11-16", "10:00");
const TUE = "2026-11-17";
const DEV = { NODE_ENV: "test", VITEST: "true", ALLOW_INDEXING: "yes" };
const ORIGIN = "https://rempire-booking.diipsolutions.eu";

let demo: Demo;
let owner: string;
let desk: string;
beforeEach(async () => {
  demo = await freshDemo();
  sentSms.length = 0;
  sentToConsole.length = 0;
  await query("delete from users where business_id = $1", [demo.business.id]).catch(() => []);
  const add = async (email: string, role: string) => (await query<{ id: string }>("insert into users (business_id, email, name, role) values ($1, $2, $3, $4) returning id", [demo.business.id, email, email.split("@")[0], role]))[0].id;
  owner = await add("owner@example.test", "owner");
  desk = await add("desk@example.test", "admin");
  await backfillRights(query, demo.business.id);
});
afterAll(closeDb);

const me = async (id = owner) => (await loadHolder(query, demo.business.id, id))!;
const stored = async () => (await query<{ settings: Record<string, unknown> }>("select settings from businesses where id = $1", [demo.business.id]))[0].settings;

let n = 0;
const visit = async (o: Partial<AdminVisitInput> & { time?: string } = {}) => {
  const r = await adminCreateVisit(
    demo.business,
    {
      staffId: demo.staff.renat,
      start: at(TUE, o.time ?? "12:00"),
      serviceIds: [demo.services.clip],
      clientId: null,
      name: "Test Client",
      phone: "+372 5555 0701",
      smsReminder: true,
      idempotencyKey: `notifications-${++n}-${Math.random()}`,
    },
    "test",
  );
  if (!r.ok) throw new Error(`booking failed: ${JSON.stringify(r)}`);
  return r.id;
};
const rows = (kind: string) =>
  query<{ channel: string; status: string; send_at: Date; last_error: string | null; payload: Record<string, unknown> }>(
    "select channel, status, send_at, last_error, payload from notifications where kind = $1 order by channel, created_at",
    [kind],
  );

/* ---------------------------------------------------------------- nothing stored */

describe("nothing stored is today's behaviour", () => {
  const ns = readNotify({});

  it("every type and channel on but the review request, the settings' defaults, the hours and delays of before", () => {
    for (const t of TYPES) {
      // «Запрос отзыва после визита» waits to be switched on, as at REMPIRE today (Dim, round 13)
      expect(typeOn(ns, t.key), t.key).toBe(!OFF_BY_DEFAULT.includes(t.key));
      // the client's notification about a move waits too: «Изменение записи» was off in the tool before (Dim, 29.12)
      for (const ch of t.channels) expect(channelOn(ns, t.key, ch), `${t.key}.${ch}`).toBe(!OFF_CHANNELS.includes(`${t.key}.${ch}`));
    }
    expect(ns.base).toEqual(DEFAULT_SETTINGS);
    expect(ns.stored).toEqual({ off: [], on: [], sms: {}, at: {}, delay: {}, email: {} });
    expect(OFF_BY_DEFAULT).toEqual(["review_request"]);
    expect(OFF_CHANNELS).toEqual(["moved.push"]);
    for (const ch of ["email", "push", "sms"] as const) expect(sends(ns, "review_request", ch), ch).toBe(false);
    expect(timing(ns, "reminder", "sms")).toEqual({ kind: "lead", min: 120 });
    // the letter at its own lead, 12 hours, as at Altegio (Renat, 23.12.2026)
    expect(timing(ns, "reminder", "email")).toEqual({ kind: "lead", min: 720 });
    expect(timing(readNotify({ reminder_min: 60, reminder_email_min: 600 }), "reminder", "email")).toEqual({ kind: "lead", min: 600 });
    expect(timing(ns, "reminder", "push")).toEqual({ kind: "withSms", min: 120 });
    expect(timing(ns, "birthday", "email")).toEqual({ kind: "at", time: "10:00" });
    expect(timing(ns, "birthday", "sms")).toEqual({ kind: "fallback", time: "10:00", min: 40 });
    expect(timing(ns, "no_show", "sms")).toEqual({ kind: "delay", min: 2 });
    // three hours after the visit; the SMS 40 minutes later, if the letter and the push did not go
    expect(timing(ns, "review_request", "email")).toEqual({ kind: "delay", min: 180 });
    expect(timing(ns, "review_request", "sms")).toEqual({ kind: "delayFallback", min: 180, after: 40 });
    expect(timing(ns, "moved", "email")).toEqual({ kind: "delay", min: 2 });
    expect(timing(ns, "day_plan", "push")).toEqual({ kind: "at", time: "20:00" });
    expect(timing(ns, "visit_new", "push")).toEqual({ kind: "now" });
    // the outbox takes its hours and delays from the same defaults
    expect([OUTBOX.planAt, OUTBOX.birthdayAt, OUTBOX.fallbackMin, OUTBOX.noShowDelayMin]).toEqual(["20:00", "10:00", 40, 2]);
    expect(atOf(ns, "own_plan")).toBe("20:00");
    expect(noShowDelay(ns)).toBe(NOTIFY_DEFAULTS.noShowDelayMin);
  });

  it("the old flat switches still decide, as before the page", () => {
    const old = readNotify({ email_reminder_on: false, birthday_on: false, no_show_on: false, client_reminder: "sms" });
    expect(sends(old, "reminder", "email")).toBe(false);
    expect(sends(old, "reminder", "sms")).toBe(true);
    expect(sends(old, "reminder", "push")).toBe(false);
    expect(sends(old, "birthday", "email")).toBe(false);
    expect(sends(old, "no_show", "sms")).toBe(false);
    expect(sends(readNotify({ client_reminder: "push" }), "reminder", "push")).toBe(true);
  });

  it("a kind with no switch here always goes: login codes, invoices, hand-written and mass messages", () => {
    const off = readNotify({ notifications: { off: TYPE_KEYS } });
    for (const kind of ["login_code", "invoice", "manual", "mass"]) expect(sendsKind(off, kind, "email"), kind).toBe(true);
    expect(sendsKind(off, "confirmation", "email")).toBe(false);
    expect(typeOfKind("reminder_email")).toBe("reminder");
    expect(typeOfKind("client_reminder")).toBe("reminder");
    expect(typeOfKind("manual")).toBeUndefined();
  });

  it("the standard SMS words are exactly the outbox's of before", () => {
    const link = `${ORIGIN}/v/${"x".repeat(16)}`;
    const v = { salon: "REMPIRE", date: "17.11", time: "14:00", master: "Valentin", address: "Mardi 1, Tallinn", link };
    expect(standardSms("reminder", v)).toBe(`REMPIRE: reminder of your visit on 17.11 at 14:00 with Valentin. Mardi 1, Tallinn. Change or cancel: ${link}`);
    expect(standardSms("reminder", { ...v, master: "Ренат", address: "" })).toBe(`REMPIRE: reminder of your visit on 17.11 at 14:00. Change or cancel: ${link}`);
    expect(standardSms("birthday", { salon: "REMPIRE", link: `${ORIGIN}/en` })).toBe(`Happy birthday from REMPIRE! Wishing you a great year ahead. Book your next visit: ${ORIGIN}/en`);
    expect(standardSms("no_show", { salon: "REMPIRE", date: "17.11", time: "12:00", link: `${ORIGIN}/ru` })).toBe(`REMPIRE: we missed you on 17.11 at 12:00. Book a new time: ${ORIGIN}/ru`);
    expect(standardSms("reminder", { salon: "REMPIRE" })).toBeNull();
    // no text of its own: the standard words, through the same door the outbox uses
    expect(smsWords("reminder", v, null)).toBe(standardSms("reminder", v));
    const startsAt = new Date(at(TUE, "14:00")).toISOString();
    expect(messageText({ kind: "reminder", locale: "ru", payload: { startsAt, tz: TZ, staff: "Valentin", business: "REMPIRE", address: "Mardi 1, Tallinn" } }, link)).toBe(standardSms("reminder", v));
  });

  it("the page shows the standard text with every variable; it renders to the words of before", () => {
    const v = { salon: "REMPIRE", date: "17.11", time: "14:00", master: "Valentin", address: "Mardi 1, Tallinn", link: "https://x.test/v/1" };
    expect(renderSms(DEFAULT_SMS.reminder, v)).toBe(standardSms("reminder", v));
    expect(renderSms(DEFAULT_SMS.no_show, v)).toBe(standardSms("no_show", v));
    expect(renderSms(DEFAULT_SMS.birthday, v)).toBe(standardSms("birthday", v));
  });

  it("the outbox with nothing stored: the reminder at its time, in its words", async () => {
    const id = await visit();
    expect(await planReminders(query, NOW)).toEqual({ added: 1, cancelled: 0 });
    const [r] = await rows("reminder");
    expect(new Date(r.send_at).getTime()).toBe(at(TUE, "10:00"));
    await runOutbox(query, at(TUE, "10:00"), DEV);
    expect(sentSms).toHaveLength(1);
    expect(sentSms[0].text).toMatch(/^REMPIRE: reminder of your visit on 17\.11 at 12:00 with Renat Gayanov\./);
    expect((await rows("reminder"))[0].payload.template).toBeUndefined();
    expect(id).toBeTruthy();
  });
});

/* ---------------------------------------------------------------- the SMS text */

describe("the salon's own SMS text", () => {
  it("is checked: not empty, not too long, only the variables this SMS knows", () => {
    expect(checkTemplate("reminder", "  ")).toEqual({ ok: false, code: "empty" });
    expect(checkTemplate("reminder", "a".repeat(601))).toEqual({ ok: false, code: "long" });
    expect(checkTemplate("birthday", "Hi {client}, see you {date}")).toEqual({ ok: false, code: "unknown", token: "date" });
    expect(checkTemplate("reminder", "Hi {nope}")).toEqual({ ok: false, code: "unknown", token: "nope" });
    expect(checkTemplate("reminder", "Hi {client}!\r\nSee you at {time}.  ")).toEqual({ ok: true, value: "Hi {client}!\nSee you at {time}." });
    // the standard text itself is «no text of its own»
    expect(checkTemplate("reminder", ` ${DEFAULT_SMS.reminder} `)).toEqual({ ok: true, value: null });
    expect(tokensIn("{a} {b} {a}")).toEqual(["a", "b"]);
  });

  it("fills its variables; one with nothing to say leaves no gap", () => {
    expect(renderSms("{salon}: {date} at {time} with {master}. {address}. Change: {link}", { salon: "REMPIRE", date: "17.11", time: "12:00", master: "Renat", address: "", link: "L" })).toBe(
      "REMPIRE: 17.11 at 12:00 with Renat. Change: L",
    );
    expect(renderSms("Hi {client} , bye", { client: "" })).toBe("Hi, bye");
    expect(renderSms("Wait...", {})).toBe("Wait...");
  });

  it("counts characters and parts as the operators bill them", () => {
    expect(smsCount("a".repeat(160))).toEqual({ chars: 160, limit: 160, parts: 1, unicode: false });
    expect(smsCount("a".repeat(161))).toEqual({ chars: 161, limit: 306, parts: 2, unicode: false });
    expect(smsCount("Привет")).toMatchObject({ limit: 70, parts: 1, unicode: true });
  });

  it("goes as written with the client's name and the services, and the report keeps its words", async () => {
    await visit();
    const r = await saveType(demo.business, await me(), "reminder", { sms: "{salon}: hi {client}, {service} on {date} at {time}. {link}" });
    expect(r).toEqual({ ok: true, changed: ["sms"] });
    await planReminders(query, NOW);
    await runOutbox(query, at(TUE, "10:00"), DEV);
    expect(sentSms).toHaveLength(1);
    expect(sentSms[0].text).toMatch(/^REMPIRE: hi Test Client, .+ on 17\.11 at 12:00\. https?:\/\/\S+\/v\/[A-Za-z0-9_-]{16}$/);
    const [row] = await rows("reminder");
    expect(row.payload).toMatchObject({ template: "{salon}: hi {client}, {service} on {date} at {time}. {link}", client: "Test Client" });
    // «Стандартный текст»: back to today's words, and nothing stored
    expect(await saveType(demo.business, await me(), "reminder", { sms: null })).toEqual({ ok: true, changed: ["sms"] });
    expect(cleanStored((await stored()).notifications).sms).toEqual({});
  });

  it("the invitation's own text, with the client's name", async () => {
    const r = await book(query, demo.business, bookingInput(), { now: NOW });
    if (!r.ok) throw new Error(r.code);
    await saveType(demo.business, await me(), "no_show", { sms: "{client}, we missed you at {time}. {link}" });
    await query("update appointments set status = 'no_show' where id = $1", [r.visit.id]);
    const later = at(TUE, "12:30");
    await planNoShow(query, demo.business, r.visit.id, "no_show", later);
    await runOutbox(query, later + 2 * 60_000, DEV);
    expect(sentSms.map((s) => s.text)).toEqual([`Test Client, we missed you at 12:00. ${ORIGIN}/ru`]);
  });
});

/* ---------------------------------------------------------------- the letter's own text */

describe("«Дополнительная информация в Email»: the salon's text in a letter", () => {
  it("each client type with a letter has one; the others none", () => {
    expect([...EMAIL_TEXT_TYPES]).toEqual(["reminder", "confirmation", "moved", "cancelled", "birthday", "no_show", "review_request"]);
    const may = { open: true, sms: true, email: true, push: true, system: true };
    expect(typeDetail(readNotify({}), may, "confirmation").email).toEqual({ text: "", max: EMAIL_TEXT_MAX });
    expect(typeDetail(readNotify({ notifications: { email: { birthday: "Hi" } } }), may, "birthday").email).toEqual({ text: "Hi", max: EMAIL_TEXT_MAX });
    expect(typeDetail(readNotify({}), may, "visit_new").email).toBeUndefined();
  });

  it("is kept clean: one kind of line end, no control characters, one blank line at most, trimmed", () => {
    expect(cleanEmailText("  Parking\r\nin the yard \r\n\r\n\r\n\r\nWelcome!\u0007  ")).toEqual({ ok: true, value: "Parking\nin the yard\n\nWelcome!" });
    expect(cleanEmailText(" \n ")).toEqual({ ok: true, value: null });
    expect(cleanEmailText(null)).toEqual({ ok: true, value: null });
    expect(cleanEmailText("x".repeat(EMAIL_TEXT_MAX))).toMatchObject({ ok: true });
    expect(cleanEmailText("x".repeat(EMAIL_TEXT_MAX + 1))).toEqual({ ok: false, code: "long" });
    expect(cleanEmailText(5)).toEqual({ ok: false, code: "kind" });
  });

  it("a change writes only what differs; refused for a type with no letter or a text too long", () => {
    expect(applyChange({}, "confirmation", { email: " Parking in the yard " })).toEqual({
      ok: true,
      patch: { notifications: { off: [], on: [], sms: {}, at: {}, delay: {}, email: { confirmation: "Parking in the yard" } } },
      changed: ["email"],
    });
    const raw = { notifications: { email: { confirmation: "Parking in the yard" } } };
    expect(applyChange(raw, "confirmation", { email: "Parking in the yard  " })).toEqual({ ok: true, patch: {}, changed: [] });
    expect(applyChange(raw, "confirmation", { email: "" })).toMatchObject({ ok: true, patch: { notifications: { email: {} } }, changed: ["email"] });
    expect(applyChange(raw, "confirmation", { email: null })).toMatchObject({ ok: true, changed: ["email"] });
    expect(applyChange({}, "visit_new", { email: "Hi" })).toEqual({ ok: false, field: "email" });
    expect(applyChange({}, "confirmation", { email: "x".repeat(EMAIL_TEXT_MAX + 1) })).toEqual({ ok: false, field: "email.long" });
    expect(applyChange({}, "confirmation", { email: 3 as never })).toEqual({ ok: false, field: "email.kind" });
  });

  it("saved by «Email-уведомления» only, with its audit row", async () => {
    expect(await saveType(demo.business, await me(), "moved", { email: "Call us if the new time does not suit you." })).toEqual({ ok: true, changed: ["email"] });
    expect(emailText(readNotify(await stored()), "moved")).toBe("Call us if the new time does not suit you.");
    const [audit] = await query<{ before: unknown; after: unknown }>("select before, after from audit where entity = 'business' and action = 'settings'");
    expect(audit).toEqual({ before: { email_text: null }, after: { notification: "moved", email_text: "Call us if the new time does not suit you." } });
    // only «SMS-уведомления»: not the letters' text
    await query("update users set rights = array_remove(rights, 'notify.email') where id = $1", [owner]);
    expect(await saveType(demo.business, await me(), "moved", { email: null })).toEqual({ ok: false, field: "forbidden" });
  });

  it("goes in the letter sent, read when it is built", async () => {
    const r = await book(query, demo.business, bookingInput(), { now: NOW });
    if (!r.ok) throw new Error(r.code);
    // saved after the booking, before the letter went: the letter has it
    await saveType(demo.business, await me(), "confirmation", { email: "Parking in the yard <b>free</b>.\n\nMore: https://example.test/parking" });
    expect((await sendForVisit(query, r.visit.id, NOW, DEV)).sent).toBe(1);
    const letter = sentToConsole[sentToConsole.length - 1];
    expect(letter.html).toContain("Parking in the yard &lt;b&gt;free&lt;/b&gt;.");
    expect(letter.html).toContain('<a href="https://example.test/parking"');
    expect(letter.text).toContain("Parking in the yard <b>free</b>.\n\nMore: https://example.test/parking");
  });

  it("the page's previews carry the mark the page puts the typed text in, in every language", async () => {
    const sample = await loadSample(query, demo.business, ORIGIN, NOW);
    const p = previews("no_show", sample, { ...demo.business, settings: DEFAULT_SETTINGS }, ORIGIN);
    for (const l of ["ru", "et", "en"] as const) expect(p.email[l]?.html.split(extraBlock(EXTRA_MARK))).toHaveLength(2);
  });
});

const bookingInput = (o: { email?: string | null } = {}): BookingInput => ({
  serviceIds: [demo.services.clip],
  staffId: demo.staff.renat,
  startsAt: new Date(at(TUE, "12:00")).toISOString(),
  name: "Test Client",
  phone: "+372 5555 0702",
  email: o.email === undefined ? "client@example.test" : o.email,
  comment: "",
  locale: "ru",
  smsReminder: true,
  idempotencyKey: `notifications-book-${++n}-${Math.random()}`,
});

/* ---------------------------------------------------------------- a change */

describe("a change from the page", () => {
  it("writes only what differs, each in its one place", () => {
    const off = applyChange({}, "confirmation", { on: false });
    expect(off).toEqual({ ok: true, patch: { notifications: { off: ["confirmation"], on: [], sms: {}, at: {}, delay: {}, email: {} } }, changed: ["on"] });
    // back on: the key goes
    const back = applyChange({ notifications: { off: ["confirmation"] } }, "confirmation", { on: true });
    expect(back).toMatchObject({ ok: true, patch: { notifications: { off: [] } } });
    // the birthday and the invitation keep their switches of 20.11, the e-mail reminder too
    expect(applyChange({}, "birthday", { on: false })).toEqual({ ok: true, patch: { birthday_on: false }, changed: ["on"] });
    expect(applyChange({}, "reminder", { channels: { email: false } })).toEqual({ ok: true, patch: { email_reminder_on: false }, changed: ["channel.email"] });
    expect(applyChange({}, "reminder", { lead: { sms: 60, email: 720 } })).toEqual({ ok: true, patch: { reminder_min: 60 }, changed: ["lead.sms"] });
    expect(applyChange({}, "reminder", { mode: "push" })).toEqual({ ok: true, patch: { client_reminder: "push" }, changed: ["mode"] });
    expect(applyChange({}, "day_plan", { at: "21:00" })).toMatchObject({ ok: true, patch: { notifications: { at: { day_plan: "21:00" } } } });
    // the default hour or delay again: nothing of its own stored
    expect(applyChange({ notifications: { at: { day_plan: "21:00" } } }, "day_plan", { at: "20:00" })).toMatchObject({ ok: true, patch: { notifications: { at: {} } } });
    expect(applyChange({}, "no_show", { delay: 30 })).toMatchObject({ ok: true, patch: { notifications: { delay: { no_show: 30 } } } });
    // the review request is off until switched on: «on» holds it, never «off»
    expect(applyChange({}, "review_request", { on: true })).toMatchObject({ ok: true, patch: { notifications: { on: ["review_request"], off: [] } }, changed: ["on"] });
    expect(applyChange({ notifications: { on: ["review_request"] } }, "review_request", { on: false })).toMatchObject({ ok: true, patch: { notifications: { on: [] } }, changed: ["on"] });
    expect(applyChange({}, "review_request", { on: false })).toEqual({ ok: true, patch: {}, changed: [] });
    expect(applyChange({}, "review_request", { delay: 360 })).toMatchObject({ ok: true, patch: { notifications: { delay: { review_request: 360 } } }, changed: ["delay"] });
    expect(applyChange({ notifications: { delay: { review_request: 360 } } }, "review_request", { delay: 180 })).toMatchObject({ ok: true, patch: { notifications: { delay: {} } } });
    // nothing changes: nothing written
    expect(applyChange({}, "reminder", { on: true, lead: { sms: 120 }, mode: "both", sms: DEFAULT_SMS.reminder })).toEqual({ ok: true, patch: {}, changed: [] });
  });

  it("refuses what is not of its kind, by the field's name", () => {
    expect(applyChange({}, "reminder", { lead: { sms: 5 } })).toEqual({ ok: false, field: "lead.sms" });
    expect(applyChange({}, "reminder", { lead: { email: 3000 } })).toEqual({ ok: false, field: "lead.email" });
    expect(applyChange({}, "confirmation", { lead: { sms: 60 } })).toEqual({ ok: false, field: "lead" });
    expect(applyChange({}, "confirmation", { channels: { sms: true } })).toEqual({ ok: false, field: "channel.sms" });
    expect(applyChange({}, "visit_new", { channels: { sms: true } })).toEqual({ ok: false, field: "channel.sms" });
    expect(applyChange({}, "birthday", { at: "25:00" })).toEqual({ ok: false, field: "at" });
    expect(applyChange({}, "birthday", { at: "03:00" })).toEqual({ ok: false, field: "at" });
    expect(applyChange({}, "reminder", { at: "10:00" })).toEqual({ ok: false, field: "at" });
    expect(applyChange({}, "no_show", { delay: 0 })).toEqual({ ok: false, field: "delay" });
    expect(applyChange({}, "reminder", { mode: "email" as never })).toEqual({ ok: false, field: "mode" });
    expect(applyChange({}, "confirmation", { sms: "hi" })).toEqual({ ok: false, field: "sms" });
    expect(applyChange({}, "reminder", { sms: "hi {who}" })).toEqual({ ok: false, field: "sms.unknown.who" });
    expect(applyChange({}, "reminder", { on: "no" as never })).toEqual({ ok: false, field: "on" });
  });

  it("anything else stored is dropped when read", () => {
    expect(cleanStored({ off: ["confirmation", "birthday", "nope", "reminder.email", "reminder.sms", 3], sms: { reminder: "", birthday: "Hi {date}", no_show: "Hi {client}" }, at: { birthday: "9:00", day_plan: "21:30" }, delay: { no_show: 0.5 }, email: { confirmation: " Parking ", visit_new: "x", reminder: 3, moved: "   " } })).toEqual({
      off: ["confirmation", "reminder.sms"],
      on: [],
      sms: { no_show: "Hi {client}" },
      at: { day_plan: "21:30" },
      delay: {},
      email: { confirmation: "Parking" },
    });
  });

  it("«on» keeps only the types that are off until switched on; «off» never holds them", () => {
    expect(cleanStored({ on: ["review_request", "confirmation", 3, "review_request"], off: ["review_request", "own_review"] })).toMatchObject({ on: ["review_request"], off: ["own_review"] });
  });

  it("is saved with one audit row; a save that changes nothing writes nothing", async () => {
    expect(await saveType(demo.business, await me(), "own_barber", { on: false })).toEqual({ ok: true, changed: ["on"] });
    expect(await saveType(demo.business, await me(), "own_barber", { on: false })).toEqual({ ok: true, changed: [] });
    const audit = await query<{ actor: string; entity: string; action: string; before: unknown; after: unknown }>("select actor, entity, action, before, after from audit where entity = 'business' and action = 'settings'");
    expect(audit).toEqual([{ actor: owner, entity: "business", action: "settings", before: { on: true }, after: { notification: "own_barber", on: false } }]);
    expect(cleanStored((await stored()).notifications).off).toEqual(["own_barber"]);
    // the other settings stay where they were
    expect(readSettings(await stored())).toEqual(DEFAULT_SETTINGS);
    expect(await saveType(demo.business, await me(), "nope", { on: false })).toEqual({ ok: false, field: "type" });
  });
});

/* ---------------------------------------------------------------- rights */

describe("who may", () => {
  it("the owner everything; the front desk nothing until given; each channel by its own right", async () => {
    expect(notifyMay(await me())).toEqual({ open: true, sms: true, email: true, push: true, system: true });
    expect(notifyMay(await me(desk))).toMatchObject({ open: false });
    expect(await saveType(demo.business, await me(desk), "confirmation", { on: false })).toEqual({ ok: false, field: "forbidden" });

    // only «SMS-уведомления»: the SMS side, never the letters
    await query("update users set rights = array_remove(rights, 'notify.email') where id = $1", [owner]);
    const sms = await me();
    expect(notifyMay(sms)).toMatchObject({ open: true, sms: true, email: false, push: true });
    expect(await saveType(demo.business, sms, "confirmation", { on: false })).toEqual({ ok: false, field: "forbidden" });
    expect(await saveType(demo.business, sms, "reminder", { on: false })).toEqual({ ok: false, field: "forbidden" });
    expect(await saveType(demo.business, sms, "reminder", { lead: { sms: 60 } })).toMatchObject({ ok: true });
    expect(await saveType(demo.business, sms, "visit_new", { on: false })).toMatchObject({ ok: true });
    expect(typeRows(readNotify(await stored()), notifyMay(sms)).find((r) => r.key === "confirmation")?.may).toBe(false);

    // «SMS, push or both» is «Доступ к системным настройкам», as on «Запросы» before
    await query("update users set rights = array_remove(rights, 'settings.system') where id = $1", [owner]);
    expect(await saveType(demo.business, await me(), "reminder", { mode: "sms" })).toEqual({ ok: false, field: "forbidden" });
  });
});

/* ---------------------------------------------------------------- the outbox */

describe("the outbox follows the page", () => {
  it("a new SMS lead moves the reminders not sent yet; the visits already past keep theirs", async () => {
    const id = await visit();
    await planReminders(query, NOW);
    expect(await saveType(demo.business, await me(), "reminder", { lead: { sms: 60 } }, NOW)).toEqual({ ok: true, changed: ["lead.sms"] });
    expect((await stored()).reminder_min).toBe(60);
    expect((await query<{ reminder_min: number }>("select reminder_min from appointments where id = $1", [id]))[0].reminder_min).toBe(60);
    expect(await planReminders(query, NOW)).toEqual({ added: 1, cancelled: 1 });
    const planned = (await rows("reminder")).filter((r) => r.status === "queued");
    expect(planned.map((r) => new Date(r.send_at).getTime())).toEqual([at(TUE, "11:00")]);
  });

  it("a new lead is for the visits that had the salon's old one: a client's own pick and «no reminder» stay", async () => {
    const salon = await visit({ time: "10:00" });
    const own = await visit({ time: "12:00" });
    const none = await visit({ time: "14:00" });
    // as the booking page leaves them (round 19): the day before, and no reminder at all
    await query("update appointments set reminder_min = 1440 where id = $1", [own]);
    await query("update appointments set reminder_min = null where id = $1", [none]);
    expect(await saveType(demo.business, await me(), "reminder", { lead: { sms: 180 } }, NOW)).toEqual({ ok: true, changed: ["lead.sms"] });
    const leads = await query<{ id: string; reminder_min: number | null }>("select id, reminder_min from appointments where id = any($1::uuid[])", [[salon, own, none]]);
    expect(Object.fromEntries(leads.map((r) => [r.id, r.reminder_min]))).toEqual({ [salon]: 180, [own]: 1440, [none]: null });
  });

  it("a new lead spares the visits already reminded and those whose new reminder time has passed", async () => {
    const gone = await visit({ time: "10:00" }); // its 2-hour reminder went at 08:00
    const late = await visit({ time: "11:30" }); // 3 hours before is 08:30, already past
    const ahead = await visit({ time: "15:00" });
    expect(await saveType(demo.business, await me(), "reminder", { lead: { sms: 180 } }, at(TUE, "09:00"))).toEqual({ ok: true, changed: ["lead.sms"] });
    const leads = await query<{ id: string; reminder_min: number | null }>("select id, reminder_min from appointments where id = any($1::uuid[])", [[gone, late, ahead]]);
    expect(Object.fromEntries(leads.map((r) => [r.id, r.reminder_min]))).toEqual({ [gone]: 120, [late]: 120, [ahead]: 180 });
  });

  it("the SMS reminder off: the queued ones are cancelled at the next run, none planned", async () => {
    await visit();
    await planReminders(query, NOW);
    await saveType(demo.business, await me(), "reminder", { channels: { sms: false } });
    expect(await planReminders(query, NOW)).toEqual({ added: 0, cancelled: 1 });
    await runOutbox(query, at(TUE, "10:00"), DEV);
    expect(sentSms).toHaveLength(0);
  });

  it("a type off: what was queued before is skipped at send time", async () => {
    const r = await book(query, demo.business, bookingInput(), { now: NOW });
    if (!r.ok) throw new Error(r.code);
    await saveType(demo.business, await me(), "confirmation", { on: false });
    await sendForVisit(query, r.visit.id, NOW, DEV);
    expect(sentToConsole).toHaveLength(0);
    expect(await rows("confirmation")).toMatchObject([{ status: "skipped", last_error: "switched off" }]);
  });

  it("the birthday at the salon's hour", async () => {
    await query("insert into clients (business_id, name, phone_e164, email, locale, birth_day, birth_month) values ($1, 'Fake Birthday', '+37255550703', 'bday@example.test', 'ru', 20, 11)", [demo.business.id]);
    await saveType(demo.business, await me(), "birthday", { at: "12:00" });
    expect(await planBirthdays(query, at("2026-11-20", "10:00"))).toBe(0);
    expect(await planBirthdays(query, at("2026-11-20", "12:00"))).toBe(2);
    // and only by the channels that are on
    await query("delete from notifications");
    await saveType(demo.business, await me(), "birthday", { channels: { sms: false } });
    expect(await planBirthdays(query, at("2026-11-21", "12:00"))).toBe(0);
    await query("update clients set birth_day = 21 where name = 'Fake Birthday'");
    expect(await planBirthdays(query, at("2026-11-21", "12:00"))).toBe(1);
    expect((await rows("birthday")).map((r) => r.channel)).toEqual(["email"]);
  });

  it("the invitation after its delay, by its channels", async () => {
    const r = await book(query, demo.business, bookingInput(), { now: NOW });
    if (!r.ok) throw new Error(r.code);
    await sendForVisit(query, r.visit.id, NOW, DEV);
    await saveType(demo.business, await me(), "no_show", { delay: 30, channels: { sms: false } });
    await query("update appointments set status = 'no_show' where id = $1", [r.visit.id]);
    const later = at(TUE, "12:30");
    expect(await planNoShow(query, demo.business, r.visit.id, "no_show", later)).toBe(1);
    expect((await rows("no_show")).map((x) => [x.channel, new Date(x.send_at).getTime()])).toEqual([["email", later + 30 * 60_000]]);
  });

  it("the evening plan at its hour, and not at all when off", async () => {
    const keys = { pub: process.env.VAPID_PUBLIC_KEY, priv: process.env.VAPID_PRIVATE_KEY };
    try {
      process.env.VAPID_PUBLIC_KEY = "test-public-key";
      process.env.VAPID_PRIVATE_KEY = "test-private-key";
      const [u] = await query<{ id: string }>("insert into users (business_id, email, role, staff_id, locale) values ($1, 'val@example.test', 'staff', $2, 'ru') returning id", [demo.business.id, demo.staff.valentin]);
      await saveSubscription(query, u.id, { endpoint: "https://push.example.test/val", p256dh: "p256", auth: "auth", label: "test" });
      await saveType(demo.business, await me(), "day_plan", { at: "21:00" });
      expect(await planEveningPush(query, at("2026-11-30", "20:05"))).toBe(0);
      expect(await planEveningPush(query, at("2026-11-30", "21:05"))).toBe(1);
      await saveType(demo.business, await me(), "day_plan", { on: false });
      expect(await planEveningPush(query, at("2026-12-01", "21:05"))).toBe(0);
    } finally {
      process.env.VAPID_PUBLIC_KEY = keys.pub;
      process.env.VAPID_PRIVATE_KEY = keys.priv;
      if (keys.pub === undefined) delete process.env.VAPID_PUBLIC_KEY;
      if (keys.priv === undefined) delete process.env.VAPID_PRIVATE_KEY;
    }
  });

  it("the salon's plan (own_plan) goes at its own hour on «Уведомления», the barbers' (day_plan) at theirs; the bell too", async () => {
    const keys = { pub: process.env.VAPID_PUBLIC_KEY, priv: process.env.VAPID_PRIVATE_KEY };
    try {
      process.env.VAPID_PUBLIC_KEY = "test-public-key";
      process.env.VAPID_PRIVATE_KEY = "test-private-key";
      // Renat wants the salon's plan on his phone; Valentin has his own day
      await setNotify(query, demo.business.id, owner, "own_plan", true);
      await saveSubscription(query, owner, { endpoint: "https://push.example.test/owner", p256dh: "p256", auth: "auth", label: "test" });
      const [u] = await query<{ id: string }>("insert into users (business_id, email, role, staff_id, locale) values ($1, 'val@example.test', 'staff', $2, 'ru') returning id", [demo.business.id, demo.staff.valentin]);
      await saveSubscription(query, u.id, { endpoint: "https://push.example.test/val", p256dh: "p256", auth: "auth", label: "test" });
      const queued = async () =>
        (await query<{ kind: string; user_id: string; date: string }>("select kind, user_id, payload->>'date' as date from notifications where kind in ('day_plan', 'own_plan') order by kind")).map((r) => [r.kind, r.user_id === owner ? "owner" : "valentin", r.date]);
      const bell = async () => (await query<{ kind: string }>("select kind from bell where user_id = $1 and kind = 'own_plan'", [owner])).length;

      await saveType(demo.business, await me(), "own_plan", { at: "21:30" });
      // 20:05: the barbers' plan at its 20:00, the salon's not yet
      expect(await planEveningPush(query, at("2026-11-30", "20:05"))).toBe(1);
      expect(await planEveningBell(query, at("2026-11-30", "20:05"))).toBeGreaterThanOrEqual(1);
      expect(await queued()).toEqual([["day_plan", "valentin", "2026-12-01"]]);
      expect(await bell()).toBe(0);
      // a minute before its hour: still nothing
      expect(await planEveningPush(query, at("2026-11-30", "21:29"))).toBe(0);
      // at 21:30: once, for tomorrow, in the push and in the bell
      expect(await planEveningPush(query, at("2026-11-30", "21:30"))).toBe(1);
      await planEveningBell(query, at("2026-11-30", "21:30"));
      expect(await queued()).toEqual([
        ["day_plan", "valentin", "2026-12-01"],
        ["own_plan", "owner", "2026-12-01"],
      ]);
      expect(await bell()).toBe(1);
      // the next runs that evening add nothing
      expect(await planEveningPush(query, at("2026-11-30", "22:15"))).toBe(0);
      await planEveningBell(query, at("2026-11-30", "22:15"));
      expect(await bell()).toBe(1);

      // moved earlier, to 19:00: the next evening it goes at 19:00, before the barbers'
      await saveType(demo.business, await me(), "own_plan", { at: "19:00" });
      expect(await planEveningPush(query, at("2026-12-01", "18:55"))).toBe(0);
      expect(await planEveningPush(query, at("2026-12-01", "19:00"))).toBe(1);
      expect((await queued()).filter((r) => r[2] === "2026-12-02")).toEqual([["own_plan", "owner", "2026-12-02"]]);

      // switched off on «Уведомления»: nothing the evening after, whatever the hour
      await saveType(demo.business, await me(), "own_plan", { on: false });
      expect(await planEveningPush(query, at("2026-12-02", "23:00"))).toBe(1);
      expect((await queued()).filter((r) => r[2] === "2026-12-03")).toEqual([["day_plan", "valentin", "2026-12-03"]]);
    } finally {
      process.env.VAPID_PUBLIC_KEY = keys.pub;
      process.env.VAPID_PRIVATE_KEY = keys.priv;
      if (keys.pub === undefined) delete process.env.VAPID_PUBLIC_KEY;
      if (keys.priv === undefined) delete process.env.VAPID_PRIVATE_KEY;
    }
  });
});

/* ---------------------------------------------------------------- the pages' data */

describe("what the pages show", () => {
  it("eighteen types in three groups, each with its channels and timing", () => {
    const list = typeRows(readNotify({}), { open: true, sms: true, email: true, push: true, system: true });
    expect(list.map((r) => r.key)).toEqual([...TYPE_KEYS]);
    expect(list).toHaveLength(18);
    expect(list.filter((r) => r.audience === "client")).toHaveLength(7);
    expect(list.filter((r) => r.audience === "salon")).toHaveLength(6);
    expect(list.filter((r) => r.audience === "staff")).toHaveLength(5);
    expect(list.find((r) => r.key === "own_barber")?.loginsOff).toBe(true);
    expect(list.find((r) => r.key === "visit_new")?.loginsOff).toBe(false);
    // «SMS only»: the reminder's push shows off
    const sms = typeRows(readNotify({ client_reminder: "sms" }), { open: true, sms: true, email: true, push: true, system: true });
    expect(sms[0].channels.find((c) => c.ch === "push")?.on).toBe(false);
  });

  it("a type's page: its options, its text, and previews made from a made-up visit", async () => {
    const may = notifyMay(await me());
    const d = typeDetail(readNotify({}), may, "reminder");
    // two leads, the SMS's and the letter's, each with what its card offers
    expect(d.lead).toMatchObject({ sms: 120, email: 720 });
    expect(d.lead?.options).toContain(120);
    expect(d.lead?.emailOptions).toContain(720);
    expect(typeDetail(readNotify({ reminder_email_min: 600 }), may, "reminder").lead?.emailOptions).toContain(600);
    expect(d.sms).toMatchObject({ template: null, standard: DEFAULT_SMS.reminder });
    expect(typeDetail(readNotify({}), may, "birthday").at).toMatchObject({ value: "10:00" });
    expect(typeDetail(readNotify({ notifications: { delay: { no_show: 45 } } }), may, "no_show").delay?.options).toContain(45);

    const sample = await loadSample(query, demo.business, ORIGIN, NOW);
    expect(sample.values).toMatchObject({ client: "Demo client", time: "14:30", date: "17.11" });
    expect(sample.visitLink).toMatch(/\/v\/[A-Za-z0-9]{16}$/);
    const words = smsWords("reminder", sample.values, null)!;
    expect(smsSegments(words).segments).toBe(1);

    const b = { ...demo.business, settings: DEFAULT_SETTINGS };
    const p = previews("reminder", sample, b, ORIGIN);
    expect(Object.keys(p.email)).toEqual(["ru", "et", "en"]);
    expect(p.email.ru?.html).toContain("<html");
    // the preview greets the made-up client and says how soon, from the salon's lead for the letter
    expect(p.email.ru?.html).toContain("Здравствуйте, Demo client!");
    expect(p.email.ru?.html).toContain("через 12 часов</h1>");
    expect(p.email.en?.html).toContain("Hello, Demo client!");
    expect(p.email.et?.html).toContain("12 tunni pärast</h1>");
    expect(p.push.en?.body).toMatch(/^Reminder: your visit on 17\.11 at 14:30/);
    expect(previews("visit_new", sample, b, ORIGIN).push.ru).toMatchObject({ title: "Новая запись" });
    expect(previews("own_request", sample, b, ORIGIN).push.ru?.title).toBeTruthy();
    // the review request: the letter's button and the SMS go to the salon's page at its review card
    expect(sample.reviewLink).toBe(`${ORIGIN}/en/about#ab-reviews`);
    const review = previews("review_request", sample, b, ORIGIN);
    expect(review.email.ru?.html).toContain(`${ORIGIN}/ru/about#ab-reviews`);
    expect(review.email.en?.html).not.toContain("Demo client");
    expect(review.push.et?.url).toBe("/et/about#ab-reviews");
    expect(previews("own_review", sample, b, ORIGIN).push.ru?.title).toBe("Новый отзыв");
    expect(typeDetail(readNotify({}), may, "review_request").delay).toMatchObject({ value: 180 });
    expect(typeDetail(readNotify({}), may, "review_request").delay?.options).toEqual([60, 120, 180, 360, 720, 1440]);
    expect(previews("day_plan", sample, b, ORIGIN).push.ru?.body).toMatch(/^6 записей/);
    // the client's notifications about a visit the salon wrote in, moved or cancelled
    expect(previews("confirmation", sample, b, ORIGIN).push.ru?.body).toMatch(/^Вы записаны: вт 17\.11, 14:30, .+\. Записал барбер\.$/);
    expect(previews("moved", sample, b, ORIGIN).push.ru?.body).toMatch(/^Запись перенесена: .+ → вт 17\.11, 14:30/);
    expect(previews("cancelled", sample, b, ORIGIN).push.ru?.body).toMatch(/^Запись отменена: вт 17\.11, 14:30/);
  });

  it("how each channel goes from here: by the env, never a key", () => {
    expect(transports({ NODE_ENV: "production" }).list).toEqual([
      { ch: "sms", state: "off", from: "" },
      { ch: "whatsapp", state: "off", from: "", kinds: [] },
      { ch: "email", state: "off", from: "" },
      { ch: "push", state: "off", from: "" },
    ]);
    const live = transports({ NODE_ENV: "production", MESSAGGIO_LOGIN: "test-login", MESSAGGIO_SENDER: "REMPIRE", RESEND_API_KEY: "test-key", EMAIL_FROM: "hello@example.test", VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b", ALLOW_INDEXING: "yes" });
    expect(live).toEqual({
      list: [
        { ch: "sms", state: "live", from: "REMPIRE" },
        { ch: "whatsapp", state: "off", from: "", kinds: [] },
        { ch: "email", state: "live", from: "hello@example.test" },
        { ch: "push", state: "live", from: "" },
      ],
      testRun: false,
    });
    expect(JSON.stringify(live)).not.toContain("test-login");
    expect(JSON.stringify(live)).not.toContain("test-key");
    expect(transports({ NODE_ENV: "development" }).list.map((t) => t.state)).toEqual(["console", "off", "console", "off"]);
  });

  it("WhatsApp (round 21, through Meta): «Работает» only with the four WHATSAPP_* and a template; which messages; never a value", () => {
    const CORE = { WHATSAPP_TOKEN: "test-token", WHATSAPP_PHONE_NUMBER_ID: "100000000000001", WHATSAPP_APP_SECRET: "test-secret", WHATSAPP_VERIFY_TOKEN: "test-verify" };
    const wa = (env: Record<string, string>) => transports({ NODE_ENV: "production", MESSAGGIO_LOGIN: "test-login", MESSAGGIO_SENDER: "REMPIRE", ...env }).list.find((t) => t.ch === "whatsapp");
    expect(wa({})).toEqual({ ch: "whatsapp", state: "off", from: "", kinds: [] });
    // the four with no template send nothing by WhatsApp; a template without all four neither
    expect(wa(CORE)?.state).toBe("off");
    expect(wa({ ...CORE, WHATSAPP_VERIFY_TOKEN: "", WHATSAPP_TEMPLATE_CODE: "tpl-code" })?.state).toBe("off");
    // the old Messaggio cascade's names do nothing
    expect(wa({ MESSAGGIO_WA_FROM: "wa-sender-test", MESSAGGIO_WA_TEMPLATE_REMINDER: "tpl-reminder" })?.state).toBe("off");
    expect(wa({ ...CORE, WHATSAPP_TEMPLATE_REMINDER: "tpl-reminder" })).toEqual({ ch: "whatsapp", state: "live", from: "", kinds: ["reminder"] });
    const both = wa({ ...CORE, WHATSAPP_TEMPLATE_CODE: "tpl-code", WHATSAPP_TEMPLATE_REMINDER: "tpl-reminder" });
    expect(both?.kinds).toEqual(["code", "reminder"]);
    expect(JSON.stringify(both)).not.toMatch(/test-token|test-secret|test-verify|100000000000001|tpl-/);
    // SMS to the console: WhatsApp printed too
    expect(transports({ NODE_ENV: "production", SMS_TRANSPORT: "console", ...CORE, WHATSAPP_TEMPLATE_CODE: "tpl-code" }).list[1]).toEqual({ ch: "whatsapp", state: "console", from: "", kinds: ["code"] });
    // push: how many of the team's phones take it, when the page counted them
    expect(transports({ NODE_ENV: "production" }, 3).list.find((t) => t.ch === "push")).toEqual({ ch: "push", state: "off", from: "", phones: 3 });
  });

  it("push counts the team's live phones only: not a retired one, not a switched-off login's", async () => {
    const was = await pushPhones(query, demo.business.id);
    await saveSubscription(query, owner, { endpoint: "https://push.example.test/count-owner", p256dh: "p256", auth: "auth", label: "test" });
    await saveSubscription(query, desk, { endpoint: "https://push.example.test/count-desk", p256dh: "p256", auth: "auth", label: "test" });
    expect(await pushPhones(query, demo.business.id)).toBe(was + 2);
    await query("update push_subscriptions set retired_at = now(), retired_reason = 'user' where endpoint = $1", ["https://push.example.test/count-desk"]);
    expect(await pushPhones(query, demo.business.id)).toBe(was + 1);
    await query("update users set active = false where id = $1", [owner]);
    try {
      expect(await pushPhones(query, demo.business.id)).toBe(was);
    } finally {
      await query("update users set active = true where id = $1", [owner]);
    }
  });

  it("«Запись создана» off: the e-mails that need its address say they do not go (round 21)", () => {
    const all = { open: true, sms: true, email: true, push: true, system: true };
    const on = readNotify({});
    const off = readNotify({ notifications: { off: ["confirmation"] } });
    const held = (ns: typeof on) => TYPES.flatMap((t) => t.channels.filter((ch) => heldByConfirmation(ns, t.key, ch)).map((ch) => `${t.key}.${ch}`));
    expect(held(on)).toEqual([]);
    // the review request falls back to the card's address: it still goes
    expect(held(off)).toEqual(["reminder.email", "moved.email", "cancelled.email", "no_show.email"]);
    // the confirmation's own e-mail switched off is the same
    expect(held(readNotify({ notifications: { off: ["confirmation.email"] } }))).toHaveLength(4);
    // an e-mail switched off by itself is off, not held
    expect(heldByConfirmation(readNotify({ notifications: { off: ["confirmation", "moved.email"] } }), "moved", "email")).toBe(false);
    // the e-mail reminder is off unless switched on (email_reminder_on): on, it is held too
    expect(heldByConfirmation(readNotify({ email_reminder_on: false, notifications: { off: ["confirmation"] } }), "reminder", "email")).toBe(false);

    const rows = typeRows(off, all);
    expect(rows.every((r) => r.confirmationSends === false)).toBe(true);
    expect(typeRows(on, all).every((r) => r.confirmationSends)).toBe(true);
    const row = (k: string) => rows.find((r) => r.key === k)!;
    expect(row("moved").channels).toMatchObject([
      { ch: "email", needsConfirmation: true },
      { ch: "push", needsConfirmation: false, on: false },
    ]);
    expect(row("review_request").channels.every((c) => !c.needsConfirmation)).toBe(true);
    expect(typeDetail(off, all, "cancelled").confirmationSends).toBe(false);

    // the list's line: nothing else goes, or the rest and the e-mail that does not
    const N = copyRu.notif;
    expect(lineOf(N, "moved", row("moved").channels, false)).toEqual({ text: "не уходит: выключено подтверждение", held: true });
    // the cancel's notification goes all the same
    expect(lineOf(N, "cancelled", row("cancelled").channels, false).text).toBe("сразу · e-mail не уходит без подтверждения");
    expect(lineOf(N, "no_show", row("no_show").channels, false)).toEqual({ text: "через 2 минуты после отметки «Не пришёл» · e-mail не уходит без подтверждения", held: true });
    const reminder = lineOf(N, "reminder", row("reminder").channels, false);
    expect(reminder.held).toBe(true);
    expect(reminder.text).toMatch(/^SMS за 2 часа.* · e-mail не уходит без подтверждения$/);
    expect(reminder.text).not.toMatch(/^.*e-mail за/);
    // the confirmation sending (or tapped back on): the line as always
    expect(lineOf(N, "moved", row("moved").channels, true).held).toBe(false);
    expect(lineOf(N, "review_request", row("review_request").channels, false).held).toBe(false);
  });

  it("a push to the team alone is one card: who, when, how and in what language, in each language (round 23)", () => {
    const ns = readNotify({});
    const alone = TYPES.filter((t) => pushOnly(t.channels));
    expect(alone.map((t) => t.key)).toEqual(["own_online", "own_client", "own_barber", "own_request", "own_review", "own_plan", "visit_new", "visit_moved", "visit_cancelled", "day_plan", "request_answer"]);
    expect(TYPES.some((t) => t.audience === "client" && pushOnly(t.channels))).toBe(false);
    for (const copy of [copyRu, copyEt, copyEn]) {
      const N = copy.notif;
      for (const t of alone) {
        const when = timing(ns, t.key, "push");
        const f = pushFacts(N, t.key, t.audience, when);
        // every fact in words: none missing for a type, none blank
        expect(Object.values(f).every((v) => (v ?? "").trim().length > 2), `${copy.lang} ${t.key}: ${JSON.stringify(f)}`).toBe(true);
        // a push that goes at once says on what; the evening plans say their hour
        if (when.kind === "now") expect(f.when).toBe(N.one.now[t.key]);
        else expect(f.when.toLowerCase()).toBe(N.sub.at(atOf(ns, t.key as "own_plan" | "day_plan")).toLowerCase());
      }
    }
    const N = copyRu.notif;
    expect(pushFacts(N, "own_client", "salon", timing(ns, "own_client", "push"))).toEqual({
      who: "Администраторы салона",
      when: "Сразу, как клиент сам перенёс или отменил запись",
      how: "Push в приложение для сотрудников",
      lang: "Язык каждого сотрудника",
    });
    expect(pushFacts(N, "visit_new", "staff", timing(ns, "visit_new", "push")).who).toBe("Барбер, к которому записались");
    expect(pushFacts(N, "own_plan", "salon", timing(readNotify({ notifications: { at: { own_plan: "21:00" } } }), "own_plan", "push")).when).toBe("В 21:00");
  });
});
