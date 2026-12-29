/**
 * What a visit says about its client (Renat, 23.12.2026): the salon's
 * blacklist (065; src/lib/blacklist.ts), how often he did not come,
 * cancelled or moved (src/lib/client-marks.ts), and a late cancel or move
 * (src/lib/late.ts). Fake people only.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { calendarFor, loadCalendar, loadVisitData } from "@/lib/admin/calendar";
import { cleanChanges, defaultChanges } from "@/lib/admin/change-filter";
import { listChanges } from "@/lib/admin/change-log";
import { anonymiseClient, clientDetail } from "@/lib/admin/clients";
import { visitExtras } from "@/lib/admin/visit-window";
import { adminCancelVisit, adminCreateVisit, adminSetStatus, adminUpdateVisit } from "@/lib/admin/visits";
import type { Holder } from "@/lib/auth/rights";
import { legacyHolder } from "@/lib/auth/rights-store";
import { loadAvailability } from "@/lib/availability";
import { barberDaysFor, loadBarberDays } from "@/lib/barber/day";
import { clientCard } from "@/lib/barber/clients";
import { salonDayFor } from "@/lib/barber/salon";
import { REASON_MAX, setBlacklist } from "@/lib/blacklist";
import { book } from "@/lib/booking";
import { moveByClient } from "@/lib/client-move";
import { clientCounts, clientVisits } from "@/lib/client-marks";
import { MARK_WORDS } from "@/lib/client-marks-text";
import { closeDb, query } from "@/lib/db";
import { isLate } from "@/lib/late";
import { pushText } from "@/lib/push-kinds";
import { DEFAULT_SETTINGS, readSettings } from "@/lib/settings";
import { cancelByClient } from "@/lib/visits";
import { freshDemo, zonedToUtc, type Demo } from "./helpers";

const TZ = "Europe/Tallinn";
const at = (date: string, time: string) => zonedToUtc(date, time, TZ);
const NOW = at("2026-11-16", "10:00");
const DAY = "2026-11-17";
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const REASON = "Не пришёл два раза, не предупредил";

let demo: Demo;
let slava: Holder & { id: string };
let jevgeni: Holder & { id: string };
let owner: Holder & { id: string };
let desk: Holder & { id: string };
beforeEach(async () => {
  demo = await freshDemo();
  slava = await login("staff", "Slava", "slava");
  jevgeni = await login("staff", "", "jevgeni");
  owner = await login("owner", "Owner");
  desk = await login("admin", "Desk");
});
afterAll(closeDb);

async function login(role: "owner" | "admin" | "staff", name: string, staff?: string) {
  const staffId = staff ? demo.staff[staff] : null;
  const [u] = await query<{ id: string }>("insert into users (business_id, email, name, role, staff_id) values ($1, $2, $3, $4, $5) returning id", [
    demo.business.id,
    `marks-${staff ?? role}@example.test`,
    name,
    role,
    staffId,
  ]);
  return legacyHolder(role, u.id, staffId);
}
const without = <H extends Holder>(h: H, ...off: string[]): H => ({ ...h, rights: { ...h.rights, on: new Set([...h.rights.on].filter((k) => !off.includes(k))) } });

let n = 0;
async function visit(staff = "slava", date = DAY, time = "12:00", phone = "+372 5555 0901", name = "Marks Client") {
  const r = await adminCreateVisit(
    demo.business,
    { staffId: demo.staff[staff], start: at(date, time), serviceIds: [demo.services.clip], name, phone, idempotencyKey: `marks-${++n}-${Math.random()}`, force: true },
    desk.id,
  );
  if (!r.ok) throw new Error(`booking failed: ${r.code}`);
  const [a] = await query<{ client_id: string }>("select client_id from appointments where id = $1", [r.id]);
  return { id: r.id, client: a.client_id };
}
/** A visit the client booked himself, with his link. */
async function online(start: number, phone = "+372 5555 0911") {
  const input = { serviceIds: [demo.services.clip], staffId: demo.staff.slava, startsAt: iso(start), name: "Online Client", phone, email: null, comment: "", locale: "ru" as const, smsReminder: false, idempotencyKey: `marks-online-${Math.random()}` };
  const r = await book(query, demo.business, input, { now: NOW });
  if (!r.ok || !r.manageToken) throw new Error(`book: ${JSON.stringify(r)}`);
  const [a] = await query<{ id: string; client_id: string }>("select id, client_id from appointments order by created_at desc limit 1");
  return { token: r.manageToken, id: a.id, client: a.client_id };
}
async function free(date: string): Promise<number[]> {
  const r = await loadAvailability(query, { business: demo.business, serviceIds: [demo.services.clip], staffId: demo.staff.slava, from: date, days: 1, now: NOW });
  return r.days[0]?.slots.map((s) => s.start) ?? [];
}
const marks = async (client: string) => (await query("select blacklisted_at, blacklisted_by, blacklisted_by_name, blacklist_reason from clients where id = $1", [client]))[0];
const EMPTY = { blacklisted_at: null, blacklisted_by: null, blacklisted_by_name: "", blacklist_reason: "" };
const log = (action: string) => query<{ actor: string; after: Record<string, unknown> }>("select actor, after from audit where action = $1 order by id", [action]);

describe("the blacklist", () => {
  it("a barber adds a client of his: every barber sees why, by whom and when, on the day, in the salon, on the card", async () => {
    const v = await visit();
    await visit("jevgeni", DAY, "15:00");
    expect(await setBlacklist(demo.business, slava, v.client, `  Не пришёл два раза,\n не предупредил `, demo.staff.slava, NOW)).toBe("ok");
    expect(await marks(v.client)).toMatchObject({ blacklisted_by: slava.id, blacklisted_by_name: "Slava", blacklist_reason: REASON });

    const mark = { reason: REASON, by: "Slava", at: NOW };
    const his = barberDaysFor(jevgeni, demo.staff.jevgeni, await loadBarberDays(query, demo.business, demo.staff.jevgeni, DAY, 1), DAY);
    expect(his[0].visits.map((x) => x.blacklist)).toEqual([mark]);
    const cal = await loadCalendar(query, demo.business, DAY, 1);
    expect(calendarFor(owner, cal, DAY).visits.map((x) => x.blacklist)).toEqual([mark, mark]);
    expect(calendarFor(owner, (await loadVisitData(query, demo.business, v.id))!, DAY).visits[0].blacklist).toEqual(mark);
    // «Весь салон»: the mark alone, not the reason
    const salon = JSON.stringify(salonDayFor(jevgeni, demo.staff.jevgeni, cal, DAY, DAY));
    expect(salon).toContain('"blacklisted":true');
    expect(salon).not.toContain(REASON);
    // the card says whether this login may take him off
    expect((await clientCard(query, demo.business, demo.staff.slava, v.client, NOW, slava))!.blacklist).toEqual({ ...mark, mine: true });
    expect((await clientCard(query, demo.business, demo.staff.jevgeni, v.client, NOW, jevgeni))!.blacklist).toEqual({ ...mark, mine: false });
    expect((await clientDetail(query, demo.business, v.client, NOW, owner))!.blacklist).toEqual({ ...mark, mine: true });
  });

  it("only who added him or the owner takes him off; the first words stay when another adds him again", async () => {
    const v = await visit();
    await visit("jevgeni", DAY, "15:00");
    await setBlacklist(demo.business, slava, v.client, REASON, demo.staff.slava, NOW);
    expect(await setBlacklist(demo.business, jevgeni, v.client, "Другое", demo.staff.jevgeni)).toBe("ok");
    expect(await marks(v.client)).toMatchObject({ blacklist_reason: REASON, blacklisted_by: slava.id });
    expect(await setBlacklist(demo.business, jevgeni, v.client, null, demo.staff.jevgeni)).toBe("forbidden");
    expect(await setBlacklist(demo.business, desk, v.client, null)).toBe("forbidden");
    expect(await marks(v.client)).toMatchObject({ blacklist_reason: REASON });
    expect(await setBlacklist(demo.business, slava, v.client, null, demo.staff.slava)).toBe("ok");
    expect(await marks(v.client)).toEqual(EMPTY);
    // a login with no name is called as its barber; the owner takes anyone off
    await setBlacklist(demo.business, jevgeni, v.client, "Хамил", demo.staff.jevgeni);
    const [s] = await query<{ display_name: string }>("select display_name from staff where id = $1", [demo.staff.jevgeni]);
    expect(await marks(v.client)).toMatchObject({ blacklisted_by_name: s.display_name });
    expect(await setBlacklist(demo.business, owner, v.client, null)).toBe("ok");
    expect(await marks(v.client)).toEqual(EMPTY);
    expect(await setBlacklist(demo.business, owner, v.client, null)).toBe("ok");
  });

  it("no reason, another barber's client, no right, no such client: nothing is written", async () => {
    const v = await visit();
    expect(await setBlacklist(demo.business, slava, v.client, " \n ", demo.staff.slava)).toBe("reason");
    expect(await setBlacklist(demo.business, jevgeni, v.client, REASON, demo.staff.jevgeni)).toBe("not_found");
    expect(await setBlacklist(demo.business, without(slava, "clients.note.edit"), v.client, REASON, demo.staff.slava)).toBe("forbidden");
    expect(await setBlacklist(demo.business, without(slava, "visit.client_data"), v.client, REASON, demo.staff.slava)).toBe("forbidden");
    expect(await setBlacklist(demo.business, slava, "not-a-uuid", REASON, demo.staff.slava)).toBe("not_found");
    expect(await marks(v.client)).toEqual(EMPTY);
    expect(await log("blacklist_add")).toEqual([]);
    // a long one is cut
    await setBlacklist(demo.business, slava, v.client, "х".repeat(900), demo.staff.slava);
    expect(((await marks(v.client)) as { blacklist_reason: string }).blacklist_reason).toHaveLength(REASON_MAX);
  });

  it("a login without the client's data sees no mark", async () => {
    const v = await visit();
    await setBlacklist(demo.business, slava, v.client, REASON, demo.staff.slava);
    const blind = without(slava, "visit.client_data");
    expect(barberDaysFor(blind, demo.staff.slava, await loadBarberDays(query, demo.business, demo.staff.slava, DAY, 1), DAY)[0].visits[0].blacklist).toBeNull();
    const cal = await loadCalendar(query, demo.business, DAY, 1);
    expect(calendarFor(blind, cal, DAY).visits[0].blacklist).toBeNull();
    expect(JSON.stringify(salonDayFor(blind, demo.staff.slava, cal, DAY, DAY))).not.toContain('"blacklisted":true');
    expect((await clientDetail(query, demo.business, v.client, NOW, without(desk, "visit.client_data")))!.blacklist).toBeNull();
  });

  it("the client books online as before", async () => {
    const [a] = await free(DAY);
    const v = await online(a);
    await setBlacklist(demo.business, slava, v.client, REASON, demo.staff.slava);
    const again = await online((await free("2026-11-18"))[0]);
    expect(again.client).toBe(v.client);
  });

  it("the change log says who and that it happened, never the reason; anonymising takes him off", async () => {
    const v = await visit();
    await setBlacklist(demo.business, slava, v.client, REASON, demo.staff.slava);
    expect(await log("blacklist_add")).toEqual([{ actor: slava.id, after: { by: "barber", staff_id: demo.staff.slava, length: REASON.length } }]);
    const rows = (await listChanges(query, demo.business, cleanChanges({ ...defaultChanges("2026-11-23"), from: "2025-01-01", to: "2027-12-31", entities: ["client"] }), owner)).rows;
    const row = rows.find((r) => r.action === "blacklist_add")!;
    expect(row).toMatchObject({ entityId: v.client, author: { kind: "login", name: "Slava" } });
    expect(JSON.stringify(rows)).not.toContain(REASON);

    await adminSetStatus(demo.business, v.id, "done", desk.id);
    expect(await anonymiseClient(demo.business, v.client, owner.id, owner, at("2026-12-20", "12:00"))).toMatchObject({ ok: true });
    expect(await marks(v.client)).toEqual(EMPTY);
    expect(await setBlacklist(demo.business, owner, v.client, REASON)).toBe("not_found");
    await expect(query("update clients set blacklisted_at = now() where id = $1", [v.client])).rejects.toThrow(/clients_blacklist_anon_check/);
  });
});

describe("how often he did not come, cancelled or moved", () => {
  it("counts the whole salon and only what he did himself; late ones again as late", async () => {
    const [a, b] = [await free(DAY), await free("2026-11-18")];
    // moved in good time, then late; cancelled late
    const one = await online(a[0]);
    expect(await moveByClient(demo.business, one.token, { startsAt: iso(b[0]) }, NOW)).toMatchObject({ ok: true });
    expect(await moveByClient(demo.business, one.token, { startsAt: iso(b[4]) }, b[0] - HOUR)).toMatchObject({ ok: true });
    expect(await cancelByClient(demo.business, one.token, b[4] - HOUR)).toBe("cancelled");
    // cancelled in good time
    const two = await online(a[0]);
    expect(await cancelByClient(demo.business, two.token, NOW)).toBe("cancelled");
    // the salon's own moves and cancels are not his
    const three = await visit("jevgeni", DAY, "15:00", "+372 5555 0911");
    await adminUpdateVisit(demo.business, three.id, { start: at(DAY, "16:00"), force: true }, desk.id);
    await adminCancelVisit(demo.business, three.id, desk.id);
    // did not come, with another barber
    const four = await visit("jevgeni", "2026-11-12", "12:00", "+372 5555 0911");
    await adminSetStatus(demo.business, four.id, "no_show", desk.id);
    expect(new Set([one.client, two.client, three.client, four.client]).size).toBe(1);

    const want = { noShows: 1, cancelled: 2, moved: 2, late: 2 };
    expect((await clientCounts(query, demo.business.id, [one.client, one.client])).get(one.client)).toEqual(want);
    expect((await clientCounts(query, demo.business.id, [])).size).toBe(0);

    // on his next visit: the barber's day and the journal; not without the right to his history
    await visit("slava", "2026-11-19", "12:00", "+372 5555 0911");
    const days = await loadBarberDays(query, demo.business, demo.staff.slava, "2026-11-19", 1);
    expect(barberDaysFor(slava, demo.staff.slava, days, DAY)[0].visits[0].counts).toEqual(want);
    expect(barberDaysFor(without(slava, "clients.history"), demo.staff.slava, days, DAY)[0].visits[0].counts).toBeNull();
    const cal = await loadCalendar(query, demo.business, "2026-11-19", 1);
    expect(calendarFor(owner, cal, DAY).visits[0].counts).toEqual(want);
    expect(calendarFor(without(desk, "clients.history"), cal, DAY).visits[0].counts).toBeNull();
    // another client has none
    await visit("jevgeni", "2026-11-19", "12:00", "+372 5555 0912", "New Client");
    const other = (await loadCalendar(query, demo.business, "2026-11-19", 1)).visits.find((x) => x.clientName === "New Client")!;
    expect(other.counts).toBeNull();
  });

  it("«8 визитов» comes with the day: the barber's own with him there, the whole salon's in the journal, no cancelled one; only with the right to his history", async () => {
    const phone = "+372 5555 0921";
    const first = await visit("slava", "2026-11-12", "12:00", phone);
    await visit("jevgeni", "2026-11-13", "12:00", phone);
    const off = await visit("slava", "2026-11-14", "12:00", phone);
    await adminCancelVisit(demo.business, off.id, desk.id);
    await visit("slava", "2026-11-19", "12:00", phone);
    expect((await clientVisits(query, demo.business.id, [first.client, first.client])).get(first.client)).toBe(3);
    expect((await clientVisits(query, demo.business.id, [])).size).toBe(0);

    const days = await loadBarberDays(query, demo.business, demo.staff.slava, "2026-11-19", 1);
    expect(barberDaysFor(slava, demo.staff.slava, days, DAY)[0].visits[0].clientVisits).toBe(2);
    // the same number as on the client's card
    expect((await clientCard(query, demo.business, demo.staff.slava, first.client, NOW, slava))!.count).toBe(2);
    expect(barberDaysFor(without(slava, "clients.history"), demo.staff.slava, days, DAY)[0].visits[0].clientVisits).toBeNull();
    expect(barberDaysFor(without(slava, "visit.client_data"), demo.staff.slava, days, DAY)[0].visits[0].clientVisits).toBeNull();
    // who only looks for free time does not ask
    expect((await loadBarberDays(query, demo.business, demo.staff.slava, "2026-11-19", 1, false))[0].visits[0]).toMatchObject({ clientVisits: null, counts: null });

    const cal = await loadCalendar(query, demo.business, "2026-11-19", 1);
    expect(calendarFor(owner, cal, DAY).visits[0].clientVisits).toBe(3);
    expect(calendarFor(without(desk, "clients.history"), cal, DAY).visits[0].clientVisits).toBeNull();
    const one = (await loadVisitData(query, demo.business, first.id))!;
    expect(calendarFor(owner, one, DAY).visits[0].clientVisits).toBe(3);
  });
});

describe("a late cancel or move", () => {
  it("is less than two hours before the visit; the salon's setting has bounds", () => {
    const start = at(DAY, "12:00");
    expect(DEFAULT_SETTINGS.late_change_min).toBe(120);
    expect(isLate(start, DEFAULT_SETTINGS, start - 2 * HOUR)).toBe(false);
    expect(isLate(start, DEFAULT_SETTINGS, start - 2 * HOUR + 1)).toBe(true);
    expect(isLate(start, { late_change_min: 0 }, start - 1)).toBe(false);
    expect(readSettings({ late_change_min: 60 }).late_change_min).toBe(60);
    expect(readSettings({ late_change_min: -5 }).late_change_min).toBe(120);
  });

  it("a cancel that became late on an open page asks first; asked, it goes and is marked for the salon", async () => {
    const [start] = await free(DAY);
    const v = await online(start);
    expect(await cancelByClient(demo.business, v.token, start - HOUR, false)).toBe("ask");
    expect((await query<{ status: string }>("select status from appointments where id = $1", [v.id]))[0].status).not.toBe("cancelled");
    expect(await log("cancel")).toEqual([]);
    expect(await cancelByClient(demo.business, v.token, start - HOUR, true)).toBe("cancelled");
    expect(await log("cancel")).toEqual([{ actor: "client", after: { status: "cancelled", late: true } }]);
    const x = (await visitExtras(query, demo.business, owner, v.id, NOW))!;
    expect(x.log.filter((r) => r.action === "cancel").map((r) => r.late)).toEqual([true]);
    expect(x.log.filter((r) => r.action === "create").map((r) => r.late)).toEqual([false]);
  });

  it("in good time nothing is asked and nothing is marked", async () => {
    const [start] = await free(DAY);
    const v = await online(start);
    expect(await cancelByClient(demo.business, v.token, start - 3 * HOUR, false)).toBe("cancelled");
    expect(await log("cancel")).toEqual([{ actor: "client", after: { status: "cancelled" } }]);
  });

  it("the barber's notice says so in its title, in all three languages", () => {
    const p = { visitId: "x", startsAt: iso(at(DAY, "12:00")), tz: TZ, client: "Marks Client", services: [], staff: "Slava", by: "client", fromStart: iso(at(DAY, "11:00")) };
    for (const lang of ["ru", "et", "en"] as const) {
      // the barber's own, and the owner's of any barber
      for (const [kind, action] of [["visit_cancelled"], ["visit_moved"], ["own_client", "cancelled"], ["own_client", "moved"]] as const) {
        const title = (late: boolean) => pushText(kind, { ...p, action, ...(late ? { late } : {}) }, lang)!.title;
        expect(title(true), `${lang} ${kind} ${action}`).toBe(`${title(false)} · ${MARK_WORDS[lang].lateWord}`);
      }
    }
  });
});
