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
import { knownPhone } from "@/lib/booking-code";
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
  EXPORT_MAX,
  KEEP_YEARS,
  PLACEHOLDER_FROM,
  Refused,
  SENT_BY,
  Unsure,
  VISIT_COLUMNS,
  birthdayOf,
  countryCode,
  formatImport,
  formatUndo,
  importAltegio,
  lengthsOf,
  lastVisitOf,
  matchService,
  matchStaff,
  oddNumber,
  outsideRepo,
  phoneOf,
  readClients,
  readLengthsFile,
  readPhone,
  readRowsFile,
  readVisits,
  reminderMin,
  rowsOf,
  run,
  selfBooked,
  undoAltegio,
  visitKey,
  yearsBefore,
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

type ClientCells = { name?: Cell; phone?: Cell; email?: Cell; birthday?: Cell; lastVisit?: Cell; note?: Cell; phone2?: Cell; mailings?: Cell };
function clientRow(o: ClientCells): Cell[] {
  const r: Cell[] = Array(17).fill("");
  r[0] = o.name ?? "";
  r[1] = o.phone ?? "";
  r[2] = o.email ?? "";
  r[3] = "Постоянный";
  r[4] = o.birthday ?? "";
  r[5] = 120.0;
  r[6] = 120.0;
  // «Последний визит»: empty for most clients in the real export
  r[10] = o.lastVisit ?? "";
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
    expect(readVisits(ok)).toEqual({ visits: [], unread: [], ignored: [], earliest: null, cut: false });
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
    await expect(undoAltegio(db, { business: "nope", yes: true })).rejects.toThrow(/No business «nope»/);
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

  it("an odd number is no phone (Dim, 26.12): left out and counted, whatever passes the database's own check", async () => {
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
    expect(r.clients.imported).toBe(1);
    expect(r.clients.odd.map((x: { row: number }) => x.row)).toEqual([2, 3, 4]);
    expect(r.clients.oddKept).toEqual([]);
    // 16 digits is no phone: more likely two in one cell
    expect(r.clients.twoPhones.map((x: { row: number }) => x.row)).toEqual([6]);
    expect(r.clients.badPhone.map((x: { row: number }) => x.row)).toEqual([7]);
    const phones = await query<{ phone_e164: string }>("select phone_e164 from clients where source = 'import' order by phone_e164");
    expect(phones.map((p) => p.phone_e164)).toEqual(["+37255500009"]);
    const text = formatImport(r).join("\n");
    expect(text).toMatch(/odd numbers \(372 and not 7–8 digits\): left out\s+3 \(file rows 2, 3, 4\)/);
    expect(text).not.toContain("odd numbers, kept");
  });

  it("an odd number with a visit to come keeps its card: the desk has to see who is coming", async () => {
    const r = await imp(
      clientsFile(
        // row 2: the visit to come has his odd number; row 3: it has his second phone; row 4: his only one was deleted
        clientRow({ name: "Odd Coming", phone: 372555000011.0 }),
        clientRow({ name: "Odd Second Phone", phone: 372555000012.0, phone2: 37255500092.0 }),
        clientRow({ name: "Odd Deleted", phone: 372555000013.0 }),
      ),
      visitsFile(
        visitRow({ staff: "Renat Gayanov", client: "Odd Coming", phone: 372555000011.0, start: `${MON} 10:00`, service: CUT, price: 35.0 }),
        visitRow({ staff: "Slava Krasytel", client: "Odd Second Phone", phone: 37255500092.0, start: `${MON} 10:00`, service: CUT, price: 35.0 }),
        visitRow({ staff: "Jevgeni Hair", client: "Odd Deleted", phone: 372555000013.0, start: `${MON} 10:00`, service: CUT, price: 35.0, deleted: true }),
      ),
    );
    expect(r.clients.odd.map((x: { row: number }) => x.row)).toEqual([4]);
    expect(r.clients.oddKept.map((x: { row: number }) => x.row)).toEqual([2, 3]);
    expect(r.clients.imported).toBe(2);
    expect(r.visits.imported).toBe(2);
    expect(formatImport(r).join("\n")).toMatch(/odd numbers, kept: a visit to come has his phone\s+2 \(file rows 2, 3\)/);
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

/* ---------- the privacy page's 3 years ---------- */

describe("a client whose last visit is over 3 years ago is not imported", () => {
  // the run's own day: 21.12.2026 on the salon's clock, so 3 years back is 21.12.2023
  const NOW = at("2026-12-21", "12:00");
  const cut = (o: Omit<VisitCells, "service">) => visitRow({ service: CUT, price: 30.0, ...o });
  const phones = async () => (await query<{ phone_e164: string }>("select phone_e164 from clients where source = 'import' order by phone_e164")).map((c) => c.phone_e164);

  it("reads the last visit as Altegio writes it, and the day 3 years back", () => {
    expect(KEEP_YEARS).toBe(3);
    expect(lastVisitOf("20.12.2023")).toEqual({ day: "2023-12-20", bad: false });
    expect(lastVisitOf("1.2.2020 14:30")).toEqual({ day: "2020-02-01", bad: false });
    expect(lastVisitOf("2023-12-20 14:30:00")).toEqual({ day: "2023-12-20", bad: false });
    expect(lastVisitOf(45000)).toEqual({ day: "2023-03-15", bad: false });
    expect(lastVisitOf("")).toEqual({ day: null, bad: false });
    for (const bad of ["вчера", "31.02.2023", "29.02.2023", "20.12.23", "20/12/2023", 0]) expect(lastVisitOf(bad), String(bad)).toEqual({ day: null, bad: true });
    expect(yearsBefore("2026-12-21", 3)).toBe("2023-12-21");
    // no 29 February that year: the 28th
    expect(yearsBefore("2028-02-29", 3)).toBe("2025-02-28");
  });

  it("left out and counted with its rows; exactly 3 years, a recent visit and an empty cell come in", async () => {
    const r = await imp(
      clientsFile(
        // row 2: one day over 3 years
        clientRow({ name: "Old Client", phone: 37255500061.0, lastVisit: "20.12.2023" }),
        // row 3: exactly 3 years: kept
        clientRow({ name: "Three Years", phone: 37255500062.0, lastVisit: "21.12.2023 18:00" }),
        // row 4: last month
        clientRow({ name: "Recent Client", phone: 37255500063.0, lastVisit: "15.11.2026" }),
        // row 5: never written, as for most clients in the real export
        clientRow({ name: "No Date", phone: 37255500064.0 }),
        // row 6: something that is no date: imported, and counted on its own line
        clientRow({ name: "Odd Date", phone: 37255500065.0, lastVisit: "давно" }),
        // row 7: long ago, a date cell as the helper writes it
        clientRow({ name: "Very Old", phone: 37255500066.0, lastVisit: "2019-06-01 12:00:00" }),
      ),
      null,
      { now: NOW },
    );
    const c = r.clients;
    expect(c.read).toBe(6);
    expect(c.imported).toBe(4);
    expect(c.old.map((x: { row: number }) => x.row)).toEqual([2, 7]);
    expect(c.oldKept).toEqual([]);
    expect(c.badLastVisit.map((x: { row: number }) => x.row)).toEqual([6]);
    expect(c.keepFrom).toBe("2023-12-21");
    expect(await phones()).toEqual(["+37255500062", "+37255500063", "+37255500064", "+37255500065"]);
    const text = formatImport(r).join("\n");
    expect(text).toMatch(/last visit over 3 years ago \(privacy: left out\)\s+2 · before 2023-12-21 \(file rows 2, 7\)/);
    expect(text).toMatch(/last visit is no date: imported\s+1 \(file row 6\)/);
    // names and phones only with --details
    expect(text).not.toContain("Old Client");
    expect(formatImport(r, { details: true }).join("\n")).toContain("row 2: Old Client, 37255500061");
  });

  it("the salon's day, not UTC's: half past midnight in Tallinn is already the 21st", async () => {
    const r = await imp(clientsFile(clientRow({ name: "Old Client", phone: 37255500061.0, lastVisit: "20.12.2023" })), null, { now: at("2026-12-21", "00:30") });
    expect(r.clients.old.map((x: { row: number }) => x.row)).toEqual([2]);
    expect(r.clients.imported).toBe(0);
  });

  it("an old client with a visit to come, by his phone or his second phone, is imported; a deleted visit does not count", async () => {
    const r = await imp(
      clientsFile(
        // row 2: his own phone books on day one
        clientRow({ name: "Old But Coming", phone: 37255500071.0, lastVisit: "01.06.2019" }),
        // row 3: the visit is under his second phone
        clientRow({ name: "Old Second Phone", phone: 37255500072.0, phone2: 37255500082.0, lastVisit: "01.06.2019" }),
        // row 4: his only visit to come was deleted in Altegio
        clientRow({ name: "Old Deleted", phone: 37255500073.0, lastVisit: "01.06.2019" }),
        // row 5: his visit is before --from: not one to come
        clientRow({ name: "Old Before From", phone: 37255500074.0, lastVisit: "01.06.2019" }),
        // row 6: a visit to come that the import lists to enter by hand (no service) still keeps him
        clientRow({ name: "Old By Hand", phone: 37255500075.0, lastVisit: "01.06.2019" }),
      ),
      visitsFile(
        cut({ staff: "Renat Gayanov", client: "Old But Coming", phone: 37255500071.0, start: `${MON} 10:00` }),
        cut({ staff: "Slava Krasytel", client: "Old Second Phone", phone: 37255500082.0, start: `${MON} 10:00` }),
        cut({ staff: "Jevgeni Hair", client: "Old Deleted", phone: 37255500073.0, start: `${MON} 10:00`, deleted: true }),
        cut({ staff: "Jevgeni Hair", client: "Old Before From", phone: 37255500074.0, start: "2026-12-30 10:00" }),
        visitRow({ staff: "Milena Orehhova", client: "Old By Hand", phone: 37255500075.0, start: `${TUE} 10:00` }),
      ),
      { now: NOW },
    );
    const c = r.clients;
    expect(c.old.map((x: { row: number }) => x.row)).toEqual([4, 5]);
    expect(c.oldKept.map((x: { row: number }) => x.row)).toEqual([2, 3, 6]);
    expect(c.imported).toBe(3);
    expect(await phones()).toEqual(["+37255500071", "+37255500072", "+37255500075"]);
    // both visits went to the cards that were kept: none was made from a visit's row
    expect(r.visits.imported).toBe(2);
    expect(c.fromVisits).toBe(0);
    expect(r.visits.byHand.map((x: { why: string }) => x.why)).toEqual(["no service in the export"]);
    expect(formatImport(r).join("\n")).toMatch(/over 3 years, kept: a visit to come has his phone\s+3 \(file rows 2, 3, 6\)/);
  });

  it("a row left out does not take its phone: a later row with it comes in", async () => {
    const r = await imp(
      clientsFile(
        clientRow({ name: "Old Row", phone: 37255500061.0, lastVisit: "20.12.2020", note: "old note" }),
        clientRow({ name: "Newer Row", phone: 37255500061.0, lastVisit: "20.12.2026" }),
      ),
      null,
      { now: NOW },
    );
    expect(r.clients.old.map((x: { row: number }) => x.row)).toEqual([2]);
    expect(r.clients.twice).toEqual([]);
    expect(await query("select name, staff_note from clients where source = 'import'")).toEqual([{ name: "Newer Row", staff_note: "" }]);
  });

  it("an address shared with clients left out is still a placeholder", async () => {
    const r = await imp(
      clientsFile(
        clientRow({ name: "Old One", phone: 37255500051.0, email: "desk@example.test", lastVisit: "01.01.2020" }),
        clientRow({ name: "Old Two", phone: 37255500052.0, email: "desk@example.test", lastVisit: "01.01.2020" }),
        clientRow({ name: "Card Three", phone: 37255500053.0, email: "desk@example.test" }),
      ),
      visitsFile(
        cut({ staff: "Renat Gayanov", client: "Card Three", phone: 37255500053.0, email: "desk@example.test", start: `${TUE} 10:00` }),
        cut({ staff: "Slava Krasytel", client: "Walk Four", phone: 37255500054.0, email: "desk@example.test", start: `${TUE} 10:00` }),
        cut({ staff: "Jevgeni Hair", client: "Walk Five", phone: 37255500055.0, email: "desk@example.test", start: `${TUE} 10:00` }),
      ),
      { now: NOW },
    );
    expect(r.clients.old).toHaveLength(2);
    // five clients have it in the two files: nobody's own, no confirmation recorded
    expect(r.visits.mail.recorded).toBe(0);
    expect(r.visits.mail.shared.map((x: { row: number }) => x.row)).toEqual([3, 4, 5]);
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
    expect(r.visits.perBarber).toEqual({ "Renat Gayanov": 1, "Slava Krasytel": 1 });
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
    // the whole name here, the surname spelt another way in the export: the first name still finds him
    expect(matchStaff([{ id: "1", display_name: "Renat Gayanov", active: true }], "Renat Gajanov")?.id).toBe("1");

    // in the database the barbers have name and surname (049); two of them put back under the first name alone, as a salon may write them
    expect(await query("select display_name from staff where id = $1", [demo.staff.slava])).toEqual([{ display_name: "Slava Krasytel" }]);
    await query("update staff set display_name = 'Jevgeni' where id = $1", [demo.staff.jevgeni]);
    await query("update staff set display_name = 'Milena' where id = $1", [demo.staff.milena]);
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

  it("--lengths: a visit is as long as in Altegio; the ones without a length, and the lengths without a visit, are listed", async () => {
    await query("update services set buffer_after_min = 10 where id = $1", [demo.services.clip]);
    const lengths = [
      // a cut that takes the whole afternoon; the barber by his first name, as Altegio's page may have him
      { barber: "Renat", date: TUE, time: "11:15", minutes: 240 },
      { barber: "Slava Krasytel", date: MON, time: "11:00", minutes: 45 },
      { barber: "Slava Krasytel", date: MON, time: "18:00", minutes: 30 },
      // before --from: no matter
      { barber: "Slava Krasytel", date: "2027-01-02", time: "12:00", minutes: 30 },
    ];
    const visits = visitsFile(
      visitRow({ staff: "Renat Gayanov", client: IVAN.name, phone: IVAN.phone, start: `${TUE} 11:15`, service: CUT, price: 30.0 }),
      visitRow({ staff: "Slava Krasytel", client: MART.name, phone: MART.phone, start: `${MON} 11:00`, service: CUT, price: 30.0 }),
      visitRow({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, start: `${MON} 15:00`, service: CUT, price: 30.0 }),
    );
    const r = await importAltegio(db, { clients: twoClients(), visits, lengths }, { from: FROM });
    expect(r.visits.lengths).toMatchObject({ used: 2, longer: 1, shorter: 1, none: [{ barber: "Slava Krasytel", start: `${MON} 15:00` }], unused: [{ barber: "Slava Krasytel", start: `${MON} 18:00` }] });
    const rows = await imported();
    expect(rows.map((v) => [ms(v.starts_at), ms(v.ends_at), ms(v.blocked_until)])).toEqual([
      [at(MON, "11:00"), at(MON, "11:45"), at(MON, "11:55")],
      [at(MON, "15:00"), at(MON, "16:00"), at(MON, "16:10")],
      [at(TUE, "11:15"), at(TUE, "15:15"), at(TUE, "15:25")],
    ]);
    // the service keeps the barber's own time, so taking it out or moving the visit later goes by the same rule as here
    expect(await linesOf(rows[2].id)).toMatchObject([{ duration_min: 45 }]);
    const said = formatImport(r).join("\n");
    expect(said).toContain("1 longer than the services' time, 1 shorter");
    expect(said).not.toContain("NO LENGTHS FILE");
    expect(said).not.toContain(IVAN.name);
    // without the file the report says what it means
    expect(formatImport(await imp(twoClients(), visits, { dryRun: true })).join("\n")).toContain("NO LENGTHS FILE");
  });

  it("--lengths: a file that is not one is refused whole", () => {
    const file = (visits: unknown[]) => ({ format: "altegio-visit-lengths", version: 1, visits });
    const good = { barber: "Renat Gayanov", date: TUE, time: "11:15", minutes: 45 };
    expect(lengthsOf(file([good, good]))).toHaveLength(2);
    for (const bad of [{}, null, { format: "altegio-xls-rows", version: 1, rows: [] }, file([{ ...good, minutes: 0 }]), file([{ ...good, minutes: "45" }]), file([{ ...good, minutes: 721 }]), file([{ ...good, time: "24:00" }]), file([{ ...good, date: "05.01.2027" }]), file([{ ...good, barber: " " }]), file([good, { ...good, minutes: 60 }])])
      expect(() => lengthsOf(bad)).toThrow(Refused);
    // real visits stay out of this public repository, whoever is not named in them
    expect(() => readLengthsFile(path.join(process.cwd(), "lengths.json"))).toThrow(/inside this repository/);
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
    expect(r.visits.mail).toEqual({ recorded: 1, given: 0, undated: 0, none: 1, bad: [], other: [], shared: [] });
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

  it("with an address: the e-mail reminder 12 hours before and the SMS at the salon's lead; without one: the SMS only", async () => {
    await imp(twoClients(), file());
    const { mart, ivan } = await both();
    // an imported visit's lead is the salon's own, the one a client who picks no other gets
    expect(readSettings(demo.business.settings).reminder_min).toBe(120);
    expect(await query("select distinct reminder_min from appointments where source = 'import'")).toEqual([{ reminder_min: 120 }]);
    // the day before: planned for midnight, 12 hours before the visit, nothing due
    await runOutbox(query, at(MON, "12:00"), LIVE);
    expect(sentSms).toHaveLength(0);
    expect(sentToConsole).toHaveLength(0);
    expect(await query("select appointment_id, recipient, locale, status, send_at from notifications where kind = 'reminder_email'")).toEqual([
      { appointment_id: mart.id, recipient: MART_MAIL, locale: "en", status: "queued", send_at: new Date(at(TUE, "00:00")) },
    ]);
    // 12 hours before 12:00: the letter, to the address Altegio wrote to, in the client's language
    await runOutbox(query, at(TUE, "00:01"), LIVE);
    expect(sentToConsole.map((l) => l.to)).toEqual([MART_MAIL]);
    expect(sentSms).toHaveLength(0);
    // 2 hours before: the SMS, as for a visit booked here
    await runOutbox(query, at(TUE, "10:01"), LIVE);
    expect(sentToConsole).toHaveLength(1);
    expect(sentToConsole[0].subject).toContain("05.01");
    expect(sentToConsole[0].html).toContain("https://broneeri.rempire.ee/en/visit/");
    // by name (round 19): the card and its address came together, from Altegio's card, in the run that brought the visit
    expect(sentToConsole[0].html).toContain(">Hello, Mart Tamm!</p>");
    expect(sentSms.map((m) => m.to)).toEqual([MART.e164]);
    expect(sentSms[0].text).toMatch(/reminder of your visit on 05\.01 at 12:00 with Renat Gayanov/);
    // then Ivan's SMS, two hours before 14:00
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
    expect(await listMessageLog(query, demo.business, { ...everything, kinds: ["confirmation"] })).toMatchObject({ total: 0, rows: [] });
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
    // Ivan's card came from the clients file with no address: it took his visit's
    expect(r.visits.mail).toEqual({ recorded: 3, given: 1, undated: 2, none: 0, bad: [{ row: 6 }], other: [], shared: [] });
    expect(await query("select email from clients where phone_e164 = $1", [IVAN.e164])).toEqual([{ email: "ivan.testov@example.test" }]);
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

  it("brought in after the letter's time: no late letter, whenever Altegio booked it, as for a booking made here; the SMS goes", async () => {
    // the letter's time was midnight, 12 hours before the visits: whoever booked before it had Altegio's own
    const now = at(TUE, "10:40");
    await imp(
      twoClients(),
      visitsFile(
        visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, email: MART_MAIL, start: `${TUE} 12:00`, created: `${TUE} 10:30:00`, service: CUT, price: 35.0 }),
        visitRow({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, email: "ivan.testov@example.test", start: `${TUE} 12:00`, created: `${TUE} 09:30:00`, service: CUT, price: 30.0 }),
      ),
      { now },
    );
    await runOutbox(query, at(TUE, "10:45"), LIVE);
    expect(await query("select recipient from notifications where kind = 'reminder_email'")).toEqual([]);
    expect(sentToConsole).toHaveLength(0);
    // the SMS has no such rule: both are planned, as for any visit more than a quarter of an hour away
    expect(await count("notifications", "kind = 'reminder' and channel = 'sms'")).toBe(2);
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
    expect(rows[0].fields.find((f) => f.key === "staff_id")?.after).toEqual({ t: "text", v: "Renat Gayanov" });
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
    expect(first.visits.mail).toEqual({ recorded: 2, given: 0, undated: 0, none: 1, bad: [], other: [], shared: [] });
    const after = await counts();
    expect(after.notifications).toBe(2);
    const rows = await query("select * from appointments order by id");
    const notes = await query("select * from notifications order by id");
    const second = await imp(twoClients(), visits());
    expect(second.clients).toMatchObject({ imported: 0, already: 2, fromVisits: 0 });
    expect(second.visits).toMatchObject({ read: 4, imported: 0, already: 4, clashes: [], twice: [], stale: [] });
    // Altegio's confirmation is written with its visit, once
    expect(second.visits.mail).toEqual({ recorded: 0, given: 0, undated: 0, none: 0, bad: [], other: [], shared: [] });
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
      expect(dry.visits).toMatchObject({ imported: 1, already: 1, stale: [{ barber: "Renat Gayanov", start: `${MON} 10:00` }] });
      expect(dry.stops).toEqual([STOP]);
      const text = formatImport(dry).join("\n");
      expect(text).toMatch(/from an earlier run, not in this file any more\s+1\n\s+Renat Gayanov · 2027-01-04 10:00\n/);
      expect(text).toMatch(/A REAL RUN WOULD STOP and write nothing:\n\s+1 visit to come from an earlier run is not in this file any more: run undo first/);
      expect(await counts()).toEqual(after);

      const err = await imp(twoClients(), fresher()).catch((e) => e);
      expect(err).toBeInstanceOf(Refused);
      expect(err.message).toContain("The import stopped and nothing was written:");
      expect(err.message).toContain(STOP);
      expect(await counts()).toEqual(after);
      expect((await imported()).map((v) => ms(v.starts_at))).toEqual([at(MON, "10:00"), at(MON, "12:00")]);

      // undo, and the fresher file goes in whole
      expect(await undoAltegio(db, { yes: true })).toMatchObject({ visits: { found: 2, removed: 2 } });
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
      expect((await empty(at(MON, "11:30"))).visits.stale).toEqual([{ barber: "Slava Krasytel", start: `${MON} 12:00` }]);
      expect((await empty(at(MON, "12:30"))).visits.stale).toEqual([]);
    });

    it("many: the report names the first 30 and counts the rest", async () => {
      const rows = Array.from({ length: 32 }, (_, i) => visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `2027-02-${String(i % 28 + 1).padStart(2, "0")} ${i < 28 ? "10" : "12"}:00`, service: CUT, price: 35.0 }));
      await imp(twoClients(), visitsFile(...rows));
      const dry = await imp(twoClients(), visitsFile(), { dryRun: true });
      expect(dry.visits.stale).toHaveLength(32);
      expect(dry.stops).toEqual(["32 visits to come from an earlier run are not in this file any more: run undo first, then import again"]);
      const text = formatImport(dry).join("\n");
      expect(text.match(/Renat Gayanov · 2027-02-/g)).toHaveLength(30);
      expect(text).toContain("      and 2 more");
    });
  });

  it("a dry run reports the same and writes nothing", async () => {
    const before = await counts();
    const dry = await imp(twoClients(), visits(), { dryRun: true });
    expect(dry.dryRun).toBe(true);
    expect(dry.clients).toMatchObject({ imported: 2, fromVisits: 1 });
    expect(dry.visits).toMatchObject({ imported: 3, perBarber: { "Renat Gayanov": 1, "Slava Krasytel": 2 }, first: `${MON} 10:00`, last: `${TUE} 12:00` });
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
    expect(dry).toEqual({ dryRun: true, business: "rempire", started: 0, visits: { found: 3, removed: 3, kept: {} }, clients: { found: 2, removed: 2, kept: {} } });
    expect(await count("appointments", "source = 'import'")).toBe(3);
    expect(formatUndo(dry).join("\n")).toMatch(/DRY RUN: nothing was removed\.[\s\S]*would be removed\s+3/);

    const done = await undoAltegio(db, { yes: true });
    expect(done).toMatchObject({ dryRun: false, visits: { found: 3, removed: 3, kept: {} }, clients: { found: 2, removed: 2, kept: {} } });
    expect(await counts()).toEqual(before);
    expect(await count("notifications", "provider = 'altegio'")).toBe(0);
    expect(await snapshot()).toEqual(was);
    // and again: nothing left to take out
    expect(await undoAltegio(db, { yes: true })).toMatchObject({ visits: { found: 0, removed: 0 }, clients: { found: 0, removed: 0 } });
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

    const r = await undoAltegio(db, { yes: true });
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

/* ---------- phones: nothing is guessed in silence ---------- */

describe("phones with no country code, and two numbers in one cell", () => {
  const one = (phone: string, assumed = false) => ({ phone, assumed, why: null });
  const none = (why: string) => ({ phone: null, assumed: false, why });

  it("7 or 8 digits with no country code are Estonian; a «+» or «00» is taken as written", () => {
    expect(readPhone("5550 0001")).toEqual(one("+37255500001", true));
    expect(readPhone("6 123 456")).toEqual(one("+3726123456", true));
    expect(readPhone(5550001)).toEqual(one("+3725550001", true));
    expect(readPhone("555-0001")).toEqual(one("+3725550001", true));
    // written with its code: as it is
    expect(readPhone("+372 5550 0001")).toEqual(one("+37255500001"));
    expect(readPhone("(+372) 5550 0001")).toEqual(one("+37255500001"));
    expect(readPhone("0037255500001")).toEqual(one("+37255500001"));
    expect(readPhone(37255500001.0)).toEqual(one("+37255500001"));
    expect(readPhone("37255500001,0")).toEqual(one("+37255500001"));
    expect(readPhone("+6123456")).toEqual(one("+6123456"));
    // a leading 0 is another country's own prefix: not ours to complete
    expect(readPhone("05550001")).toEqual(none("invalid"));
    expect(readPhone("0551234567")).toEqual(none("invalid"));
    expect(readPhone(123456)).toEqual(none("invalid"));
    expect(readPhone("")).toEqual(none("empty"));
    expect(readPhone(null)).toEqual(none("empty"));
    // phoneOf is the number alone
    expect(phoneOf("5550 0001")).toBe("+37255500001");
    expect(phoneOf("5550001, 5550002")).toBeNull();
  });

  it("a cell that looks like two numbers is refused, however they are joined", () => {
    const two = ["5550001, 5550002", "5550 0001 / 5550 0002", "55500001;55500002", "5550001 | 5550002", "5550001\n5550002", "+372 5550 0001 +372 5550 0002", "5550001 5550002", "55500001 55500002", 1234567890123456, "3725550000137255500002"];
    for (const cell of two) expect(readPhone(cell), String(cell)).toEqual(none("two"));
    // one number with its usual marks is one number
    for (const cell of ["+372 5550-0001", "372 (5550) 0001", "+372.5550.0001"]) expect(readPhone(cell), cell).toEqual(one("+37255500001"));
  });

  it("a number's country code: 1 and 7, the two-digit ones, three digits for the rest", () => {
    const phones = ["+37255500001", "+79165550001", "+358405550001", "+5511955500001", "+12125550100", "+4915155500001", "+37125550001", "+380505550001"];
    expect(phones.map(countryCode)).toEqual(["372", "7", "358", "55", "1", "49", "371", "380"]);
  });

  it("clients: 372 is put in front and counted, two numbers are skipped and counted, the other countries are listed", async () => {
    const r = await imp(
      clientsFile(
        clientRow({ name: "Local Eight", phone: "5550 0001" }),
        clientRow({ name: "Local Seven", phone: 5550002 }),
        clientRow({ name: "Two Numbers", phone: "5550003, 5550004" }),
        clientRow({ name: "From Finland", phone: "+358 40 555 0005" }),
        clientRow({ name: "From Riga", phone: 37125550006.0 }),
        clientRow({ name: "No Plus Long", phone: 5511955500007.0 }),
        clientRow({ name: "With Code", phone: 37255500008.0 }),
        clientRow({ name: "Second Local", phone: 37255500009.0, phone2: "5550 0010" }),
      ),
      null,
    );
    expect(r.clients).toMatchObject({ read: 8, imported: 7, countries: { 358: 1, 371: 1, 55: 1 } });
    expect(r.clients.assumed.map((x: { row: number }) => x.row)).toEqual([2, 3]);
    expect(r.clients.twoPhones.map((x: { row: number }) => x.row)).toEqual([4]);
    expect((await query<{ phone_e164: string }>("select phone_e164 from clients where source = 'import' order by phone_e164")).map((c) => c.phone_e164)).toEqual(
      ["+37255500001", "+3725550002", "+358405550005", "+37125550006", "+5511955500007", "+37255500008", "+37255500009"].sort(),
    );
    expect(await query("select phone2_e164 from clients where phone_e164 = '+37255500009'")).toEqual([{ phone2_e164: "+37255500010" }]);

    const text = formatImport(r).join("\n");
    expect(text).toMatch(/no country code \(7–8 digits\): read as \+372\s+2 \(file rows 2, 3\)/);
    expect(text).toMatch(/two numbers in one cell\s+1 \(file row 4\)/);
    expect(text).toMatch(/the same for a second phone\s+1 \(file row 9\)/);
    expect(text).toMatch(/\n {2}skipped\s+1\n/);
    expect(text).toContain("not Estonian, by country code: +358 Finland 1, +371 Latvia 1, +55 Brazil 1");
    // every number Estonian: it says so
    expect(formatImport(await imp(twoClients(), null, { dryRun: true })).join("\n")).toContain("not Estonian, by country code: none");
  });

  it("visits: the same reading; a cell with two numbers is listed to enter by hand", async () => {
    const r = await imp(
      twoClients(),
      visitsFile(
        visitRow({ staff: "Renat Gayanov", client: MART.name, phone: "5550 0001", start: `${MON} 10:00`, service: CUT, price: 35.0 }),
        visitRow({ staff: "Renat Gayanov", client: IVAN.name, phone: "5550 0002 / 5550 0003", start: `${MON} 12:00`, service: CUT, price: 35.0 }),
        visitRow({ staff: "Slava Krasytel", client: "Guest Abroad", phone: 79165550004.0, start: `${MON} 12:00`, service: CUT, price: 30.0 }),
      ),
    );
    expect(r.visits).toMatchObject({ imported: 2, phones: { assumed: 1, countries: { 7: 1 } } });
    expect(r.visits.byHand).toMatchObject([{ barber: "Renat Gayanov", start: `${MON} 12:00`, why: "the phone cell looks like two numbers" }]);
    // the local number is Mart's own: his card, no second one
    const [mart] = await query<{ id: string }>("select id from clients where phone_e164 = $1", [MART.e164]);
    expect((await imported()).find((v) => v.staff_id === demo.staff.renat)?.client_id).toBe(mart.id);
    expect(await count("clients", "source = 'import'")).toBe(3);
    const text = formatImport(r).join("\n");
    expect(text).toMatch(/clients' phones with no country code: read as \+372\s+1\n/);
    expect(text).toContain("clients' phones not Estonian, by country code: +7 Russia/Kazakhstan 1");
  });
});

/* ---------- whose visit it is ---------- */

describe("a visit lands on the card that owns its phone", () => {
  const cut = (o: VisitCells) => visitRow({ service: CUT, price: 30.0, ...o });
  const recorded = async () => (await query<{ recipient: string }>("select recipient from notifications where provider = 'altegio' order by recipient")).map((m) => m.recipient);
  const rowsOfList = (list: { row: number }[]) => list.map((x) => x.row);

  it("Altegio's confirmation is recorded only for an address that is the card's own", async () => {
    // two cards from before the import: one with an address (in capitals), one with none
    await query(
      "insert into clients (business_id, name, phone_e164, email, source) values ($1, 'Desk Client', '+37255500077', 'Desk.Client@Example.Test', 'admin'), ($1, 'No Mail', '+37255500078', null, 'admin')",
      [demo.business.id],
    );
    const older = () => query("select * from clients where source = 'admin' order by phone_e164");
    const before = await older();
    const r = await imp(
      twoClients(),
      visitsFile(
        // row 3: the card's own address, whatever the letters' case
        cut({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, email: "MART.TAMM@Example.Test", start: `${TUE} 10:00` }),
        // row 4: not the card's
        cut({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, email: "somebody.else@example.test", start: `${TUE} 12:00` }),
        // rows 5 and 6: Ivan's card came from the clients file with no address: it takes the first one in the file, and only that one is his
        cut({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, email: "ivan.first@example.test", start: `${TUE} 10:00` }),
        cut({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, email: "ivan.second@example.test", start: `${TUE} 12:00` }),
        // row 7: an older card's own address
        cut({ staff: "Jevgeni Hair", client: "Desk Client", phone: 37255500077.0, email: "desk.client@example.test", start: `${TUE} 10:00` }),
        // row 8: an older card with no address is left exactly as it is
        cut({ staff: "Milena Orehhova", client: "No Mail", phone: 37255500078.0, email: "no.mail@example.test", start: `${TUE} 10:00` }),
      ),
    );
    expect(r.visits.imported).toBe(6);
    expect(r.visits.mail).toEqual({ recorded: 3, given: 1, undated: 0, none: 0, bad: [], other: [{ row: 4 }, { row: 6 }, { row: 8 }], shared: [] });
    expect(await recorded()).toEqual(["desk.client@example.test", "ivan.first@example.test", MART_MAIL]);
    expect(await query("select email from clients where phone_e164 = $1", [IVAN.e164])).toEqual([{ email: "ivan.first@example.test" }]);
    expect(await older()).toEqual(before);

    // the other three get the SMS only: no e-mail reminder is planned for them
    await runOutbox(query, at(MON, "12:00"), LIVE);
    expect(await count("notifications", "kind = 'reminder_email'")).toBe(3);
    expect(await count("notifications", "kind = 'reminder' and channel = 'sms'")).toBe(6);

    const text = formatImport(r).join("\n");
    expect(text).toMatch(/row's e-mail is not the card's: SMS reminder only\s+3 \(file rows 4, 6, 8\)/);
    expect(text).toMatch(/cards with no e-mail that took the row's\s+1\n/);
    expect(text).not.toContain("@");

    // the address Ivan's card took is the import's own doing: undo still takes the card out
    const undone = await undoAltegio(db, { yes: true });
    expect(undone.clients).toMatchObject({ found: 2, removed: 2 });
    expect(await older()).toEqual(before);
  });

  it("the clients in one run, the visits in the next: a card the import made with no e-mail still takes its row's address", async () => {
    await imp(twoClients(), null);
    expect(await query("select email from clients where phone_e164 = $1", [IVAN.e164])).toEqual([{ email: null }]);
    const r = await imp(
      null,
      visitsFile(
        cut({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, email: MART_MAIL, start: `${TUE} 10:00` }),
        cut({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, email: "Ivan.First@example.test", start: `${TUE} 10:00` }),
      ),
    );
    expect(r.visits.mail).toMatchObject({ recorded: 2, given: 1, other: [], shared: [] });
    expect(await recorded()).toEqual(["ivan.first@example.test", MART_MAIL]);
    expect(await query("select email from clients where phone_e164 = $1", [IVAN.e164])).toEqual([{ email: "ivan.first@example.test" }]);
    expect(await undoAltegio(db, { yes: true })).toMatchObject({ visits: { found: 2, removed: 2 }, clients: { found: 2, removed: 2 } });
  });

  it("an address of 5 or more clients is a placeholder, nobody's own: no confirmation, and no card takes it; 4 clients are not one", async () => {
    expect(PLACEHOLDER_FROM).toBe(5);
    const r = await imp(
      clientsFile(
        clientRow({ name: MART.name, phone: MART.phone, email: MART_MAIL }),
        clientRow({ name: IVAN.name, phone: IVAN.phone, email: "desk@example.test" }),
        clientRow({ name: "Guest Card", phone: 37255500031.0, email: "DESK@example.test" }),
      ),
      visitsFile(
        // row 3: his own, and nobody else's
        cut({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, email: MART_MAIL, start: `${TUE} 10:00` }),
        // row 4: the card has it from the clients file, and so have four more clients
        cut({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, email: "desk@example.test", start: `${TUE} 10:00` }),
        // rows 5 and 6: two cards made from their rows
        cut({ staff: "Jevgeni Hair", client: "Walk One", phone: 37255500041.0, email: "desk@example.test", start: `${TUE} 10:00` }),
        cut({ staff: "Milena Orehhova", client: "Walk Two", phone: 37255500042.0, email: "Desk@Example.Test", start: `${TUE} 10:00` }),
        // row 7: the fifth client is on a deleted visit; he counts all the same
        cut({ staff: "Valentin Nachinov", client: "Walk Three", phone: 37255500043.0, email: "desk@example.test", start: `${TUE} 14:00`, deleted: true }),
        // rows 8 to 11: four clients with one address are a family: each card is made with it, each visit has its confirmation
        cut({ staff: "Valentin Nachinov", client: "Walk Five", phone: 37255500045.0, email: "four@example.test", start: `${TUE} 10:00` }),
        cut({ staff: "Valentin Nachinov", client: "Walk Six", phone: 37255500046.0, email: "four@example.test", start: `${TUE} 12:00` }),
        cut({ staff: "Jevgeni Hair", client: "Walk Seven", phone: 37255500047.0, email: "Four@Example.Test", start: `${TUE} 12:00` }),
        cut({ staff: "Milena Orehhova", client: "Walk Eight", phone: 37255500048.0, email: "four@example.test", start: `${TUE} 12:00` }),
      ),
    );
    expect(r.visits.imported).toBe(8);
    // (a card made from a visit's row is made with its address: «given» counts the clients file's cards that took one)
    expect(r.visits.mail).toEqual({ recorded: 5, given: 0, undated: 0, none: 0, bad: [], other: [], shared: [{ row: 4 }, { row: 5 }, { row: 6 }] });
    expect(await recorded()).toEqual(["four@example.test", "four@example.test", "four@example.test", "four@example.test", MART_MAIL]);
    // the cards made from the placeholder's rows have no address; the family's have theirs
    expect(await query("select email from clients where phone_e164 in ('+37255500041', '+37255500042')")).toEqual([{ email: null }, { email: null }]);
    expect(await count("clients", "email = 'four@example.test'")).toBe(4);
    const text = formatImport(r).join("\n");
    expect(text).toMatch(/e-mail of 5 or more clients \(a placeholder\): SMS only\s+3 \(file rows 4, 5, 6\)/);
    expect(text).not.toContain("@");
  });

  it("two clients with one address: the visit whose card owns it keeps its confirmation, and so does the other's", async () => {
    const r = await imp(
      clientsFile(
        clientRow({ name: IVAN.name, phone: IVAN.phone, email: "Family@Example.Test" }),
        clientRow({ name: "Guest Kin", phone: 37255500031.0, email: "family@example.test" }),
        clientRow({ name: "Guest Apart", phone: 37255500032.0, email: "apart@example.test" }),
      ),
      visitsFile(
        // rows 3 and 4: the address is on both cards
        cut({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, email: "family@example.test", start: `${TUE} 10:00` }),
        cut({ staff: "Jevgeni Hair", client: "Guest Kin", phone: 37255500031.0, email: "FAMILY@example.test", start: `${TUE} 10:00` }),
        // row 5: it is not this card's, which has its own: the rule of the card's own address decides
        cut({ staff: "Milena Orehhova", client: "Guest Apart", phone: 37255500032.0, email: "family@example.test", start: `${TUE} 10:00` }),
        // rows 6 and 7: two cards made from their rows, one address: each is made with it
        cut({ staff: "Renat Gayanov", client: "Walk One", phone: 37255500041.0, email: "pair@example.test", start: `${TUE} 10:00` }),
        cut({ staff: "Valentin Nachinov", client: "Walk Two", phone: 37255500042.0, email: "pair@example.test", start: `${TUE} 10:00` }),
      ),
    );
    expect(r.visits.imported).toBe(5);
    expect(r.visits.mail).toEqual({ recorded: 4, given: 0, undated: 0, none: 0, bad: [], other: [{ row: 5 }], shared: [] });
    expect(await recorded()).toEqual(["family@example.test", "family@example.test", "pair@example.test", "pair@example.test"]);
    expect(await query("select email from clients where phone_e164 in ('+37255500041', '+37255500042')")).toEqual([{ email: "pair@example.test" }, { email: "pair@example.test" }]);
    // so the e-mail reminder is planned for the four, and the SMS for all five
    await runOutbox(query, at(MON, "12:00"), LIVE);
    expect(await count("notifications", "kind = 'reminder_email'")).toBe(4);
    expect(await count("notifications", "kind = 'reminder' and channel = 'sms'")).toBe(5);
    expect(formatImport(r).join("\n")).toMatch(/e-mail of 5 or more clients \(a placeholder\): SMS only\s+0\n/);
  });

  it("the row's name does not choose the card; a visit under another name is counted, and named with --details only", async () => {
    const r = await imp(
      twoClients(),
      visitsFile(
        // row 3: Mart's phone under another name
        cut({ staff: "Renat Gayanov", client: "Somebody Else", phone: MART.phone, start: `${TUE} 10:00` }),
        // row 4: the same name, written another way; row 5: no name in the row
        cut({ staff: "Slava Krasytel", client: "  иван   ТЕСТОВ ", phone: IVAN.phone, start: `${TUE} 10:00` }),
        cut({ staff: "Jevgeni Hair", client: "", phone: IVAN.phone, start: `${TUE} 12:00` }),
        // rows 6 and 7: a card made from the first row; the second names somebody else
        cut({ staff: "Milena Orehhova", client: "Guest First", phone: 37255500031.0, start: `${TUE} 10:00` }),
        cut({ staff: "Milena Orehhova", client: "Guest Other", phone: 37255500031.0, start: `${TUE} 12:00` }),
      ),
    );
    expect(r.visits.imported).toBe(5);
    expect(rowsOfList(r.visits.otherName)).toEqual([3, 7]);
    const [mart] = await query<{ id: string }>("select id from clients where phone_e164 = $1", [MART.e164]);
    expect((await imported()).find((v) => v.staff_id === demo.staff.renat)?.client_id).toBe(mart.id);
    expect(await query("select name from clients where phone_e164 = '+37255500031'")).toEqual([{ name: "Guest First" }]);
    expect(await count("clients", "source = 'import'")).toBe(3);

    const text = formatImport(r).join("\n");
    expect(text).toMatch(/the row's name is not the card's name\s+2 \(file rows 3, 7\)/);
    for (const word of ["Somebody", "Guest", "Mart", "Tamm", "Иван"]) expect(text, word).not.toContain(word);
    const detailed = formatImport(r, { details: true }).join("\n");
    expect(detailed).toContain("row 3: «Somebody Else» in the row, «Mart Tamm» on the card");
    expect(detailed).toContain("row 7: «Guest Other» in the row, «Guest First» on the card");
  });

  it("a second phone: the visit goes to the one card that has it; with two such cards it is listed", async () => {
    const before = await count("clients");
    const r = await imp(
      clientsFile(
        clientRow({ name: MART.name, phone: MART.phone, email: MART_MAIL, phone2: 37255500091.0 }),
        clientRow({ name: IVAN.name, phone: IVAN.phone, phone2: 37255500092.0 }),
        clientRow({ name: "Guest Twin", phone: 37255500031.0, phone2: 37255500092.0 }),
        clientRow({ name: "Guest Owner", phone: 37255500093.0 }),
        clientRow({ name: "Guest Keeper", phone: 37255500032.0, phone2: 37255500093.0 }),
      ),
      visitsFile(
        // row 3: Mart's second phone
        cut({ staff: "Renat Gayanov", client: MART.name, phone: 37255500091.0, email: MART_MAIL, start: `${TUE} 10:00` }),
        // row 4: two cards have it as their second, nobody as his own
        cut({ staff: "Slava Krasytel", client: IVAN.name, phone: 37255500092.0, start: `${TUE} 10:00` }),
        // row 5: somebody's own phone comes before another card's second
        cut({ staff: "Jevgeni Hair", client: "Guest Owner", phone: 37255500093.0, start: `${TUE} 10:00` }),
      ),
    );
    expect(r.visits).toMatchObject({ imported: 2, secondPhone: 1, otherName: [] });
    expect(r.visits.byHand).toMatchObject([{ barber: "Slava Krasytel", start: `${TUE} 10:00`, why: "the phone is the second phone of more than one client here" }]);
    // no card was made from a visit's row
    expect(r.clients.fromVisits).toBe(0);
    expect(await count("clients")).toBe(before + 5);
    const owner = async (staffId: string) => (await query<{ name: string }>("select c.name from appointments a join clients c on c.id = a.client_id where a.source = 'import' and a.staff_id = $1", [staffId]))[0].name;
    expect(await owner(demo.staff.renat)).toBe("Mart Tamm");
    expect(await owner(demo.staff.jevgeni)).toBe("Guest Owner");
    // the address is Mart's card's own: Altegio's confirmation is recorded
    expect(await recorded()).toEqual([MART_MAIL]);
    expect(formatImport(r).join("\n")).toMatch(/on the card that has the phone as its second\s+1\n/);
  });
});

/* ---------- rows that do not matter ---------- */

describe("a row the import does not understand", () => {
  const mart = (start: string, more: Partial<VisitCells> = {}) => visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start, service: CUT, price: 35.0, ...more });

  it("does not stop a real run when it is deleted or starts before --from", async () => {
    const noStart = mart(`${MON} 13:00`, { deleted: true });
    noStart[5] = "04.01.2027 13:00";
    const earlyOdd = mart("2026-12-20 10:00");
    earlyOdd[10] = "Перенесена";
    const file = visitsFile(
      mart(`${MON} 10:00`), // row 3: the one that matters
      mart(`${MON} 12:00`, { staff: "", deleted: true }), // row 4: deleted, no barber
      noStart, // row 5: deleted, the start unreadable
      lineRow(BEARD, 20.0), // row 6: its second service goes with it
      earlyOdd, // row 7: before --from, column K is something else
      mart("2026-12-21 10:00", { service: "" }), // row 8: before --from, a service with no name
      mart("2026-12-22 10:00"), // row 9: before --from, and fine
      lineRow("", 5.0), // row 10: its second service has no name
    );
    const read = readVisits(file, { from: FROM });
    expect(read.unread).toEqual([]);
    expect(read.ignored.map((u: { row: number }) => u.row)).toEqual([4, 5, 7, 8, 10]);
    // with no --from to go by, the ones that are not deleted may matter
    expect(readVisits(file).unread.map((u: { row: number }) => u.row)).toEqual([7, 8, 10]);

    const r = await imp(twoClients(), file);
    expect(r.stops).toEqual([]);
    expect(r.visits).toMatchObject({ read: 2, imported: 1, before: 1, deleted: 0, unread: [] });
    expect(await count("appointments", "source = 'import'")).toBe(1);
    expect(formatImport(r).join("\n")).toMatch(/not understood, deleted or before --from: left out\s+5 \(file rows 4, 5, 7, 8, 10\)/);
  });

  it("still stops a real run when it matters; its own service rows are not listed a second time", async () => {
    const noStart = mart(`${MON} 11:00`);
    noStart[5] = "04.01.2027 11:00";
    const liveOdd = mart(`${MON} 12:00`);
    liveOdd[10] = "Перенесена";
    const file = visitsFile(noStart, lineRow(BEARD, 20.0), liveOdd, mart(`${MON} 14:00`), lineRow("", 5.0));
    expect(readVisits(file, { from: FROM }).unread.map((u: { row: number }) => u.row)).toEqual([3, 5, 7]);
    await expect(imp(twoClients(), file)).rejects.toThrow(/rows of the visits file not understood: row 3 \(the start .*\); row 5 \(column K .*\); row 7 \(a service with no name/);
    expect(await count("appointments", "source = 'import'")).toBe(0);
    expect(await count("clients", "source = 'import'")).toBe(0);
  });
});

/* ---------- Altegio's 5 000 rows ---------- */

describe("an export of exactly 5 000 rows", () => {
  it("visits: the report warns that Altegio cut the file, and shows the earliest start in it", async () => {
    const old = (i: number) => visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `2026-12-${String(1 + (i % 28)).padStart(2, "0")} 10:00`, service: CUT, price: 35.0, deleted: true });
    const rows = [visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, start: `${MON} 10:00`, service: CUT, price: 35.0 }), ...Array.from({ length: EXPORT_MAX - 1 }, (_, i) => old(i))];
    expect(rows).toHaveLength(5000);
    const r = await imp(twoClients(), visitsFile(...rows), { dryRun: true });
    expect(r.visits).toMatchObject({ read: 5000, imported: 1, deleted: 4999, cut: { earliest: "2026-12-01 10:00", covered: true } });
    const text = formatImport(r).join("\n");
    expect(text).toContain("WARNING: the visits file has exactly 5 000 rows. Altegio cut the file at 5 000 rows, newest first: check that the earliest visit in the file is before --from.");
    expect(text).toContain("earliest start in the file: 2026-12-01 10:00 (before 2027-01-04: nothing from then on is missing)");

    // the earliest start is not before --from: visits from --from on may be missing
    const late = await imp(twoClients(), visitsFile(...rows), { dryRun: true, from: "2026-12-01" });
    expect(late.visits.cut).toEqual({ earliest: "2026-12-01 10:00", covered: false });
    expect(formatImport(late).join("\n")).toContain("earliest start in the file: 2026-12-01 10:00 (NOT before 2026-12-01: visits from then on may be missing; export a shorter period)");

    // one row fewer: the whole list, no warning
    const whole = await imp(twoClients(), visitsFile(...rows.slice(1)), { dryRun: true });
    expect(whole.visits.cut).toBeNull();
    expect(formatImport(whole).join("\n")).not.toContain("WARNING");
  }, 60_000);

  it("clients: the report warns too", async () => {
    const rows = Array.from({ length: EXPORT_MAX }, (_, i) => clientRow({ name: `Guest ${i}`, phone: 37255500000 + 100 + i }));
    expect(readClients(clientsFile(...rows)).n.cut).toBe(true);
    expect(readClients(clientsFile(...rows.slice(1))).n.cut).toBe(false);
    const r = await imp(clientsFile(...rows), null, { dryRun: true });
    expect(r.clients.imported).toBe(5000);
    expect(formatImport(r).join("\n")).toContain("WARNING: the clients file has exactly 5 000 rows. Altegio cuts an export at 5 000 rows: this is probably not the whole list.");
  }, 60_000);
});

/* ---------- undo once the salon is live ---------- */

describe("undo is the dress rehearsal's tool", () => {
  const file = () =>
    visitsFile(
      visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, email: MART_MAIL, start: `${MON} 10:00`, service: CUT, price: 35.0 }),
      visitRow({ staff: "Slava Krasytel", client: IVAN.name, phone: IVAN.phone, start: `${MON} 12:00`, service: CUT, price: 30.0 }),
    );

  it("a real undo is asked for in so many words; a dry one only counts", async () => {
    await imp(twoClients(), file());
    const after = await counts();
    await expect(undoAltegio(db)).rejects.toThrow(/Say so to do it: undo --yes-remove-import\. undo --dry-run only counts\. Nothing was removed\./);
    await expect(undoAltegio(db, { dryRun: false })).rejects.toBeInstanceOf(Refused);
    expect(await counts()).toEqual(after);
    const dry = await undoAltegio(db, { dryRun: true });
    expect(dry).toMatchObject({ started: 0, visits: { found: 2, removed: 2 }, clients: { found: 2, removed: 2 } });
    expect(formatUndo(dry).join("\n")).toContain("To remove them: undo --yes-remove-import");
    expect(await counts()).toEqual(after);
  });

  it("once an imported visit has started the salon is live: a real undo refuses, a dry one says so", async () => {
    await imp(twoClients(), file());
    const after = await counts();
    // Mart's visit starts this minute
    const err = await undoAltegio(db, { yes: true, now: at(MON, "10:00") }).catch((e) => e);
    expect(err).toBeInstanceOf(Refused);
    expect(err.message).toBe("1 imported visit has already started: the salon is live, and undo is the dress rehearsal's tool. Move or cancel what is wrong in the journal. Nothing was removed.");
    expect(await counts()).toEqual(after);

    const dry = await undoAltegio(db, { dryRun: true, now: at(MON, "12:30") });
    expect(dry).toMatchObject({ started: 2, visits: { found: 2, removed: 2 } });
    const text = formatUndo(dry).join("\n");
    expect(text).toMatch(/A REAL RUN WOULD REFUSE and remove nothing:\n\s+2 imported visits have already started: the salon is live/);
    expect(text).not.toContain("To remove them");
    expect(await counts()).toEqual(after);

    // a minute before the first one starts it is still the rehearsal
    expect(await undoAltegio(db, { yes: true, now: at(MON, "09:59") })).toMatchObject({ started: 0, visits: { found: 2, removed: 2 }, clients: { found: 2, removed: 2 } });
    expect(await count("appointments", "source = 'import'")).toBe(0);
  });
});

/* ---------- the SMS code for new numbers (051) ---------- */

describe("the SMS code for new numbers", () => {
  it("an imported client's numbers are known to the salon, so he books online without a code; no imported visit is «номер не подтверждён»", async () => {
    expect(readSettings(demo.business.settings).sms_code_on).toBe(true);
    const known = (phone: string) => knownPhone(query, demo.business.id, phone);
    // Mart's phone and his second one, Ivan (no visit), and a card made from a visit's row
    const phones = [MART.e164, "+37255500091", IVAN.e164, "+37255500033"];
    for (const phone of phones) expect(await known(phone), phone).toBe(false);
    await imp(
      clientsFile(clientRow({ name: MART.name, phone: MART.phone, email: MART_MAIL, phone2: 37255500091.0 }), clientRow({ name: IVAN.name, phone: IVAN.phone })),
      visitsFile(
        visitRow({ staff: "Renat Gayanov", client: MART.name, phone: MART.phone, email: MART_MAIL, start: `${MON} 10:00`, service: CUT, price: 35.0 }),
        visitRow({ staff: "Slava Krasytel", client: "Guest New", phone: 37255500033.0, start: `${MON} 12:00`, service: CUT, price: 30.0 }),
      ),
    );
    for (const phone of phones) expect(await known(phone), phone).toBe(true);
    expect(await known("+37255500099")).toBe(false);
    expect(await query("select distinct phone_unconfirmed from appointments where source = 'import'")).toEqual([{ phone_unconfirmed: false }]);
    expect(await count("booking_codes")).toBe(0);
    // taken out again, they are new numbers again
    await undoAltegio(db, { yes: true });
    for (const phone of phones) expect(await known(phone), phone).toBe(false);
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
      clientRow({ name: IVAN.name, phone: IVAN.phone, email: "not-an-address 5550", mailings: "Да" }),
      clientRow({ name: "kontakt@example.test", phone: 37255500003.0, birthday: "31.02.1990" }),
      clientRow({ name: "Dup Licate", phone: MART.phone }),
      clientRow({ name: "Guest Odd", phone: 372555000041.0 }),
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
    expect(line("  imported")).toBe("3");
    expect(line("already in the database (left as they are)")).toBe("0");
    expect(line("  skipped")).toBe("3");
    expect(line("phone not valid")).toBe("1");
    expect(line("no phone")).toBe("1");
    expect(line("the same phone again in the file")).toBe("1");
    expect(line("odd numbers (372 and not 7–8 digits): left out")).toBe("1");
    expect(line("without an e-mail")).toBe("1");
    expect(line("e-mail not valid, left empty")).toBe("1");
    expect(line("no name: the phone stands in")).toBe("1");
    expect(line("second phone not valid, left empty")).toBe("1");
    expect(line("birthday not valid, left empty")).toBe("1");
    expect(line("«Да» to mailings in Altegio")).toBe("1");
    expect(line("made from a visit's row (not in the clients file)")).toBe("1");
    expect(line("  read")).toBe("10");
    expect(line("deleted in Altegio (left out)")).toBe("1");
    expect(line("before 2027-01-04 (left out)")).toBe("1");
    expect(line("    Renat Gayanov")).toBe("2");
    expect(line("    Slava Krasytel")).toBe("1");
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
    expect(text).toContain("language of the imported: ru 1, et 0, en 2");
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
    // a real undo is asked for in so many words
    await expect(go(["undo"])).rejects.toThrow(/Say so to do it: undo --yes-remove-import/);
    await expect(go(["undo", "--dry-run", "--yes-remove-import"])).rejects.toThrow(/either --dry-run or --yes-remove-import/);
    expect(await count("appointments", "source = 'import'")).toBe(2);
    expect(undoDry.text).toContain("To remove them: undo --yes-remove-import");
    const undo = await go(["undo", "--yes-remove-import"]);
    expect(undo.code).toBe(0);
    expect(undo.text).toMatch(/^REMOVED\./);
    expect(await counts()).toEqual(before);
  });

  it("after a commit it never says «nothing was written»", async () => {
    // the connection is this run's own, and closing it fails
    const own = async () => ({
      query: db.query,
      end: async () => {
        throw new Error("socket hang up");
      },
    });
    const real = await go(["import", ...files(), "--from", FROM], { connect: own });
    expect(real.code).toBe(0);
    expect(real.text).toMatch(/^IMPORTED\./);
    expect(real.text).toContain("The import was written (committed). Closing the database connection failed afterwards: socket hang up");
    expect(real.text).not.toMatch(/nothing was written/i);
    expect(await count("appointments", "source = 'import'")).toBe(2);

    // a dry run that ends the same way wrote nothing, and does not say it did
    const dry = await go(["import", ...files(), "--from", FROM, "--dry-run"], { connect: own });
    expect(dry.text).toContain("\nClosing the database connection failed afterwards: socket hang up");
    expect(dry.text).not.toContain("was written (committed)");

    const undo = await go(["undo", "--yes-remove-import"], { connect: own });
    expect(undo.code).toBe(0);
    expect(undo.text).toContain("The import was removed (committed). Closing the database connection failed afterwards: socket hang up");
    expect(await count("appointments", "source = 'import'")).toBe(0);

    // the report cannot be printed: the import is in all the same, and the error says so
    const deaf = () => {
      throw new Error("EPIPE");
    };
    const err = await run(["import", ...files(), "--from", FROM], deaf, { db }).catch((e) => e);
    expect(err).toBeInstanceOf(Refused);
    expect(err.message).toBe("The import was written (committed). Then the report failed: EPIPE");
    expect(await count("appointments", "source = 'import'")).toBe(2);
    // the same failure on a dry run is just the failure
    const plain = await run(["import", ...files(), "--from", FROM, "--dry-run"], deaf, { db }).catch((e) => e);
    expect(plain).not.toBeInstanceOf(Refused);
    expect(plain.message).toBe("EPIPE");
  });

  it("a commit that fails is neither «written» nor «nothing was written»", async () => {
    const flaky = {
      query: async (sql: string, params?: unknown[]) => {
        if (sql === "commit") throw new Error("Connection terminated unexpectedly\nat a line that may quote a row");
        return db.query(sql, params);
      },
    };
    const err = await go(["import", ...files(), "--from", FROM], { db: flaky }).catch((e) => e);
    expect(err).toBeInstanceOf(Unsure);
    expect(err).toBeInstanceOf(Refused);
    expect(err.message).toBe(
      "The commit failed, so it is not known whether the import was written: Connection terminated unexpectedly\nLook before running anything again: undo --dry-run counts what is there.",
    );
    expect(err.message).not.toMatch(/nothing was written/i);
    // here the connection stood, and the rollback after it left nothing behind
    expect(await count("appointments", "source = 'import'")).toBe(0);
    await imp(twoClients(), visits());
    const gone = await go(["undo", "--yes-remove-import"], { db: flaky }).catch((e) => e);
    expect(gone).toBeInstanceOf(Unsure);
    expect(gone.message).toMatch(/^The commit failed, so it is not known whether the import was removed: /);
  });

  it("the repository is its real folder: a link or a junction does not get a file past it", () => {
    const repo = path.join(dir, "repo");
    const out = path.join(dir, "outside");
    fs.mkdirSync(path.join(repo, "data"), { recursive: true });
    fs.mkdirSync(path.join(repo, "..data"));
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(repo, "data", "clients.json"), JSON.stringify(wrap(twoClients())));
    fs.writeFileSync(path.join(out, "clients.json"), JSON.stringify(wrap(twoClients())));
    // a link outside the repository that leads into it, and one inside it that leads out (git adds what is behind that one)
    const linkIn = path.join(dir, "link-in");
    const linkOut = path.join(repo, "link-out");
    fs.symlinkSync(path.join(repo, "data"), linkIn, "junction");
    fs.symlinkSync(out, linkOut, "junction");
    try {
      expect(outsideRepo(path.join(out, "clients.json"), repo)).toBe(true);
      expect(outsideRepo(path.join(repo, "data", "clients.json"), repo)).toBe(false);
      expect(outsideRepo(path.join(linkIn, "clients.json"), repo)).toBe(false);
      expect(outsideRepo(path.join(linkOut, "clients.json"), repo)).toBe(false);
      // the repository named through a link is the same repository
      expect(outsideRepo(path.join(repo, "data", "clients.json"), linkIn)).toBe(false);
      // a file that is not there yet is judged by its folder
      expect(outsideRepo(path.join(linkIn, "new.json"), repo)).toBe(false);
      expect(outsideRepo(path.join(out, "new.json"), repo)).toBe(true);
      // a folder whose name only begins like the way out is inside
      expect(outsideRepo(path.join(repo, "..data", "clients.json"), repo)).toBe(false);
      expect(() => readRowsFile(path.join(linkIn, "clients.json"), repo)).toThrow(/clients\.json is inside this repository/);
      expect(readRowsFile(path.join(out, "clients.json"), repo)).toHaveLength(3);
    } finally {
      // the links alone: what they lead to stays
      for (const link of [linkIn, linkOut]) {
        try {
          fs.unlinkSync(link);
        } catch {
          fs.rmdirSync(link);
        }
      }
    }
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
    expect(r.report.visits).toMatchObject({ imported: 2, perBarber: { "Renat Gayanov": 1, "Slava Krasytel": 1 } });
    expect(r.report.clients).toMatchObject({ imported: 2 });
    // the tests' own database was not the one it ran on
    expect(await counts()).toEqual(before);
  }, 120_000);
});
