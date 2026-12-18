/**
 * «Удалить бизнес» (src/lib/admin/delete-business.ts; Dim, 18.12.2026: to
 * restart the creation path from nothing). A business set up through every
 * step, opened, with a person of its own, a person shared with REMPIRE, a
 * client and a visit, goes without a trace; REMPIRE keeps everything.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { BUSINESS_TABLES, deleteBusiness, footprint, needsName, refusal } from "@/lib/admin/delete-business";
import {
  addNewPerson,
  addPersonFrom,
  copyServices,
  createDraftBusiness,
  openBusiness,
  saveHours,
  saveWhere,
} from "@/lib/admin/new-business";
import { saveClient } from "@/lib/admin/clients";
import { adminCreateVisit } from "@/lib/admin/visits";
import { backfillRights } from "@/lib/auth/rights-store";
import { listMemberships } from "@/lib/auth/memberships";
import { getBusinessById } from "@/lib/availability";
import { closeDb, query } from "@/lib/db";
import { addDays, todayIn, zonedToUtc } from "@/lib/tz";
import { freshDemo, type Demo } from "./helpers";

afterAll(closeDb);

let demo: Demo;
let owner: string;
let barber: string;

const add = async (email: string, name: string, role: string, staff: string | null) =>
  (await query<{ id: string }>("insert into users (business_id, email, name, role, staff_id) values ($1, $2, $3, $4, $5) returning id", [demo.business.id, email, name, role, staff]))[0].id;

beforeEach(async () => {
  demo = await freshDemo();
  await query("delete from users where business_id = $1", [demo.business.id]).catch(() => []);
  owner = await add("owner@example.test", "Owner Näidis", "owner", null);
  barber = await add("valentin@example.test", "Valentin Näidis", "staff", demo.staff.valentin);
  await backfillRights(query, demo.business.id);
});

const WEEK = { 1: [["10:00", "20:00"]], 2: [["10:00", "20:00"]], 3: [["10:00", "20:00"]], 4: [["10:00", "20:00"]], 5: [["10:00", "20:00"]], 6: [["10:00", "20:00"]], 7: [["10:00", "20:00"]] } as const;

/** «Test Studio» through all six steps: a person of its own with a login, Valentin from REMPIRE, opened. */
async function openedStudio() {
  const r = await createDraftBusiness(query, owner, demo.business.id, { name: "Test Studio", kind: "barber", slug: "test-studio", locales: ["ru", "en"] });
  if (!r.ok) throw new Error(r.field);
  const id = r.id;
  expect(await saveWhere(query, id, { address: "Rüütli 1, Pärnu", phone: "+372 5550 0001", email: "studio@example.test", company: "same" })).toEqual({ ok: true });
  expect(await saveHours(query, id, WEEK as never)).toEqual({ ok: true });
  await copyServices(query, demo.business.id, id);
  const own = await addNewPerson(query, id, { name: "Ink Näidis", email: "ink@example.test" }, owner);
  if (!own.ok) throw new Error(own.field);
  const shared = await addPersonFrom(query, id, demo.staff.valentin, owner);
  if (!shared.ok) throw new Error(shared.field);
  expect(await openBusiness(query, id, owner)).toEqual({ ok: true });
  return { id, own: own.staffId, shared: shared.staffId };
}

/** Rows left anywhere that name the business. */
async function leftovers(id: string) {
  const out: Record<string, number> = {};
  for (const t of BUSINESS_TABLES) {
    const [{ n }] = await query<{ n: number }>(`select count(*)::int as n from ${t} where business_id = $1`, [id]);
    if (n) out[t] = n;
  }
  const [{ n }] = await query<{ n: number }>("select count(*)::int as n from businesses where id = $1 or issuer_from = $1", [id]);
  if (n) out.businesses = n;
  return out;
}

describe("the list of tables", () => {
  it("names every table with a business_id, and every key to businesses comes from one of them", async () => {
    const cols = await query<{ t: string }>(
      "select table_name as t from information_schema.columns where table_schema = 'public' and column_name = 'business_id' and table_name in (select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE')",
    );
    expect(cols.map((c) => c.t).sort()).toEqual([...BUSINESS_TABLES].sort());
    const fks = await query<{ t: string }>("select distinct conrelid::regclass::text as t from pg_constraint where contype = 'f' and confrelid = 'businesses'::regclass");
    for (const { t } of fks) expect([...BUSINESS_TABLES, "businesses"]).toContain(t);
  });
});

describe("deleting a business", () => {
  it("an opened one with people, a client and a visit: nothing of it is left, REMPIRE keeps all of its own", async () => {
    const before = await query<{ t: string; n: number }>(
      `select 'staff' as t, count(*)::int as n from staff where business_id = $1 union all
       select 'services', count(*)::int from services where business_id = $1 union all
       select 'clients', count(*)::int from clients where business_id = $1 union all
       select 'appointments', count(*)::int from appointments where business_id = $1`,
      [demo.business.id],
    );
    const [valBefore] = await query<{ person_id: string | null; active: boolean }>("select person_id, active from staff where id = $1", [demo.staff.valentin]);
    const s = await openedStudio();
    const parnu = (await getBusinessById(query, s.id))!;
    const c = await saveClient(parnu, null, { name: "Kliendi Näidis", phone: "+37255500999", email: "", note: "" }, owner);
    if (!c.ok) throw new Error(c.field);
    const [svc] = await query<{ id: string }>("select id from services where business_id = $1 order by name->>'ru' limit 1", [s.id]);
    const start = zonedToUtc(addDays(todayIn("Europe/Tallinn"), 3), "12:00", "Europe/Tallinn");
    const v = await adminCreateVisit(parnu, { staffId: s.shared, start, serviceIds: [svc.id], clientId: c.id, idempotencyKey: `del-${Date.now()}-0000-0000`, force: true }, owner);
    expect(v.ok).toBe(true);
    // the owner's device has it open
    const [sess] = await query<{ id: string }>("insert into sessions (user_id, token_hash, expires_at, business_id) values ($1, 'del-test', now() + interval '1 day', $2) returning id", [owner, s.id]);

    const fp = await footprint(query, s.id);
    expect(fp).toMatchObject({ name: "Test Studio", status: "open", visits: 1, clients: 1, staff: 2 });
    expect(needsName(fp!)).toBe(true);
    expect(await deleteBusiness(null, s.id, owner)).toEqual({ ok: true, name: "Test Studio" });

    expect(await leftovers(s.id)).toEqual({});
    // its own person's login went with it; Valentin keeps his login, his REMPIRE row and his place there
    expect(await query("select 1 from users where email = 'ink@example.test'")).toHaveLength(0);
    expect((await listMemberships(query, barber)).map((m) => m.businessId)).toEqual([demo.business.id]);
    const [val] = await query<{ person_id: string | null; active: boolean }>("select person_id, active from staff where id = $1", [demo.staff.valentin]);
    expect(val).toEqual(valBefore);
    // the device is back in the owner's own business, not signed out
    expect(await query("select business_id from sessions where id = $1", [sess.id])).toEqual([{ business_id: demo.business.id }]);
    // REMPIRE: the same rows as before
    const after = await query<{ t: string; n: number }>(
      `select 'staff' as t, count(*)::int as n from staff where business_id = $1 union all
       select 'services', count(*)::int from services where business_id = $1 union all
       select 'clients', count(*)::int from clients where business_id = $1 union all
       select 'appointments', count(*)::int from appointments where business_id = $1`,
      [demo.business.id],
    );
    expect(after).toEqual(before);
    // the change history says who did it
    expect(await query("select actor, action from audit where entity = 'business' and entity_id = $1 and action = 'delete'", [s.id])).toEqual([{ actor: owner, action: "delete" }]);
  });

  it("a draft from step 1 only: gone, and its link is free again", async () => {
    const r = await createDraftBusiness(query, owner, demo.business.id, { name: "Test Studio", kind: "other", slug: "test-studio", locales: ["ru"] });
    if (!r.ok) throw new Error(r.field);
    const fp = await footprint(query, r.id);
    expect(fp).toMatchObject({ status: "draft", visits: 0, clients: 0, invoices: 0 });
    expect(needsName(fp!)).toBe(false);
    expect(await deleteBusiness(null, r.id, owner)).toEqual({ ok: true, name: "Test Studio" });
    expect(await leftovers(r.id)).toEqual({});
    const again = await createDraftBusiness(query, owner, demo.business.id, { name: "Test Studio", kind: "other", slug: "test-studio", locales: ["ru"] });
    expect(again.ok).toBe(true);
  });

  it("never the main business, a login's own, one whose company another uses, or one with a login that also works elsewhere", async () => {
    expect(await refusal(query, demo.business.id, owner)).toBe("default");
    expect(await deleteBusiness(null, demo.business.id, owner)).toEqual({ ok: false, why: "default" });
    expect(await refusal(query, "not-an-id", owner)).toBe("not_found");

    const s = await openedStudio();
    // a login made for it: that is its home, not deletable from that login
    const [ink] = await query<{ id: string }>("select id from users where email = 'ink@example.test'");
    expect(await refusal(query, s.id, ink.id)).toBe("home");
    // the same login now also works in REMPIRE: deleting would take it from there too
    await query("insert into memberships (user_id, business_id, role) values ($1, $2, 'staff')", [ink.id, demo.business.id]);
    expect(await refusal(query, s.id, owner)).toBe("shared_login");
    await query("delete from memberships where user_id = $1 and business_id = $2", [ink.id, demo.business.id]);
    // another business takes its invoice company from here
    const b = await createDraftBusiness(query, owner, demo.business.id, { name: "Second Studio", kind: "other", slug: "second-studio", locales: ["ru"] });
    if (!b.ok) throw new Error(b.field);
    await query("update businesses set issuer_from = $1 where id = $2", [s.id, b.id]);
    expect(await refusal(query, s.id, owner)).toBe("issuer");
    expect(await deleteBusiness(null, s.id, owner)).toEqual({ ok: false, why: "issuer" });
    expect(await query("select 1 from businesses where id = $1", [s.id])).toHaveLength(1);
  });
});
