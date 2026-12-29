/**
 * How long a visit is, set by hand (Renat, 28.12.2026: as his barbers have
 * it in Altegio): the length stays with the visit when it moves, follows
 * the services added or taken away, never runs into the next client, and
 * never changes the price. Fake people only.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { adminCreateVisit, adminUpdateVisit, type AdminVisitInput, type VisitPatch } from "@/lib/admin/visits";
import { legacyHolder } from "@/lib/auth/rights-store";
import type { Holder } from "@/lib/auth/rights";
import { barberBook, barberChange, barberFreeDays, barberFreeStarts, barberMove } from "@/lib/barber/book";
import { closeDb, query } from "@/lib/db";
import { localParts, zonedToUtc } from "@/lib/tz";
import { lengthAfter, longer, shorter } from "@/lib/visit-length";
import { freshDemo, type Demo } from "./helpers";

const TZ = "Europe/Tallinn";
const MIN = 60_000;
// a Tuesday ahead of the real clock; Renat works 10:00–19:00, a cut takes him 45 minutes, grey hair 30
const DAY = "2027-03-02";
const at = (time: string, date = DAY) => zonedToUtc(date, time, TZ);
const hm = (ms: number) => localParts(ms, TZ).time;
const ACTOR = "test-admin";

let demo: Demo;
beforeEach(async () => {
  demo = await freshDemo();
});
afterAll(closeDb);

let n = 0;
async function add(time: string, o: Partial<AdminVisitInput> = {}, who?: Holder) {
  return adminCreateVisit(
    demo.business,
    { staffId: demo.staff.renat, start: at(time), serviceIds: [demo.services.clip], name: "Test Client", phone: `+372 5555 0${700 + ++n}`, idempotencyKey: `visit-length-${n}-${Math.random()}`, ...o },
    ACTOR,
    { who },
  );
}
async function visit(time: string, o: Partial<AdminVisitInput> = {}): Promise<string> {
  const r = await add(time, o);
  if (!r.ok) throw new Error(r.code);
  return r.id;
}
const change = (id: string, p: VisitPatch, who?: Holder) => adminUpdateVisit(demo.business, id, p, ACTOR, { who });
async function row(id: string) {
  const [v] = await query<{ starts_at: Date; ends_at: Date; blocked_until: Date; total_cents: number; lines: { id: string; min: number; cents: number }[] }>(
    `select a.starts_at, a.ends_at, a.blocked_until, a.total_cents,
            (select json_agg(json_build_object('id', l.service_id, 'min', l.duration_min, 'cents', l.price_cents) order by l.position) from appointment_services l where l.appointment_id = a.id) as lines
       from appointments a where a.id = $1`,
    [id],
  );
  return { when: `${hm(+v.starts_at)}-${hm(+v.ends_at)}`, blocked: hm(+v.blocked_until), total: v.total_cents, lines: v.lines };
}
const lastAudit = async (id: string) => (await query<{ action: string; before: Record<string, unknown>; after: Record<string, unknown> }>("select action, before, after from audit where entity_id = $1 order by id desc limit 1", [id]))[0];
const barber = (off: string[] = []): Holder & { id: string } => {
  const h = legacyHolder("staff", "barber-login", demo.staff.renat);
  return { ...h, rights: { ...h.rights, on: new Set([...h.rights.on].filter((k) => !off.includes(k))) } };
};

describe("the counting", () => {
  it("other services add or take their own time, and what was set by hand stays", () => {
    expect(lengthAfter(45, 45, 75)).toBe(75);
    expect(lengthAfter(60, 45, 75)).toBe(90);
    expect(lengthAfter(30, 45, 75)).toBe(60);
    expect(lengthAfter(90, 75, 45)).toBe(60);
    // nothing sensible left of it: the services' own time
    expect(lengthAfter(20, 75, 30)).toBe(30);
    expect(lengthAfter(5, 5, 5)).toBe(5);
    // a wrong length out of the past never makes a visit of a day and a half
    expect(lengthAfter(700, 45, 200)).toBe(720);
  });
  it("+ and − go by the quarter of an hour", () => {
    expect([60, 65, 70, 5].map((m) => longer(m))).toEqual([75, 75, 75, 15]);
    expect([60, 65, 15, 10, 20].map(shorter)).toEqual([45, 60, 15, 10, 15]);
    // up to the next client, on the minute; one that is too long already is not made shorter by +
    expect(longer(60, 70)).toBe(70);
    expect(longer(70, 70)).toBe(70);
    expect(longer(90, 70)).toBe(90);
    expect(longer(715)).toBe(720);
  });
});

describe("longer and shorter", () => {
  it("only the end moves: the price, the services and the start stay, and the history has both lengths", async () => {
    const id = await visit("12:00");
    const before = await row(id);
    expect(before.when).toBe("12:00-12:45");
    expect(await change(id, { durationMin: 75 })).toMatchObject({ ok: true, end: at("13:15"), totalCents: before.total });
    expect(await row(id)).toEqual({ ...before, when: "12:00-13:15", blocked: "13:15" });
    expect(await lastAudit(id)).toMatchObject({ action: "edit", before: { minutes: 45 }, after: { minutes: 75 } });
    expect(await change(id, { durationMin: 20 })).toMatchObject({ ok: true, end: at("12:20") });
    // no letter to the client about it, and nothing on the barber's phone
    expect(await query("select 1 from notifications where appointment_id = $1 and kind = 'moved'", [id])).toEqual([]);
  });

  it("not into the next client, with «anyway» neither; up to him is fine", async () => {
    const id = await visit("12:00");
    await visit("13:30");
    expect(await change(id, { durationMin: 95 })).toEqual({ ok: false, code: "overlap" });
    expect(await change(id, { durationMin: 95, force: true })).toEqual({ ok: false, code: "overlap" });
    expect(await change(id, { durationMin: 90 })).toMatchObject({ ok: true, end: at("13:30") });
  });

  it("past his hours it asks; made shorter it never does", async () => {
    const id = await visit("18:15");
    expect(await change(id, { durationMin: 75 })).toEqual({ ok: false, code: "outside_hours" });
    expect(await change(id, { durationMin: 75, force: true })).toMatchObject({ ok: true, end: at("19:30") });
    expect(await change(id, { durationMin: 60 })).toMatchObject({ ok: true, end: at("19:15") });
  });

  it("only a whole number of minutes that can be a visit", async () => {
    const id = await visit("12:00");
    for (const m of [0, 4, 721, 30.5, NaN, -15]) expect(await change(id, { durationMin: m })).toEqual({ ok: false, code: "invalid", field: "duration" });
    expect((await row(id)).when).toBe("12:00-12:45");
    expect(await add("15:00", { durationMin: 0 })).toEqual({ ok: false, code: "invalid", field: "duration" });
  });
});

describe("the length stays with the visit", () => {
  it("a move keeps it, and so does the client's place in the list of free times", async () => {
    const id = await visit("12:00", { durationMin: 120 });
    expect((await row(id)).when).toBe("12:00-14:00");
    expect(await change(id, { start: at("15:00") })).toMatchObject({ ok: true, end: at("17:00") });
    // two hours do not fit before the visit at 12:30 any more
    await visit("12:30");
    const free = await barberFreeStarts(query, demo.business, demo.staff.renat, DAY, { visitId: id });
    if (!free.ok) throw new Error(free.code);
    expect(free.durationMin).toBe(120);
    const starts = free.starts.map((s) => hm(s.start));
    expect(starts).toContain("10:30");
    expect(starts).not.toContain("11:00");
    expect(starts.at(-1)).toBe("17:00");
    expect(free.busy.map((b) => [hm(b.from), hm(b.to), b.name])).toEqual([["12:30", "13:15", "Test Client"]]);
  });

  it("what else stands in the column is not told of a day before the login's history limit", async () => {
    await visit("12:30");
    const what = { serviceIds: [demo.services.clip] };
    const asked = async (who: Holder, now: number) => {
      const r = await barberFreeStarts(query, demo.business, demo.staff.renat, DAY, what, now, who);
      if (!r.ok) throw new Error(r.code);
      return [r.starts.length, r.busy.map((b) => b.name)];
    };
    const he = barber();
    const recent: Holder = { ...he, rights: { ...he.rights, values: { ...he.rights.values, "journal.history": 0 } } };
    // the next day: no free time in the past for anybody, and the names only within the days he may look back
    expect(await asked(he, at("09:00", "2027-03-03"))).toEqual([0, ["Test Client"]]);
    expect(await asked(recent, at("09:00", "2027-03-03"))).toEqual([0, []]);
    // the day itself: as anybody
    expect((await asked(recent, at("09:00")))[1]).toEqual(["Test Client"]);
    expect((await asked(recent, at("09:00")))[0]).toBeGreaterThan(0);
  });

  it("services: one added adds its time and price, one taken away takes them; the hand-set part stays", async () => {
    const id = await visit("12:00", { durationMin: 60 });
    const one = await row(id);
    expect(await change(id, { serviceIds: [demo.services.clip, demo.services.grey] })).toMatchObject({ ok: true, end: at("13:30") });
    const two = await row(id);
    expect(two.total).toBeGreaterThan(one.total);
    expect(await change(id, { serviceIds: [demo.services.clip] })).toMatchObject({ ok: true, end: at("13:00"), totalCents: one.total });
    // both at once: the length sent is the one written
    expect(await change(id, { serviceIds: [demo.services.clip, demo.services.grey], durationMin: 50 })).toMatchObject({ ok: true, end: at("12:50"), totalCents: two.total });
  });

  it("a booked price stays when another service comes or goes, and comes back with «Вернуть»", async () => {
    const id = await visit("12:00", { serviceIds: [demo.services.clip, demo.services.grey] });
    // booked at an old price (as the visits brought over from Altegio may be)
    await query("update appointment_services set price_cents = 1234, duration_min = 40 where appointment_id = $1 and service_id = $2", [id, demo.services.clip]);
    await query("update appointments set total_cents = 1234 + (select price_cents from appointment_services where appointment_id = $1 and service_id = $2) where id = $1", [id, demo.services.grey]);
    const was = await row(id);
    expect(await change(id, { serviceIds: [demo.services.clip] })).toMatchObject({ ok: true, totalCents: 1234 });
    expect((await row(id)).lines).toEqual([{ id: demo.services.clip, min: 40, cents: 1234 }]);
    await change(id, { serviceIds: [demo.services.grey] });
    const back = await change(id, { serviceIds: [demo.services.clip], durationMin: 75 });
    expect(back).toMatchObject({ ok: true, totalCents: 1234, end: at("13:15") });
    await change(id, { serviceIds: [demo.services.clip, demo.services.grey], durationMin: 75, force: true });
    expect(await row(id)).toEqual(was);
  });

  it("another barber: his own time for the service, unless the length was set by hand", async () => {
    const usual = await visit("12:00");
    const set = await visit("15:00", { durationMin: 50 });
    const hisOwn = (await query<{ m: number }>("select coalesce(ss.duration_min, s.duration_min) as m from staff_services ss join services s on s.id = ss.service_id where ss.staff_id = $1 and ss.service_id = $2", [demo.staff.slava, demo.services.clip]))[0].m;
    expect(hisOwn).toBe(60);
    expect(await change(usual, { staffId: demo.staff.slava, force: true })).toMatchObject({ ok: true, end: at("13:00") });
    expect(await change(set, { staffId: demo.staff.slava, force: true })).toMatchObject({ ok: true, end: at("15:50") });
  });

  it("the days of a month with room for it", async () => {
    const id = await visit("12:00");
    const all = await barberFreeDays(query, demo.business, demo.staff.renat, "2027-03", { visitId: id }, at("09:00"));
    expect(all[0]).toBe(DAY);
    expect(all).not.toContain("2027-03-01");
    expect(all.every((d) => d.startsWith("2027-03"))).toBe(true);
    // a visit of eight hours: not on the day somebody else is there
    await visit("15:00", { start: at("15:00", "2027-03-03") });
    const long = await barberFreeDays(query, demo.business, demo.staff.renat, "2027-03", { visitId: id, durationMin: 480 }, at("09:00"));
    expect(all).toContain("2027-03-03");
    expect(long).not.toContain("2027-03-03");
    expect(await barberFreeDays(query, demo.business, demo.staff.renat, "2027-13", { visitId: id })).toEqual([]);
    expect(await barberFreeDays(query, demo.business, demo.staff.slava, "2027-03", { visitId: id })).toEqual([]);
  });
});

describe("a price set by hand in one visit (Dim, 29.12.2026: as in Altegio)", () => {
  const linesOf = async (id: string) =>
    (await query<{ service_id: string; price_cents: number }>("select service_id, price_cents from appointment_services where appointment_id = $1 order by position", [id])).map((l): [string, number] => [l.service_id, l.price_cents]);
  const total = async (id: string) => (await query<{ total_cents: number; extra_cents: number }>("select total_cents, extra_cents from appointments where id = $1", [id]))[0];
  const listed = async () => (await query<{ price_cents: number }>("select price_cents from staff_services where staff_id = $1 and service_id = $2", [demo.staff.renat, demo.services.clip]))[0].price_cents;

  it("changes that visit alone: the sum follows, the time and the price list stay, the history has both sums", async () => {
    const id = await visit("12:00", { serviceIds: [demo.services.clip, demo.services.grey] });
    const [was, list, [, [, grey]]] = [await total(id), await listed(), await linesOf(id)];
    const before = await query("select starts_at, ends_at from appointments where id = $1", [id]);
    expect(await change(id, { prices: { [demo.services.clip]: 3550 } })).toMatchObject({ ok: true });
    expect(await linesOf(id)).toEqual([[demo.services.clip, 3550], [demo.services.grey, grey]]);
    expect(await total(id)).toEqual({ total_cents: 3550 + grey + was.extra_cents, extra_cents: was.extra_cents });
    expect(await query("select starts_at, ends_at from appointments where id = $1", [id])).toEqual(before);
    expect(await listed()).toBe(list);
    expect(await lastAudit(id)).toMatchObject({ action: "edit", before: { total_cents: was.total_cents }, after: { total_cents: 3550 + grey + was.extra_cents } });
    // «Вернуть» sends the old price
    expect(await change(id, { prices: { [demo.services.clip]: list } })).toMatchObject({ ok: true });
    expect((await total(id)).total_cents).toBe(was.total_cents);
  });

  it("stays when the visit is moved or gets longer, and goes with its service", async () => {
    const id = await visit("12:00");
    await change(id, { prices: { [demo.services.clip]: 1000 } });
    expect(await change(id, { start: at("15:00"), durationMin: 90 })).toMatchObject({ ok: true });
    expect(await linesOf(id)).toEqual([[demo.services.clip, 1000]]);
    expect(await change(id, { serviceIds: [demo.services.clip, demo.services.grey], prices: { [demo.services.grey]: 0 } })).toMatchObject({ ok: true });
    expect(await linesOf(id)).toEqual([[demo.services.clip, 1000], [demo.services.grey, 0]]);
  });

  it("only a whole number of cents that can be a price, of a service in the visit", async () => {
    const id = await visit("12:00");
    const was = await linesOf(id);
    for (const cents of [-1, 0.5, 100_001, NaN, "10" as unknown as number]) expect(await change(id, { prices: { [demo.services.clip]: cents } }), String(cents)).toMatchObject({ ok: false, code: "invalid", field: "price" });
    await change(id, { prices: { [demo.services.grey]: 100 } });
    expect(await linesOf(id)).toEqual(was);
  });

  it("a barber with the right does it in the app; without it, not", async () => {
    const id = await visit("12:00");
    const me = barber();
    expect(await barberChange(demo.business, demo.staff.renat, me.id, id, { prices: { [demo.services.clip]: 2000 } }, me)).toMatchObject({ ok: true });
    expect(await linesOf(id)).toEqual([[demo.services.clip, 2000]]);
    const no = barber(["visit.edit.price"]);
    expect(await barberChange(demo.business, demo.staff.renat, no.id, id, { prices: { [demo.services.clip]: 1 } }, no)).toEqual({ ok: false, code: "forbidden" });
    expect(await linesOf(id)).toEqual([[demo.services.clip, 2000]]);
  });
});

describe("who may", () => {
  it("a barber: his own visit's length and services; without the right, not", async () => {
    const id = await visit("12:00");
    const me = barber();
    expect(await barberChange(demo.business, demo.staff.renat, me.id, id, { durationMin: 60 }, me)).toMatchObject({ ok: true, end: at("13:00") });
    expect(await barberChange(demo.business, demo.staff.renat, me.id, id, { serviceIds: [demo.services.clip, demo.services.grey] }, me)).toMatchObject({ ok: true, end: at("13:30") });
    // a colleague's changes the same way (tests/barber-salon.test.ts); a call without a login is his own column's
    expect(await barberChange(demo.business, demo.staff.slava, me.id, id, { durationMin: 60 })).toMatchObject({ ok: false, code: "not_found" });
    const no = barber(["visit.edit.duration"]);
    expect(await barberChange(demo.business, demo.staff.renat, no.id, id, { durationMin: 60 }, no)).toEqual({ ok: false, code: "forbidden" });
    // …but a move and a service carry the length with them, which is no change of it
    expect(await barberMove(demo.business, demo.staff.renat, no.id, id, at("14:00"), false, no)).toMatchObject({ ok: true, end: at("15:30") });
    expect(await barberChange(demo.business, demo.staff.renat, no.id, id, { serviceIds: [demo.services.clip] }, no)).toMatchObject({ ok: true, end: at("15:00") });
    expect(await barberChange(demo.business, demo.staff.renat, no.id, id, { serviceIds: [demo.services.clip], durationMin: 60 }, no)).toMatchObject({ ok: true });
    const none = barber(["visit.edit.services"]);
    expect(await barberChange(demo.business, demo.staff.renat, none.id, id, { serviceIds: [demo.services.grey] }, none)).toEqual({ ok: false, code: "forbidden" });
  });

  it("one the client has come to has a right of its own", async () => {
    const id = await visit("12:00");
    await query("update appointments set status = 'arrived' where id = $1", [id]);
    const no = barber(["visit.edit.arrived"]);
    expect(await barberChange(demo.business, demo.staff.renat, no.id, id, { durationMin: 60 }, no)).toEqual({ ok: false, code: "forbidden" });
    const me = barber();
    expect(await barberChange(demo.business, demo.staff.renat, me.id, id, { durationMin: 60 }, me)).toMatchObject({ ok: true, end: at("13:00") });
  });

  it("a new visit may be made longer at once, with the same right", async () => {
    const me = barber();
    const input = (time: string, durationMin?: number) => ({ start: at(time), serviceIds: [demo.services.clip], name: "Walk In", phone: "", key: `len-${++n}-${Math.random()}`, durationMin });
    expect(await barberBook(demo.business, demo.staff.renat, me.id, input("12:00", 90), me)).toMatchObject({ ok: true, end: at("13:30") });
    const no = barber(["visit.edit.duration"]);
    expect(await barberBook(demo.business, demo.staff.renat, no.id, input("15:00", 90), no)).toEqual({ ok: false, code: "forbidden" });
    expect(await barberBook(demo.business, demo.staff.renat, no.id, input("15:00", 45), no)).toMatchObject({ ok: true, end: at("15:45") });
  });
});
