/**
 * «Мой день | Весь салон» in the barber app (round 20, item 7; Review Focus
 * 5): the whole salon's day as one login may see it, cut on the server
 * before it leaves. His own column first, then the journal's order; only the
 * columns of «Просматривать расписание и записи сотрудников» (journal.staff);
 * a colleague's visit is its time, services, client's name and status, never
 * a phone; and nothing the barber app asks about a visit reaches a
 * colleague's. Fake people only; a fixed Tuesday, never today.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { loadCalendar } from "@/lib/admin/calendar";
import { weekStart } from "@/lib/admin/grid";
import { adminCreateVisit, adminSetStatus, addTimeOff, type AdminVisitInput } from "@/lib/admin/visits";
import type { Holder } from "@/lib/auth/rights";
import { legacyHolder } from "@/lib/auth/rights-store";
import { barberCancel, barberMove } from "@/lib/barber/book";
import { clientCard, setVisitNote } from "@/lib/barber/clients";
import { salonDayFor, salonOffered } from "@/lib/barber/salon";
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

  it("his own column is there on a day he is off; a colleague who is off and has nobody has none", async () => {
    await book("jevgeni", "12:00");
    for (const s of ["valentin", "slava", "renat", "milena"]) {
      await query("insert into staff_day_overrides (staff_id, day, intervals) values ($1, $2, '[]'::jsonb) on conflict (staff_id, day) do update set intervals = excluded.intervals", [demo.staff[s], TUE]);
    }
    const day = salonDayFor(valentin("all"), demo.staff.valentin, await week(), TUE, TUE);
    expect(day.columns.map((c) => slugOf(c.staffId))).toEqual(["valentin", "jevgeni"]);
    expect(day.columns[0]).toMatchObject({ mine: true, windows: [], visits: [] });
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
  it("a colleague's visit carries client name and service, no phone field at all", async () => {
    const jev = await book("jevgeni", "12:00", { comment: "звонить после 18", staffNote: "любит покороче" });
    await query("update clients set staff_note = 'постоянный клиент' where id = (select client_id from appointments where id = $1)", [jev.id]);
    const day = salonDayFor(valentin("all"), demo.staff.valentin, await week(), TUE, TUE);
    const col = day.columns.find((c) => c.staffId === demo.staff.jevgeni)!;
    const v = col.visits[0];
    // «blacklisted»: the mark alone, as every barber is to see it (Renat, 23.12.2026)
    expect(Object.keys(v).sort()).toEqual(["blacklisted", "clientName", "confirmed", "from", "id", "mine", "services", "source", "status", "to"]);
    expect(v).toMatchObject({ id: jev.id, from: jev.start, to: jev.end, clientName: "Salon Client jevgeni", blacklisted: false, status: "booked", confirmed: false, source: "admin", mine: false });
    expect(v.services).toEqual([expect.objectContaining({ ru: expect.any(String), et: expect.any(String), en: expect.any(String) })]);
    // no phone, no notes, no comment, no money anywhere in what leaves
    const text = JSON.stringify(day);
    expect(text).not.toMatch(/3725555/);
    expect(text).not.toMatch(/phone|note|comment|total|cents/i);
    for (const words of ["звонить после 18", "любит покороче", "постоянный клиент"]) expect(text).not.toContain(words);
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
    await addTimeOff(demo.business, { staffId: demo.staff.valentin, from: at(TUE, "17:00"), to: at(TUE, "18:00"), kind: "block", note: "мой" }, ACTOR);
    await query("update time_off set status = 'requested' where note = 'мой'");
    const day = salonDayFor(valentin("all"), demo.staff.valentin, await week(), TUE, TUE);
    expect(day.columns[0].blocks).toEqual([expect.objectContaining({ kind: "block", requested: true })]);
  });
});

describe("«Весь салон»: a colleague's visit is look, don't touch", () => {
  it("a visit sheet request for a column outside the scope → not found", async () => {
    const ids = await everyoneBooked();
    const me = valentin([demo.staff.valentin, demo.staff.jevgeni]);
    const day = salonDayFor(me, demo.staff.valentin, await week(), TUE, TUE);
    // Slava's visit is nowhere in his salon: there is nothing to open
    expect(day.columns.flatMap((c) => c.visits).map((v) => v.id)).not.toContain(ids.slava);
    // and what the barber app asks about a visit is his own column's only: a colleague's, seen or not, is not found
    for (const s of ["slava", "jevgeni"]) {
      const id = ids[s];
      expect(await adminSetStatus(demo.business, id, "arrived", "login-valentin", { onlyStaffId: demo.staff.valentin, who: me }), s).toBe(false);
      expect(await barberMove(demo.business, demo.staff.valentin, "login-valentin", id, at(TUE, "15:00"), true, me), s).toMatchObject({ ok: false, code: "not_found" });
      expect(await barberCancel(demo.business, demo.staff.valentin, "login-valentin", id, "заболел", me), s).toBe("not_found");
      expect(await setVisitNote(demo.business, demo.staff.valentin, "login-valentin", id, "моё", me), s).toBe(false);
      const [{ client_id }] = await query<{ client_id: string }>("select client_id from appointments where id = $1", [id]);
      expect(await clientCard(query, demo.business, demo.staff.valentin, client_id, at(TUE, "09:00"), me), s).toBeNull();
    }
    // nothing changed in either column
    const rows = await query<{ status: string; staff_note: string; starts_at: Date }>("select status, staff_note, starts_at from appointments where id = any($1::uuid[])", [[ids.slava, ids.jevgeni]]);
    expect(rows.map((r) => [r.status, r.staff_note, new Date(r.starts_at).getTime()])).toEqual([
      ["booked", "", at(TUE, "12:00")],
      ["booked", "", at(TUE, "12:00")],
    ]);
  });
});
