/**
 * Renat's answers of 18.11.2026 written into a database that ran before
 * them: 029 (the 17 % from the regular price with VAT) and 030 (a barber
 * changes his schedule, days off, prices and times himself); and his
 * correction read 16.12.2026, 056 (prices, services and their times are
 * Renat's; the schedule stays the barber's).
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { migrate, migrationFiles, newPglite } from "../tools/migrate.mjs";

type Pg = Awaited<ReturnType<typeof newPglite>>;

/** A PGlite with every migration before `upTo`, then the test's rows, then the rest. */
async function before(upTo: string, fill: (pg: Pg) => Promise<void>, check: (pg: Pg, applied: string[]) => Promise<void>) {
  const dir = mkdtempSync(path.join(tmpdir(), `booking-${upTo}-`));
  const pg = await newPglite();
  try {
    for (const m of migrationFiles()) if (m.name < upTo) writeFileSync(path.join(dir, m.name), m.sql);
    await migrate(pg, { dir });
    await fill(pg);
    // only the one under test: a later backfill (054, «Счета и компании») would change the same logins
    for (const m of migrationFiles()) if (m.name.startsWith(upTo)) writeFileSync(path.join(dir, m.name), m.sql);
    await check(pg, await migrate(pg, { dir }));
  } finally {
    await pg.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const biz = async (pg: Pg, slug: string, settings: object) =>
  (await pg.query<{ id: string }>("insert into businesses (slug, name, settings) values ($1, $1, $2::jsonb) returning id", [slug, JSON.stringify(settings)])).rows[0].id;
const settingsOf = async (pg: Pg, id: string) => (await pg.query<{ settings: Record<string, unknown> }>("select settings from businesses where id = $1", [id])).rows[0].settings;

describe("migration 029: the 17 % from the regular price with VAT", () => {
  it("moves a business on the old pick or on none; another basis someone chose stays", async () => {
    let ids: Record<string, string> = {};
    await before(
      "029",
      async (pg) => {
        ids = { old: await biz(pg, "old-pick", { commission_basis: "net-paid", billing_day: 3 }), none: await biz(pg, "no-pick", {}), chosen: await biz(pg, "chosen", { commission_basis: "gross-paid" }) };
      },
      async (pg, applied) => {
        expect(applied).toContain("029_commission_gross_list.sql");
        expect(await settingsOf(pg, ids.old)).toEqual({ commission_basis: "gross-list", billing_day: 3 });
        expect(await settingsOf(pg, ids.none)).toEqual({ commission_basis: "gross-list" });
        expect(await settingsOf(pg, ids.chosen)).toEqual({ commission_basis: "gross-paid" });
      },
    );
  });
});

describe("migration 030: a barber changes his own time, prices and times", () => {
  it("every «Специалист» login gets the three keys with one audit row; other logins and full sets stay; the old switches go", async () => {
    let id = "";
    const users: Record<string, string> = {};
    const add = async (pg: Pg, email: string, role: string, preset: string | null, rights: string[] | null) =>
      (
        await pg.query<{ id: string }>("insert into users (business_id, email, role, rights_preset, rights) values ($1, $2, $3, $4, $5::text[]) returning id", [id, email, role, preset, rights])
      ).rows[0].id;
    await before(
      "030",
      async (pg) => {
        id = await biz(pg, "rempire", { barber_self_time: "now", barber_self_price: "ask", slot_step_min: 30 });
        users.asks = await add(pg, "asks@example.test", "staff", "SP", ["group:journal", "journal.staff", "journal.schedule"]);
        users.full = await add(pg, "full@example.test", "staff", "SP", ["group:services", "journal.schedule", "services.staff"]);
        users.desk = await add(pg, "desk@example.test", "admin", "AD", ["group:journal", "journal.staff"]);
        users.unset = await add(pg, "new@example.test", "staff", null, null);
      },
      async (pg, applied) => {
        expect(applied).toContain("030_barbers_change_own.sql");
        const rights = async (u: string) => (await pg.query<{ rights: string[] | null }>("select rights from users where id = $1", [u])).rows[0].rights;
        expect(await rights(users.asks)).toEqual(["group:journal", "group:services", "journal.schedule", "journal.staff", "services.staff"]);
        expect(await rights(users.full)).toEqual(["group:services", "journal.schedule", "services.staff"]);
        expect(await rights(users.desk)).toEqual(["group:journal", "journal.staff"]);
        // a login with no set yet gets its start later (rights-store.ts, legacyRights): his time «now» (his prices too until 056)
        expect(await rights(users.unset)).toBeNull();

        const audit = (await pg.query<{ entity_id: string; actor: string; after: { on: string[]; off: string[] } }>("select entity_id, actor, after from audit where entity = 'user' and action = 'rights'")).rows;
        expect(audit).toHaveLength(1);
        expect(audit[0]).toMatchObject({ entity_id: users.asks, actor: "migration", after: { on: ["group:services", "services.staff"], off: [] } });

        expect(await settingsOf(pg, id)).toEqual({ slot_step_min: 30 });
      },
    );
  });
});

describe("migration 056: Renat sets the barbers' prices, services and their times (16.12)", () => {
  it("every «Специалист» login loses the «Услуги» switch and services.staff with one audit row; his own schedule stays; other logins stay", async () => {
    let id = "";
    const users: Record<string, string> = {};
    const add = async (pg: Pg, email: string, role: string, preset: string | null, rights: string[] | null) =>
      (
        await pg.query<{ id: string }>("insert into users (business_id, email, role, rights_preset, rights) values ($1, $2, $3, $4, $5::text[]) returning id", [id, email, role, preset, rights])
      ).rows[0].id;
    await before(
      "056",
      async (pg) => {
        id = await biz(pg, "rempire", { slot_step_min: 30 });
        // as 030 left a barber's login
        users.after030 = await add(pg, "val@example.test", "staff", "SP", ["clients.note", "group:journal", "group:services", "journal.schedule", "journal.staff", "services.staff"]);
        users.onlyRight = await add(pg, "jev@example.test", "staff", "SP", ["journal.schedule", "services.staff"]);
        users.nothingElse = await add(pg, "bare@example.test", "staff", "SP", ["group:services", "services.staff"]);
        // switched off by hand already: nothing to do
        users.without = await add(pg, "own-time@example.test", "staff", "SP", ["group:journal", "journal.schedule"]);
        users.desk = await add(pg, "desk@example.test", "admin", "AD", ["group:services", "services.edit", "services.staff"]);
        users.unset = await add(pg, "new@example.test", "staff", null, null);
      },
      async (pg, applied) => {
        expect(applied).toEqual(["056_barbers_prices_by_renat.sql"]);
        const rights = async (u: string) => (await pg.query<{ rights: string[] | null }>("select rights from users where id = $1", [u])).rows[0].rights;
        expect(await rights(users.after030)).toEqual(["clients.note", "group:journal", "journal.schedule", "journal.staff"]);
        expect(await rights(users.onlyRight)).toEqual(["journal.schedule"]);
        // an empty set stays a set: null would be «no set yet», and the backfill would write one again
        expect(await rights(users.nothingElse)).toEqual([]);
        expect(await rights(users.without)).toEqual(["group:journal", "journal.schedule"]);
        expect(await rights(users.desk)).toEqual(["group:services", "services.edit", "services.staff"]);
        // a login with no set yet gets its start later (rights-store.ts, legacyRights): his time, not his prices
        expect(await rights(users.unset)).toBeNull();

        const audit = (await pg.query<{ entity_id: string; actor: string; before: unknown; after: { preset: string; role: string; on: string[]; off: string[]; values: object } }>("select entity_id, actor, before, after from audit where entity = 'user' and action = 'rights'")).rows;
        const by = Object.fromEntries(audit.map((a) => [a.entity_id, a]));
        expect(audit).toHaveLength(3);
        expect(by[users.after030]).toMatchObject({ actor: "migration", before: { preset: "SP", role: "staff" }, after: { preset: "SP", role: "staff", on: [], off: ["group:services", "services.staff"], values: {} } });
        expect(by[users.onlyRight].after.off).toEqual(["services.staff"]);
        expect(by[users.nothingElse].after.off).toEqual(["group:services", "services.staff"]);
      },
    );
  });
});

describe("migration 066: a barber changes how long his visit is, and its services (28.12)", () => {
  it("every «Специалист» login that may change a visit gets both rights with one audit row, in each business it works in; other logins stay", async () => {
    let id = "";
    let second = "";
    const users: Record<string, string> = {};
    const add = async (pg: Pg, email: string, role: string, preset: string | null, rights: string[] | null) =>
      (await pg.query<{ id: string }>("insert into users (business_id, email, role, rights_preset, rights) values ($1, $2, $3, $4, $5::text[]) returning id", [id, email, role, preset, rights])).rows[0].id;
    await before(
      "066",
      async (pg) => {
        id = await biz(pg, "rempire", {});
        second = await biz(pg, "studio", {});
        users.barber = await add(pg, "val@example.test", "staff", "SP", ["group:journal", "visit.edit", "visit.edit.comment"]);
        users.half = await add(pg, "jev@example.test", "staff", "SP", ["visit.edit", "visit.edit.services"]);
        // Renat took the changes from this one by hand: they stay off
        users.reader = await add(pg, "read@example.test", "staff", "SP", ["group:journal", "journal.staff"]);
        users.desk = await add(pg, "desk@example.test", "admin", "AD", ["visit.edit"]);
        users.unset = await add(pg, "new@example.test", "staff", null, null);
        await pg.query("insert into memberships (user_id, business_id, role, rights_preset, rights) values ($1, $2, 'staff', 'SP', array['visit.edit'])", [users.barber, second]);
      },
      async (pg, applied) => {
        expect(applied).toEqual(["066_barbers_visit_length.sql"]);
        const rights = async (u: string, b = id) => (await pg.query<{ rights: string[] | null }>("select rights from memberships where user_id = $1 and business_id = $2", [u, b])).rows[0].rights;
        expect(await rights(users.barber)).toEqual(["group:journal", "visit.edit", "visit.edit.comment", "visit.edit.duration", "visit.edit.services"]);
        expect(await rights(users.barber, second)).toEqual(["visit.edit", "visit.edit.duration", "visit.edit.services"]);
        expect(await rights(users.half)).toEqual(["visit.edit", "visit.edit.duration", "visit.edit.services"]);
        expect(await rights(users.reader)).toEqual(["group:journal", "journal.staff"]);
        expect(await rights(users.desk)).toEqual(["visit.edit"]);
        expect(await rights(users.unset)).toBeNull();
        // the login's own row follows its membership of its own business
        expect((await pg.query<{ rights: string[] }>("select rights from users where id = $1", [users.half])).rows[0].rights).toEqual(["visit.edit", "visit.edit.duration", "visit.edit.services"]);

        const audit = (await pg.query<{ entity_id: string; business_id: string; actor: string; after: { on: string[]; off: string[] } }>("select entity_id, business_id, actor, after from audit where entity = 'user' and action = 'rights'")).rows;
        expect(audit).toHaveLength(3);
        const of = (u: string, b: string) => audit.find((a) => a.entity_id === u && a.business_id === b);
        expect(of(users.barber, id)).toMatchObject({ actor: "migration", after: { on: ["visit.edit.duration", "visit.edit.services"], off: [] } });
        expect(of(users.barber, second)).toMatchObject({ after: { on: ["visit.edit.duration", "visit.edit.services"] } });
        expect(of(users.half, id)).toMatchObject({ after: { on: ["visit.edit.duration"], off: [] } });
      },
    );
  });
});

describe("migration 067: a barber changes what a service costs in one visit (29.12)", () => {
  it("every «Специалист» login that may change a visit gets the right with one audit row; other logins and those that have it stay", async () => {
    let id = "";
    let second = "";
    const users: Record<string, string> = {};
    const add = async (pg: Pg, email: string, role: string, preset: string | null, rights: string[] | null) =>
      (await pg.query<{ id: string }>("insert into users (business_id, email, role, rights_preset, rights) values ($1, $2, $3, $4, $5::text[]) returning id", [id, email, role, preset, rights])).rows[0].id;
    await before(
      "067",
      async (pg) => {
        id = await biz(pg, "rempire", {});
        second = await biz(pg, "studio", {});
        users.barber = await add(pg, "val@example.test", "staff", "SP", ["group:journal", "visit.edit", "visit.edit.services"]);
        users.has = await add(pg, "jev@example.test", "staff", "SP", ["visit.edit", "visit.edit.price"]);
        // Renat took the changes from this one by hand: they stay off
        users.reader = await add(pg, "read@example.test", "staff", "SP", ["group:journal", "journal.staff"]);
        users.desk = await add(pg, "desk@example.test", "admin", "AD", ["visit.edit"]);
        users.unset = await add(pg, "new@example.test", "staff", null, null);
        await pg.query("insert into memberships (user_id, business_id, role, rights_preset, rights) values ($1, $2, 'staff', 'SP', array['visit.edit'])", [users.barber, second]);
      },
      async (pg, applied) => {
        expect(applied).toEqual(["067_barbers_visit_price.sql"]);
        const rights = async (u: string, b = id) => (await pg.query<{ rights: string[] | null }>("select rights from memberships where user_id = $1 and business_id = $2", [u, b])).rows[0].rights;
        expect(await rights(users.barber)).toEqual(["group:journal", "visit.edit", "visit.edit.price", "visit.edit.services"]);
        expect(await rights(users.barber, second)).toEqual(["visit.edit", "visit.edit.price"]);
        expect(await rights(users.has)).toEqual(["visit.edit", "visit.edit.price"]);
        expect(await rights(users.reader)).toEqual(["group:journal", "journal.staff"]);
        expect(await rights(users.desk)).toEqual(["visit.edit"]);
        expect(await rights(users.unset)).toBeNull();
        // the login's own row follows its membership of its own business
        expect((await pg.query<{ rights: string[] }>("select rights from users where id = $1", [users.barber])).rows[0].rights).toContain("visit.edit.price");

        const audit = (await pg.query<{ entity_id: string; business_id: string; actor: string; after: { on: string[]; off: string[] } }>("select entity_id, business_id, actor, after from audit where entity = 'user' and action = 'rights'")).rows;
        expect(audit).toHaveLength(2);
        for (const a of audit) expect(a).toMatchObject({ entity_id: users.barber, actor: "migration", after: { on: ["visit.edit.price"], off: [] } });
        expect(audit.map((a) => a.business_id).sort()).toEqual([id, second].sort());
      },
    );
  });
});
