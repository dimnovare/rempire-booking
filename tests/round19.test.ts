/**
 * Round 19 of the booking form (Dim, 12.12.2026), what the server holds of it:
 *   - the reminder is a short list of leads: which ones a salon offers, what
 *     a booking takes and what the visit keeps (appointments.reminder_min);
 *   - a barber's own page lists the reviews about him alone;
 *   - the barbers carry their name and surname (migration 049, the demo seed).
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as bookRoute } from "@/app/api/bookings/route";
import { GET as reviewsRoute } from "@/app/api/salon/reviews/route";
import { getBusiness, loadAvailability } from "@/lib/availability";
import { book, reminderLeadOf, validateBooking, type BookingInput } from "@/lib/booking";
import { loadCatalog } from "@/lib/catalog";
import { moveByClient } from "@/lib/client-move";
import { closeDb, query } from "@/lib/db";
import { COPY, LOCALES } from "@/lib/i18n";
import { isReminderLead, REMINDER_LEADS, reminderLeads } from "@/lib/reminder-leads";
import { salonReviews } from "@/lib/reviews";
import { zonedToUtc } from "@/lib/tz";
import { migrate, migrationFiles, newPglite } from "../tools/migrate.mjs";
import { DEMO } from "../tools/seed-demo.mjs";
import { freshDemo, type Demo } from "./helpers";

// the routes are called outside a request: the confirmation letter after the response has nothing to send here
vi.mock("next/server", () => ({ connection: async () => {}, after: () => {} }));

const TZ = "Europe/Tallinn";
const at = (date: string, time: string) => zonedToUtc(date, time, TZ);
const iso = (date: string, time: string) => new Date(at(date, time)).toISOString();
// Monday 16.11.2026, 10:00 in Tallinn; Renat works the Tuesday after, 10:00–19:00
const NOW = at("2026-11-16", "10:00");
const TUE = "2026-11-17";

let demo: Demo;
beforeEach(async () => {
  demo = await freshDemo();
});
afterAll(closeDb);

let n = 0;
const input = (o: Partial<BookingInput> & { time?: string } = {}): BookingInput => ({
  serviceIds: [demo.services.clip],
  staffId: demo.staff.renat,
  startsAt: iso(TUE, o.time ?? "10:00"),
  name: "Test Client",
  phone: o.phone ?? `+372 5555 08${String(++n).padStart(2, "0")}`,
  email: null,
  comment: "",
  locale: "ru",
  smsReminder: o.smsReminder ?? true,
  idempotencyKey: `round19-key-${n}-${Math.random()}`,
  ...("reminderMin" in o ? { reminderMin: o.reminderMin } : {}),
});
const leadOf = async (id: string) => (await query<{ reminder_min: number | null }>("select reminder_min from appointments where id = $1", [id]))[0].reminder_min;
const salonLead = async (min: number) => {
  await query(`update businesses set settings = settings || $2::jsonb where id = $1`, [demo.business.id, JSON.stringify({ reminder_min: min })]);
  demo.business = (await getBusiness(query, "rempire"))!;
};

describe("the reminder's leads", () => {
  it("one hour, two, three and the day before; the salon's own is among them, in its place", () => {
    expect(REMINDER_LEADS).toEqual([60, 120, 180, 1440]);
    expect(reminderLeads(120)).toEqual([60, 120, 180, 1440]);
    expect(reminderLeads(1440)).toEqual([60, 120, 180, 1440]);
    expect(reminderLeads(90)).toEqual([60, 90, 120, 180, 1440]);
    expect(reminderLeads(30)).toEqual([30, 60, 120, 180, 1440]);
    expect(reminderLeads(2880)).toEqual([60, 120, 180, 1440, 2880]);
    // nothing sensible set: the four alone
    expect(reminderLeads(0)).toEqual([60, 120, 180, 1440]);
    expect(reminderLeads(Number.NaN)).toEqual([60, 120, 180, 1440]);
  });

  it("only a lead on the salon's list is one", () => {
    for (const m of [60, 120, 180, 1440]) expect(isReminderLead(m, 120)).toBe(true);
    for (const m of [0, -60, 45, 90, 240, 2880, 60.5, "60", null, undefined, Number.NaN]) expect(isReminderLead(m, 120), String(m)).toBe(false);
    expect(isReminderLead(90, 90)).toBe(true);
  });

  it("the words: hours, «the day before» for 1440, in three languages", () => {
    expect(COPY.ru.remindAt(1440)).toBe("За день до визита");
    expect(COPY.en.remindAt(1440)).toBe("The day before the visit");
    expect(COPY.et.remindAt(1440)).toBe("Päev enne külastust");
    expect(COPY.ru.remindAt(180)).toBe("За 3 часа до визита");
    expect(COPY.en.remindAt(180)).toBe("3 hours before the visit");
    expect(COPY.et.remindAt(180)).toBe("3 tundi enne külastust");
    expect(COPY.ru.smsAt(1440)).toBe("Напомним по SMS за день до визита.");
    expect(COPY.en.smsAt(1440)).toBe("We'll send an SMS the day before.");
    expect(COPY.et.smsAt(1440)).toBe("Saadame SMS-i päev enne külastust.");
    expect(COPY.ru.smsAt(60)).toBe("Напомним по SMS за 1 час.");
    // two days is still hours: only the day before has its own words
    expect(COPY.en.remindAt(2880)).toBe("48 hours before the visit");
    for (const l of LOCALES) for (const k of ["aboutBarber", "chooseBarber", "busyThen", "refit", "pickThis"] as const) expect(COPY[l][k], `${l}.${k}`).toBeTruthy();
  });
});

describe("a booking with a picked lead", () => {
  it("the visit keeps the lead the client picked, each of the four", async () => {
    const times = ["10:00", "11:00", "12:00", "13:00"];
    for (const [i, lead] of [60, 120, 180, 1440].entries()) {
      const r = await book(query, demo.business, input({ reminderMin: lead, time: times[i] }), { now: NOW });
      expect(r.ok, String(lead)).toBe(true);
      if (r.ok) expect(await leadOf(r.visit.id)).toBe(lead);
    }
  });

  it("null is no reminder, whatever the old switch says", async () => {
    const r = await book(query, demo.business, input({ reminderMin: null, smsReminder: true }), { now: NOW });
    expect(r.ok).toBe(true);
    if (r.ok) expect(await leadOf(r.visit.id)).toBeNull();
  });

  it("a picked lead wins over the old switch", async () => {
    const r = await book(query, demo.business, input({ reminderMin: 180, smsReminder: false }), { now: NOW });
    expect(r.ok).toBe(true);
    if (r.ok) expect(await leadOf(r.visit.id)).toBe(180);
  });

  it("no lead sent: the old switch, true is the salon's own lead and false none", async () => {
    const on = await book(query, demo.business, input({ smsReminder: true }), { now: NOW });
    const off = await book(query, demo.business, input({ smsReminder: false, time: "12:00" }), { now: NOW });
    expect(on.ok && off.ok).toBe(true);
    if (on.ok) expect(await leadOf(on.visit.id)).toBe(120);
    if (off.ok) expect(await leadOf(off.visit.id)).toBeNull();
    expect(reminderLeadOf({ smsReminder: true }, 90)).toBe(90);
    expect(reminderLeadOf({ smsReminder: false }, 90)).toBeNull();
    expect(reminderLeadOf({ reminderMin: null, smsReminder: true }, 90)).toBeNull();
    expect(reminderLeadOf({ reminderMin: 1440, smsReminder: false }, 90)).toBe(1440);
  });

  it("a whole lead that is not on the list (a page opened before the salon changed its own) books with the salon's lead now", async () => {
    // review of round 19: refusing it left that page with a 422 it could not get past
    const times = ["10:00", "11:00", "12:00", "13:00", "14:00"];
    for (const [i, lead] of [45, 90, 240, 2880, 1].entries()) {
      const r = await book(query, demo.business, input({ reminderMin: lead, time: times[i] }), { now: NOW });
      expect(r.ok, String(lead)).toBe(true);
      if (r.ok) expect(await leadOf(r.visit.id), String(lead)).toBe(120);
    }
  });

  it("a lead that is no number, zero, less or a fraction is still refused and nothing is booked", async () => {
    for (const lead of [0, -60, 60.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(validateBooking(input({ reminderMin: lead })), String(lead)).toEqual({ ok: false, field: "reminderMin" });
      expect(await book(query, demo.business, input({ reminderMin: lead }), { now: NOW })).toEqual({ ok: false, code: "invalid", field: "reminderMin" });
    }
    expect(await query("select id from appointments")).toHaveLength(0);
  });

  it("the salon's own lead, when it is none of the four, is taken too; the one it had before is its lead now", async () => {
    await salonLead(90);
    const r = await book(query, demo.business, input({ reminderMin: 90 }), { now: NOW });
    expect(r.ok).toBe(true);
    if (r.ok) expect(await leadOf(r.visit.id)).toBe(90);
    // the four stay on offer beside it
    const day = await book(query, demo.business, input({ reminderMin: 1440, time: "12:00" }), { now: NOW });
    expect(day.ok).toBe(true);
    if (day.ok) expect(await leadOf(day.visit.id)).toBe(1440);
    // the salon is back on two hours: a page still offering 90 books with 120
    await salonLead(120);
    const old = await book(query, demo.business, input({ reminderMin: 90, time: "14:00" }), { now: NOW });
    expect(old.ok).toBe(true);
    if (old.ok) expect(await leadOf(old.visit.id)).toBe(120);
  });

  it("a moved visit keeps its own lead", async () => {
    const r = await book(query, demo.business, input({ reminderMin: 1440 }), { now: NOW });
    if (!r.ok || !r.manageToken) throw new Error("not booked");
    const free = await loadAvailability(query, { business: demo.business, serviceIds: [demo.services.clip], staffId: demo.staff.renat, from: TUE, days: 1, now: NOW });
    const to = free.days[0].slots[4].start;
    const moved = await moveByClient(demo.business, r.manageToken, { startsAt: new Date(to).toISOString(), extraCents: 0 }, NOW);
    expect(moved).toMatchObject({ ok: true, startsAt: new Date(to).toISOString() });
    expect(await leadOf(r.visit.id)).toBe(1440);
    // and a change of the salon's own lead for new visits does not rewrite the request's meaning: the next booking without a pick gets the new one
    await salonLead(180);
    const next = await book(query, demo.business, input({ time: "16:00" }), { now: NOW });
    if (next.ok) expect(await leadOf(next.visit.id)).toBe(180);
    expect(next.ok).toBe(true);
  });
});

describe("POST /api/bookings with a lead", () => {
  // new numbers each time: the SMS code (tests/booking-code.test.ts) is not what these are about
  beforeEach(async () => {
    await query(`update businesses set settings = settings || '{"sms_code_on": false}'::jsonb where id = $1`, [demo.business.id]);
  });
  // the route reads «now» from the clock: a day the barber works, a week or more ahead
  const day = async () => {
    const r = await loadAvailability(query, { business: demo.business, serviceIds: [demo.services.clip], staffId: demo.staff.renat, from: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10), days: 21 });
    const d = r.days.find((x) => x.slots.length >= 8);
    if (!d) throw new Error("no free day");
    return d.slots.map((s) => s.start);
  };
  const post = (body: Record<string, unknown>) =>
    bookRoute(new Request("http://x/api/bookings", { method: "POST", headers: { "idempotency-key": `round19-route-${Math.random()}-0001` }, body: JSON.stringify(body) }));
  const body = (start: number, more: Record<string, unknown>) => ({
    serviceIds: [demo.services.clip],
    staffId: demo.staff.renat,
    startsAt: new Date(start).toISOString(),
    name: "Test Client",
    phone: `+372 5555 09${String(++n).padStart(2, "0")}`,
    locale: "ru",
    ...more,
  });

  it("minutes are kept, null is none, and without the field the old switch still works", async () => {
    const starts = await day();
    const picked = await post(body(starts[0], { reminderMin: 1440 }));
    expect(picked.status).toBe(201);
    expect(await leadOf((await picked.json()).visit.id)).toBe(1440);

    const none = await post(body(starts[2], { reminderMin: null }));
    expect(none.status).toBe(201);
    expect(await leadOf((await none.json()).visit.id)).toBeNull();

    const old = await post(body(starts[4], { smsReminder: true }));
    expect(old.status).toBe(201);
    expect(await leadOf((await old.json()).visit.id)).toBe(120);

    const off = await post(body(starts[6], { smsReminder: false }));
    expect(off.status).toBe(201);
    expect(await leadOf((await off.json()).visit.id)).toBeNull();
  });

  it("a lead that is no number, or zero, is 422 and books nothing", async () => {
    const starts = await day();
    for (const lead of [0, -60, "120", true, {}, [60]]) {
      const res = await post(body(starts[0], { reminderMin: lead }));
      expect(res.status, JSON.stringify(lead)).toBe(422);
      expect(await res.json()).toMatchObject({ field: "reminderMin" });
    }
    expect(await query("select id from appointments")).toHaveLength(0);
  });

  it("a whole lead off the list books with the salon's own lead (a page opened before the salon changed it)", async () => {
    const starts = await day();
    const res = await post(body(starts[0], { reminderMin: 90 }));
    expect(res.status).toBe(201);
    expect(await leadOf((await res.json()).visit.id)).toBe(120);
  });
});

describe("«anyone» keeps the barber the page showed (review of round 19)", () => {
  /** A Tuesday time two barbers or more are free for a cut at the same extra. */
  const shared = async () => {
    const look = await loadAvailability(query, { business: demo.business, serviceIds: [demo.services.clip], staffId: null, from: TUE, days: 1, now: NOW });
    const s = look.days[0].slots.find((x) => x.staffIds.length >= 2 && new Set(x.extras).size === 1);
    if (!s) throw new Error("no shared time");
    return s;
  };

  it("preferStaffId is tried first while he is free; the visit stays an «anyone» visit", async () => {
    const s = await shared();
    const shown = s.staffIds[1];
    const r = await book(query, demo.business, { ...input({ phone: "+372 5555 0851" }), staffId: null, preferStaffId: shown, startsAt: new Date(s.start).toISOString() }, { now: NOW });
    if (!r.ok) throw new Error(`not booked: ${JSON.stringify(r)}`);
    expect(r.visit.staffId).toBe(shown);
    const [row] = await query<{ any_staff: boolean }>("select any_staff from appointments where id = $1", [r.visit.id]);
    expect(row.any_staff).toBe(true);
  });

  it("one not free then (or unknown) is passed over for the first free one; a named barber ignores it; one that is no id is refused", async () => {
    const s = await shared();
    const busy = await book(query, demo.business, { ...input({ phone: "+372 5555 0852" }), staffId: null, preferStaffId: "00000000-0000-4000-8000-000000000000", startsAt: new Date(s.start).toISOString() }, { now: NOW });
    expect(busy.ok && busy.visit.staffId).toBe(s.staffIds[0]);
    const named = await book(query, demo.business, { ...input({ phone: "+372 5555 0853", time: "16:00" }), preferStaffId: s.staffIds[1] }, { now: NOW });
    expect(named.ok && named.visit.staffId).toBe(demo.staff.renat);
    expect(validateBooking({ ...input(), staffId: null, preferStaffId: "renat" })).toEqual({ ok: false, field: "staff" });
  });
});

describe("a barber's own reviews", () => {
  const add = async (staff: string | null, rating: number, when: string, hidden = false) =>
    (
      await query<{ id: string }>(
        `insert into reviews (business_id, rating, body, author_name, staff_id, created_at, hidden)
         values ($1, $2, '', 'Test Person', $3, $4::timestamptz, $5) returning id`,
        [demo.business.id, rating, staff ? demo.staff[staff] : null, when, hidden],
      )
    )[0].id;

  it("his alone, newest first, the hidden ones never; the salon's list still has everyone's", async () => {
    const v1 = await add("valentin", 5, "2026-07-01T10:00:00Z");
    const v2 = await add("valentin", 4, "2026-08-01T10:00:00Z");
    await add("valentin", 1, "2026-09-01T10:00:00Z", true);
    const m = await add("milena", 5, "2026-07-15T10:00:00Z");
    const s = await add(null, 5, "2026-06-01T10:00:00Z");

    const his = await salonReviews(query, demo.business.id, { staffId: demo.staff.valentin });
    expect(his.rows.map((r) => r.id)).toEqual([v2, v1]);
    expect(his.more).toBe(false);
    expect(his.rows[0].staff).toBe("Valentin Nachinov");
    expect((await salonReviews(query, demo.business.id, { staffId: demo.staff.milena })).rows.map((r) => r.id)).toEqual([m]);
    expect((await salonReviews(query, demo.business.id, { staffId: demo.staff.renat })).rows).toEqual([]);
    expect((await salonReviews(query, demo.business.id)).rows.map((r) => r.id)).toEqual([v2, m, v1, s]);
    // no id at all is everyone's; something that is no id is nobody's
    expect((await salonReviews(query, demo.business.id, { staffId: null })).rows).toHaveLength(4);
    expect(await salonReviews(query, demo.business.id, { staffId: "valentin" })).toEqual({ rows: [], more: false });
  });

  it("six at a time, and «more» goes on after the last one given, among his only", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 8; i++) {
      ids.push(await add("valentin", 5, new Date(Date.UTC(2026, 0, 1 + i, 12)).toISOString()));
      await add("milena", 5, new Date(Date.UTC(2026, 0, 1 + i, 13)).toISOString());
    }
    const newest = [...ids].reverse();
    const one = await salonReviews(query, demo.business.id, { staffId: demo.staff.valentin });
    expect(one.rows.map((r) => r.id)).toEqual(newest.slice(0, 6));
    expect(one.more).toBe(true);
    const two = await salonReviews(query, demo.business.id, { staffId: demo.staff.valentin, before: one.rows[5].id });
    expect(two.rows.map((r) => r.id)).toEqual(newest.slice(6));
    expect(two.more).toBe(false);
  });

  it("GET /api/salon/reviews?staff=: his reviews; an id that is none is 400", async () => {
    const v = await add("valentin", 5, "2026-07-01T10:00:00Z");
    await add(null, 5, "2026-06-01T10:00:00Z");
    const res = await reviewsRoute(new Request(`http://x/api/salon/reviews?staff=${demo.staff.valentin}&limit=6`));
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.rows.map((r: { id: string }) => r.id)).toEqual([v]);
    expect(j.more).toBe(false);
    expect((await reviewsRoute(new Request("http://x/api/salon/reviews?staff=valentin"))).status).toBe(400);
    // without it: everyone's, as before
    expect((await (await reviewsRoute(new Request("http://x/api/salon/reviews"))).json()).rows).toHaveLength(2);
  });
});

describe("the barbers' full names", () => {
  it("the demo seed: name and surname in the data, the first name still the slug", async () => {
    expect(DEMO.staff.map((s: { name: string; slug: string }) => [s.slug, s.name])).toEqual([
      ["jevgeni", "Jevgeni Hair"],
      ["slava", "Slava Krasytel"],
      ["renat", "Renat Gayanov"],
      ["valentin", "Valentin Nachinov"],
      ["milena", "Milena Orehhova"],
    ]);
    const { staff } = await loadCatalog(query, demo.business.id);
    expect(staff.map((s) => [s.slug, s.name])).toEqual(DEMO.staff.map((s: { name: string; slug: string }) => [s.slug, s.name]));
  });

  it("migration 049: REMPIRE's barbers still under a bare first name get the surname; a changed name, another barber and another salon stay", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "booking-049-"));
    const pg = await newPglite();
    try {
      for (const m of migrationFiles()) if (m.name < "049") writeFileSync(path.join(dir, m.name), m.sql);
      await migrate(pg, { dir });
      const biz = async (slug: string) => (await pg.query<{ id: string }>("insert into businesses (slug, name) values ($1, $1) returning id", [slug])).rows[0].id;
      const loc = async (b: string) => (await pg.query<{ id: string }>("insert into locations (business_id, slug, name) values ($1, 'main', 'Main') returning id", [b])).rows[0].id;
      const ours = await biz("rempire");
      const other = await biz("other-demo");
      const [ourLoc, otherLoc] = [await loc(ours), await loc(other)];
      const add = (b: string, l: string, slug: string, name: string) => pg.query("insert into staff (business_id, location_id, slug, display_name) values ($1, $2, $3, $4)", [b, l, slug, name]);
      for (const [slug, name] of [
        ["jevgeni", "Jevgeni"],
        ["slava", "Slava"],
        ["renat", "Renat"],
        ["valentin", "Valentin"],
        // changed by hand since: stays
        ["milena", "Milena O."],
        // not one of the five: stays
        ["guest", "Guest Barber"],
      ]) {
        await add(ours, ourLoc, slug, name);
      }
      await add(other, otherLoc, "renat", "Renat");

      const applied = await migrate(pg);
      expect(applied).toContain("049_staff_full_names.sql");
      const names = async (b: string) => Object.fromEntries((await pg.query<{ slug: string; display_name: string }>("select slug, display_name from staff where business_id = $1", [b])).rows.map((r) => [r.slug, r.display_name]));
      expect(await names(ours)).toEqual({
        jevgeni: "Jevgeni Hair",
        slava: "Slava Krasytel",
        renat: "Renat Gayanov",
        valentin: "Valentin Nachinov",
        milena: "Milena O.",
        guest: "Guest Barber",
      });
      expect(await names(other)).toEqual({ renat: "Renat" });
    } finally {
      await pg.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
