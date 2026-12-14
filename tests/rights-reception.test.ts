/**
 * «Ресепшн» in the database (round 20): the ninth preset, for the shared
 * desk computer every barber uses. Saving it makes the login one of the
 * salon's side; «Новый вход» starts it with its own preset; the rights'
 * history names it. Fake people only.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { can, normalizeRights } from "@/lib/auth/rights";
import { presetRights } from "@/lib/auth/rights-catalogue";
import { listRightsHistory, loadHolder, loadRights, saveRights, startingSet, writeStartingSet } from "@/lib/auth/rights-store";
import { closeDb, query } from "@/lib/db";
import { migrate, migrationFiles, newPglite } from "../tools/migrate.mjs";
import { freshDemo, type Demo } from "./helpers";

/** The migration of round 20 that lets «Ресепшн» be stored and hands out «Счета и компании». */
const MIGRATION = "054_reception_rights.sql";

let demo: Demo;
let owner: string;
let val: string;

const add = async (email: string, role: string, staff: string | null = null, name = "") =>
  (await query<{ id: string }>("insert into users (business_id, email, name, role, staff_id) values ($1, $2, $3, $4, $5) returning id", [demo.business.id, email, name, role, staff ? demo.staff[staff] : null]))[0].id;
const holder = async (id: string) => (await loadHolder(query, demo.business.id, id))!;
const roleOf = async (id: string) => (await query<{ role: string }>("select role from users where id = $1", [id]))[0].role;

beforeEach(async () => {
  demo = await freshDemo();
  await query("delete from users where business_id = $1 and email like '%@example.test'", [demo.business.id]).catch(() => []);
  owner = await add("owner@example.test", "owner", null, "Owner");
  val = await add("valentin@example.test", "staff", "valentin", "Valentin");
});
afterAll(closeDb);

describe("«Ресепшн» saved and started", () => {
  it("saving it makes the login the salon's side (users.role admin), with its own defaults; the history names both roles", async () => {
    expect(await saveRights(demo.business, await holder(owner), val, { preset: "RC", ...presetRights("RC") })).toMatchObject({ ok: true, role: "admin", changed: true });
    expect(await roleOf(val)).toBe("admin");
    const s = (await loadRights(query, demo.business.id, val))!;
    expect(s.preset).toBe("RC");
    expect([...s.on].sort()).toEqual([...normalizeRights({ preset: "RC", ...presetRights("RC") }).on].sort());
    const h = await holder(val);
    expect(can(h, "visit.create")).toBe(true);
    expect(can(h, "clients.export")).toBe(false);
    expect(can(h, "finance.invoices")).toBe(false);
    const [last] = await listRightsHistory(query, demo.business.id, val);
    expect(last).toMatchObject({ presetFrom: "SP", presetTo: "RC" });
  });

  it("«Новый вход» as «Ресепшн» starts with its preset, as the five newer roles do", async () => {
    const set = (await startingSet(query, demo.business.id, await holder(owner), "RC", null))!;
    expect(set).toEqual(normalizeRights({ preset: "RC", ...presetRights("RC") }));
    const [u] = await query<{ id: string }>("insert into users (business_id, email, role) values ($1, 'desk-pc@example.test', 'admin') returning id", [demo.business.id]);
    await writeStartingSet(query, demo.business.id, u.id, set);
    expect((await loadRights(query, demo.business.id, u.id))!.preset).toBe("RC");
  });
});

describe(`migration ${MIGRATION}: the logins that opened «Счета» keep it`, () => {
  it("«Владелец», «Менеджер», «Бухгалтер», «Администратор» get the right and its group; nobody else; one audit row each; «RC» may be stored", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "booking-054-"));
    const pg = await newPglite();
    try {
      for (const m of migrationFiles()) if (m.name < MIGRATION) writeFileSync(path.join(dir, m.name), m.sql);
      await migrate(pg, { dir });
      const [biz] = (await pg.query<{ id: string }>("insert into businesses (slug, name) values ('rights-054', 'Test Salon') returning id")).rows;
      const add = async (email: string, role: string, preset: string, rights: string[] | null) =>
        (await pg.query<{ id: string }>("insert into users (business_id, email, role, rights_preset, rights) values ($1, $2, $3, $4, $5) returning id", [biz.id, email, role, preset, rights])).rows[0].id;
      const owner = await add("owner-054@example.test", "owner", "OW", ["group:finance", "group:journal", "journal.phones"]);
      const desk = await add("desk-054@example.test", "admin", "AD", ["group:journal", "journal.phones"]);
      const manager = await add("mgr-054@example.test", "admin", "MG", ["group:finance", "finance.invoices"]);
      const books = await add("books-054@example.test", "admin", "AC", ["group:finance"]);
      const viewer = await add("viewer-054@example.test", "admin", "VW", ["group:finance", "group:journal"]);
      const calls = await add("calls-054@example.test", "admin", "CC", ["group:finance"]);
      const barber = await add("barber-054@example.test", "staff", "SP", ["group:finance", "group:journal"]);
      const unset = await add("unset-054@example.test", "admin", "AD", null);
      // before it, the database refuses the ninth preset
      await expect(pg.query("update users set rights_preset = 'RC' where id = $1", [viewer])).rejects.toThrow(/users_rights_preset_check/);
      writeFileSync(path.join(dir, MIGRATION), migrationFiles().find((m) => m.name === MIGRATION)!.sql);
      expect(await migrate(pg, { dir })).toContain(MIGRATION);

      const rights = async (id: string) => (await pg.query<{ rights: string[] | null }>("select rights from users where id = $1", [id])).rows[0].rights;
      expect(await rights(owner)).toEqual(["finance.invoices", "group:finance", "group:journal", "journal.phones"]);
      expect(await rights(desk)).toEqual(["finance.invoices", "group:finance", "group:journal", "journal.phones"]);
      expect(await rights(manager)).toEqual(["group:finance", "finance.invoices"]);
      expect(await rights(books)).toEqual(["finance.invoices", "group:finance"]);
      expect(await rights(viewer)).toEqual(["group:finance", "group:journal"]);
      expect(await rights(calls)).toEqual(["group:finance"]);
      expect(await rights(barber)).toEqual(["group:finance", "group:journal"]);
      expect(await rights(unset)).toBeNull();
      const audit = (await pg.query<{ entity_id: string; after: { on: string[]; off: string[]; preset: string } }>("select entity_id, after from audit where actor = 'migration' and entity = 'user' and action = 'rights' order by entity_id")).rows;
      expect(audit.map((a) => [a.entity_id, a.after.preset, a.after.on, a.after.off]).sort()).toEqual(
        [
          [owner, "OW", ["finance.invoices"], []],
          [desk, "AD", ["finance.invoices", "group:finance"], []],
          [books, "AC", ["finance.invoices"], []],
        ].sort(),
      );
      // after it: «RC» is a preset, anything else still is not
      await pg.query("update users set rights_preset = 'RC' where id = $1", [viewer]);
      await expect(pg.query("update users set rights_preset = 'XX' where id = $1", [viewer])).rejects.toThrow(/users_rights_preset_check/);
    } finally {
      await pg.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
