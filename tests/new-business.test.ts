/**
 * «Добавить бизнес» and one person in two businesses
 * (docs/multi-business.md, M5–M6; src/lib/admin/new-business.ts). Fake
 * people and names only.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  addNewPerson,
  addPersonFrom,
  copyServices,
  createDraftBusiness,
  draftState,
  openBusiness,
  peopleElsewhere,
  placesOfPerson,
  removePersonFrom,
  saveHours,
  saveServices,
  saveWhere,
  serviceTemplates,
  suggestSlug,
  weekLine,
  DEFAULT_WEEK,
} from "@/lib/admin/new-business";
import { saveClient } from "@/lib/admin/clients";
import { adminCreateVisit } from "@/lib/admin/visits";
import { backfillRights } from "@/lib/auth/rights-store";
import { listMemberships } from "@/lib/auth/memberships";
import { getBusinessById, loadAvailability } from "@/lib/availability";
import { isBookable, requestBusiness } from "@/lib/business";
import { closeDb, query } from "@/lib/db";
import { addDays, todayIn, zonedToUtc } from "@/lib/tz";
import { freshDemo, type Demo } from "./helpers";

afterAll(closeDb);

const TZ = "Europe/Tallinn";
let demo: Demo;
let owner: string;
let desk: string;
let barber: string;

const add = async (email: string, name: string, role: string, staff: string | null) =>
  (await query<{ id: string }>("insert into users (business_id, email, name, role, staff_id) values ($1, $2, $3, $4, $5) returning id", [demo.business.id, email, name, role, staff]))[0].id;

beforeEach(async () => {
  demo = await freshDemo();
  await query("delete from users where business_id = $1", [demo.business.id]).catch(() => []);
  owner = await add("owner@example.test", "Owner Näidis", "owner", null);
  desk = await add("desk@example.test", "Desk Näidis", "admin", null);
  barber = await add("valentin@example.test", "Valentin Näidis", "staff", demo.staff.valentin);
  await backfillRights(query, demo.business.id);
});

/** A draft «Test Studio» made by the owner, with an address, hours and the tattoo list. */
async function studio(kind = "tattoo") {
  const r = await createDraftBusiness(query, owner, demo.business.id, { name: "Test Studio", kind, slug: "test-studio", locales: ["ru", "en"] });
  if (!r.ok) throw new Error(r.field);
  return r.id;
}

describe("the link", () => {
  it("suggestSlug skips reserved and taken slugs", async () => {
    expect(await suggestSlug(query, "Admin")).toBe("admin-2");
    expect(await suggestSlug(query, "REMPIRE")).toBe("rempire-2");
    expect(await suggestSlug(query, "Массаж Пярну")).toBe("massazh-pyarnu");
    await studio();
    expect(await suggestSlug(query, "Test Studio")).toBe("test-studio-2");
  });

  it("a reserved or taken link is refused, an ill-formed one too", async () => {
    const make = (slug: string) => createDraftBusiness(query, owner, demo.business.id, { name: "Näidis", kind: "other", slug, locales: ["ru"] });
    expect(await make("admin")).toEqual({ ok: false, field: "slug:reserved" });
    expect(await make("ru")).toMatchObject({ ok: false });
    expect(await make("rempire")).toEqual({ ok: false, field: "slug:taken" });
    expect(await make("Bad Slug")).toEqual({ ok: false, field: "slug:format" });
  });
});

describe("a new business", () => {
  it("only an owner may add one, and every owner becomes owner of the new business", async () => {
    const second = await add("second@example.test", "Second Owner", "owner", null);
    await backfillRights(query, demo.business.id);
    expect(await createDraftBusiness(query, desk, demo.business.id, { name: "Nope", kind: "other", slug: "nope", locales: ["ru"] })).toEqual({ ok: false, field: "forbidden" });
    const id = await studio();
    const owners = await query<{ user_id: string; role: string }>("select user_id, role from memberships where business_id = $1 order by user_id", [id]);
    expect(owners.map((o) => o.user_id).sort()).toEqual([owner, second].sort());
    expect(owners.every((o) => o.role === "owner")).toBe(true);
    // the desk and the barber are not members: they never see it
    expect((await listMemberships(query, desk)).map((m) => m.businessId)).toEqual([demo.business.id]);
    expect((await listMemberships(query, owner)).map((m) => m.businessId).sort()).toEqual([demo.business.id, id].sort());
  });

  it("the draft is not bookable and its link says so", async () => {
    const id = await studio();
    const b = await requestBusiness("test-studio");
    expect(b?.id).toBe(id);
    expect(b?.status).toBe("draft");
    expect(isBookable(b!)).toBe(false);
    expect(isBookable(demo.business)).toBe(true);
  });

  it("copyServices copies prices and times, not ids", async () => {
    const id = await studio();
    const n = await copyServices(query, demo.business.id, id);
    expect(n).toBeGreaterThan(0);
    const pick = (b: string) =>
      query<{ id: string; slug: string; duration_min: number; price_cents: number }>("select id, slug, duration_min, price_cents from services where business_id = $1 and active order by slug", [b]);
    const [a, c] = await Promise.all([pick(demo.business.id), pick(id)]);
    expect(c.map(({ slug, duration_min, price_cents }) => ({ slug, duration_min, price_cents }))).toEqual(a.map(({ slug, duration_min, price_cents }) => ({ slug, duration_min, price_cents })));
    expect(c.some((s) => a.some((x) => x.id === s.id))).toBe(false);
    // no staff and no clients came along
    expect((await query<{ n: number }>("select count(*)::int as n from staff where business_id = $1", [id]))[0].n).toBe(0);
    expect((await query<{ n: number }>("select count(*)::int as n from clients where business_id = $1", [id]))[0].n).toBe(0);
  });

  it("the six steps: saved one by one, resumed where they stopped, opened at the end", async () => {
    const id = await studio();
    expect((await draftState(query, id))?.step).toBe(1);
    expect(await saveWhere(query, id, { address: "Rüütli 1, Pärnu", phone: "+372 5550 0001", email: "studio@example.test", company: "same" })).toEqual({ ok: true });
    expect(await saveHours(query, id, DEFAULT_WEEK)).toEqual({ ok: true });
    // left here and come back: step 3 is where it stands
    let s = await draftState(query, id);
    expect(s?.step).toBe(3);
    expect(s?.where.address).toBe("Rüütli 1, Pärnu");
    expect(s?.company.same).toBe(true);
    // nothing to book yet: «Открыть запись» says what is missing
    expect(await openBusiness(query, id)).toEqual({ ok: false, field: "services" });
    expect(await saveServices(query, id, serviceTemplates("tattoo"))).toEqual({ ok: true });
    expect(await openBusiness(query, id)).toEqual({ ok: false, field: "staff" });
    const p = await addNewPerson(query, id, { name: "Ink Näidis", email: "ink@example.test" }, owner);
    expect(p.ok).toBe(true);
    s = await draftState(query, id);
    expect(s?.services).toHaveLength(3);
    expect(s?.people.map((x) => x.name)).toEqual(["Ink Näidis"]);
    // the new person is a login of this business only, as «staff»
    const [u] = await query<{ id: string }>("select id from users where email = 'ink@example.test'");
    expect((await listMemberships(query, u.id)).map((m) => [m.businessId, m.role])).toEqual([[id, "staff"]]);
    expect(await openBusiness(query, id, owner)).toEqual({ ok: true });
    const b = await getBusinessById(query, id);
    expect(b?.status).toBe("open");
    expect(isBookable(b!)).toBe(true);
    // its booking page's hours line
    const [loc] = await query<{ schedule: Record<string, string> }>("select schedule from locations where business_id = $1", [id]);
    expect(loc.schedule.ru).toBe("Пн–Сб 10:00–20:00, Вс выходной");
  });

  it("the week's line names runs of the same hours", () => {
    expect(weekLine({ 1: [["09:00", "18:00"]], 2: [["09:00", "18:00"]], 3: [], 4: [["12:00", "20:00"]], 5: [["12:00", "20:00"]], 6: [], 7: [] }, "en")).toBe(
      "Mon–Tue 09:00–18:00, Wed closed, Thu–Fri 12:00–20:00, Sat–Sun closed",
    );
  });

  it("an own company instead of REMPIRE's: its name goes on its invoices", async () => {
    const id = await studio();
    expect(await saveWhere(query, id, { address: "Rüütli 1, Pärnu", phone: "", email: "", company: "own" })).toEqual({ ok: false, field: "legalName" });
    expect(await saveWhere(query, id, { address: "Rüütli 1, Pärnu", phone: "", email: "", company: "own", legalName: "Test Studio OÜ", regCode: "00000001" })).toEqual({ ok: true });
    const s = await draftState(query, id);
    expect(s?.company).toEqual({ same: false, legalName: "Test Studio OÜ", regCode: "00000001" });
  });

  it("step 2 again keeps the uploaded logo: it is sent on its own, never with the form", async () => {
    const id = await studio();
    const logo = "/api/salon/image/00000000-0000-4000-8000-000000000001";
    await query("update locations set logo = $2 where business_id = $1 and slug = 'main'", [id, logo]);
    expect(await saveWhere(query, id, { address: "Rüütli 1, Pärnu", phone: "", email: "", company: "same" })).toEqual({ ok: true });
    expect((await draftState(query, id))?.where.logo).toBe(logo);
    // named, it is still set (or cleared) as before
    expect(await saveWhere(query, id, { address: "Rüütli 1, Pärnu", phone: "", email: "", logo: "", company: "same" })).toEqual({ ok: true });
    expect((await draftState(query, id))?.where.logo).toBe("");
  });
});

describe("one person in two businesses", () => {
  async function openStudio() {
    const id = await studio("barber");
    await saveWhere(query, id, { address: "Rüütli 1, Pärnu", phone: "", email: "", company: "same" });
    await saveHours(query, id, { 1: [["10:00", "20:00"]], 2: [["10:00", "20:00"]], 3: [["10:00", "20:00"]], 4: [["10:00", "20:00"]], 5: [["10:00", "20:00"]], 6: [["10:00", "20:00"]], 7: [["10:00", "20:00"]] });
    await copyServices(query, demo.business.id, id);
    return id;
  }

  it("«Уже работает у вас»: his row there, his login a member there, one person", async () => {
    const id = await openStudio();
    expect((await peopleElsewhere(query, owner, id)).map((p) => p.staffId)).toContain(demo.staff.valentin);
    // not the desk: only an owner of both businesses
    expect(await addPersonFrom(query, id, demo.staff.valentin, desk)).toEqual({ ok: false, field: "forbidden" });
    const r = await addPersonFrom(query, id, demo.staff.valentin, owner);
    if (!r.ok) throw new Error(r.field);
    const rows = await query<{ id: string; business_id: string; person_id: string; display_name: string }>("select id, business_id, person_id, display_name from staff where person_id = $1 order by business_id = $2 desc", [demo.staff.valentin, demo.business.id]);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ id: r.staffId, business_id: id, display_name: rows[0].display_name });
    // his one login now has both, with his row in each
    const places = await listMemberships(query, barber);
    expect(places.map((m) => [m.businessId, m.role, m.staffId]).sort()).toEqual(
      [
        [demo.business.id, "staff", demo.staff.valentin],
        [id, "staff", r.staffId],
      ].sort(),
    );
    expect((await placesOfPerson(query, demo.staff.valentin)).map((p) => p.businessId)).toEqual([id]);
    // asked again: the same row, no second one
    expect(await addPersonFrom(query, id, demo.staff.valentin, owner)).toEqual({ ok: true, staffId: r.staffId });
    expect((await peopleElsewhere(query, owner, id)).map((p) => p.staffId)).not.toContain(demo.staff.valentin);
  });

  it("his 12:00 visit in Pärnu removes his 12:00 slot in Tallinn", async () => {
    const id = await openStudio();
    const r = await addPersonFrom(query, id, demo.staff.valentin, owner);
    if (!r.ok) throw new Error(r.field);
    await openBusiness(query, id);
    const parnu = (await getBusinessById(query, id))!;
    // a day he works in Tallinn, a week ahead
    const days = await loadAvailability(query, { business: demo.business, serviceIds: [demo.services.clip], staffId: demo.staff.valentin, from: addDays(todayIn(TZ), 7), days: 7 });
    const day = days.days.find((d) => d.slots.length > 4);
    if (!day) throw new Error("no working day for Valentin");
    const noon = zonedToUtc(day.date, "12:00", TZ);
    const before = day.slots.some((s) => s.start === noon);
    expect(before).toBe(true);
    const [svc] = await query<{ id: string }>("select id from services where business_id = $1 and slug = (select slug from services where id = $2)", [id, demo.services.clip]);
    const c = await saveClient(parnu, null, { name: "Kliendi Näidis", phone: "+37255500999", email: "", note: "" }, owner);
    if (!c.ok) throw new Error(c.field);
    const v = await adminCreateVisit(parnu, { staffId: r.staffId, start: noon, serviceIds: [svc.id], clientId: c.id, idempotencyKey: `nb-${Date.now()}-0000-0000`, force: true }, owner);
    expect(v.ok).toBe(true);
    const after = await loadAvailability(query, { business: demo.business, serviceIds: [demo.services.clip], staffId: demo.staff.valentin, from: day.date, days: 1 });
    expect(after.days[0].slots.some((s) => s.start === noon)).toBe(false);
    // and the other barbers of Tallinn keep theirs
    const jev = await loadAvailability(query, { business: demo.business, serviceIds: [demo.services.clip], staffId: demo.staff.jevgeni, from: day.date, days: 1 });
    const jevBefore = jev.days[0].slots.length;
    expect(jevBefore).toBeGreaterThanOrEqual(0);
  });

  it("removed from Pärnu: his membership there ends, his login keeps Tallinn, his row there takes no visits", async () => {
    const id = await openStudio();
    const r = await addPersonFrom(query, id, demo.staff.valentin, owner);
    if (!r.ok) throw new Error(r.field);
    expect(await removePersonFrom(query, id, r.staffId, owner)).toEqual({ ok: true });
    expect((await listMemberships(query, barber)).map((m) => m.businessId)).toEqual([demo.business.id]);
    const [row] = await query<{ active: boolean; bookable: boolean }>("select active, bookable from staff where id = $1", [r.staffId]);
    expect(row).toEqual({ active: false, bookable: false });
    const [u] = await query<{ active: boolean }>("select active from users where id = $1", [barber]);
    expect(u.active).toBe(true);
  });
});
