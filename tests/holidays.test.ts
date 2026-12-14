/**
 * Holidays and the salon's own days (round 20, board 6; 053_holidays.sql):
 * Estonia's public holidays worked out per year, the occasions seeded on,
 * Renat's list in «Настройки → Праздники». Fake people only; the clock is
 * fixed, never today's.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { legacyHolder } from "@/lib/auth/rights-store";
import { closeDb, query } from "@/lib/db";
import {
  addHoliday,
  defaultOccasions,
  easterSunday,
  ensureYear,
  estonianPublicHolidays,
  holidaysBetween,
  holidaysMay,
  holidayNotices,
  HOLIDAY_NOTICE,
  listYear,
  removeHoliday,
  setHolidayActive,
} from "@/lib/holidays";
import { saveSubscription, setNotify } from "@/lib/push";
import { pushText } from "@/lib/push-kinds";
import { zonedToUtc } from "@/lib/tz";
import { freshDemo, type Demo } from "./helpers";

let demo: Demo;
let owner: string;

beforeEach(async () => {
  demo = await freshDemo();
  const [u] = await query<{ id: string }>("insert into users (business_id, email, role, locale) values ($1, 'owner@example.test', 'owner', 'ru') returning id", [demo.business.id]);
  owner = u.id;
});
afterAll(closeDb);

const days = (list: { day: string }[]) => list.map((h) => h.day);

describe("the days, worked out", () => {
  it("Easter Sunday by the Gregorian rule", () => {
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
    expect(easterSunday(2028)).toBe("2028-04-16");
    expect(easterSunday(2025)).toBe("2025-04-20");
  });

  it("2027: Estonia's twelve public holidays, Good Friday and Pentecost from Easter", () => {
    expect(days(estonianPublicHolidays(2027))).toEqual([
      "2027-01-01",
      "2027-02-24",
      "2027-03-26",
      "2027-03-28",
      "2027-05-01",
      "2027-05-16",
      "2027-06-23",
      "2027-06-24",
      "2027-08-20",
      "2027-12-24",
      "2027-12-25",
      "2027-12-26",
    ]);
    // every one named in all three languages
    for (const h of estonianPublicHolidays(2027)) for (const l of ["ru", "et", "en"] as const) expect(h.name[l], `${h.day} ${l}`).toBeTruthy();
    const byDay = Object.fromEntries(estonianPublicHolidays(2027).map((h) => [h.day, h.name]));
    expect(byDay["2027-02-24"]).toEqual({ ru: "День независимости", et: "Iseseisvuspäev", en: "Independence Day" });
    expect(byDay["2027-03-26"].et).toBe("Suur reede");
    expect(byDay["2027-06-24"].en).toBe("Midsummer Day");
  });

  it("2026: Easter on 05.04, so Good Friday 03.04 and Pentecost 24.05", () => {
    const d = days(estonianPublicHolidays(2026));
    expect(d).toContain("2026-04-03");
    expect(d).toContain("2026-04-05");
    expect(d).toContain("2026-05-24");
  });

  it("the occasions of 2027: 14.02, 08.03, Mother's Day 09.05, Father's Day 14.11, 31.12", () => {
    expect(defaultOccasions(2027).map((h) => [h.day, h.name.ru])).toEqual([
      ["2027-02-14", "День святого Валентина"],
      ["2027-03-08", "Международный женский день"],
      ["2027-05-09", "День матери"],
      ["2027-11-14", "День отца"],
      ["2027-12-31", "Канун Нового года"],
    ]);
    expect(defaultOccasions(2027)[0].name).toEqual({ ru: "День святого Валентина", et: "Sõbrapäev", en: "Valentine's Day" });
    // the second Sunday, also when the month starts on a Sunday (May 2022, November 2026)
    expect(defaultOccasions(2022).find((h) => h.code === "mothers_day")!.day).toBe("2022-05-08");
    expect(defaultOccasions(2026).find((h) => h.code === "fathers_day")!.day).toBe("2026-11-08");
  });
});

describe("the salon's list", () => {
  it("is written on the first read of a year; a second time writes nothing new", async () => {
    expect(await ensureYear(query, demo.business.id, 2027)).toBe(17);
    expect(await ensureYear(query, demo.business.id, 2027)).toBe(0);
    const all = await listYear(query, demo.business.id, 2027);
    expect(all).toHaveLength(17);
    expect(all.filter((h) => h.kind === "occasion").every((h) => h.active && !h.own)).toBe(true);
    // the seeding is in the change log, once
    expect(await query("select id from audit where entity = 'holiday' and action = 'seed'")).toHaveLength(1);
  });

  it("holidaysBetween writes the years it reads and gives the active days only", async () => {
    const feb = await holidaysBetween(query, demo.business.id, "2027-02-01", "2027-02-28");
    expect(feb.map((h) => [h.day, h.kind, h.name.en])).toEqual([
      ["2027-02-14", "occasion", "Valentine's Day"],
      ["2027-02-24", "public", "Independence Day"],
    ]);
    // across New Year: both years written
    const turn = await holidaysBetween(query, demo.business.id, "2027-12-30", "2028-01-02");
    expect(days(turn)).toEqual(["2027-12-31", "2028-01-01"]);
  });

  it("a switched-off day stays off: no ensureYear brings it back", async () => {
    const [val] = (await holidaysBetween(query, demo.business.id, "2027-02-14", "2027-02-14")).filter((h) => h.kind === "occasion");
    expect(await setHolidayActive(query, demo.business.id, owner, val.id, false)).toEqual({ ok: true });
    await ensureYear(query, demo.business.id, 2027);
    expect(await holidaysBetween(query, demo.business.id, "2027-02-14", "2027-02-14")).toEqual([]);
    expect((await listYear(query, demo.business.id, 2027)).find((h) => h.id === val.id)!.active).toBe(false);
    const [a] = await query<{ before: unknown; after: unknown; actor: string }>("select before, after, actor from audit where entity = 'holiday' and entity_id = $1", [val.id]);
    expect(a).toMatchObject({ actor: owner, before: { active: true }, after: { active: false } });
    // and on again
    expect(await setHolidayActive(query, demo.business.id, owner, val.id, true)).toEqual({ ok: true });
    expect(days(await holidaysBetween(query, demo.business.id, "2027-02-14", "2027-02-14"))).toEqual(["2027-02-14"]);
  });

  it("Renat adds a day with a name: one name is the name in every language; only an added day is deleted", async () => {
    const r = await addHoliday(query, demo.business.id, owner, { day: "2027-04-01", name: { ru: "День смеха" } });
    if (!r.ok) throw new Error(r.code);
    const added = (await listYear(query, demo.business.id, 2027)).find((h) => h.id === r.id)!;
    expect(added).toMatchObject({ day: "2027-04-01", kind: "occasion", active: true, own: true, name: { ru: "День смеха", et: "День смеха", en: "День смеха" } });
    // typed in two languages: the third takes the first one typed
    const two = await addHoliday(query, demo.business.id, owner, { day: "2027-09-01", name: { et: "Tarkusepäev", en: "Knowledge Day" } });
    if (!two.ok) throw new Error(two.code);
    expect((await listYear(query, demo.business.id, 2027)).find((h) => h.id === two.id)!.name).toEqual({ ru: "Tarkusepäev", et: "Tarkusepäev", en: "Knowledge Day" });
    // the same day and name twice, no name, a wrong date: refused
    expect(await addHoliday(query, demo.business.id, owner, { day: "2027-04-01", name: { ru: "День смеха" } })).toEqual({ ok: false, code: "exists" });
    expect(await addHoliday(query, demo.business.id, owner, { day: "2027-04-02", name: { ru: "  " } })).toEqual({ ok: false, code: "name" });
    expect(await addHoliday(query, demo.business.id, owner, { day: "2027-02-30", name: { ru: "x" } })).toEqual({ ok: false, code: "day" });

    // a seeded day is switched off, never deleted; an added one goes
    const [ny] = await holidaysBetween(query, demo.business.id, "2027-01-01", "2027-01-01");
    expect(await removeHoliday(query, demo.business.id, owner, ny.id)).toEqual({ ok: false, code: "seeded" });
    expect(await removeHoliday(query, demo.business.id, owner, r.id)).toEqual({ ok: true });
    expect((await listYear(query, demo.business.id, 2027)).find((h) => h.id === r.id)).toBeUndefined();
    const log = await query<{ action: string }>("select action from audit where entity = 'holiday' and entity_id = $1 order by id", [r.id]);
    expect(log.map((x) => x.action)).toEqual(["create", "delete"]);
  });

  it("the owner keeps the list; the front desk and a barber do not, until given the right", () => {
    expect(holidaysMay(legacyHolder("owner", owner, null))).toBe(true);
    expect(holidaysMay(legacyHolder("admin", owner, null))).toBe(false);
    expect(holidaysMay(legacyHolder("staff", owner, demo.staff.valentin))).toBe(false);
  });

  it("another salon's day is not found", async () => {
    const [ny] = await holidaysBetween(query, demo.business.id, "2027-01-01", "2027-01-01");
    const other = "00000000-0000-4000-8000-000000000001";
    expect(await setHolidayActive(query, other, owner, ny.id, false)).toEqual({ ok: false, code: "not_found" });
    expect(await removeHoliday(query, other, owner, ny.id)).toEqual({ ok: false, code: "not_found" });
  });
});

describe("the reminder a month ahead", () => {
  const TZ = "Europe/Tallinn";
  const at = (date: string, time: string) => zonedToUtc(date, time, TZ);
  // 15.01.2027 + 30 days = 14.02.2027, Valentine's Day; 16.01 + 30 = 15.02, no day on the list
  const DAY0 = "2027-01-15";
  let ids: Record<string, string>;

  async function login(email: string, staff: string, phone = true, locale = "ru"): Promise<string> {
    const [u] = await query<{ id: string }>("insert into users (business_id, email, role, staff_id, locale) values ($1, $2, 'staff', $3, $4) returning id", [
      demo.business.id,
      email,
      demo.staff[staff],
      locale,
    ]);
    if (phone) await saveSubscription(query, u.id, { endpoint: `https://push.example.test/${email}`, p256dh: "p256", auth: "auth", label: "test" });
    return u.id;
  }
  const pushes = () =>
    query<{ user_id: string; kind: string; locale: string; payload: { holidayId: string; day: string; name: Record<string, string> }; send_at: Date }>(
      "select user_id, kind, locale, payload, send_at from notifications where channel = 'push' order by user_id",
    );
  const bells = () => query<{ user_id: string; kind: string }>("select user_id, kind from bell order by user_id");
  const names = (rows: { user_id: string }[]) => rows.map((r) => Object.entries(ids).find(([, id]) => id === r.user_id)?.[0]).sort();

  beforeEach(async () => {
    ids = {
      valentin: await login("valentin@example.test", "valentin"),
      jevgeni: await login("jevgeni@example.test", "jevgeni", true, "et"),
      // a login with no phone: the bell only
      slava: await login("slava@example.test", "slava", false),
      // on the schedule until the end of January: not on 14.02, nothing
      milena: await login("milena@example.test", "milena"),
    };
    await query("update staff set schedule_until = '2027-01-31' where id = $1", [demo.staff.milena]);
  });

  it("at 09:00 on the salon's clock each barber with a login gets one, for 14.02; not before", async () => {
    expect(HOLIDAY_NOTICE).toMatchObject({ leadDays: 30, at: "09:00" });
    expect(await holidayNotices(query, demo.business, at(DAY0, "08:59"))).toBe(0);
    expect(await pushes()).toEqual([]);

    expect(await holidayNotices(query, demo.business, at(DAY0, "09:00"))).toBe(2);
    const rows = await pushes();
    expect(names(rows)).toEqual(["jevgeni", "valentin"]);
    expect(rows.every((r) => r.kind === "holiday_ahead" && r.payload.day === "2027-02-14")).toBe(true);
    expect(names(await bells())).toEqual(["jevgeni", "slava", "valentin"]);
    // the words, in each reader's language, and where a tap goes
    const ru = rows.find((r) => r.user_id === ids.valentin)!;
    expect(pushText("holiday_ahead", ru.payload, "ru")).toEqual({
      title: "Через месяц: 14.02 — День святого Валентина",
      body: "Сделать день особым?",
      url: "/b/time?special=2027-02-14",
      tag: "holiday-2027-02-14",
    });
    const et = rows.find((r) => r.user_id === ids.jevgeni)!;
    expect(et.locale).toBe("et");
    expect(pushText("holiday_ahead", et.payload, "et")?.title).toBe("Kuu pärast: 14.02 — Sõbrapäev");
    expect(pushText("holiday_ahead", et.payload, "en")?.title).toBe("In a month: 14.02 — Valentine's Day");
  });

  it("a second run the same day sends nothing more", async () => {
    expect(await holidayNotices(query, demo.business, at(DAY0, "09:05"))).toBe(2);
    expect(await holidayNotices(query, demo.business, at(DAY0, "09:10"))).toBe(0);
    expect(await holidayNotices(query, demo.business, at(DAY0, "11:55"))).toBe(0);
    expect(await pushes()).toHaveLength(2);
    expect(await bells()).toHaveLength(3);
  });

  it("a day the cron missed is not caught up the day after, nor in the afternoon", async () => {
    expect(await holidayNotices(query, demo.business, at(DAY0, "12:00"))).toBe(0);
    expect(await holidayNotices(query, demo.business, at("2027-01-16", "09:00"))).toBe(0);
    expect(await pushes()).toEqual([]);
    expect(await bells()).toEqual([]);
    expect(await query("select 1 from holiday_notices")).toEqual([]);
  });

  it("a day Renat switched off sends nothing", async () => {
    await ensureYear(query, demo.business.id, 2027);
    const [valentine] = (await holidaysBetween(query, demo.business.id, "2027-02-14", "2027-02-14")).filter((h) => h.name.en === "Valentine's Day");
    expect(await setHolidayActive(query, demo.business.id, owner, valentine.id, false)).toEqual({ ok: true });
    expect(await holidayNotices(query, demo.business, at(DAY0, "09:00"))).toBe(0);
    expect(await pushes()).toEqual([]);
    expect(await bells()).toEqual([]);
  });

  it("a barber who switched the kind off gets the bell entry only; without the push keys, the bell only", async () => {
    expect(await setNotify(query, demo.business.id, ids.valentin, "holiday_ahead", false)).toBe(true);
    expect(await holidayNotices(query, demo.business, at(DAY0, "09:00"), { push: false })).toBe(0);
    expect(await pushes()).toEqual([]);
    expect(names(await bells())).toEqual(["jevgeni", "slava", "valentin"]);
    // told once: the keys arriving later in the morning send nothing after the bell
    expect(await holidayNotices(query, demo.business, at(DAY0, "10:00"))).toBe(0);

    await query("delete from holiday_notices");
    await query("delete from bell");
    expect(await holidayNotices(query, demo.business, at(DAY0, "10:00"))).toBe(1);
    expect(names(await pushes())).toEqual(["jevgeni"]);
    expect(names(await bells())).toEqual(["jevgeni", "slava", "valentin"]);
  });
});
