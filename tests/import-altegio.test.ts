/**
 * The Altegio importer (tools/import-altegio.mjs; docs/launch.md, B1 and
 * «Altegio import»): the two exports' rows into clients and upcoming
 * visits, and `undo`. Every person, phone and address here is made up.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { en as copyEn } from "@/app/admin/copy.en";
import { et as copyEt } from "@/app/admin/copy.et";
import { ru as copyRu } from "@/app/admin/copy.ru";
import { cleanChanges, defaultChanges } from "@/lib/admin/change-filter";
import { authorOf, listChanges } from "@/lib/admin/change-log";
import { massPreview } from "@/lib/admin/client-bulk";
import { listMessages, SHOWN_KIND_SQL } from "@/lib/admin/client-card";
import { listFeed } from "@/lib/admin/dashboards";
import { cleanMessages, defaultMessages } from "@/lib/admin/message-filter";
import { listMessageLog } from "@/lib/admin/message-log";
import { visitExtras } from "@/lib/admin/visit-window";
import { adminCancelVisit, adminUpdateVisit } from "@/lib/admin/visits";
import { legacyHolder } from "@/lib/auth/rights-store";
import { getBusiness } from "@/lib/availability";
import { CONFIRMATIONS_PER_DAY, hashToken, queueConfirmation } from "@/lib/booking";
import { ANON_NAME } from "@/lib/client-anon";
import { closeDb, query } from "@/lib/db";
import { sentToConsole } from "@/lib/email";
import { planNoShow, runOutbox } from "@/lib/outbox";
import { readSettings } from "@/lib/settings";
import { sentSms } from "@/lib/sms";
import { zonedToUtc } from "@/lib/tz";
import { cancelByClient, findVisit } from "@/lib/visits";
import {
  ACTOR,
  CLIENT_COLUMNS,
  Refused,
  SENT_BY,
  VISIT_COLUMNS,
  birthdayOf,
  formatImport,
  formatUndo,
  importAltegio,
  matchService,
  matchStaff,
  oddNumber,
  phoneOf,
  readClients,
  readVisits,
  reminderMin,
  rowsOf,
  run,
  selfBooked,
  undoAltegio,
  visitKey,
  zonedToUtc as toolZonedToUtc,
} from "../tools/import-altegio.mjs";
import { freshDemo, type Demo } from "./helpers";

const TZ = "Europe/Tallinn";
const at = (date: string, time: string) => zonedToUtc(date, time, TZ);
const FROM = "2027-01-04";
const MON = "2027-01-04";
const TUE = "2027-01-05";
const LIVE = { NODE_ENV: "test", VITEST: "true", SITE_URL: "https://broneeri.rempire.ee", ALLOW_INDEXING: "yes" };
const LINK_RE = /https:\/\/broneeri\.rempire\.ee\/v\/([A-Za-z0-9_-]{16})(?![A-Za-z0-9_-])/;

// the demo salon's services by their Russian names, as Altegio's export has them
const CUT = "Стрижка ножницами и машинкой";
const BEARD = "Моделирование бороды";
const LONG = "Стрижка ножницами (длинные волосы)";
const STAFF_WEB = "Веб-интерфейс для администратора";

type Cell = string | number;
const db = { query: async (sql: string, params?: unknown[]) => ({ rows: await query(sql, params) }) };

let demo: Demo;
beforeEach(async () => {
  demo = await freshDemo();
  sentSms.length = 0;
  sentToConsole.length = 0;
});
afterAll(closeDb);

/* ---------- made-up rows ---------- */

type ClientCells = { name?: Cell; phone?: Cell; email?: Cell; birthday?: Cell; note?: Cell; phone2?: Cell; mailings?: Cell };
function clientRow(o: ClientCells): Cell[] {
  const r: Cell[] = Array(17).fill("");
  r[0] = o.name ?? "";
  r[1] = o.phone ?? "";
  r[2] = o.email ?? "";
  r[3] = "Постоянный";
  r[4] = o.birthday ?? "";
  r[5] = 120.0;
  r[6] = 120.0;
  r[13] = o.note ?? "";
  r[14] = o.phone2 ?? "";
  r[15] = o.mailings ?? "Нет";
  r[16] = "Нет";
  return r;
}
const clientsFile = (...rows: Cell[][]): Cell[][] => [[...CLIENT_COLUMNS], ...rows];

type VisitCells = { staff: string; client?: string; phone?: Cell; email?: string; start: string; created?: string; status?: string; source?: string; deleted?: boolean; service?: string; price?: Cell; net?: Cell; comment?: string };
function visitRow(o: VisitCells): Cell[] {
  const r: Cell[] = Array(20).fill("");
  r[0] = o.staff;
  r[1] = "Барбер";
  r[2] = o.client ?? "";
  r[3] = o.phone ?? "";
  r[4] = o.email ?? "";
  r[5] = `${o.start}:00`;
  r[6] = "Администратор";
  // «Создал → Дата»: when it was booked in Altegio, on the salon's clock
  r[7] = o.created ?? "2026-12-01 09:00:00";
  r[8] = o.status ?? "Ожидание клиента";
  r[9] = o.source ?? STAFF_WEB;
  if (o.deleted) {
    r[10] = "Удалена";
    r[11] = "Администратор";
    r[12] = "2026-12-02 09:00:00";
  }
  if (o.service !== undefined) {
    r[13] = "Мужской зал";
    r[14] = o.service;
    r[15] = o.price ?? "";
    r[16] = o.net ?? o.price ?? "";
  }
  r[17] = "Нет";
  r[18] = o.comment ?? "";
  return r;
}
/** A second service of the visit above: only columns 13–16 are filled. */
function lineRow(service: string, price: Cell, net: Cell = price): Cell[] {
  const r: Cell[] = Array(20).fill("");
  r[13] = "Мужской зал";
  r[14] = service;
  r[15] = price;
  r[16] = net;
  return r;
}
const visitsFile = (...rows: Cell[][]): Cell[][] => [...VISIT_COLUMNS.map((h) => [...h]), ...rows];

const MART = { name: "Mart Tamm", phone: 37255500001.0, e164: "+37255500001" };
const IVAN = { name: "Иван Тестов", phone: 37255500002.0, e164: "+37255500002" };
const MART_MAIL = "mart.tamm@example.test";
const BOOKED_AT = ["2026-12-01", "09:00"] as const;
const twoClients = () => clientsFile(clientRow({ name: MART.name, phone: MART.phone, email: "mart.tamm@example.test" }), clientRow({ name: IVAN.name, phone: IVAN.phone }));

type Opts = { from?: string; dryRun?: boolean; defaultLocale?: string; details?: boolean; business?: string; now?: number };
const imp = (clients: Cell[][] | null, visits: Cell[][] | null, opts: Opts = {}) => importAltegio(db, { clients, visits }, { from: FROM, ...opts });

type Visit = {
  id: string;
  staff_id: string;
  client_id: string;
  starts_at: Date;
  ends_at: Date;
  blocked_until: Date;
  status: string;
  source: string;
  any_staff: boolean;
  client_comment: string;
  staff_note: string;
  reminder_min: number | null;
  total_cents: number;
  locale: string;
  manage_token_hash: string | null;
  idempotency_key: string | null;
  confirmed_at: Date | null;
};
const imported = () => query<Visit>("select * from appointments where source = 'import' order by starts_at, id");
const linesOf = (id: string) =>
  query<{ position: number; service_id: string; name: Record<string, string>; duration_min: number; price_cents: number }>(
    "select position, service_id, name, duration_min, price_cents from appointment_services where appointment_id = $1 order by position",
    [id],
  );
const ms = (d: Date) => new Date(d).getTime();
const count = async (table: string, where = "true") => (await query<{ n: number }>(`select count(*)::int as n from ${table} where ${where}`))[0].n;
const counts = async () => ({
  clients: await count("clients"),
  appointments: await count("appointments"),
  lines: await count("appointment_services"),
  audit: await count("audit"),
  notifications: await count("notifications"),
  links: await count("visit_links"),
});

/* ---------- the files ---------- */

describe("the files", () => {
  it("only {format: altegio-xls-rows, version: 1, rows} is read", () => {
    expect(rowsOf({ format: "altegio-xls-rows", version: 1, rows: [["a"]] })).toEqual([["a"]]);
    for (const bad of [null, [], { rows: [] }, { format: "altegio-xls-rows", version: 2, rows: [] }, { format: "xls", version: 1, rows: [] }, { format: "altegio-xls-rows", version: 1, rows: ["a"] }]) {
      expect(() => rowsOf(bad, "clients.json")).toThrow(Refused);
    }
    expect(() => rowsOf({ format: "x", version: 1, rows: [] }, "clients.json")).toThrow(/clients\.json is not \{"format": "altegio-xls-rows", "version": 1/);
  });

  it("a clients header that is not the layout is refused, the first wrong column named", () => {
    const rows = twoClients();
    rows[0][4] = "Birthday";
    expect(() => readClients(rows)).toThrow(Refused);
    expect(() => readClients(rows)).toThrow(/clients file .* header row 1, column 5 \(E\) should be «Дата рождения»\. Nothing was read\./);
    // what the cell holds instead is shown only when asked
    expect(() => readClients(rows)).not.toThrow(/Birthday/);
    expect(() => readClients(rows, { details: true })).toThrow(/and is «Birthday»/);
    // one column more than the layout
    const wide = twoClients();
    wide[0].push("Ещё");
    expect(() => readClients(wide)).toThrow(/column 18 \(R\) should be empty/);
    // no header at all: the first row is a client, and the refusal does not show him
    const bare = twoClients().slice(1);
    let message = "";
    try {
      readClients(bare);
    } catch (err) {
      message = String((err as Error).message);
    }
    expect(message).toMatch(/header row 1, column 1 \(A\) should be «Имя»/);
    expect(message).not.toContain("Mart");
    expect(message).not.toContain("5550");
  });

  it("a visits header: both rows are checked; stray tabs in the sub-headers are trimmed", () => {
    const ok = visitsFile();
    ok[1][0] = "Имя\t";
    ok[1][14] = " Название \t";
    expect(readVisits(ok)).toEqual({ visits: [], unread: [] });
    const bad = visitsFile();
    bad[1][15] = "Цена";
    expect(() => readVisits(bad)).toThrow(/visits file .* header row 2, column 16 \(P\) should be «Стоимость, €»/);
    const first = visitsFile();
    first[0][5] = "Дата";
    expect(() => readVisits(first)).toThrow(/header row 1, column 6 \(F\) should be «Время визита»/);
    const one = visitsFile().slice(0, 1);
    expect(() => readVisits(one)).toThrow(/header row 2, column 1 \(A\) should be «Имя»/);
  });

  it("a wrong file is refused before anything is written", async () => {
    const before = await counts();
    const bad = twoClients();
    bad[0][1] = "Телефон";
    await expect(imp(bad, visitsFile())).rejects.toThrow(/header row 1, column 2 \(B\) should be «Сотовый»/);
    const visits = visitsFile();
    visits[0][0] = "Мастер";
    await expect(imp(twoClients(), visits)).rejects.toThrow(/visits file/);
    expect(await counts()).toEqual(before);
  });

  it("no --from, a --from that is no day, an unknown business", async () => {
    await expect(importAltegio(db, { clients: twoClients(), visits: visitsFile() }, {})).rejects.toThrow(/--from YYYY-MM-DD/);
    await expect(imp(twoClients(), visitsFile(), { from: "04.01.2027" })).rejects.toThrow(/--from is a day/);
    await expect(imp(twoClients(), visitsFile(), { from: "2027-02-30" })).rejects.toThrow(/--from is a day/);
    await expect(imp(twoClients(), visitsFile(), { business: "nope" })).rejects.toThrow(/No business «nope»/);
    await expect(undoAltegio(db, { business: "nope" })).rejects.toThrow(/No business «nope»/);
    expect(await count("clients", "source = 'import'")).toBe(0);
  });
});

/* ---------- the same rules as the app's ---------- */

describe("the app's own rules, kept in step", () => {
  it("the salon's clock: the same moment as src/lib/tz.ts, the clock changes included", () => {
    for (const tz of [TZ, "America/New_York", "UTC"]) {
      for (const date of ["2027-01-04", "2027-03-27", "2027-03-28", "2027-03-29", "2027-10-30", "2027-10-31", "2027-11-01", "2027-03-14", "2027-11-07", "2028-02-29"]) {
        for (const time of ["00:00", "01:30", "02:30", "03:00", "03:30", "04:00", "04:30", "12:00", "23:59"]) {
          expect(toolZonedToUtc(date, time, tz), `${tz} ${date} ${time}`).toBe(zonedToUtc(date, time, tz));
        }
      }
    }
  });

  it("the reminder's lead: the same number as src/lib/settings.ts", () => {
    for (const raw of [null, {}, { reminder_min: 30 }, { reminder_min: 15 }, { reminder_min: 14 }, { reminder_min: 2880 }, { reminder_min: 2881 }, { reminder_min: "60" }, { reminder_min: 90.5 }, "text"]) {
      expect(reminderMin(raw), JSON.stringify(raw)).toBe(readSettings(raw).reminder_min);
    }
    expect(reminderMin('{"reminder_min": 45}')).toBe(45);
  });

  it("Altegio's confirmation: the provider the import writes is the one the admin reads", () => {
    expect(SENT_BY).toBe("altegio");
    expect(SHOWN_KIND_SQL).toContain(`n.provider = '${SENT_BY}'`);
  });

  it("the nameless client's name is his phone, never the anonymised mark", () => {
    const { list } = readClients(clientsFile(clientRow({ name: ANON_NAME, phone: 37255500001.0 })));
    expect(list[0].name).toBe("+37255500001");
    expect(list[0].name).not.toBe(ANON_NAME);
  });
});

/* ---------- phones ---------- */

describe("phones", () => {
  it("a cell's digits with a «+»: a float, text, spaces, 00", () => {
    expect(phoneOf(37255500001.0)).toBe("+37255500001");
    expect(phoneOf("37255500001.0")).toBe("+37255500001");
    expect(phoneOf("+372 5550 0001")).toBe("+37255500001");
    expect(phoneOf("0037255500001")).toBe("+37255500001");
    expect(phoneOf(79161234567)).toBe("+79161234567");
    for (const bad of ["", null, undefined, 12345, 123456, "abc", 0, -37255500001, 37255500001.5, "0551234567", 1234567890123456, Number.NaN]) {
      expect(phoneOf(bad), String(bad)).toBeNull();
    }
  });

  it("odd numbers: Estonia's code and not 7 or 8 digits after it", () => {
    expect(oddNumber("+3725550001")).toBe(false);
    expect(oddNumber("+37255500001")).toBe(false);
    expect(oddNumber("+372555000011")).toBe(true);
    expect(oddNumber("+3725550000111")).toBe(true);
    expect(oddNumber("+37255500")).toBe(true);
    expect(oddNumber("+79161234567")).toBe(false);
  });

  it("what passes here passes the database's own check: odd numbers are imported, and counted", async () => {
    const r = await imp(
      clientsFile(
        clientRow({ name: "Nine Digits", phone: 372555000011.0 }),
        clientRow({ name: "Ten Digits", phone: 3725550000111.0 }),
        clientRow({ name: "Eleven Digits", phone: 37255500001111.0 }),
        clientRow({ name: "Plain", phone: 37255500009.0 }),
        clientRow({ name: "Too Long", phone: 3725550000111111.0 }),
        clientRow({ name: "Too Short", phone: 372555.0 }),
      ),
      null,
    );
    expect(r.clients.read).toBe(6);
    expect(r.clients.imported).toBe(4);
    expect(r.clients.odd.map((x: { row: number }) => x.row)).toEqual([2, 3, 4]);
    expect(r.clients.badPhone.map((x: { row: number }) => x.row)).toEqual([6, 7]);
    const phones = await query<{ phone_e164: string }>("select phone_e164 from clients where source = 'import' order by phone_e164");
    expect(phones.map((p) => p.phone_e164)).toEqual(["+37255500001111", "+3725550000111", "+372555000011", "+37255500009"].sort());
  });
});

/* ---------- clients ---------- */

describe("clients", () => {
  const file = () =>
    clientsFile(
      clientRow({ name: "  Mart   Tamm ", phone: MART.phone, email: "Mart.Tamm@Example.test", birthday: "1990-05-17 00:00:00", note: "Prefers scissors", phone2: 37255500091.0 }),
      clientRow({ name: IVAN.name, phone: IVAN.phone }),
      clientRow({ name: "kontakt@example.test", phone: 37255500003.0, email: "kontakt@example.test" }),
      clientRow({ name: "", phone: 37255500004.0, email: "not-an-email" }),
      clientRow({ name: "Second Mart", phone: MART.phone, email: "second@example.test" }),
      clientRow({ name: "No Phone", phone: "" }),
      clientRow({ name: "Short Phone", phone: 12345.0 }),
      clientRow({ name: "Leap Day", phone: 37255500006.0, birthday: "29.02" }),
      clientRow({ name: "Bad Birthday", phone: 37255500007.0, birthday: "31.02.1990", phone2: "abc" }),
      clientRow({ name: "Wants Mail", phone: 37255500008.0, mailings: "Да" }),
    );

  it("imports each phone once: valid ones only, the first row of two, source «import»", async () => {
    const r = await imp(file(), null);
    const c = r.clients;
    expect(c.read).toBe(10);
    expect(c.imported).toBe(7);
    expect(c.already).toBe(0);
    expect(c.noPhone.map((x: { row: number }) => x.row)).toEqual([7]);
    expect(c.badPhone.map((x: { row: number }) => x.row)).toEqual([8]);
    expect(c.twice.map((x: { row: number }) => x.row)).toEqual([6]);
    expect(c.noEmail).toBe(4);
    expect(c.badEmail.map((x: { row: number }) => x.row)).toEqual([5]);
    expect(c.noName.map((x: { row: number }) => x.row)).toEqual([4, 5]);
    expect(c.badPhone2.map((x: { row: number }) => x.row)).toEqual([10]);
    expect(c.badBirthday.map((x: { row: number }) => x.row)).toEqual([10]);
    expect(c.mailings.map((x: { row: number }) => x.row)).toEqual([11]);
    expect(c.byLocale).toEqual({ ru: 1, et: 0, en: 6 });

    const rows = await query<Record<string, unknown>>(
      `select name, phone_e164, email, locale, staff_note, source, phone2_e164, birth_day, birth_month, birth_year, marketing_opt_out, sms_opt_out, email_opt_out, push_opt_out
         from clients where source = 'import' order by phone_e164`,
    );
    expect(rows).toHaveLength(7);
    // the first row with the phone won; the name trimmed, the address in small letters
    expect(rows[0]).toEqual({
      name: "Mart Tamm",
      phone_e164: "+37255500001",
      email: "mart.tamm@example.test",
      locale: "en",
      staff_note: "Prefers scissors",
      source: "import",
      phone2_e164: "+37255500091",
      birth_day: 17,
      birth_month: 5,
      birth_year: 1990,
      // nobody is open to advertising; the reminders of his own visits stay on
      marketing_opt_out: true,
      sms_opt_out: false,
      email_opt_out: false,
      push_opt_out: false,
    });
    // Cyrillic in the name: Russian
    expect(rows[1]).toMatchObject({ name: IVAN.name, locale: "ru", email: null, phone2_e164: null, birth_day: null });
    // an e-mail address for a name, and no name: the phone stands in
    expect(rows[2]).toMatchObject({ name: "+37255500003", email: "kontakt@example.test", locale: "en" });
    expect(rows[3]).toMatchObject({ name: "+37255500004", email: null });
    expect(rows[4]).toMatchObject({ name: "Leap Day", birth_day: 29, birth_month: 2, birth_year: null });
    expect(rows[5]).toMatchObject({ name: "Bad Birthday", birth_day: null, birth_month: null, birth_year: null, phone2_e164: null });
    // «Да» in Altegio is counted, and changes nothing
    expect(rows[6]).toMatchObject({ name: "Wants Mail", marketing_opt_out: true });
    expect(rows.every((x) => x.marketing_opt_out === true && x.sms_opt_out === false && x.email_opt_out === false)).toBe(true);
  });

  it("a mass message skips every imported client", async () => {
    const before = await massPreview(query, demo.business, { filter: {} }, at(MON, "09:00"), LIVE);
    await imp(file(), null);
    const after = await massPreview(query, demo.business, { filter: {} }, at(MON, "09:00"), LIVE);
    expect(after.clients - before.clients).toBe(7);
    expect(after.ads - before.ads).toBe(7);
    expect(after.sms.ok).toBe(before.sms.ok);
    expect(after.email.ok).toBe(before.email.ok);
  });

  it("a client the database has already is left exactly as he is", async () => {
    await query(
      `insert into clients (business_id, name, phone_e164, email, locale, staff_note, source, marketing_opt_out)
       values ($1, 'Existing Person', $2, 'keep@example.test', 'et', 'old note', 'online', false)`,
      [demo.business.id, IVAN.e164],
    );
    const one = () => query("select * from clients where phone_e164 = $1", [IVAN.e164]);
    const before = await one();
    const r = await imp(file(), null);
    expect(r.clients.imported).toBe(6);
    expect(r.clients.already).toBe(1);
    expect(await one()).toEqual(before);
  });

  it("--default-locale is for names without Cyrillic", async () => {
    await imp(twoClients(), null, { defaultLocale: "et" });
    const rows = await query<{ name: string; locale: string }>("select name, locale from clients where source = 'import' order by phone_e164");
    expect(rows).toEqual([
      { name: MART.name, locale: "et" },
      { name: IVAN.name, locale: "ru" },
    ]);
    await expect(imp(twoClients(), null, { defaultLocale: "de" })).rejects.toThrow(/--default-locale/);
  });

  it("a long name and a long comment are cut to what the card holds", async () => {
    await imp(clientsFile(clientRow({ name: `Long ${"n".repeat(200)}`, phone: MART.phone, note: "я".repeat(1500) })), null);
    const [c] = await query<{ name: string; staff_note: string }>("select name, staff_note from clients where source = 'import'");
    expect(c.name).toHaveLength(120);
    expect(c.staff_note).toBe("я".repeat(1000));
  });

  it("birthdays: a date, a day and month, Excel's day number; nonsense is left out", () => {
    const today = "2026-12-12";
    expect(birthdayOf("1990-05-17 00:00:00", today)).toEqual({ value: { day: 17, month: 5, year: 1990 }, bad: false });
    expect(birthdayOf("17.05.1990", today)).toEqual({ value: { day: 17, month: 5, year: 1990 }, bad: false });
    expect(birthdayOf("17.05", today)).toEqual({ value: { day: 17, month: 5, year: null }, bad: false });
    expect(birthdayOf(33010, today)).toEqual({ value: { day: 17, month: 5, year: 1990 }, bad: false });
    expect(birthdayOf("", today)).toEqual({ value: null, bad: false });
    for (const bad of ["29.02.1991", "31.04", "2090-01-01", "1890-01-01", "tomorrow", 0, 999999]) expect(birthdayOf(bad, today), String(bad)).toEqual({ value: null, bad: true });
  });
});

/* ---------- visits ---------- */

describe("visits", () => {
  it("a row with only the service columns is one more service of the visit above", async () => {
    const r = await imp(
      twoClients(),
      visitsFile(
        visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `${MON} 10:00`, service: CUT, price: 35.0, net: 30.0 }),
        lineRow(BEARD, 20.0, 18.0),
        visitRow({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, start: `${MON} 10:00`, service: CUT, price: 30.0 }),
      ),
    );
    expect(r.visits.read).toBe(2);
    expect(r.visits.imported).toBe(2);
    expect(r.visits.perBarber).toEqual({ Renat: 1, Slava: 1 });
    const visits = await imported();
    const renat = visits.find((v) => v.staff_id === demo.staff.renat)!;
    const lines = await linesOf(renat.id);
    const [cut] = await query<{ name: Record<string, string> }>("select name from services where id = $1", [demo.services.clip]);
    expect(lines).toEqual([
      // the name as a booking stores it: the service's own, in every language; Renat's own 45 minutes; the export's price after the discount
      { position: 0, service_id: demo.services.clip, name: cut.name, duration_min: 45, price_cents: 3000 },
      // Renat does not offer the beard here: the shortest time any barber has for it
      { position: 1, service_id: demo.services.beard, name: expect.objectContaining({ ru: BEARD }), duration_min: 30, price_cents: 1800 },
    ]);
    expect(r.visits.notHis).toBe(1);
    expect(renat.total_cents).toBe(4800);
    expect(ms(renat.starts_at)).toBe(at(MON, "10:00"));
    expect(ms(renat.ends_at)).toBe(at(MON, "11:15"));
    expect(ms(renat.blocked_until)).toBe(at(MON, "11:15"));
    expect(await linesOf(visits.find((v) => v.staff_id === demo.staff.slava)!.id)).toHaveLength(1);
  });

  it("a visit as the database keeps it: booked, from the import, the client's language, the salon's reminder", async () => {
    await query(`update businesses set settings = settings || '{"reminder_min": 90}'::jsonb where id = $1`, [demo.business.id]);
    await imp(twoClients(), visitsFile(visitRow({ staff: "Renat Gayanov", client: IVAN.name, phone: IVAN.phone, start: `${MON} 10:00`, service: CUT, price: 35.0 })));
    const [v] = await imported();
    const [ivan] = await query<{ id: string }>("select id from clients where phone_e164 = $1", [IVAN.e164]);
    expect(v).toMatchObject({
      staff_id: demo.staff.renat,
      client_id: ivan.id,
      status: "booked",
      source: "import",
      any_staff: false,
      locale: "ru",
      reminder_min: 90,
      total_cents: 3500,
      confirmed_at: null,
      idempotency_key: visitKey("Renat Gayanov", MON, "10:00", IVAN.e164),
    });
    expect(v.idempotency_key).toMatch(/^import:[0-9a-f]{64}$/);
    // a change-or-cancel token's hash, as a booking's
    expect(v.manage_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(v.manage_token_hash).toHaveLength(hashToken("x").length);
  });

  it("a visit Altegio already marked «пришел» still comes in as booked, and is counted", async () => {
    const r = await imp(
      twoClients(),
      visitsFile(
        visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `${MON} 10:00`, service: CUT, price: 35.0, status: "Клиент пришел" }),
        visitRow({ staff: "Renat Gayanov", client: IVAN.name, phone: IVAN.phone, start: `${MON} 12:00`, service: CUT, price: 35.0 }),
      ),
    );
    expect(r.visits.otherStatus).toEqual({ "Клиент пришел": 1 });
    expect((await imported()).map((v) => v.status)).toEqual(["booked", "booked"]);
    expect(formatImport(r).join("\n")).toMatch(/imported as booked, though Altegio's status is\s+1 «Клиент пришел» \(1\)/);
  });

  it("deleted visits are left out, their second services with them", async () => {
    const r = await imp(
      twoClients(),
      visitsFile(
        visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `${MON} 10:00`, service: CUT, price: 35.0, deleted: true }),
        lineRow(BEARD, 20.0),
        visitRow({ staff: "Renat Gayanov", client: IVAN.name, phone: IVAN.phone, start: `${MON} 12:00`, service: CUT, price: 35.0 }),
      ),
    );
    expect(r.visits).toMatchObject({ read: 2, deleted: 1, imported: 1 });
    const visits = await imported();
    expect(visits).toHaveLength(1);
    expect(ms(visits[0].starts_at)).toBe(at(MON, "12:00"));
    expect(await linesOf(visits[0].id)).toHaveLength(1);
  });

  it("--from is midnight on the salon's clock, not UTC's", async () => {
    const r = await imp(
      twoClients(),
      visitsFile(
        visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: "2027-01-03 23:30", service: CUT, price: 35.0 }),
        // 00:00 in Tallinn is 22:00 UTC of the day before: it is in
        visitRow({ staff: "Renat Gayanov", client: IVAN.name, phone: IVAN.phone, start: `${MON} 00:00`, service: CUT, price: 35.0 }),
        visitRow({ staff: "Slava Krasytel", client: MART.name, phone: MART.phone, start: "2026-12-30 12:00", service: CUT, price: 35.0 }),
      ),
    );
    expect(r.visits).toMatchObject({ read: 3, before: 2, imported: 1, first: `${MON} 00:00`, last: `${MON} 00:00` });
    const visits = await imported();
    expect(visits.map((v) => ms(v.starts_at))).toEqual([at(MON, "00:00")]);
    expect(new Date(visits[0].starts_at).toISOString()).toBe("2027-01-03T22:00:00.000Z");
  });

  it("barbers: the whole name first, then the one barber with that first name", async () => {
    const staff = [
      { id: "1", display_name: "Renat", active: true },
      { id: "2", display_name: "Slava Krasytel", active: true },
      { id: "3", display_name: "Slava", active: true },
    ];
    expect(matchStaff(staff, "  slava   KRASYTEL ")?.id).toBe("2");
    expect(matchStaff(staff, "Renat Gayanov")?.id).toBe("1");
    expect(matchStaff(staff, "renat")?.id).toBe("1");
    // two barbers share the first name and neither is the whole name: nobody
    expect(matchStaff(staff, "Slava Other")).toBeNull();
    expect(matchStaff(staff, "Milena Orehhova")).toBeNull();
    expect(matchStaff(staff, "")).toBeNull();
    // one of the two left: the one still working
    expect(matchStaff([staff[0], staff[1], { ...staff[2], active: false }], "Slava Other")?.id).toBe("2");

    // in the database: Slava under his whole name, the others under their first names
    await query("update staff set display_name = 'Slava Krasytel' where id = $1", [demo.staff.slava]);
    const r = await imp(
      twoClients(),
      visitsFile(
        visitRow({ staff: "slava krasytel", client: MART.name, phone: MART.phone, start: `${MON} 10:00`, service: CUT, price: 30.0 }),
        visitRow({ staff: "Jevgeni Hair", client: IVAN.name, phone: IVAN.phone, start: `${MON} 10:00`, service: CUT, price: 30.0 }),
        visitRow({ staff: "Milena Orehhova", client: IVAN.name, phone: IVAN.phone, start: `${MON} 13:00`, service: CUT, price: 30.0 }),
      ),
    );
    expect(r.visits.perBarber).toEqual({ "Slava Krasytel": 1, Jevgeni: 1, Milena: 1 });
    expect((await imported()).map((v) => v.staff_id).sort()).toEqual([demo.staff.slava, demo.staff.jevgeni, demo.staff.milena].sort());
  });

  it("services: by the Russian name; the barber's own time, the export's price", async () => {
    const services = [
      { id: "a", name: { ru: CUT, en: "Cut" }, active: true },
      { id: "b", name: JSON.stringify({ ru: BEARD }), active: true },
    ];
    expect(matchService(services, `  ${CUT.toUpperCase()} `)?.id).toBe("a");
    expect(matchService(services, BEARD)?.id).toBe("b");
    expect(matchService(services, "Химическая завивка")).toBeNull();
    expect(matchService(services, "")).toBeNull();

    // Slava's own time for the cut is not the service's
    await query("update staff_services set duration_min = 50 where staff_id = $1 and service_id = $2", [demo.staff.slava, demo.services.clip]);
    const r = await imp(
      twoClients(),
      visitsFile(
        visitRow({ staff: "Slava Krasytel", client: MART.name, phone: MART.phone, start: `${MON} 10:00`, service: CUT, price: 35.0, net: 28.5 }),
        // no price after the discount: the price; neither: nothing, and counted
        visitRow({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, start: `${MON} 12:00`, service: LONG, price: "41,50", net: "" }),
        visitRow({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, start: `${MON} 15:00`, service: BEARD, price: "", net: "" }),
      ),
    );
    expect(r.visits).toMatchObject({ imported: 3, noPrice: 1, notHis: 0 });
    const visits = await imported();
    expect(await linesOf(visits[0].id)).toMatchObject([{ service_id: demo.services.clip, duration_min: 50, price_cents: 2850 }]);
    expect(ms(visits[0].ends_at)).toBe(at(MON, "10:50"));
    expect(await linesOf(visits[1].id)).toMatchObject([{ service_id: demo.services.long, duration_min: 75, price_cents: 4150 }]);
    expect(await linesOf(visits[2].id)).toMatchObject([{ service_id: demo.services.beard, duration_min: 45, price_cents: 0 }]);
    expect(visits.map((v) => v.total_cents)).toEqual([2850, 4150, 0]);
  });

  it("an unknown barber or service stops a real run with the whole list; a dry run lists them and goes on", async () => {
    const visits = () =>
      visitsFile(
        visitRow({ staff: "Nobody Known", client: MART.name, phone: MART.phone, start: `${MON} 10:00`, service: CUT, price: 30.0 }),
        visitRow({ staff: "Nobody Known", client: IVAN.name, phone: IVAN.phone, start: `${MON} 11:00`, service: "Химическая завивка", price: 60.0 }),
        visitRow({ staff: "Renat Gayanov", client: IVAN.name, phone: IVAN.phone, start: `${MON} 12:00`, service: "Женская короткая стрижка", price: 40.0 }),
        visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `${MON} 14:00`, service: CUT, price: 35.0 }),
      );
    const before = await counts();
    let message = "";
    try {
      await imp(twoClients(), visits());
    } catch (err) {
      expect(err).toBeInstanceOf(Refused);
      message = String((err as Error).message);
    }
    expect(message).toMatch(/The import stopped and nothing was written/);
    expect(message).toContain("barbers not found here: «Nobody Known» (2)");
    expect(message).toContain("services not found here: «Химическая завивка» (1), «Женская короткая стрижка» (1)");
    expect(message).not.toContain("Mart");
    expect(message).not.toContain("5550");
    // all or nothing: the clients did not stay either
    expect(await counts()).toEqual(before);

    const r = await imp(twoClients(), visits(), { dryRun: true });
    expect(r.stops).toHaveLength(2);
    expect(r.visits.unknownStaff).toEqual({ "Nobody Known": 2 });
    expect(r.visits.unknownServices).toEqual({ "Химическая завивка": 1, "Женская короткая стрижка": 1 });
    expect(r.visits.imported).toBe(1);
    expect(formatImport(r).join("\n")).toMatch(/A REAL RUN WOULD STOP and write nothing/);
    expect(await counts()).toEqual(before);
  });

  it("rows it does not understand stop a real run too", async () => {
    const odd = visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `${MON} 10:00`, service: CUT, price: 35.0 });
    odd[10] = "Перенесена";
    const noStart = visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `${MON} 11:00`, service: CUT, price: 35.0 });
    noStart[5] = "04.01.2027 11:00";
    const file = visitsFile(lineRow(BEARD, 20.0), odd, noStart);
    expect(readVisits(file).unread.map((u: { row: number }) => u.row)).toEqual([3, 4, 5]);
    await expect(imp(twoClients(), file)).rejects.toThrow(/rows of the visits file not understood: row 3 \(a service row with no visit above it\)/);
    const r = await imp(twoClients(), file, { dryRun: true });
    expect(r.visits.unread).toHaveLength(3);
    expect(r.stops).toHaveLength(1);
  });

  it("a visit that would run into the barber's next one ends where that one starts; starts never move", async () => {
    await query("update services set buffer_after_min = 10 where id = $1", [demo.services.clip]);
    const r = await imp(
      twoClients(),
      visitsFile(
        // Slava's cut is 60 minutes and 10 to tidy up
        visitRow({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, start: `${MON} 11:30`, service: CUT, price: 30.0 }),
        visitRow({ staff: "Slava Krasytel", client: MART.name, phone: MART.phone, start: `${MON} 11:00`, service: CUT, price: 30.0 }),
        // room after it: whole
        visitRow({ staff: "Slava Krasytel", client: MART.name, phone: MART.phone, start: `${MON} 15:00`, service: CUT, price: 30.0 }),
        // only the tidy-up reaches the next start: the visit keeps its end
        visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `${TUE} 10:00`, service: CUT, price: 30.0 }),
        visitRow({ staff: "Renat Gayanov", client: IVAN.name, phone: IVAN.phone, start: `${TUE} 10:45`, service: CUT, price: 30.0 }),
        // another barber at the same time is nobody's neighbour
        visitRow({ staff: "Jevgeni Hair", client: IVAN.name, phone: IVAN.phone, start: `${MON} 11:15`, service: CUT, price: 30.0 }),
      ),
    );
    expect(r.visits).toMatchObject({ imported: 6, shortened: 2, clashes: [] });
    const slava = (await imported()).filter((v) => v.staff_id === demo.staff.slava);
    expect(slava.map((v) => [ms(v.starts_at), ms(v.ends_at), ms(v.blocked_until)])).toEqual([
      [at(MON, "11:00"), at(MON, "11:30"), at(MON, "11:30")],
      [at(MON, "11:30"), at(MON, "12:30"), at(MON, "12:40")],
      [at(MON, "15:00"), at(MON, "16:00"), at(MON, "16:10")],
    ]);
    const renat = (await imported()).filter((v) => v.staff_id === demo.staff.renat);
    expect(renat.map((v) => [ms(v.starts_at), ms(v.ends_at), ms(v.blocked_until)])).toEqual([
      [at(TUE, "10:00"), at(TUE, "10:45"), at(TUE, "10:45")],
      [at(TUE, "10:45"), at(TUE, "11:30"), at(TUE, "11:40")],
    ]);
    // the lines keep the barber's own minutes: the visit's end is what was cut
    expect(await linesOf(slava[0].id)).toMatchObject([{ duration_min: 60 }]);
  });

  it("a visit that clashes with what the database holds is not imported, and listed", async () => {
    const [other] = await query<{ id: string }>("insert into clients (business_id, name, phone_e164, source) values ($1, 'Desk Client', '+37255500077', 'admin') returning id", [demo.business.id]);
    await query(
      `insert into appointments (business_id, location_id, staff_id, client_id, starts_at, ends_at, blocked_until, source)
       select $1, s.location_id, s.id, $2, $3::timestamptz, $4::timestamptz, $4::timestamptz, 'admin' from staff s where s.id = $5`,
      [demo.business.id, other.id, new Date(at(TUE, "12:00")), new Date(at(TUE, "13:00")), demo.staff.slava],
    );
    // a cancelled one holds nothing
    await query(
      `insert into appointments (business_id, location_id, staff_id, client_id, starts_at, ends_at, blocked_until, source, status, cancelled_at)
       select $1, s.location_id, s.id, $2, $3::timestamptz, $4::timestamptz, $4::timestamptz, 'admin', 'cancelled', now() from staff s where s.id = $5`,
      [demo.business.id, other.id, new Date(at(TUE, "16:00")), new Date(at(TUE, "17:00")), demo.staff.slava],
    );
    await query(
      `insert into appointments (business_id, location_id, staff_id, client_id, starts_at, ends_at, blocked_until, source)
       select $1, s.location_id, s.id, $2, $3::timestamptz, $4::timestamptz, $4::timestamptz, 'admin' from staff s where s.id = $5`,
      [demo.business.id, other.id, new Date(at(TUE, "11:00")), new Date(at(TUE, "12:00")), demo.staff.milena],
    );
    await query("insert into time_off (staff_id, starts_at, ends_at, kind) values ($1, $2, $3, 'vacation')", [demo.staff.renat, new Date(at("2027-01-06", "00:00")), new Date(at("2027-01-07", "00:00"))]);
    await query("insert into time_off (staff_id, starts_at, ends_at, kind, status) values ($1, $2, $3, 'block', 'declined')", [demo.staff.renat, new Date(at("2027-01-08", "00:00")), new Date(at("2027-01-09", "00:00"))]);
    const r = await imp(
      twoClients(),
      visitsFile(
        visitRow({ staff: "Slava Krasytel", client: MART.name, phone: MART.phone, start: `${TUE} 12:30`, service: CUT, price: 30.0 }),
        // it would only run into the desk's visit: the import does not shorten against the database
        visitRow({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, start: `${TUE} 11:30`, service: CUT, price: 30.0 }),
        visitRow({ staff: "Slava Krasytel", client: MART.name, phone: MART.phone, start: `${TUE} 13:00`, service: CUT, price: 30.0 }),
        visitRow({ staff: "Slava Krasytel", client: MART.name, phone: MART.phone, start: `${TUE} 16:00`, service: CUT, price: 30.0 }),
        visitRow({ staff: "Renat Gayanov", client: IVAN.name, phone: IVAN.phone, start: "2027-01-06 10:00", service: CUT, price: 35.0 }),
        // a declined day off holds nothing
        visitRow({ staff: "Renat Gayanov", client: IVAN.name, phone: IVAN.phone, start: "2027-01-08 10:00", service: CUT, price: 35.0 }),
        // two clients at one start with one barber: the second has no room
        visitRow({ staff: "Jevgeni Hair", client: MART.name, phone: MART.phone, start: `${TUE} 10:00`, service: CUT, price: 30.0 }),
        visitRow({ staff: "Jevgeni Hair", client: IVAN.name, phone: IVAN.phone, start: `${TUE} 10:00`, service: CUT, price: 30.0 }),
        // Milena's 10:30 has no room before the desk's 11:00; her 10:00 is not cut for a visit that is not coming in
        visitRow({ staff: "Milena Orehhova", client: MART.name, phone: MART.phone, start: `${TUE} 10:00`, service: CUT, price: 30.0 }),
        visitRow({ staff: "Milena Orehhova", client: IVAN.name, phone: IVAN.phone, start: `${TUE} 10:30`, service: CUT, price: 30.0 }),
      ),
    );
    expect(r.visits).toMatchObject({ imported: 5, shortened: 0 });
    // listed in time order, each with its barber and start
    expect(r.visits.clashes.map((c: { barber: string; start: string; why: string }) => [c.barber, c.start, c.why])).toEqual([
      ["Jevgeni Hair", `${TUE} 10:00`, "is at the time of another imported visit of his"],
      ["Milena Orehhova", `${TUE} 10:30`, "overlaps a visit already in the database"],
      ["Slava Krasytel", `${TUE} 11:30`, "overlaps a visit already in the database"],
      ["Slava Krasytel", `${TUE} 12:30`, "overlaps a visit already in the database"],
      ["Renat Gayanov", "2027-01-06 10:00", "falls in his time off"],
    ]);
    const text = formatImport(r).join("\n");
    expect(text).toContain(`Slava Krasytel · ${TUE} 12:30 · overlaps a visit already in the database`);
    const all = await imported();
    expect(all.map((v) => `${v.staff_id} ${ms(v.starts_at)}`).sort()).toEqual(
      [
        [demo.staff.jevgeni, at(TUE, "10:00")],
        [demo.staff.milena, at(TUE, "10:00")],
        [demo.staff.slava, at(TUE, "13:00")],
        [demo.staff.slava, at(TUE, "16:00")],
        [demo.staff.renat, at("2027-01-08", "10:00")],
      ]
        .map(([id, start]) => `${id} ${start}`)
        .sort(),
    );
    // of the two at Jevgeni's 10:00 the file's first is the one that came in
    const [mart] = await query<{ id: string }>("select id from clients where phone_e164 = $1", [MART.e164]);
    expect(all.find((v) => v.staff_id === demo.staff.jevgeni)?.client_id).toBe(mart.id);
    expect(ms(all.find((v) => v.staff_id === demo.staff.milena)!.ends_at)).toBe(at(TUE, "11:00"));
  });

  it("blocked time and a visit with no service or no phone are listed to enter by hand, not imported", async () => {
    const r = await imp(
      twoClients(),
      visitsFile(
        visitRow({ staff: "Slava Krasytel", start: `${MON} 13:00`, comment: "Обед" }),
        visitRow({ staff: "Renat Gayanov", start: `${TUE} 09:00` }),
        visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `${MON} 15:00` }),
        visitRow({ staff: "Renat Gayanov", client: "Walk In", phone: "", start: `${MON} 16:00`, service: CUT, price: 35.0 }),
        visitRow({ staff: "Renat Gayanov", client: "Bad Phone", phone: 123.0, start: `${MON} 17:00`, service: CUT, price: 35.0 }),
      ),
    );
    expect(r.visits.imported).toBe(0);
    expect(r.visits.blocked).toEqual([
      { barber: "Slava Krasytel", start: `${MON} 13:00`, row: 3, comment: "Обед" },
      { barber: "Renat Gayanov", start: `${TUE} 09:00`, row: 4, comment: "" },
    ]);
    expect(r.visits.byHand.map((x: { barber: string; start: string; why: string }) => [x.barber, x.start, x.why])).toEqual([
      ["Renat Gayanov", `${MON} 15:00`, "no service in the export"],
      ["Renat Gayanov", `${MON} 16:00`, "the client has no phone"],
      ["Renat Gayanov", `${MON} 17:00`, "the client's phone is not valid"],
    ]);
    const text = formatImport(r).join("\n");
    // the barber's own note may name a client: its words are shown with --details only
    expect(text).toContain(`Slava Krasytel · ${MON} 13:00 · has a comment (shown with --details)`);
    expect(text).not.toContain("Обед");
    expect(text).toMatch(new RegExp(`Renat Gayanov · ${TUE} 09:00$`, "m"));
    expect(formatImport(r, { details: true }).join("\n")).toContain(`Slava Krasytel · ${MON} 13:00 · «Обед»`);
    expect(text).toContain(`Renat Gayanov · ${MON} 15:00 · no service in the export`);
    expect(await imported()).toEqual([]);
    expect(r.stops).toEqual([]);
  });

  it("the comment is the client's own when he booked it himself, the salon's note otherwise", async () => {
    expect(selfBooked('"Company form" rempire.ee')).toBe(true);
    expect(selfBooked("Company form (виджет)")).toBe(true);
    expect(selfBooked("Приложение Altegio.me")).toBe(true);
    expect(selfBooked("Мобильное приложение для администратора")).toBe(false);
    expect(selfBooked(STAFF_WEB)).toBe(false);
    expect(selfBooked("")).toBe(false);
    await imp(
      twoClients(),
      visitsFile(
        visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `${MON} 10:00`, service: CUT, price: 35.0, source: '"Company form" rempire.ee', comment: "Буду с ребёнком" }),
        visitRow({ staff: "Renat Gayanov", client: IVAN.name, phone: IVAN.phone, start: `${MON} 12:00`, service: CUT, price: 35.0, source: "Мобильное приложение для администратора", comment: "Звонил, просил покороче" }),
        visitRow({ staff: "Renat Gayanov", client: IVAN.name, phone: IVAN.phone, start: `${MON} 14:00`, service: CUT, price: 35.0, source: "Приложение Altegio.me", comment: "x".repeat(1500) }),
      ),
    );
    const visits = await imported();
    expect(visits.map((v) => [v.client_comment, v.staff_note])).toEqual([
      ["Буду с ребёнком", ""],
      ["", "Звонил, просил покороче"],
      ["x".repeat(1000), ""],
    ]);
  });

  it("a phone the clients file does not have: the client comes from the visit's own row", async () => {
    await query("insert into clients (business_id, name, phone_e164, locale, source) values ($1, 'Online Person', '+37255500055', 'et', 'online')", [demo.business.id]);
    const r = await imp(
      twoClients(),
      visitsFile(
        visitRow({ staff: "Renat Gayanov", client: "Новый Гость", phone: 37255500033.0, email: "Guest@Example.test", start: `${MON} 10:00`, service: CUT, price: 35.0 }),
        visitRow({ staff: "Renat Gayanov", client: "Новый Гость", phone: 37255500033.0, start: `${MON} 12:00`, service: CUT, price: 35.0 }),
        // a client who was here before the import: found by his phone, and not changed
        visitRow({ staff: "Renat Gayanov", client: "Someone Else", phone: 37255500055.0, start: `${MON} 14:00`, service: CUT, price: 35.0 }),
      ),
    );
    expect(r.clients).toMatchObject({ imported: 2, fromVisits: 1 });
    expect(r.visits.imported).toBe(3);
    const guest = await query<Record<string, unknown>>("select name, email, locale, source, marketing_opt_out from clients where phone_e164 = '+37255500033'");
    expect(guest).toEqual([{ name: "Новый Гость", email: "guest@example.test", locale: "ru", source: "import", marketing_opt_out: true }]);
    const visits = await query<{ name: string; locale: string }>("select c.name, a.locale from appointments a join clients c on c.id = a.client_id where a.source = 'import' order by a.starts_at");
    expect(visits).toEqual([
      { name: "Новый Гость", locale: "ru" },
      { name: "Новый Гость", locale: "ru" },
      { name: "Online Person", locale: "et" },
    ]);
  });
});

/* ---------- messages ---------- */

describe("messages about an imported visit", () => {
  const owner = () => legacyHolder("owner", "owner-login");
  // Mart's row has the address Altegio confirmed his visit to; Ivan's row has none
  const file = () =>
    visitsFile(
      visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, email: MART_MAIL, start: `${TUE} 12:00`, service: CUT, price: 35.0 }),
      visitRow({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, start: `${TUE} 14:00`, service: CUT, price: 30.0 }),
    );
  const both = async () => {
    const all = await imported();
    return { mart: all.find((v) => v.staff_id === demo.staff.renat)!, ivan: all.find((v) => v.staff_id === demo.staff.slava)! };
  };
  const notesOf = async (id: string) =>
    (await query<{ kind: string; channel: string; status: string }>("select kind, channel, status from notifications where appointment_id = $1 and user_id is null order by kind", [id])).map((n) => [n.kind, n.channel, n.status]);

  it("the import sends nothing; it writes down the confirmation Altegio sent to the address in the visit's row", async () => {
    const r = await imp(twoClients(), file());
    expect(r.visits.mail).toEqual({ recorded: 1, undated: 0, none: 1, bad: [] });
    const { mart } = await both();
    const when = new Date(at(...BOOKED_AT));
    // one row, for the visit with an address: a confirmation that went, by Altegio, when the visit was booked there
    expect(
      await query("select appointment_id, client_id, user_id, channel, kind, recipient, locale, status, provider, provider_ref, send_at, sent_at, created_at from notifications"),
    ).toEqual([
      { appointment_id: mart.id, client_id: null, user_id: null, channel: "email", kind: "confirmation", recipient: MART_MAIL, locale: "en", status: "sent", provider: "altegio", provider_ref: null, send_at: when, sent_at: when, created_at: when },
    ]);
    expect(mart.locale).toBe("en");
    // nothing to the barber, and no link minted
    expect(await count("bell")).toBe(0);
    expect(await count("visit_links")).toBe(0);
    // the sender never takes it: a day and a half before the visits nothing goes anywhere
    await runOutbox(query, at(MON, "09:00"), LIVE);
    expect(sentSms).toHaveLength(0);
    expect(sentToConsole).toHaveLength(0);
    expect(await query("select status, attempts from notifications where provider = 'altegio'")).toEqual([{ status: "sent", attempts: 0 }]);
  });

  it("with an address: the e-mail reminder at the salon's lead and the SMS at its own; without one: the SMS only", async () => {
    await imp(twoClients(), file());
    const { mart, ivan } = await both();
    // the day before: planned, nothing due
    await runOutbox(query, at(MON, "12:00"), LIVE);
    expect(sentSms).toHaveLength(0);
    expect(sentToConsole).toHaveLength(0);
    expect(await query("select appointment_id, recipient, locale, status, send_at from notifications where kind = 'reminder_email'")).toEqual([
      { appointment_id: mart.id, recipient: MART_MAIL, locale: "en", status: "queued", send_at: new Date(at(TUE, "00:00")) },
    ]);

    // 12 hours before 12:00 (reminder_email_min): the letter, to the address Altegio wrote to, in the client's language
    expect(readSettings(demo.business.settings).reminder_email_min).toBe(720);
    await runOutbox(query, at(TUE, "00:00"), LIVE);
    expect(sentToConsole.map((l) => l.to)).toEqual([MART_MAIL]);
    expect(sentToConsole[0].subject).toContain("05.01");
    expect(sentToConsole[0].html).toContain("https://broneeri.rempire.ee/en/visit/");
    expect(sentSms).toHaveLength(0);

    // 2 hours before 12:00 the SMS goes, as for a visit booked here; then Ivan's
    await runOutbox(query, at(TUE, "10:01"), LIVE);
    expect(sentSms.map((m) => m.to)).toEqual([MART.e164]);
    expect(sentSms[0].text).toMatch(/reminder of your visit on 05\.01 at 12:00 with Renat/);
    await runOutbox(query, at(TUE, "12:01"), LIVE);
    expect(sentSms.map((m) => m.to)).toEqual([MART.e164, IVAN.e164]);
    expect(sentToConsole).toHaveLength(1);
    expect(await notesOf(mart.id)).toEqual([
      ["confirmation", "email", "sent"],
      ["reminder", "sms", "sent"],
      ["reminder_email", "email", "sent"],
    ]);
    expect(await notesOf(ivan.id)).toEqual([["reminder", "sms", "sent"]]);

    // the change-or-cancel link in the SMS is the visit's, and it cancels
    const token = LINK_RE.exec(sentSms[0].text)?.[1] ?? "";
    expect(token).toHaveLength(16);
    expect((await findVisit(query, demo.business.id, token))?.id).toBe(mart.id);
    const business = (await getBusiness(query, "rempire"))!;
    expect(await cancelByClient(business, token, at(TUE, "10:05"))).toBe("cancelled");
    expect((await both()).mart.status).toBe("cancelled");
  });

  it("moved or cancelled at the desk: the letter goes to that address; a visit with no address gets none", async () => {
    await imp(twoClients(), file());
    const { mart, ivan } = await both();
    expect((await adminUpdateVisit(demo.business, mart.id, { start: at(TUE, "15:00"), force: true }, "test")).ok).toBe(true);
    expect((await adminUpdateVisit(demo.business, ivan.id, { start: at(TUE, "16:00"), force: true }, "test")).ok).toBe(true);
    expect(await query("select appointment_id, channel, recipient, locale, status from notifications where kind = 'moved'")).toEqual([
      { appointment_id: mart.id, channel: "email", recipient: MART_MAIL, locale: "en", status: "queued" },
    ]);
    await runOutbox(query, at(MON, "09:00"), LIVE);
    expect(sentToConsole.map((l) => l.to)).toEqual([MART_MAIL]);
    expect(sentToConsole[0].text).toContain("15:00");

    expect(await adminCancelVisit(demo.business, mart.id, "test")).toBe("cancelled");
    expect(await adminCancelVisit(demo.business, ivan.id, "test")).toBe("cancelled");
    expect(await query("select appointment_id, recipient from notifications where kind = 'cancelled'")).toEqual([{ appointment_id: mart.id, recipient: MART_MAIL }]);
    await runOutbox(query, at(MON, "09:10"), LIVE);
    expect(sentToConsole.map((l) => l.to)).toEqual([MART_MAIL, MART_MAIL]);
    expect(sentSms).toHaveLength(0);
  });

  it("«Не пришёл»: the invitation by e-mail goes to that address too", async () => {
    await imp(twoClients(), file());
    const { mart, ivan } = await both();
    await query("update appointments set status = 'no_show' where source = 'import'");
    await planNoShow(query, demo.business, mart.id, "no_show", at(TUE, "15:00"));
    await planNoShow(query, demo.business, ivan.id, "no_show", at(TUE, "15:00"));
    expect(await query("select appointment_id, recipient from notifications where kind = 'no_show' and channel = 'email'")).toEqual([{ appointment_id: mart.id, recipient: MART_MAIL }]);
    expect(await count("notifications", "kind = 'no_show' and channel = 'sms'")).toBe(2);
  });

  it("the visit's window and the client's card name it as Altegio's; the messages report leaves it out", async () => {
    await imp(twoClients(), file());
    const { mart } = await both();
    const sentAt = at(...BOOKED_AT);
    const extras = await visitExtras(query, demo.business, owner(), mart.id, at(MON, "09:00"));
    expect(extras?.messages).toEqual([{ id: expect.any(String), kind: "confirmation_altegio", channel: "email", status: "sent", at: sentAt }]);
    expect(await listMessages(query, demo.business.id, mart.client_id)).toEqual([
      { id: expect.any(String), kind: "confirmation_altegio", channel: "email", status: "sent", at: sentAt, text: null, visitAt: at(TUE, "12:00") },
    ]);
    // both lists print clients.card.kinds[kind]
    expect(copyRu.clients.card.kinds.confirmation_altegio).toBe("Подтверждение отправил Altegio");
    expect(copyEt.clients.card.kinds.confirmation_altegio).toBe("Kinnituse saatis Altegio");
    expect(copyEn.clients.card.kinds.confirmation_altegio).toBe("Confirmation sent by Altegio");
    // a confirmation of ours keeps its own name
    expect(copyRu.clients.card.kinds.confirmation).toBe("Подтверждение записи");

    // «Сообщения» is what the app sent: Altegio's letter is neither listed nor counted
    const everything = cleanMessages({ ...defaultMessages("2027-01-05"), from: "2026-01-01", to: "2027-12-31" });
    expect(await listMessageLog(query, demo.business, everything)).toMatchObject({ total: 0, rows: [] });
    expect(await listMessageLog(query, demo.business, { ...everything, kind: "confirmation" })).toMatchObject({ total: 0, rows: [] });
    await runOutbox(query, at(TUE, "10:01"), LIVE);
    const log = await listMessageLog(query, demo.business, everything);
    expect(log.total).toBeGreaterThan(0);
    expect(log.total).toBe((await count("notifications")) - 1);
    expect(log.rows.map((m) => m.kind)).not.toContain("confirmation");
    expect(log.rows.map((m) => m.provider)).not.toContain("altegio");
  });

  it("the row is dated «Создал → Дата»; with no date, or one still to come, the import's own moment", async () => {
    const now = at("2027-01-03", "09:00");
    const r = await imp(
      twoClients(),
      visitsFile(
        visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, email: MART_MAIL, start: `${TUE} 12:00`, created: "", service: CUT, price: 35.0 }),
        visitRow({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, email: "ivan.testov@example.test", start: `${TUE} 14:00`, created: "2027-02-01 10:00:00", service: CUT, price: 30.0 }),
        visitRow({ staff: "Jevgeni Hair", client: "Guest One", phone: 37255500031.0, email: "Guest.Dated@Example.Test", start: `${TUE} 14:00`, created: "2026-11-20 18:30:00", service: CUT, price: 30.0 }),
        visitRow({ staff: "Milena Orehhova", client: "Guest Two", phone: 37255500032.0, email: "not an address", start: `${TUE} 14:00`, service: CUT, price: 30.0 }),
      ),
      { now },
    );
    expect(r.visits.mail).toEqual({ recorded: 3, undated: 2, none: 0, bad: [{ row: 6 }] });
    expect(await query("select recipient, locale, created_at, sent_at from notifications order by recipient")).toEqual([
      { recipient: "guest.dated@example.test", locale: "en", created_at: new Date(at("2026-11-20", "18:30")), sent_at: new Date(at("2026-11-20", "18:30")) },
      { recipient: "ivan.testov@example.test", locale: "ru", created_at: new Date(now), sent_at: new Date(now) },
      { recipient: MART_MAIL, locale: "en", created_at: new Date(now), sent_at: new Date(now) },
    ]);
    const text = formatImport(r).join("\n");
    expect(text).toMatch(/Altegio's e-mail confirmation recorded\s+3\n\s+of them dated now \(no «Создал → Дата»\)\s+2\n/);
    expect(text).toMatch(/e-mail in the row not valid: SMS reminder only\s+1 \(file row 6\)/);
    expect(text).not.toContain("@");
  });

  it("booked in Altegio after the e-mail reminder's time: no late letter, as for a booking made here", async () => {
    const now = at(TUE, "07:00");
    await imp(twoClients(), visitsFile(visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, email: MART_MAIL, start: `${TUE} 12:00`, created: `${TUE} 06:00:00`, service: CUT, price: 35.0 })), { now });
    await runOutbox(query, at(TUE, "07:05"), LIVE);
    expect(await count("notifications", "kind = 'reminder_email'")).toBe(0);
    expect(sentToConsole).toHaveLength(0);
    // the SMS is planned all the same
    expect(await count("notifications", "kind = 'reminder' and status = 'queued'")).toBe(1);
  });

  it("the booking form's daily limit of confirmations to one address counts our letters only", async () => {
    const day = "2027-01-03";
    const rows = [10, 11, 12, 13, 14].map((h) => visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, email: MART_MAIL, start: `${MON} ${h}:00`, created: `${day} 08:00:00`, service: CUT, price: 35.0 }));
    await imp(twoClients(), visitsFile(...rows), { now: at(day, "09:00") });
    expect(await count("notifications", "provider = 'altegio'")).toBe(CONFIRMATIONS_PER_DAY);
    const [visit] = await imported();
    // an hour later a confirmation of ours to the same address is still queued
    expect(await queueConfirmation(query, demo.business.id, visit.id, MART_MAIL, "en", at(day, "10:00"))).toBe(true);
    // five of ours within the day would have stopped it
    await query("update notifications set provider = 'resend' where provider = 'altegio'");
    expect(await queueConfirmation(query, demo.business.id, visit.id, MART_MAIL, "en", at(day, "10:00"))).toBe(false);
  });

  it("a client who switched SMS off is not reminded; the import does not switch it back on", async () => {
    await query("insert into clients (business_id, name, phone_e164, source, sms_opt_out) values ($1, 'No Sms', $2, 'online', true)", [demo.business.id, MART.e164]);
    await imp(twoClients(), file());
    await runOutbox(query, at(TUE, "10:01"), LIVE);
    expect(sentSms.map((m) => m.to)).not.toContain(MART.e164);
  });
});

/* ---------- the history ---------- */

describe("the visit's history says it came from Altegio", () => {
  const owner = () => legacyHolder("owner", "owner-login");
  const file = () => visitsFile(visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `${TUE} 12:00`, service: CUT, price: 35.0 }));

  it("one audit row per visit, shown in the visit's window as «Импорт из Altegio»", async () => {
    await imp(twoClients(), file());
    const [visit] = await imported();
    const audit = await query<{ actor: string; action: string; after: Record<string, unknown> }>("select actor, action, after from audit where entity = 'appointment' and entity_id = $1", [visit.id]);
    expect(audit).toEqual([{ actor: ACTOR, action: "import", after: { source: "altegio", staff_id: demo.staff.renat, starts_at: new Date(at(TUE, "12:00")).toISOString() } }]);
    // the import writes no history of clients: the change log would otherwise open with thousands of rows
    expect(await count("audit", "entity = 'client'")).toBe(0);

    const extras = await visitExtras(query, demo.business, owner(), visit.id, at(MON, "09:00"));
    expect(extras?.source).toBe("import");
    expect(extras?.by).toEqual({ kind: "import", name: "" });
    expect(extras?.log).toMatchObject([{ action: "import", by: { kind: "import", name: "" } }]);
    for (const copy of [copyRu, copyEt, copyEn]) {
      expect(copy.win.log.import, "the window's label").toMatch(/Altegio/);
      expect(copy.dash.log.import, "the feed's label").toMatch(/Altegio/);
      expect(copy.changes.authors.altegio, "the change log's author").toMatch(/Altegio/);
      expect(copy.changes.byOf.altegio).toBe("Altegio");
    }
    expect(copyRu.win.log.import).toBe("Импорт из Altegio");
  });

  it("the change log names the import as the author", async () => {
    expect(authorOf(ACTOR, null, null)).toEqual({ kind: "altegio", name: null });
    expect(authorOf("isolta-import", null, null)).toEqual({ kind: "import", name: null });
    await imp(twoClients(), file());
    const list = await listChanges(query, demo.business, cleanChanges({ ...defaultChanges("2026-12-12"), from: "2026-01-01", to: "2099-12-31" }), owner(), "ru");
    const rows = list.rows.filter((r) => r.action === "import");
    expect(rows).toHaveLength(1);
    expect(rows[0].author).toEqual({ kind: "altegio", name: null });
    expect(rows[0].object.at).toBe(at(TUE, "12:00"));
    expect(rows[0].fields.find((f) => f.key === "source")?.after).toEqual({ t: "text", v: "altegio" });
    expect(rows[0].fields.find((f) => f.key === "staff_id")?.after).toEqual({ t: "text", v: "Renat" });
  });

  it("an imported visit is not in the feed until something happens to it here", async () => {
    await imp(twoClients(), file());
    const [visit] = await imported();
    const now = at(MON, "09:00");
    expect((await listFeed(query, demo.business, { filter: "all" }, undefined, now)).entries).toEqual([]);
    await query("update appointments set status = 'no_show', updated_at = now() where id = $1", [visit.id]);
    await query(`insert into audit (actor, entity, entity_id, action, before, after) values ('admin', 'appointment', $1, 'status', '{"status":"booked"}', '{"status":"no_show"}')`, [visit.id]);
    const feed = await listFeed(query, demo.business, { filter: "all" }, undefined, now);
    expect(feed.entries.map((e) => e.id)).toEqual([visit.id]);
    expect(feed.entries[0].log.map((l) => [l.action, l.by.kind]).sort()).toEqual([
      ["import", "import"],
      ["status", "salon"],
    ]);
  });
});

/* ---------- twice, dry, undo ---------- */

describe("a second run, a dry run, undo", () => {
  const visits = () =>
    visitsFile(
      visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, email: MART_MAIL, start: `${MON} 10:00`, service: CUT, price: 35.0 }),
      lineRow(BEARD, 20.0),
      visitRow({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, start: `${MON} 12:00`, service: CUT, price: 30.0 }),
      visitRow({ staff: "Slava Krasytel", client: "New Guest", phone: 37255500033.0, email: "new.guest@example.test", start: `${TUE} 12:00`, service: CUT, price: 30.0 }),
      // the same visit twice in the file: once
      visitRow({ staff: "Slava Krasytel", client: "New Guest", phone: 37255500033.0, start: `${TUE} 12:00`, service: CUT, price: 30.0 }),
    );

  it("a second run adds nothing", async () => {
    const first = await imp(twoClients(), visits());
    expect(first.clients).toMatchObject({ imported: 2, already: 0, fromVisits: 1 });
    expect(first.visits).toMatchObject({ read: 4, imported: 3, already: 0 });
    expect(first.visits.twice).toHaveLength(1);
    expect(first.visits.mail).toEqual({ recorded: 2, undated: 0, none: 1, bad: [] });
    const after = await counts();
    expect(after.notifications).toBe(2);
    const rows = await query("select * from appointments order by id");
    const notes = await query("select * from notifications order by id");
    const second = await imp(twoClients(), visits());
    expect(second.clients).toMatchObject({ imported: 0, already: 2, fromVisits: 0 });
    expect(second.visits).toMatchObject({ read: 4, imported: 0, already: 4, clashes: [], twice: [], stale: [] });
    // Altegio's confirmation is written with its visit, once
    expect(second.visits.mail).toEqual({ recorded: 0, undated: 0, none: 0, bad: [] });
    expect(second.stops).toEqual([]);
    expect(await counts()).toEqual(after);
    expect(await query("select * from appointments order by id")).toEqual(rows);
    expect(await query("select * from notifications order by id")).toEqual(notes);
  });

  it("a later run shortens a new visit against one an earlier run brought in", async () => {
    const noon = visitRow({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, start: `${MON} 12:00`, service: CUT, price: 30.0 });
    await imp(twoClients(), visitsFile(noon));
    const r = await imp(twoClients(), visitsFile(noon, visitRow({ staff: "Slava Krasytel", client: MART.name, phone: MART.phone, start: `${MON} 11:30`, service: CUT, price: 30.0 })));
    expect(r.visits).toMatchObject({ imported: 1, already: 1, shortened: 1, clashes: [] });
    expect((await imported()).map((v) => [ms(v.starts_at), ms(v.ends_at)])).toEqual([
      [at(MON, "11:30"), at(MON, "12:00")],
      [at(MON, "12:00"), at(MON, "13:00")],
    ]);
  });

  describe("a fresher export after an earlier run", () => {
    const ten = () => visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, email: MART_MAIL, start: `${MON} 10:00`, service: CUT, price: 35.0 });
    const noon = () => visitRow({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, start: `${MON} 12:00`, service: CUT, price: 30.0 });
    // Mart's visit was moved to 11:00 in Altegio since the first export
    const fresher = () => visitsFile(visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, email: MART_MAIL, start: `${MON} 11:00`, service: CUT, price: 35.0 }), noon());
    const STOP = "1 visit to come from an earlier run is not in this file any more: run undo first, then import again";

    it("a real run refuses while a visit to come from the earlier run is not in the file; a dry run counts it", async () => {
      await imp(twoClients(), visitsFile(ten(), noon()));
      const after = await counts();

      const dry = await imp(twoClients(), fresher(), { dryRun: true });
      expect(dry.visits).toMatchObject({ imported: 1, already: 1, stale: [{ barber: "Renat", start: `${MON} 10:00` }] });
      expect(dry.stops).toEqual([STOP]);
      const text = formatImport(dry).join("\n");
      expect(text).toMatch(/from an earlier run, not in this file any more\s+1\n\s+Renat · 2027-01-04 10:00\n/);
      expect(text).toMatch(/A REAL RUN WOULD STOP and write nothing:\n\s+1 visit to come from an earlier run is not in this file any more: run undo first/);
      expect(await counts()).toEqual(after);

      const err = await imp(twoClients(), fresher()).catch((e) => e);
      expect(err).toBeInstanceOf(Refused);
      expect(err.message).toContain("The import stopped and nothing was written:");
      expect(err.message).toContain(STOP);
      expect(await counts()).toEqual(after);
      expect((await imported()).map((v) => ms(v.starts_at))).toEqual([at(MON, "10:00"), at(MON, "12:00")]);

      // undo, and the fresher file goes in whole
      expect(await undoAltegio(db)).toMatchObject({ visits: { found: 2, removed: 2 } });
      const r = await imp(twoClients(), fresher());
      expect(r.visits).toMatchObject({ imported: 2, already: 0, stale: [] });
      expect(r.stops).toEqual([]);
      expect((await imported()).map((v) => ms(v.starts_at))).toEqual([at(MON, "11:00"), at(MON, "12:00")]);
      expect(await count("notifications", "provider = 'altegio'")).toBe(1);
    });

    it("a file that has every earlier visit and more goes in: only what is new is added", async () => {
      await imp(twoClients(), visitsFile(ten(), noon()));
      const r = await imp(twoClients(), visitsFile(ten(), noon(), visitRow({ staff: "Slava Krasytel", client: MART.name, phone: MART.phone, start: `${TUE} 12:00`, service: CUT, price: 30.0 })));
      expect(r.visits).toMatchObject({ imported: 1, already: 2, stale: [] });
      expect(r.stops).toEqual([]);
    });

    it("a visit cancelled here since, or one that has started, is the salon's own by now and stops nothing", async () => {
      await imp(twoClients(), visitsFile(ten(), noon()));
      await query("update appointments set status = 'cancelled', cancelled_at = now() where source = 'import' and staff_id = $1", [demo.staff.renat]);
      // Mart's was cancelled at the desk: a file without it is fine
      expect((await imp(twoClients(), visitsFile(noon()), { dryRun: true })).visits.stale).toEqual([]);
      // Ivan's is still to come at 11:30 and missing from an empty file; at 12:30 it has started
      const empty = (now: number) => imp(twoClients(), visitsFile(), { dryRun: true, now });
      expect((await empty(at(MON, "11:30"))).visits.stale).toEqual([{ barber: "Slava", start: `${MON} 12:00` }]);
      expect((await empty(at(MON, "12:30"))).visits.stale).toEqual([]);
    });

    it("many: the report names the first 30 and counts the rest", async () => {
      const rows = Array.from({ length: 32 }, (_, i) => visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `2027-02-${String(i % 28 + 1).padStart(2, "0")} ${i < 28 ? "10" : "12"}:00`, service: CUT, price: 35.0 }));
      await imp(twoClients(), visitsFile(...rows));
      const dry = await imp(twoClients(), visitsFile(), { dryRun: true });
      expect(dry.visits.stale).toHaveLength(32);
      expect(dry.stops).toEqual(["32 visits to come from an earlier run are not in this file any more: run undo first, then import again"]);
      const text = formatImport(dry).join("\n");
      expect(text.match(/Renat · 2027-02-/g)).toHaveLength(30);
      expect(text).toContain("      and 2 more");
    });
  });

  it("a dry run reports the same and writes nothing", async () => {
    const before = await counts();
    const dry = await imp(twoClients(), visits(), { dryRun: true });
    expect(dry.dryRun).toBe(true);
    expect(dry.clients).toMatchObject({ imported: 2, fromVisits: 1 });
    expect(dry.visits).toMatchObject({ imported: 3, perBarber: { Renat: 1, Slava: 2 }, first: `${MON} 10:00`, last: `${TUE} 12:00` });
    expect(await counts()).toEqual(before);
    expect(formatImport(dry)[0]).toMatch(/^DRY RUN/);
    const real = await imp(twoClients(), visits());
    expect(formatImport(real)[0]).toBe("IMPORTED.");
    expect({ ...real.visits, already: 0 }).toEqual({ ...dry.visits, already: 0 });
  });

  it("undo removes exactly the import", async () => {
    // the salon's own data from before: a client with a visit, and a client the import will give a visit to
    const [desk] = await query<{ id: string }>("insert into clients (business_id, name, phone_e164, source) values ($1, 'Desk Client', '+37255500077', 'admin') returning id", [demo.business.id]);
    await query("insert into clients (business_id, name, phone_e164, source) values ($1, 'Online Person', $2, 'online')", [demo.business.id, IVAN.e164]);
    await query(
      `insert into appointments (business_id, location_id, staff_id, client_id, starts_at, ends_at, blocked_until, source)
       select $1, s.location_id, s.id, $2, $3::timestamptz, $4::timestamptz, $4::timestamptz, 'admin' from staff s where s.id = $5`,
      [demo.business.id, desk.id, new Date(at(TUE, "15:00")), new Date(at(TUE, "16:00")), demo.staff.valentin],
    );
    const before = await counts();
    const snapshot = async () => ({ clients: await query("select * from clients order by id"), visits: await query("select * from appointments order by id") });
    const was = await snapshot();

    await imp(twoClients(), visits());
    expect(await count("appointments", "source = 'import'")).toBe(3);
    expect(await count("clients", "source = 'import'")).toBe(2);
    // Altegio's two confirmations are there, and are no «message that went out»: nothing is kept because of them
    expect(await count("notifications", "provider = 'altegio' and status = 'sent'")).toBe(2);

    // a dry undo counts and removes nothing
    const dry = await undoAltegio(db, { dryRun: true });
    expect(dry).toEqual({ dryRun: true, business: "rempire", visits: { found: 3, removed: 3, kept: {} }, clients: { found: 2, removed: 2, kept: {} } });
    expect(await count("appointments", "source = 'import'")).toBe(3);
    expect(formatUndo(dry).join("\n")).toMatch(/DRY RUN: nothing was removed\.[\s\S]*would be removed\s+3/);

    const done = await undoAltegio(db);
    expect(done).toMatchObject({ dryRun: false, visits: { found: 3, removed: 3, kept: {} }, clients: { found: 2, removed: 2, kept: {} } });
    expect(await counts()).toEqual(before);
    expect(await count("notifications", "provider = 'altegio'")).toBe(0);
    expect(await snapshot()).toEqual(was);
    // and again: nothing left to take out
    expect(await undoAltegio(db)).toMatchObject({ visits: { found: 0, removed: 0 }, clients: { found: 0, removed: 0 } });
  });

  it("undo keeps what somebody has touched since, and says why", async () => {
    await imp(
      twoClients(),
      visitsFile(
        visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, email: MART_MAIL, start: `${TUE} 12:00`, service: CUT, price: 35.0 }),
        visitRow({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, start: `${TUE} 12:00`, service: CUT, price: 30.0 }),
        visitRow({ staff: "Jevgeni Hair", client: "Guest One", phone: 37255500031.0, start: `${TUE} 12:00`, service: CUT, price: 30.0 }),
        visitRow({ staff: "Milena Orehhova", client: "Guest Two", phone: 37255500032.0, start: `${TUE} 12:00`, service: CUT, price: 30.0 }),
        visitRow({ staff: "Valentin Nachinov", client: "Guest Three", phone: 37255500034.0, email: "guest.three@example.test", start: "2027-01-07 12:00", service: CUT, price: 30.0 }),
        visitRow({ staff: "Valentin Nachinov", client: "Guest Four", phone: 37255500035.0, start: "2027-01-07 14:00", service: CUT, price: 30.0 }),
      ),
    );
    const all = await imported();
    const of = (staffId: string) => all.find((v) => v.staff_id === staffId)!;
    // Mart's reminder went out through the SMS provider; Guest Three's was only printed (the test run), which reached nobody
    await query("update appointments set reminder_min = null where id not in ($1, $2)", [of(demo.staff.renat).id, all.find((v) => ms(v.starts_at) === at("2027-01-07", "12:00"))!.id]);
    await runOutbox(query, at(TUE, "10:01"), LIVE);
    await runOutbox(query, at("2027-01-07", "10:01"), LIVE);
    expect(sentSms).toHaveLength(2);
    expect(await query("select provider, status from notifications where kind = 'reminder' order by send_at")).toEqual([
      { provider: "console", status: "sent" },
      { provider: "console", status: "sent" },
    ]);
    await query("update notifications set provider = 'messaggio', provider_ref = 'made-up' where appointment_id = $1 and kind = 'reminder'", [of(demo.staff.renat).id]);
    // Ivan cancelled; the desk moved Guest One; the desk wrote a history line on Guest Two
    await query("update appointments set status = 'cancelled', cancelled_at = now(), updated_at = now() + interval '1 second' where id = $1", [of(demo.staff.slava).id]);
    await query("update appointments set starts_at = starts_at + interval '3 hours', ends_at = ends_at + interval '3 hours', blocked_until = blocked_until + interval '3 hours', updated_at = now() + interval '1 second' where id = $1", [of(demo.staff.jevgeni).id]);
    await query("insert into audit (actor, entity, entity_id, action, after) values ('admin', 'appointment', $1, 'note', '{}')", [of(demo.staff.milena).id]);
    // Guest Four's card was changed at the desk
    await query("update clients set staff_note = 'Аллергия на лак', updated_at = now() + interval '1 second' where phone_e164 = '+37255500035'");

    const r = await undoAltegio(db);
    expect(r.visits).toEqual({
      found: 6,
      removed: 2,
      kept: {
        "a message about it went out": 1,
        "its status changed (came, did not come, cancelled, confirmed)": 1,
        "moved or edited since the import": 1,
        "has a history here besides the import": 1,
      },
    });
    expect(r.clients).toEqual({
      found: 6,
      removed: 1,
      kept: { "has a visit (one kept above, or one not from the import)": 4, "his card was changed since the import": 1 },
    });
    expect((await imported()).map((v) => v.staff_id).sort()).toEqual([demo.staff.renat, demo.staff.slava, demo.staff.jevgeni, demo.staff.milena].sort());
    // the printed reminder went with its visit; the one that went out stays with its own
    expect(await query("select provider from notifications where kind = 'reminder'")).toEqual([{ provider: "messaggio" }]);
    // Altegio's confirmation is no reason to keep a visit (Guest Three's went with it), and stays with one that is kept
    expect(await query("select appointment_id, recipient from notifications where provider = 'altegio'")).toEqual([{ appointment_id: of(demo.staff.renat).id, recipient: MART_MAIL }]);
    expect((await query<{ phone_e164: string }>("select phone_e164 from clients where source = 'import' order by phone_e164")).map((c) => c.phone_e164)).toEqual([
      MART.e164,
      IVAN.e164,
      "+37255500031",
      "+37255500032",
      "+37255500035",
    ]);
    const text = formatUndo(r).join("\n");
    expect(text).toMatch(/^REMOVED\./);
    expect(text).toMatch(/kept\s+4\n\s+a message about it went out\s+1/);
  });
});

/* ---------- the report ---------- */

describe("the report", () => {
  const PERSONAL = [
    "Mart",
    "Tamm",
    "Иван",
    "Тестов",
    "Guest",
    "Walk",
    "Dup",
    "Nameless",
    "5550",
    "example.test",
    "mart.tamm",
    "kontakt",
    "Аллергия",
    "Позвонить",
  ];
  const clients = () =>
    clientsFile(
      clientRow({ name: MART.name, phone: MART.phone, email: "mart.tamm@example.test", note: "Аллергия на лак", phone2: "bad 5550" }),
      clientRow({ name: IVAN.name, phone: IVAN.phone, email: "not-an-address 5550" }),
      clientRow({ name: "kontakt@example.test", phone: 37255500003.0, birthday: "31.02.1990" }),
      clientRow({ name: "Dup Licate", phone: MART.phone }),
      clientRow({ name: "Guest Odd", phone: 372555000041.0, mailings: "Да" }),
      clientRow({ name: "Guest Short", phone: 5550.0 }),
      clientRow({ name: "Nameless Phone", phone: "" }),
    );
  const visits = () =>
    visitsFile(
      visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `${MON} 10:00`, service: CUT, price: 35.0, comment: "Позвонить за час" }),
      visitRow({ staff: "Renat Gayanov", client: IVAN.name, phone: IVAN.phone, email: "not-an-address 5550", start: `${MON} 10:30`, service: CUT, price: 35.0 }),
      visitRow({ staff: "Slava Krasytel", client: "Guest New", phone: 37255500033.0, email: "guest@example.test", start: `${MON} 12:00`, service: CUT, price: 30.0 }),
      visitRow({ staff: "Slava Krasytel", client: "Guest Clash", phone: 37255500036.0, start: `${MON} 12:00`, service: CUT, price: 30.0 }),
      visitRow({ staff: "Slava Krasytel", client: "Walk In", phone: "", start: `${MON} 15:00`, service: CUT, price: 30.0 }),
      visitRow({ staff: "Slava Krasytel", client: MART.name, phone: MART.phone, start: `${MON} 16:00` }),
      visitRow({ staff: "Slava Krasytel", start: `${MON} 18:00`, comment: "Обед. Mart: +372 5550 0001, mart.tamm@example.test" }),
      visitRow({ staff: "Nobody Known", client: IVAN.name, phone: IVAN.phone, start: `${TUE} 10:00`, service: "Химическая завивка", price: 60.0 }),
      visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `${TUE} 10:00`, service: CUT, price: 35.0, deleted: true }),
      visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: "2026-12-20 10:00", service: CUT, price: 35.0 }),
    );

  it("counts first, and no name, phone or e-mail anywhere without --details", async () => {
    const r = await imp(clients(), visits(), { dryRun: true });
    const text = formatImport(r).join("\n");
    for (const word of PERSONAL) expect(text, word).not.toContain(word);
    expect(text).not.toMatch(/\d{5,}/);
    expect(text).not.toContain("@");

    // every count the report promises
    const line = (label: string) => new RegExp(`${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+(\\d+)`).exec(text)?.[1];
    expect(text.split("\n").slice(0, 2)).toEqual(["DRY RUN: everything was done and rolled back. Nothing was written.", "Business «rempire», Europe/Tallinn; visits from 2027-01-04 00:00."]);
    expect(line("rows read")).toBe("7");
    expect(line("  imported")).toBe("4");
    expect(line("already in the database (left as they are)")).toBe("0");
    expect(line("  skipped")).toBe("3");
    expect(line("phone not valid")).toBe("1");
    expect(line("no phone")).toBe("1");
    expect(line("the same phone again in the file")).toBe("1");
    expect(line("odd numbers (372 and not 7–8 digits), imported")).toBe("1");
    expect(line("without an e-mail")).toBe("2");
    expect(line("e-mail not valid, left empty")).toBe("1");
    expect(line("no name: the phone stands in")).toBe("1");
    expect(line("second phone not valid, left empty")).toBe("1");
    expect(line("birthday not valid, left empty")).toBe("1");
    expect(line("«Да» to mailings in Altegio")).toBe("1");
    expect(line("made from a visit's row (not in the clients file)")).toBe("1");
    expect(line("  read")).toBe("10");
    expect(line("deleted in Altegio (left out)")).toBe("1");
    expect(line("before 2027-01-04 (left out)")).toBe("1");
    expect(line("    Renat")).toBe("2");
    expect(line("    Slava")).toBe("1");
    expect(line("blocked time, enter by hand")).toBe("1");
    expect(line("  enter by hand")).toBe("2");
    expect(line("shortened to fit before the next visit")).toBe("1");
    expect(line("clashes, not imported")).toBe("1");
    expect(line("service not in his list (shortest time used)")).toBe("0");
    expect(line("Altegio's e-mail confirmation recorded")).toBe("1");
    expect(line("no e-mail in the row: SMS reminder only")).toBe("1");
    expect(text).toMatch(/e-mail in the row not valid: SMS reminder only\s+1 \(file row 4\)/);
    expect(text).not.toContain("from an earlier run");
    expect(line("unknown barbers")).toBe("1");
    expect(line("unknown services")).toBe("1");
    expect(text).toContain("first imported start: 2027-01-04 10:00");
    expect(text).toContain("last imported start:  2027-01-04 12:00");
    expect(text).toContain("language of the imported: ru 1, et 0, en 3");
    // the lists name the barber and the start, and the file's row for a client
    expect(text).toContain("Slava Krasytel · 2027-01-04 18:00 · has a comment (shown with --details)");
    expect(text).toContain("Slava Krasytel · 2027-01-04 15:00 · the client has no phone");
    expect(text).toContain("Slava Krasytel · 2027-01-04 16:00 · no service in the export");
    expect(text).toContain("Slava Krasytel · 2027-01-04 12:00 · is at the time of another imported visit of his");
    expect(text).toContain("(file row 5)");
    expect(text).toMatch(/unknown barbers\s+1 «Nobody Known» \(1\)/);
    expect(text).toMatch(/unknown services\s+1 «Химическая завивка» \(1\)/);
  });

  it("--details names the people", async () => {
    const r = await imp(clients(), visits(), { dryRun: true, details: true });
    const text = formatImport(r, { details: true }).join("\n");
    expect(text).toContain("row 5: Dup Licate, 37255500001");
    expect(text).toContain("row 6: Guest Odd, 372555000041");
    expect(text).toContain("row 4: kontakt@example.test, +37255500003");
    expect(text).toContain("Slava Krasytel · 2027-01-04 15:00 · the client has no phone · Walk In");
    expect(text).toContain("«Обед. Mart: +372 5550 0001, mart.tamm@example.test»");
  });
});

/* ---------- the command line ---------- */

describe("the command line", () => {
  let dir: string;
  const write = (name: string, body: unknown) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, JSON.stringify(body));
    return file;
  };
  const wrap = (rows: Cell[][]) => ({ format: "altegio-xls-rows", version: 1, rows });
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "altegio-import-test-"));
  });
  const visits = () =>
    visitsFile(
      visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `${MON} 10:00`, service: CUT, price: 35.0 }),
      visitRow({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, start: `${MON} 12:00`, service: CUT, price: 30.0 }),
    );
  const files = () => ["--clients", write("clients.json", wrap(twoClients())), "--visits", write("visits.json", wrap(visits()))];
  const go = async (argv: string[], deps: Record<string, unknown> = { db }) => {
    const out: string[] = [];
    const r = await run(argv, (l: string) => out.push(l), deps);
    return { ...r, text: out.join("\n") };
  };

  it("refuses: no --from, an unknown business, a file that is not ours, a file inside the repository", async () => {
    await expect(go(["import", ...files()])).rejects.toThrow(/--from YYYY-MM-DD/);
    await expect(go(["import", ...files(), "--from", "tomorrow"])).rejects.toThrow(/--from is a day/);
    await expect(go(["import", "--from", FROM, "--clients", write("c.json", wrap(twoClients()))])).rejects.toThrow(/Both files are needed/);
    await expect(go(["import", ...files(), "--from", FROM, "--business", "nope"])).rejects.toThrow(/No business «nope»/);
    await expect(go(["import", "--clients", write("c.json", { rows: twoClients() }), "--visits", write("v.json", wrap(visits())), "--from", FROM])).rejects.toThrow(/c\.json is not \{"format": "altegio-xls-rows", "version": 1/);
    await expect(go(["import", "--clients", write("c.json", wrap(twoClients())), "--visits", write("v.json", { format: "altegio-xls-rows", version: 2, rows: [] }), "--from", FROM])).rejects.toThrow(/v\.json is not/);
    fs.writeFileSync(path.join(dir, "broken.json"), "{");
    await expect(go(["import", "--clients", path.join(dir, "broken.json"), "--visits", path.join(dir, "none.json"), "--from", FROM])).rejects.toThrow(/Cannot read broken\.json: it is not JSON/);
    // inside the repository: refused before the file is even opened
    const inside = path.join(process.cwd(), "tests", "clients.json");
    await expect(go(["import", "--clients", inside, "--visits", inside, "--from", FROM])).rejects.toThrow(/clients\.json is inside this repository/);
    await expect(go(["import", ...files(), "--from", FROM], { db, repo: dir })).rejects.toThrow(/inside this repository/);
    await expect(go(["import", ...files(), "--from", FROM, "--local-demo"])).rejects.toThrow(/--local-demo is a rehearsal/);
    await expect(go(["undo", "--local-demo", "--dry-run"])).rejects.toThrow(/--local-demo is a rehearsal/);
    await expect(go(["undo", "--from", FROM])).rejects.toThrow(/undo takes no --from/);
    await expect(go(["import", ...files(), "--from", FROM, "--force"])).rejects.toThrow(/Unknown option --force/);
    await expect(go(["import", "--from"])).rejects.toThrow(/--from needs a value/);
    await expect(go(["wipe"])).rejects.toThrow(/Usage:/);
    await expect(go(["import", ...files(), "--from", FROM], { env: {} })).rejects.toThrow(/DATABASE_URL is not set/);
    for (const err of [await go(["import", ...files(), "--from", FROM, "--business", "nope"]).catch((e) => e)]) expect(err).toBeInstanceOf(Refused);
    expect(await count("clients", "source = 'import'")).toBe(0);
  });

  it("import --dry-run, import, undo --dry-run, undo", async () => {
    const before = await counts();
    const dry = await go(["import", ...files(), "--from", FROM, "--dry-run"]);
    expect(dry.code).toBe(0);
    expect(dry.text).toMatch(/^DRY RUN/);
    expect(dry.text).not.toContain("Mart");
    expect(dry.text).not.toContain("5550");
    expect(await counts()).toEqual(before);

    const real = await go(["import", ...files(), `--from=${FROM}`, "--default-locale", "et"]);
    expect(real.code).toBe(0);
    expect(real.text).toMatch(/^IMPORTED\./);
    expect(await count("appointments", "source = 'import'")).toBe(2);
    expect(await count("clients", "source = 'import' and locale = 'et'")).toBe(1);

    const detailed = await go(["import", "--clients", write("c2.json", wrap(clientsFile(clientRow({ name: "Dup Licate", phone: MART.phone }), clientRow({ name: "Dup Again", phone: MART.phone })))), "--visits", write("v2.json", wrap(visitsFile())), "--from", FROM, "--dry-run", "--details"]);
    expect(detailed.text).toContain("row 3: Dup Again, 37255500001");
    // that file has neither of the two visits the real run brought in: the dry run says so, and a real run refuses
    expect(detailed.code).toBe(1);
    expect(detailed.text).toContain("2 visits to come from an earlier run are not in this file any more: run undo first");
    await expect(go(["import", ...files().slice(0, 2), "--visits", write("v3.json", wrap(visitsFile())), "--from", FROM])).rejects.toThrow(/run undo first/);
    expect(await count("appointments", "source = 'import'")).toBe(2);

    const undoDry = await go(["undo", "--dry-run"]);
    expect(undoDry.text).toMatch(/would be removed\s+2/);
    expect(await count("appointments", "source = 'import'")).toBe(2);
    const undo = await go(["undo"]);
    expect(undo.code).toBe(0);
    expect(undo.text).toMatch(/^REMOVED\./);
    expect(await counts()).toEqual(before);
  });

  it("a dry run with names it does not know ends with code 1", async () => {
    const file = write("v.json", wrap(visitsFile(visitRow({ staff: "Nobody Known", client: MART.name, phone: MART.phone, start: `${MON} 10:00`, service: CUT, price: 35.0 }))));
    const r = await go(["import", "--clients", write("c.json", wrap(twoClients())), "--visits", file, "--from", FROM, "--dry-run"]);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/A REAL RUN WOULD STOP/);
  });

  it("--local-demo --dry-run needs no database: the demo salon in memory", async () => {
    const before = await counts();
    const r = await go(["import", ...files(), "--from", FROM, "--dry-run", "--local-demo"], { env: {} });
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/^DRY RUN/);
    expect(r.report.visits).toMatchObject({ imported: 2, perBarber: { Renat: 1, Slava: 1 } });
    expect(r.report.clients).toMatchObject({ imported: 2 });
    // the tests' own database was not the one it ran on
    expect(await counts()).toEqual(before);
  }, 120_000);
});
