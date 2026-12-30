/**
 * «Мой день | Весь салон» in the barber app (round 20, item 7; Review Focus
 * 5): the whole salon's day as one login may see it, cut on the server
 * before it leaves. His own column first, then the journal's order; only the
 * columns of «Просматривать расписание и записи сотрудников» (journal.staff);
 * a colleague's visit is its time, services, client's name and number, and
 * status, and it opens whole and changes like his own, as his login's rights
 * say (Dim, 29.12.2026: as in Altegio, which took back «no phones»). Fake
 * people only; a fixed Tuesday, never today.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { loadCalendar } from "@/lib/admin/calendar";
import { weekStart } from "@/lib/admin/grid";
import { adminCancelVisit, adminCreateVisit, adminSetStatus, addTimeOff, type AdminVisitInput } from "@/lib/admin/visits";
import type { Holder } from "@/lib/auth/rights";
import { legacyHolder } from "@/lib/auth/rights-store";
import { barberCancel, barberChange, barberFreeDays, barberFreeStarts } from "@/lib/barber/book";
import { clientCard, setVisitNote } from "@/lib/barber/clients";
import { openVisit, salonBarbers, salonDayFor, salonOffered } from "@/lib/barber/salon";
import { closeDb, query } from "@/lib/db";
import { addDays, zonedToUtc } from "@/lib/tz";
import { freshDemo, type Demo } from "./helpers";

const TZ = "Europe/Tallinn";
const at = (date: string, time: string) => zonedToUtc(date, time, TZ);
// a fixed Tuesday: the tests never count on today being a workday
const TUE = "2026-11-17";
const ACTOR = "test-admin";

let demo: Demo;
beforeEach(async () => {
  demo = await freshDemo();
});
afterAll(closeDb);

let n = 0;
async function book(staff: string, time: string, o: Partial<AdminVisitInput> = {}) {
  const r = await adminCreateVisit(
    demo.business,
    {
      staffId: demo.staff[staff],
      start: at(TUE, time),
      serviceIds: [demo.services.clip],
      name: `Salon Client ${staff}`,
      phone: `+372 5555 0${400 + ++n}`,
      smsReminder: true,
      idempotencyKey: `barber-salon-${n}-${Math.random()}`,
      force: true,
      ...o,
    },
    ACTOR,
  );
  if (!r.ok) throw new Error(`booking failed: ${r.code}`);
  return r;
}

/** Valentin's own login (a barber), seeing the columns `seeing` (journal.staff), with more values if asked. */
function valentin(seeing: "all" | string[], values: Record<string, unknown> = {}): Holder {
  const h = legacyHolder("staff", "login-valentin", demo.staff.valentin);
  return { ...h, rights: { ...h.rights, values: { ...h.rights.values, "journal.staff": seeing, ...values } as Holder["rights"]["values"] } };
}

/** `me` without these rights. */
const without = (me: Holder, ...keys: string[]): Holder => ({ ...me, rights: { ...me.rights, on: new Set([...me.rights.on].filter((k) => !keys.includes(k as string))) as Holder["rights"]["on"] } });

/** A visit in each barber's column on Tuesday, so each has a column that day whatever his hours. */
async function everyoneBooked() {
  const ids: Record<string, string> = {};
  for (const s of ["jevgeni", "slava", "renat", "valentin", "milena"]) ids[s] = (await book(s, "12:00")).id;
  return ids;
}

const week = () => loadCalendar(query, demo.business, weekStart(TUE), 7);
const slugOf = (id: string) => Object.entries(demo.staff).find(([, v]) => v === id)?.[0];

describe("«Весь салон»: whose columns, in which order", () => {
  it("own column first, then the journal's order", async () => {
    await everyoneBooked();
    const day = salonDayFor(valentin("all"), demo.staff.valentin, await week(), TUE, TUE);
    expect(day.date).toBe(TUE);
    // the journal's order is the list's (staff.sort): Jevgeni, Slava, Renat, Valentin, Milena
    expect(day.columns.map((c) => slugOf(c.staffId))).toEqual(["valentin", "jevgeni", "slava", "renat", "milena"]);
    expect(day.columns.map((c) => c.mine)).toEqual([true, false, false, false, false]);
    expect(day.columns[0].name).toBe("Valentin Nachinov");
    // each column has its own visit, marked his or not
    for (const c of day.columns) {
      expect(c.visits).toHaveLength(1);
      expect(c.visits[0].mine).toBe(c.mine);
    }
  });

  const off = async (...who: string[]) => {
    for (const s of who) {
      await query("insert into staff_day_overrides (staff_id, day, intervals) values ($1, $2, '[]'::jsonb) on conflict (staff_id, day) do update set intervals = excluded.intervals", [demo.staff[s], TUE]);
    }
  };

  it("on his day off he has no column, as a colleague who is off has none (the barbers, 30.12.2026: as in Altegio)", async () => {
    await book("jevgeni", "12:00");
    await off("valentin", "slava", "renat", "milena");
    const day = salonDayFor(valentin("all"), demo.staff.valentin, await week(), TUE, TUE);
    expect(day.columns.map((c) => slugOf(c.staffId))).toEqual(["jevgeni"]);
  });

  it("a visit on his day off brings his column back, first", async () => {
    await book("jevgeni", "12:00");
    await book("valentin", "12:00");
    await off("valentin", "slava", "renat", "milena");
    const day = salonDayFor(valentin("all"), demo.staff.valentin, await week(), TUE, TUE);
    expect(day.columns.map((c) => slugOf(c.staffId))).toEqual(["valentin", "jevgeni"]);
    expect(day.columns[0]).toMatchObject({ mine: true, windows: [] });
    expect(day.columns[0].visits).toHaveLength(1);
  });

  it("a day nobody works has no columns at all", async () => {
    await off("valentin", "slava", "renat", "milena", "jevgeni");
    expect(salonDayFor(valentin("all"), demo.staff.valentin, await week(), TUE, TUE).columns).toEqual([]);
  });

  it("a login whose journal.staff is narrowed to one colleague gets two columns (Review Focus 5)", async () => {
    const ids = await everyoneBooked();
    const day = salonDayFor(valentin([demo.staff.valentin, demo.staff.jevgeni]), demo.staff.valentin, await week(), TUE, TUE);
    expect(day.columns.map((c) => slugOf(c.staffId))).toEqual(["valentin", "jevgeni"]);
    // nothing of the others leaves the server: not their visits, not their names
    const text = JSON.stringify(day);
    for (const s of ["slava", "renat", "milena"]) {
      expect(text).not.toContain(ids[s]);
      expect(text).not.toContain(`Salon Client ${s}`);
      expect(text).not.toContain(demo.staff[s]);
    }
  });

  it("before his history limit: only his own column, empty", async () => {
    await everyoneBooked();
    // «journal.history» 0: today only; Tuesday is yesterday
    const day = salonDayFor(valentin("all", { "journal.history": 0 }), demo.staff.valentin, await week(), TUE, addDays(TUE, 1));
    expect(day.columns).toHaveLength(1);
    expect(day.columns[0]).toMatchObject({ mine: true, windows: [], visits: [], blocks: [] });
  });

  it("the switch: a barber who sees a colleague has it; one who sees only his own column, and an owner's own day, do not", () => {
    expect(salonOffered(valentin("all"), demo.staff.valentin)).toBe(true);
    expect(salonOffered(valentin([demo.staff.valentin, demo.staff.jevgeni]), demo.staff.valentin)).toBe(true);
    // a barber's login as it starts (legacyRights, round 20 / 055): every column, so the switch is there
    expect(salonOffered(legacyHolder("staff", "login-valentin", demo.staff.valentin), demo.staff.valentin)).toBe(true);
    // narrowed to his own column on «Доступ»: no switch
    expect(salonOffered(valentin([demo.staff.valentin]), demo.staff.valentin)).toBe(false);
    // not even his own column: «Мой день» itself is closed
    expect(salonOffered(valentin([demo.staff.jevgeni]), demo.staff.valentin)).toBe(false);
    // an owner who cuts has the salon's journal for the whole salon
    expect(salonOffered(legacyHolder("owner", "login-boss", demo.staff.renat), demo.staff.renat)).toBe(false);
  });
});

describe("«Весь салон»: what a colleague's visit carries", () => {
  it("a colleague's visit carries the client's name, number and service; no notes, no money", async () => {
    const jev = await book("jevgeni", "12:00", { comment: "звонить после 18", staffNote: "любит покороче" });
    await query("update clients set staff_note = 'постоянный клиент' where id = (select client_id from appointments where id = $1)", [jev.id]);
    const dayOf = async (who: Holder) => salonDayFor(who, demo.staff.valentin, await week(), TUE, TUE);
    const day = await dayOf(valentin("all"));
    const col = day.columns.find((c) => c.staffId === demo.staff.jevgeni)!;
    const v = col.visits[0];
    // «blacklisted»: the mark alone, as every barber is to see it (Renat, 23.12.2026)
    expect(Object.keys(v).sort()).toEqual(["blacklisted", "busyTo", "clientName", "confirmed", "from", "id", "mine", "phone", "services", "source", "status", "to"]);
    expect(v).toMatchObject({ id: jev.id, from: jev.start, to: jev.end, clientName: "Salon Client jevgeni", blacklisted: false, status: "booked", confirmed: false, source: "admin", mine: false });
    expect(v.phone).toMatch(/^\+3725555\d{4}$/);
    expect(v.services).toEqual([expect.objectContaining({ ru: expect.any(String), et: expect.any(String), en: expect.any(String) })]);
    // no notes, no comment, no money anywhere in what leaves
    const text = JSON.stringify(day);
    expect(text).not.toMatch(/note|comment|total|cents/i);
    for (const words of ["звонить после 18", "любит покороче", "постоянный клиент"]) expect(text).not.toContain(words);
    // a login that may not see phones, or the client at all, gets no number, not even a covered one
    for (const right of ["journal.phones", "visit.client_data"]) expect(JSON.stringify(await dayOf(without(valentin("all"), right))), right).not.toMatch(/3725555|•/);
  });

  it("a colleague's time off is its kind, never its note; one he only asked for is not shown", async () => {
    await book("jevgeni", "10:00");
    await addTimeOff(demo.business, { staffId: demo.staff.jevgeni, from: at(TUE, "15:00"), to: at(TUE, "16:00"), kind: "block", note: "зубной" }, ACTOR);
    await addTimeOff(demo.business, { staffId: demo.staff.jevgeni, from: at(TUE, "17:00"), to: at(TUE, "18:00"), kind: "block", note: "просил" }, ACTOR);
    await query("update time_off set status = 'requested' where note = 'просил'");
    const day = salonDayFor(valentin("all"), demo.staff.valentin, await week(), TUE, TUE);
    const col = day.columns.find((c) => c.staffId === demo.staff.jevgeni)!;
    expect(col.blocks).toEqual([{ id: expect.any(String), from: at(TUE, "15:00"), to: at(TUE, "16:00"), kind: "block", requested: false }]);
    expect(JSON.stringify(day)).not.toContain("зубной");
  });

  it("his own column keeps a break he only asked for, marked", async () => {
    // the demo's Valentin is off on this day: a visit gives him his column
    await book("valentin", "12:00");
    await addTimeOff(demo.business, { staffId: demo.staff.valentin, from: at(TUE, "17:00"), to: at(TUE, "18:00"), kind: "block", note: "мой" }, ACTOR);
    await query("update time_off set status = 'requested' where note = 'мой'");
    const day = salonDayFor(valentin("all"), demo.staff.valentin, await week(), TUE, TUE);
    expect(day.columns[0].blocks).toEqual([expect.objectContaining({ kind: "block", requested: true })]);
  });
});

describe("«Весь салон»: a colleague's visit opens and changes like his own (as in Altegio)", () => {
  const NOW = at(TUE, "09:00");
  const me = () => valentin("all");
  const rowOf = async (id: string) => (await query<{ status: string; staff_note: string; total_cents: number }>("select status, staff_note, total_cents from appointments where id = $1", [id]))[0];
  const clientOf = async (id: string) => (await query<{ client_id: string }>("select client_id from appointments where id = $1", [id]))[0].client_id;

  it("whole: his name, his prices, the client's number and note, who is before and after", async () => {
    const jev = await book("jevgeni", "12:00", { comment: "звонить после 18", staffNote: "любит покороче" });
    await book("jevgeni", "14:00", { name: "Next Client" });
    await query("update staff_services set price_cents = 4100 where staff_id = $1 and service_id = $2", [demo.staff.jevgeni, demo.services.clip]);
    const o = await openVisit(query, demo.business, me(), jev.id, NOW);
    expect(o).toMatchObject({ staffId: demo.staff.jevgeni, v: { id: jev.id, start: jev.start, clientName: "Salon Client jevgeni", comment: "звонить после 18", staffNote: "любит покороче" } });
    expect(o!.v.clientPhone).toMatch(/^\+3725555/);
    expect(o!.staffName).toMatch(/\S/);
    expect(o!.offers.find((x) => x.id === demo.services.clip)!.priceCents).toBe(4100);
    expect(o!.near).toContainEqual(expect.objectContaining({ from: at(TUE, "14:00"), name: "Next Client" }));
    expect(o!.near.some((x) => x.from === jev.start)).toBe(false);
    // «1 визит»: with the visit's own barber
    expect(o!.v.clientVisits).toBe(1);
  });

  it("only as much as his login sees: no number without «Показывать номера телефонов», no client without his data", async () => {
    const jev = await book("jevgeni", "12:00");
    expect(JSON.stringify(await openVisit(query, demo.business, without(me(), "journal.phones"), jev.id, NOW))).not.toMatch(/3725555/);
    const bare = (await openVisit(query, demo.business, without(me(), "visit.client_data"), jev.id, NOW))!;
    expect(JSON.stringify(bare)).not.toMatch(/3725555/);
    expect(bare.v.counts).toBeNull();
    expect(bare.v.clientVisits).toBeNull();
    expect((await openVisit(query, demo.business, without(me(), "clients.history"), jev.id, NOW))!.v.clientVisits).toBeNull();
  });

  it("a column he does not see, a day before his limit, or a visit that is gone: nothing to open", async () => {
    const ids = await everyoneBooked();
    const two = valentin([demo.staff.valentin, demo.staff.jevgeni]);
    expect(await openVisit(query, demo.business, two, ids.jevgeni, NOW)).not.toBeNull();
    expect(await openVisit(query, demo.business, two, ids.slava, NOW)).toBeNull();
    const short = valentin("all", { "journal.history": 3 });
    expect(await openVisit(query, demo.business, short, ids.slava, at(addDays(TUE, 3), "09:00"))).not.toBeNull();
    expect(await openVisit(query, demo.business, short, ids.slava, at(addDays(TUE, 4), "09:00"))).toBeNull();
    await adminCancelVisit(demo.business, ids.slava, ACTOR);
    expect(await openVisit(query, demo.business, me(), ids.slava, NOW)).toBeNull();
    for (const id of ["x", "00000000-0000-4000-8000-000000000000"]) expect(await openVisit(query, demo.business, me(), id, NOW), id).toBeNull();
  });

  it("status, note, length, services, price and cancel reach it", async () => {
    const { id } = await book("jevgeni", "12:00");
    const self = demo.staff.valentin;
    const ask = (c: Parameters<typeof barberChange>[4]) => barberChange(demo.business, self, "login-valentin", id, c, me());
    expect(await adminSetStatus(demo.business, id, "arrived", "login-valentin", { byStaffId: self, who: me() })).toBe(true);
    expect(await setVisitNote(demo.business, self, "login-valentin", id, "моё", me())).toBe(true);
    expect(await ask({ durationMin: 90 })).toMatchObject({ ok: true, end: at(TUE, "13:30") });
    expect(await ask({ serviceIds: [demo.services.beard] })).toMatchObject({ ok: true });
    expect(await ask({ prices: { [demo.services.beard]: 1250 } })).toMatchObject({ ok: true });
    expect(await rowOf(id)).toEqual({ status: "arrived", staff_note: "моё", total_cents: 1250 });
    expect(await adminSetStatus(demo.business, id, "booked", "login-valentin", { byStaffId: self, who: me() })).toBe(true);
    expect(await barberCancel(demo.business, self, "login-valentin", id, "заболел", me())).toBe("cancelled");
  });

  it("each with its right, and only in the columns and days he sees", async () => {
    const ids = await everyoneBooked();
    const self = demo.staff.valentin;
    const two = valentin([self, demo.staff.jevgeni]);
    const change = (who: Holder, id: string, c: Parameters<typeof barberChange>[4]) => barberChange(demo.business, self, "login-valentin", id, c, who);
    // Slava's column is not his to see: as if the visit were not there
    expect(await adminSetStatus(demo.business, ids.slava, "arrived", "login-valentin", { byStaffId: self, who: two })).toBe(false);
    expect(await setVisitNote(demo.business, self, "login-valentin", ids.slava, "моё", two)).toBe(false);
    expect(await change(two, ids.slava, { durationMin: 90 })).toMatchObject({ ok: false, code: "not_found" });
    expect(await barberCancel(demo.business, self, "login-valentin", ids.slava, "заболел", two)).toBe("not_found");
    // Jevgeni's is, but not without the right
    expect(await change(without(two, "visit.edit.duration"), ids.jevgeni, { durationMin: 90 })).toMatchObject({ ok: false, code: "forbidden" });
    expect(await change(without(two, "visit.edit.services"), ids.jevgeni, { serviceIds: [demo.services.beard] })).toMatchObject({ ok: false, code: "forbidden" });
    expect(await change(without(two, "visit.edit.price"), ids.jevgeni, { prices: { [demo.services.clip]: 100 } })).toMatchObject({ ok: false, code: "forbidden" });
    expect(await setVisitNote(demo.business, self, "login-valentin", ids.jevgeni, "моё", without(two, "visit.edit.comment"))).toBe(false);
    expect(await barberCancel(demo.business, self, "login-valentin", ids.jevgeni, "заболел", without(two, "visit.delete"))).not.toBe("cancelled");
    // a call without a login is his own column's
    expect(await barberCancel(demo.business, self, "x", ids.jevgeni, "заболел")).toBe("not_found");
    for (const s of ["slava", "jevgeni"]) expect(await rowOf(ids[s]), s).toMatchObject({ status: "booked", staff_note: "" });
  });

  it("the client's card opens from the visit: that barber's visits with him; by itself it stays his own clients' (Review Focus)", async () => {
    const jev = await book("jevgeni", "12:00");
    const client = await clientOf(jev.id);
    expect(await clientCard(query, demo.business, demo.staff.valentin, client, NOW, me())).toBeNull();
    const card = await clientCard(query, demo.business, demo.staff.jevgeni, client, NOW, me(), true);
    expect(card).toMatchObject({ id: client, name: "Salon Client jevgeni" });
    expect(card!.phone).toMatch(/3725555/);
    // a login whose journal hides phones does not get the number this way either
    for (const right of ["journal.phones", "clients.card_contacts"]) {
      const covered = (await clientCard(query, demo.business, demo.staff.jevgeni, client, NOW, without(me(), right), true))!;
      expect(covered.callable, right).toBe(false);
      expect(covered.phone, right).not.toMatch(/3725555\d{4}/);
    }
  });
});

describe("a visit goes to another barber from the barber app (as in Altegio)", () => {
  type Row = { staff_id: string; starts_at: Date; ends_at: Date; status: string; total_cents: number };
  const rowOf = async (id: string) => (await query<Row>("select staff_id, starts_at, ends_at, status, total_cents from appointments where id = $1", [id]))[0];
  const ask = (me: Holder, id: string, c: Parameters<typeof barberChange>[4]) => barberChange(demo.business, demo.staff.valentin, "login-valentin", id, c, me);
  const minutes = (r: Row) => (new Date(r.ends_at).getTime() - new Date(r.starts_at).getTime()) / 60_000;

  it("his own to a colleague, a colleague's to himself, and between two colleagues; the time too", async () => {
    const ids = await everyoneBooked();
    const me = valentin("all");
    expect(await ask(me, ids.valentin, { staffId: demo.staff.jevgeni, start: at(TUE, "14:00") })).toMatchObject({ ok: true, start: at(TUE, "14:00") });
    expect((await rowOf(ids.valentin)).staff_id).toBe(demo.staff.jevgeni);
    // Tuesday is Valentin's day off: asked first, as everywhere
    expect(await ask(me, ids.slava, { staffId: demo.staff.valentin })).toMatchObject({ ok: false, code: "outside_hours" });
    expect(await ask(me, ids.slava, { staffId: demo.staff.valentin, force: true })).toMatchObject({ ok: true, start: at(TUE, "12:00") });
    expect((await rowOf(ids.slava)).staff_id).toBe(demo.staff.valentin);
    expect(await ask(me, ids.milena, { staffId: demo.staff.slava, start: at(TUE, "16:00") })).toMatchObject({ ok: true });
    expect((await rowOf(ids.milena)).staff_id).toBe(demo.staff.slava);
    // the journal's rules hold: nothing on top of another visit
    expect(await ask(me, ids.renat, { staffId: demo.staff.slava, start: at(TUE, "16:00") })).toEqual({ ok: false, code: "overlap", field: undefined });
    expect((await rowOf(ids.renat)).staff_id).toBe(demo.staff.renat);
  });

  it("only among the columns his login sees, and only with the right to move", async () => {
    const ids = await everyoneBooked();
    const two = valentin([demo.staff.valentin, demo.staff.jevgeni]);
    expect(await ask(two, ids.valentin, { staffId: demo.staff.slava, start: at(TUE, "14:00") })).toMatchObject({ ok: false, code: "forbidden" });
    expect(await ask(two, ids.slava, { staffId: demo.staff.valentin, start: at(TUE, "14:00") })).toMatchObject({ ok: false, code: "not_found" });
    expect(await ask(two, ids.valentin, { staffId: demo.staff.jevgeni, start: at(TUE, "14:00") })).toMatchObject({ ok: true });
    const still = without(valentin("all"), "journal.move", "visit.edit.staff_time");
    expect(await ask(still, ids.jevgeni, { start: at(TUE, "17:00") })).toMatchObject({ ok: false, code: "forbidden" });
    expect(await ask(still, ids.jevgeni, { staffId: demo.staff.valentin })).toMatchObject({ ok: false, code: "forbidden" });
    // a call without a login is his own column's, as before
    expect(await barberChange(demo.business, demo.staff.valentin, "x", ids.jevgeni, { start: at(TUE, "17:00") })).toMatchObject({ ok: false, code: "not_found" });
    expect(await barberChange(demo.business, demo.staff.renat, "x", ids.renat, { staffId: demo.staff.slava })).toMatchObject({ ok: false, code: "invalid", field: "staff" });
  });

  it("a visit whose time has passed, and one marked «Пришёл», as Altegio's rights are set for these barbers", async () => {
    const ids = await everyoneBooked();
    const me = valentin("all");
    await query("update appointments set status = 'arrived' where id = any($1::uuid[])", [[ids.jevgeni, ids.valentin]]);
    expect(await ask(me, ids.jevgeni, { staffId: demo.staff.slava, start: at(TUE, "14:00") })).toMatchObject({ ok: true });
    expect(await rowOf(ids.jevgeni)).toMatchObject({ staff_id: demo.staff.slava, status: "arrived" });
    // without «Изменять записи со статусом «Клиент пришел»» it stays
    expect(await ask(without(me, "visit.edit.arrived"), ids.valentin, { start: at(TUE, "15:00") })).toMatchObject({ ok: false, code: "forbidden" });
    // and what his login may not look back at is not there
    const short = valentin("all", { "journal.history": 1 });
    const old = await book("slava", "18:00");
    await query("update appointments set starts_at = now() - interval '5 days', ends_at = now() - interval '5 days' + interval '1 hour', blocked_until = now() - interval '5 days' + interval '1 hour' where id = $1", [old.id]);
    expect(await ask(short, old.id, { start: at(TUE, "18:00") })).toMatchObject({ ok: false, code: "not_found" });
  });

  it("with a barber who has another time and price it takes his, and «Вернуть» brings back what it was, to the minute", async () => {
    await query("update staff_services set duration_min = 30, price_cents = 1500 where staff_id = $1 and service_id = $2", [demo.staff.jevgeni, demo.services.clip]);
    const v = await book("valentin", "12:00");
    const me = valentin("all");
    const was = await rowOf(v.id);
    expect(await ask(me, v.id, { staffId: demo.staff.jevgeni })).toMatchObject({ ok: true });
    const there = await rowOf(v.id);
    expect([minutes(there), there.total_cents]).toEqual([30, 1500]);
    expect(await ask(me, v.id, { staffId: demo.staff.valentin, start: at(TUE, "12:00"), force: true })).toMatchObject({ ok: true });
    expect(await rowOf(v.id)).toEqual(was);
    // set by hand to just that barber's usual time: it is still what it was before when it comes back
    expect(await ask(me, v.id, { durationMin: 30 })).toMatchObject({ ok: true });
    expect(await ask(me, v.id, { staffId: demo.staff.jevgeni })).toMatchObject({ ok: true });
    expect(await ask(me, v.id, { staffId: demo.staff.valentin, force: true })).toMatchObject({ ok: true });
    expect(minutes(await rowOf(v.id))).toBe(30);
  });

  it("a service the other barber does not do is refused", async () => {
    await query("delete from staff_services where staff_id = $1 and service_id = $2", [demo.staff.slava, demo.services.clip]);
    const v = await book("valentin", "12:00");
    expect(await ask(valentin("all"), v.id, { staffId: demo.staff.slava, force: true })).toMatchObject({ ok: false, code: "not_offered" });
    expect(await barberFreeStarts(query, demo.business, demo.staff.valentin, TUE, { visitId: v.id, staffId: demo.staff.slava }, at(TUE, "08:00"), valentin("all"))).toEqual({ ok: false, code: "not_offered" });
  });

  it("the free times for it are the other barber's, with his time and price; no phone in who else is there", async () => {
    await query("update staff_services set duration_min = 30, price_cents = 1500 where staff_id = $1 and service_id = $2", [demo.staff.jevgeni, demo.services.clip]);
    const ids = await everyoneBooked();
    const me = valentin("all");
    const now = at(TUE, "08:00");
    await query("insert into staff_day_overrides (staff_id, day, intervals) values ($1, $2, '[[\"10:00\",\"20:00\"]]'::jsonb) on conflict (staff_id, day) do update set intervals = excluded.intervals", [demo.staff.valentin, TUE]);
    const own = await barberFreeStarts(query, demo.business, demo.staff.valentin, TUE, { visitId: ids.valentin }, now, me);
    expect(own.ok && own.starts.map((s) => s.start)).toContain(at(TUE, "12:00"));
    expect(own.ok && own.lines).toBeUndefined();
    const his = await barberFreeStarts(query, demo.business, demo.staff.valentin, TUE, { visitId: ids.valentin, staffId: demo.staff.jevgeni }, now, me);
    if (!his.ok) throw new Error(his.code);
    expect(his.starts.map((s) => s.start)).not.toContain(at(TUE, "12:00"));
    expect(his.lines).toEqual([{ id: demo.services.clip, minutes: 30, cents: 1500 }]);
    expect(his.durationMin).toBe(30);
    expect(his.busy).toContainEqual(expect.objectContaining({ from: at(TUE, "12:00"), name: "Salon Client jevgeni" }));
    expect(JSON.stringify(his)).not.toMatch(/3725555|phone/);
    expect(await barberFreeDays(query, demo.business, demo.staff.valentin, TUE.slice(0, 7), { visitId: ids.valentin, staffId: demo.staff.jevgeni }, now, me)).toContain(TUE);
    // a colleague's visit: its own barber's times, for its length too; nothing where he may not look or change
    expect(await barberFreeStarts(query, demo.business, demo.staff.valentin, TUE, { visitId: ids.slava }, now, me)).toMatchObject({ ok: true });
    const still = without(me, "journal.move", "visit.edit.staff_time");
    expect(await barberFreeStarts(query, demo.business, demo.staff.valentin, TUE, { visitId: ids.slava }, now, still)).toMatchObject({ ok: true });
    for (const who of [valentin([demo.staff.valentin]), without(still, "visit.edit.duration")]) {
      expect(await barberFreeStarts(query, demo.business, demo.staff.valentin, TUE, { visitId: ids.slava }, now, who)).toEqual({ ok: false, code: "not_found" });
      expect(await barberFreeStarts(query, demo.business, demo.staff.valentin, TUE, { visitId: ids.valentin, staffId: demo.staff.slava }, now, who)).toEqual({ ok: false, code: "not_found" });
      expect(await barberFreeDays(query, demo.business, demo.staff.valentin, TUE.slice(0, 7), { visitId: ids.slava }, now, who)).toEqual([]);
    }
  });

  it("who it can go to: the working barbers his login sees; nobody without the right, or when he is the only one", async () => {
    const names = async (me: Holder) => (await salonBarbers(query, demo.business.id, me)).map((b) => slugOf(b.id));
    expect(await names(valentin("all"))).toEqual(["jevgeni", "slava", "renat", "valentin", "milena"]);
    expect(await names(valentin([demo.staff.valentin, demo.staff.slava]))).toEqual(["slava", "valentin"]);
    expect(await names(valentin([demo.staff.valentin]))).toEqual([]);
    expect(await names(without(valentin("all"), "journal.move", "visit.edit.staff_time"))).toEqual([]);
    // off the online booking he still works; switched off he does not
    await query("update staff set bookable = false where id = $1", [demo.staff.renat]);
    await query("update staff set active = false where id = $1", [demo.staff.milena]);
    expect(await names(valentin("all"))).toEqual(["jevgeni", "slava", "renat", "valentin"]);
    const v = await book("valentin", "12:00");
    const me = valentin("all");
    expect(await ask(me, v.id, { staffId: demo.staff.milena, force: true })).toEqual({ ok: false, code: "invalid", field: "staff" });
    expect(await barberFreeStarts(query, demo.business, demo.staff.valentin, TUE, { visitId: v.id, staffId: demo.staff.milena }, at(TUE, "08:00"), me)).toEqual({ ok: false, code: "not_found" });
    expect(await ask(me, v.id, { staffId: demo.staff.renat, force: true })).toMatchObject({ ok: true });
  });

  it("time off a colleague has only asked for is not shown, and no start is offered over it", async () => {
    const v = await book("valentin", "12:00");
    const me = valentin("all");
    for (const [status, from, to] of [["requested", "13:00", "14:00"], ["approved", "16:00", "17:00"]] as const)
      await query("insert into time_off (staff_id, starts_at, ends_at, kind, status, note) values ($1, $2, $3, 'block', $4, 'private')", [demo.staff.jevgeni, new Date(at(TUE, from)), new Date(at(TUE, to)), status]);
    const his = await barberFreeStarts(query, demo.business, demo.staff.valentin, TUE, { visitId: v.id, staffId: demo.staff.jevgeni }, at(TUE, "08:00"), me);
    if (!his.ok) throw new Error(his.code);
    expect(his.busy).toEqual([{ from: at(TUE, "16:00"), to: at(TUE, "17:00"), name: null }]);
    const starts = his.starts.map((s) => s.start);
    expect(starts).not.toContain(at(TUE, "13:00"));
    expect(starts).not.toContain(at(TUE, "16:00"));
    expect(starts).toContain(at(TUE, "14:00"));
  });
});
