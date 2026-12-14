/**
 * Migration 055 (round 20, board 7; Dim 14.12.2026): a barber's login that
 * still sees only its own column (the old default) sees every column; one
 * set by hand on «Доступ» keeps what was chosen; nobody else changes.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { migrate, migrationFiles, newPglite } from "../tools/migrate.mjs";

const MIGRATION = "055_barbers_see_salon.sql";

describe(`migration ${MIGRATION}: barbers see the whole salon`, () => {
  it("own-column barbers get «all» and one audit row each; narrowed, widened, salon-side and unset logins stay", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "booking-055-"));
    const pg = await newPglite();
    try {
      for (const m of migrationFiles()) if (m.name < MIGRATION) writeFileSync(path.join(dir, m.name), m.sql);
      await migrate(pg, { dir });
      const [biz] = (await pg.query<{ id: string }>("insert into businesses (slug, name) values ('salon-055', 'Test Salon') returning id")).rows;
      const [loc] = (await pg.query<{ id: string }>("insert into locations (business_id, slug, name) values ($1, 'mardi', 'Mardi') returning id", [biz.id])).rows;
      const barber = async (slug: string) => (await pg.query<{ id: string }>("insert into staff (business_id, location_id, slug, display_name) values ($1, $2, $3, $3) returning id", [biz.id, loc.id, slug])).rows[0].id;
      const [val, jev, mil] = [await barber("valentin"), await barber("jevgeni"), await barber("milena")];
      const add = async (email: string, role: string, staffId: string | null, rights: string[] | null, values: Record<string, unknown>) =>
        (
          await pg.query<{ id: string }>("insert into users (business_id, email, role, staff_id, rights_preset, rights, rights_values) values ($1, $2, $3, $4, $5, $6, $7::jsonb) returning id", [
            biz.id,
            email,
            role,
            staffId,
            rights ? (role === "staff" ? "SP" : "AD") : null,
            rights,
            JSON.stringify(values),
          ])
        ).rows[0].id;
      const own = await add("val-055@example.test", "staff", val, ["group:journal", "journal.phones"], { "journal.staff": [val], "clients.show": [val] });
      const two = await add("jev-055@example.test", "staff", jev, ["group:journal", "journal.staff"], { "journal.staff": [jev, val], "clients.show": [jev] });
      const none = await add("mil-055@example.test", "staff", mil, ["group:journal", "journal.staff"], { "journal.staff": [], "clients.show": [mil] });
      const desk = await add("desk-055@example.test", "admin", val, ["group:journal", "journal.staff"], { "journal.staff": [val] });
      const unset = await add("unset-055@example.test", "staff", val, null, {});

      writeFileSync(path.join(dir, MIGRATION), migrationFiles().find((m) => m.name === MIGRATION)!.sql);
      expect(await migrate(pg, { dir })).toContain(MIGRATION);

      const row = async (id: string) => (await pg.query<{ rights: string[] | null; rights_values: Record<string, unknown> }>("select rights, rights_values from users where id = $1", [id])).rows[0];
      expect(await row(own)).toEqual({ rights: ["group:journal", "journal.phones", "journal.staff"], rights_values: { "journal.staff": "all", "clients.show": [val] } });
      // chosen by hand: two columns, or none, stay as chosen
      expect((await row(two)).rights_values).toEqual({ "journal.staff": [jev, val], "clients.show": [jev] });
      expect((await row(none)).rights_values).toEqual({ "journal.staff": [], "clients.show": [mil] });
      // the salon's side and a login with no set yet are not touched
      expect((await row(desk)).rights_values).toEqual({ "journal.staff": [val] });
      expect(await row(unset)).toEqual({ rights: null, rights_values: {} });
      const audit = (await pg.query<{ entity_id: string; after: { on: string[]; values: Record<string, unknown> } }>("select entity_id, after from audit where actor = 'migration' and entity = 'user' and action = 'rights'")).rows;
      expect(audit).toEqual([{ entity_id: own, after: expect.objectContaining({ on: ["journal.staff"], off: [], values: { "journal.staff": "all" } }) }]);
    } finally {
      await pg.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
