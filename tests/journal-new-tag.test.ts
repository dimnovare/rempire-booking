/**
 * «new» on a visit (Dim, round 23, 18.12.2026): the journal's tile and the
 * visit's window tag the client's first visit in this business, read with
 * the visits themselves (src/lib/admin/calendar.ts, FIRST_VISIT_SQL). A visit
 * before it counts only if it took place: a cancelled one and a no-show do
 * not. Fake people only.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { loadCalendar, loadVisitData } from "@/lib/admin/calendar";
import { adminCancelVisit, adminCreateVisit, adminSetStatus } from "@/lib/admin/visits";
import { closeDb, query } from "@/lib/db";
import { zonedToUtc } from "@/lib/tz";
import { freshDemo, type Demo } from "./helpers";

const TZ = "Europe/Tallinn";
const at = (date: string, time: string) => zonedToUtc(date, time, TZ);
const MON = "2026-11-16";
const TUE = "2026-11-17";
const WED = "2026-11-18";
const ACTOR = "test-admin";

let demo: Demo;
beforeEach(async () => {
  demo = await freshDemo();
});
afterAll(closeDb);

let n = 0;
/** A visit made at the front desk for a client known by his phone (the same phone: the same client); forced, so the hours do not matter. */
async function book(staff: string, date: string, time: string, name: string, phone: string): Promise<string> {
  const r = await adminCreateVisit(
    demo.business,
    { staffId: demo.staff[staff], start: at(date, time), serviceIds: [demo.services.clip], name, phone, idempotencyKey: `new-tag-key-${++n}-${Math.random()}`, force: true },
    ACTOR,
  );
  if (!r.ok) throw new Error(`not booked: ${r.code}`);
  return r.id;
}
/** Each visit of the three days: is it his first one here. */
async function tags(): Promise<Record<string, boolean>> {
  const cal = await loadCalendar(query, demo.business, MON, 3);
  return Object.fromEntries(cal.visits.map((v) => [v.id, v.firstVisit]));
}

describe("«new»: the client's first visit here", () => {
  it("his first visit has it; the next one, once the first took place, has not; nor while the first is still ahead of him", async () => {
    const first = await book("renat", TUE, "12:00", "New Tag One", "+372 5555 0971");
    const next = await book("slava", WED, "12:00", "New Tag One", "+372 5555 0971");
    // (a booked first visit counts already, as for «Последний визит» in the visit window: his next one is not his first)
    expect(await tags()).toEqual({ [first]: true, [next]: false });
    expect(await adminSetStatus(demo.business, first, "done", ACTOR)).toBe(true);
    expect(await tags()).toEqual({ [first]: true, [next]: false });
    // and the window of «Записи», which reads one visit on its own, says the same
    expect((await loadVisitData(query, demo.business, first))?.visits[0].firstVisit).toBe(true);
    expect((await loadVisitData(query, demo.business, next))?.visits[0].firstVisit).toBe(false);
  });

  it("a cancelled visit before it does not count: the later one is still his first", async () => {
    const gone = await book("renat", MON, "12:00", "New Tag Two", "+372 5555 0972");
    const later = await book("renat", TUE, "15:00", "New Tag Two", "+372 5555 0972");
    expect(await tags()).toEqual({ [gone]: true, [later]: false });
    expect(await adminCancelVisit(demo.business, gone, ACTOR)).toBe("cancelled");
    // (the cancelled one is not on the grid at all)
    expect(await tags()).toEqual({ [later]: true });
    // its own window («Записи» opens a cancelled visit) still reads it as his first: nothing took place before it
    expect((await loadVisitData(query, demo.business, gone))?.visits[0].firstVisit).toBe(true);
  });

  it("a no-show before it does not count: the later one is still his first", async () => {
    const missed = await book("jevgeni", MON, "12:00", "New Tag Three", "+372 5555 0973");
    const later = await book("jevgeni", WED, "15:00", "New Tag Three", "+372 5555 0973");
    expect(await adminSetStatus(demo.business, missed, "no_show", ACTOR)).toBe(true);
    // both tagged: he has not been here yet
    expect(await tags()).toEqual({ [missed]: true, [later]: true });
    // he came after all: the later visit is his second
    expect(await adminSetStatus(demo.business, missed, "done", ACTOR)).toBe(true);
    expect(await tags()).toEqual({ [missed]: true, [later]: false });
  });

  it("another client's visit before it does not count", async () => {
    const own = await book("renat", TUE, "16:00", "New Tag Four", "+372 5555 0974");
    const other = await book("renat", TUE, "10:00", "New Tag One", "+372 5555 0971");
    expect(await adminSetStatus(demo.business, other, "done", ACTOR)).toBe(true);
    expect(await tags()).toEqual({ [own]: true, [other]: true });
  });

  it("a client who came over from Altegio is never tagged: his visits there did not come with him (Dim, 29.12.2026)", async () => {
    const over = await book("renat", TUE, "12:00", "New Tag Five", "+372 5555 0975");
    const fresh = await book("renat", TUE, "15:00", "New Tag Six", "+372 5555 0976");
    expect(await tags()).toEqual({ [over]: true, [fresh]: true });
    await query("update clients set source = 'import' where phone_e164 = '+37255550975'");
    expect(await tags()).toEqual({ [over]: false, [fresh]: true });
    expect((await loadVisitData(query, demo.business, over))?.visits[0].firstVisit).toBe(false);
    expect((await loadVisitData(query, demo.business, fresh))?.visits[0].firstVisit).toBe(true);
  });

  it("nor is a card that an imported one was merged into: he is the same old client under a new number", async () => {
    const now = await book("renat", TUE, "12:00", "New Tag Seven", "+372 5555 0977");
    await query(
      `insert into clients (business_id, name, phone_e164, source, merged_into)
       select $1, 'New Tag Seven', '+37255550978', 'import', id from clients where phone_e164 = '+37255550977'`,
      [demo.business.id],
    );
    expect(await tags()).toEqual({ [now]: false });
  });

  it("a visit without a client cannot be: the database refuses one (001: client_id not null), so no tile goes without the question", async () => {
    const [loc] = await query<{ location_id: string }>("select location_id from staff where id = $1", [demo.staff.renat]);
    await expect(
      query(
        `insert into appointments (business_id, location_id, staff_id, client_id, starts_at, ends_at, blocked_until)
         values ($1, $2, $3, null, $4, $5, $5)`,
        [demo.business.id, loc.location_id, demo.staff.renat, new Date(at(TUE, "12:00")), new Date(at(TUE, "12:30"))],
      ),
    ).rejects.toThrow();
    expect(await tags()).toEqual({});
  });
});
