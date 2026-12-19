/**
 * «Отправить напоминание сейчас» (src/lib/remind-now.ts): the test run's
 * button sends a visit's reminder at once, by the planners' own rules, and
 * the cron never sends a second one for the same visit time.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { adminCancelVisit, adminCreateVisit, type AdminVisitInput } from "@/lib/admin/visits";
import { closeDb, query } from "@/lib/db";
import { runOutbox } from "@/lib/outbox";
import { remindNow } from "@/lib/remind-now";
import { sentSms } from "@/lib/sms";
import { zonedToUtc } from "@/lib/tz";
import { freshDemo, type Demo } from "./helpers";

const TZ = "Europe/Tallinn";
const at = (date: string, time: string) => zonedToUtc(date, time, TZ);
const NOW = at("2026-11-16", "10:00");
const TUE = "2026-11-17";
// five days ahead, a Saturday: far outside the planners' 48 hours
const SAT = "2026-11-21";
// the test run: staging, where ALLOW_INDEXING is not set
const STAGING = { NODE_ENV: "test", VITEST: "true" };
const LIVE = { ...STAGING, ALLOW_INDEXING: "yes" };

let demo: Demo;
beforeEach(async () => {
  demo = await freshDemo();
  sentSms.length = 0;
});
afterAll(closeDb);

let n = 0;
const book = async (day: string, o: Partial<AdminVisitInput> & { time?: string } = {}) => {
  const r = await adminCreateVisit(
    demo.business,
    {
      staffId: demo.staff.renat,
      start: at(day, o.time ?? "12:00"),
      serviceIds: [demo.services.clip],
      clientId: null,
      name: "Test Client",
      phone: o.phone === undefined ? "+372 5555 0302" : o.phone,
      smsReminder: o.smsReminder ?? true,
      idempotencyKey: `remind-now-${++n}-${Math.random()}`,
    },
    "test",
  );
  if (!r.ok) throw new Error(`booking failed: ${JSON.stringify(r)}`);
  return r.id;
};

const reminders = (id: string) =>
  query<{ kind: string; channel: string; status: string; send_at: Date; due: string }>(
    `select kind, channel, status, send_at, payload->>'dueAt' as due from notifications
      where appointment_id = $1 and kind in ('reminder', 'reminder_email', 'client_reminder') order by created_at`,
    [id],
  );

describe("remind now (test run only)", () => {
  it("sends a reminder the cron would not plan yet, and the cron never sends a second one", async () => {
    const id = await book(SAT);
    expect((await runOutbox(query, NOW, STAGING)).planned).toBe(0);

    const r = await remindNow(query, demo.business.id, id, NOW, STAGING);
    expect(r).toEqual({ ok: true, went: ["sms"], logged: [], failed: [] });
    expect(sentSms).toHaveLength(1);
    expect(sentSms[0].to).toBe("+37255550302");
    expect(sentSms[0].text).toContain("21.11 at 12:00");

    const [row] = await reminders(id);
    expect(row).toMatchObject({ kind: "reminder", status: "sent" });
    // it keeps the moment it was planned for, so the cron finds it there
    const start = at(SAT, "12:00");
    expect(Date.parse(row.due)).toBeLessThan(start);
    expect(new Date(row.send_at).getTime()).toBe(NOW);

    // the day before, when the cron would plan it: nothing new, nothing sent
    const dayBefore = await runOutbox(query, at("2026-11-20", "12:00"), STAGING);
    expect(dayBefore).toMatchObject({ planned: 0, sent: 0 });
    expect(await reminders(id)).toHaveLength(1);
    expect(sentSms).toHaveLength(1);
  });

  it("moves an already planned reminder to now instead of adding one", async () => {
    const id = await book(TUE);
    expect((await runOutbox(query, NOW, STAGING)).planned).toBe(1);
    const r = await remindNow(query, demo.business.id, id, NOW, STAGING);
    expect(r).toEqual({ ok: true, went: ["sms"], logged: [], failed: [] });
    const rows = await reminders(id);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("sent");
    expect((await runOutbox(query, at(TUE, "11:00"), STAGING)).sent).toBe(0);
    expect(sentSms).toHaveLength(1);
  });

  it("on the deployed test site, an SMS to a number outside SMS_TEST_TO is only logged, and it says so", async () => {
    const deployedStaging = { NODE_ENV: "production", VERCEL_ENV: "preview", MESSAGGIO_LOGIN: "test-login", MESSAGGIO_SENDER: "TEST", SMS_TEST_TO: "+372 5555 0999" };
    const id = await book(SAT);
    expect(await remindNow(query, demo.business.id, id, NOW, deployedStaging)).toEqual({ ok: true, went: [], logged: ["sms"], failed: [] });
  });

  it("a second press says it has gone already", async () => {
    const id = await book(SAT);
    await remindNow(query, demo.business.id, id, NOW, STAGING);
    expect(await remindNow(query, demo.business.id, id, NOW + 60_000, STAGING)).toEqual({ ok: false, code: "sent" });
    expect(sentSms).toHaveLength(1);
  });

  it("refuses on the live site", async () => {
    const id = await book(SAT);
    expect(await remindNow(query, demo.business.id, id, NOW, LIVE)).toEqual({ ok: false, code: "off" });
    expect(await reminders(id)).toHaveLength(0);
  });

  it("explains why nothing went: no reminder, cancelled, nowhere to send, another business", async () => {
    const none = await book(SAT, { smsReminder: false });
    expect(await remindNow(query, demo.business.id, none, NOW, STAGING)).toEqual({ ok: false, code: "none" });

    const cancelled = await book(SAT, { time: "14:00" });
    const c = await adminCancelVisit(demo.business, cancelled, "test");
    expect(c).toBeTruthy();
    expect(await remindNow(query, demo.business.id, cancelled, NOW, STAGING)).toEqual({ ok: false, code: "past" });

    const later = await book(SAT, { time: "16:00" });
    expect(await remindNow(query, demo.business.id, later, at(SAT, "16:30"), STAGING)).toEqual({ ok: false, code: "past" });

    expect(await remindNow(query, "00000000-0000-4000-8000-000000000000", later, NOW, STAGING)).toEqual({ ok: false, code: "gone" });
    expect(sentSms).toHaveLength(0);
  });
});
