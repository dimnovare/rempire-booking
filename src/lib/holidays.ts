/**
 * Holidays and the salon's own days (round 20, board 6; 053_holidays.sql).
 *
 * Estonia's public holidays are worked out per year (the fixed days, Good
 * Friday, Easter Sunday, Pentecost) and written into the salon's list the
 * first time a year is read (ensureYear), with the occasions that sell
 * (Valentine's, 08.03, Mother's Day, Father's Day, 31.12), all on. Renat
 * switches a day off, adds his own, and deletes only those he added
 * («Настройки → Праздники»). A seeded day is never written twice: its
 * `code` says it is there, even switched off.
 *
 * What reads the list: «Моё время»'s month (holidays ringed red), the
 * barber's day and the salon journal's day header (the name), and the
 * reminder a month ahead (holidayNotices, from the outbox's cron).
 */
import { can, canGroup, type Holder } from "./auth/rights";
import type { L10n } from "./catalog";
import type { Querier } from "./db";
import { DEFAULT_ON, type HolidayPayload } from "./push-kinds";
import { addDays, isLocalDate, isoWeekday, localParts } from "./tz";

export type HolidayKind = "public" | "occasion";
export type Holiday = {
  id: string;
  /** local YYYY-MM-DD */
  day: string;
  name: L10n;
  kind: HolidayKind;
  active: boolean;
  /** added by a login (no seed code): only such a day can be deleted */
  own: boolean;
};
/** A day the code seeds: its key, its date in that year, its words. */
export type SeedDay = { code: string; day: string; name: Required<L10n> };

/**
 * Who keeps the list: the group «Настройки» with its «Доступ к системным
 * настройкам», the owner's until he gives it (the front desk has the group's
 * switch but not that right). The page, its actions and the menus ask this.
 */
export const holidaysMay = (user: Holder): boolean => canGroup(user, "settings") && can(user, "settings.system");

/**
 * The reminder: this many days ahead, in the morning on the salon's clock:
 * the first cron run at or after `at`, and none from `until` on (a cron
 * down all morning misses the day; the next day is about another day).
 */
export const HOLIDAY_NOTICE = { leadDays: 30, at: "09:00", until: "12:00" } as const;
/** A name Renat types, at most this long. */
export const HOLIDAY_NAME_MAX = 60;

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** Easter Sunday of a year (the anonymous Gregorian algorithm, Meeus/Jones/Butcher). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return ymd(year, month, day);
}

/** The second Sunday of a month (Mother's Day in May, Father's Day in November, as Estonia keeps them). */
function secondSunday(year: number, month: number): string {
  const first = ymd(year, month, 1);
  return addDays(first, ((7 - isoWeekday(first)) % 7) + 7);
}

type Words = Required<L10n>;
const PUBLIC: { code: string; at: (y: number, easter: string) => string; name: Words }[] = [
  { code: "new_year", at: (y) => ymd(y, 1, 1), name: { ru: "Новый год", et: "Uusaasta", en: "New Year's Day" } },
  { code: "independence", at: (y) => ymd(y, 2, 24), name: { ru: "День независимости", et: "Iseseisvuspäev", en: "Independence Day" } },
  { code: "good_friday", at: (_, e) => addDays(e, -2), name: { ru: "Страстная пятница", et: "Suur reede", en: "Good Friday" } },
  { code: "easter", at: (_, e) => e, name: { ru: "Пасха", et: "Ülestõusmispühade 1. püha", en: "Easter Sunday" } },
  { code: "spring_day", at: (y) => ymd(y, 5, 1), name: { ru: "Праздник весны", et: "Kevadpüha", en: "Spring Day" } },
  { code: "pentecost", at: (_, e) => addDays(e, 49), name: { ru: "Троица", et: "Nelipühade 1. püha", en: "Pentecost" } },
  { code: "victory_day", at: (y) => ymd(y, 6, 23), name: { ru: "День победы", et: "Võidupüha", en: "Victory Day" } },
  { code: "midsummer", at: (y) => ymd(y, 6, 24), name: { ru: "Иванов день", et: "Jaanipäev", en: "Midsummer Day" } },
  { code: "restoration", at: (y) => ymd(y, 8, 20), name: { ru: "День восстановления независимости", et: "Taasiseseisvumispäev", en: "Day of Restoration of Independence" } },
  { code: "christmas_eve", at: (y) => ymd(y, 12, 24), name: { ru: "Сочельник", et: "Jõululaupäev", en: "Christmas Eve" } },
  { code: "christmas", at: (y) => ymd(y, 12, 25), name: { ru: "Рождество", et: "Esimene jõulupüha", en: "Christmas Day" } },
  { code: "boxing_day", at: (y) => ymd(y, 12, 26), name: { ru: "Второй день Рождества", et: "Teine jõulupüha", en: "Boxing Day" } },
];

const OCCASIONS: { code: string; at: (y: number) => string; name: Words }[] = [
  { code: "valentine", at: (y) => ymd(y, 2, 14), name: { ru: "День святого Валентина", et: "Sõbrapäev", en: "Valentine's Day" } },
  { code: "womens_day", at: (y) => ymd(y, 3, 8), name: { ru: "Международный женский день", et: "Naistepäev", en: "International Women's Day" } },
  { code: "mothers_day", at: (y) => secondSunday(y, 5), name: { ru: "День матери", et: "Emadepäev", en: "Mother's Day" } },
  { code: "fathers_day", at: (y) => secondSunday(y, 11), name: { ru: "День отца", et: "Isadepäev", en: "Father's Day" } },
  { code: "new_years_eve", at: (y) => ymd(y, 12, 31), name: { ru: "Канун Нового года", et: "Vana-aasta õhtu", en: "New Year's Eve" } },
];

/** Estonia's public holidays of a year, in date order. */
export function estonianPublicHolidays(year: number): SeedDay[] {
  const easter = easterSunday(year);
  return PUBLIC.map((p) => ({ code: p.code, day: p.at(year, easter), name: { ...p.name } })).sort((a, b) => a.day.localeCompare(b.day));
}

/** The occasions a salon starts with, in date order (Renat switches off what he does not want). */
export function defaultOccasions(year: number): SeedDay[] {
  return OCCASIONS.map((o) => ({ code: o.code, day: o.at(year), name: { ...o.name } })).sort((a, b) => a.day.localeCompare(b.day));
}

/** The years the code seeds: a reasonable range, never a typo's year 9999. */
const seedable = (year: number) => Number.isInteger(year) && year >= 2020 && year <= 2100;

/**
 * Write a year's public holidays and default occasions where they are not
 * yet (by their code): a day switched off stays off, and a seeded day is
 * never deleted, only switched off, so none comes back. The rows written.
 */
export async function ensureYear(q: Querier, businessId: string, year: number): Promise<number> {
  if (!seedable(year)) return 0;
  const seed = [...estonianPublicHolidays(year).map((h) => ({ ...h, kind: "public" })), ...defaultOccasions(year).map((h) => ({ ...h, kind: "occasion" }))];
  const rows = await q<{ id: string }>(
    `insert into holidays (business_id, day, name, kind, code)
     select $1, x.day::date, x.name, x.kind, x.code from jsonb_to_recordset($2::jsonb) as x(day text, name jsonb, kind text, code text)
      where not exists (select 1 from holidays h where h.business_id = $1 and h.code = x.code and h.day = x.day::date)
     on conflict do nothing
     returning id`,
    [businessId, JSON.stringify(seed)],
  );
  if (rows.length) {
    await q(`insert into audit (actor, entity, entity_id, action, after) values ('system', 'holiday', null, 'seed', $1::jsonb)`, [JSON.stringify({ business_id: businessId, year, rows: rows.length })]);
  }
  return rows.length;
}

type Row = { id: string; day: string; name: L10n; kind: HolidayKind; active: boolean; code: string | null };
const holidayOf = (r: Row): Holiday => ({ id: r.id, day: r.day, name: r.name ?? {}, kind: r.kind, active: r.active, own: r.code === null });
const COLS = "id, day::text as day, name, kind, active, code";
/** the order of a day's list: public holidays first, then by name */
const ORDER = "order by day, (kind = 'occasion'), name->>'en', id";

/** The years from `from` to `to` (at most three), each written if it was not. */
async function ensureRange(q: Querier, businessId: string, from: string, to: string) {
  const a = Number(from.slice(0, 4));
  const b = Math.min(Number(to.slice(0, 4)), a + 2);
  for (let y = a; y <= b; y++) await ensureYear(q, businessId, y);
}

/** The active days from `from` to `to`, both local dates and inclusive; the years read are written first. */
export async function holidaysBetween(q: Querier, businessId: string, from: string, to: string): Promise<Holiday[]> {
  if (!isLocalDate(from) || !isLocalDate(to) || to < from) return [];
  await ensureRange(q, businessId, from, to);
  const rows = await q<Row>(`select ${COLS} from holidays where business_id = $1 and active and day between $2::date and $3::date ${ORDER}`, [businessId, from, to]);
  return rows.map(holidayOf);
}

/** Every day of a year, on or off: «Настройки → Праздники». */
export async function listYear(q: Querier, businessId: string, year: number): Promise<Holiday[]> {
  if (!seedable(year)) return [];
  await ensureYear(q, businessId, year);
  const rows = await q<Row>(`select ${COLS} from holidays where business_id = $1 and day between $2::date and $3::date ${ORDER}`, [businessId, `${year}-01-01`, `${year}-12-31`]);
  return rows.map(holidayOf);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type HolidayCode = "not_found" | "seeded" | "exists" | "name" | "day";
export type HolidayResult = { ok: true } | { ok: false; code: HolidayCode };

/** Switch a day on or off. */
export async function setHolidayActive(q: Querier, businessId: string, actor: string, id: string, on: boolean): Promise<HolidayResult> {
  if (!UUID.test(String(id)) || !UUID.test(String(businessId))) return { ok: false, code: "not_found" };
  const [was] = await q<{ active: boolean }>("select active from holidays where id = $1 and business_id = $2", [id, businessId]);
  if (!was) return { ok: false, code: "not_found" };
  if (was.active === !!on) return { ok: true };
  await q("update holidays set active = $3 where id = $1 and business_id = $2", [id, businessId, !!on]);
  await q(`insert into audit (actor, entity, entity_id, action, before, after) values ($1, 'holiday', $2, 'update', $3::jsonb, $4::jsonb)`, [
    actor,
    id,
    JSON.stringify({ active: was.active }),
    JSON.stringify({ active: !!on }),
  ]);
  return { ok: true };
}

/** A name in three languages from what was typed: a language left empty takes the first one typed (ru, et, en). */
export function nameOf(typed: L10n | null | undefined): Required<L10n> | null {
  const clean = (s: unknown) =>
    String(s ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, HOLIDAY_NAME_MAX);
  const t = { ru: clean(typed?.ru), et: clean(typed?.et), en: clean(typed?.en) };
  const first = t.ru || t.et || t.en;
  if (!first) return null;
  return { ru: t.ru || first, et: t.et || first, en: t.en || first };
}

/** Renat's own day: an occasion, on. */
export async function addHoliday(q: Querier, businessId: string, actor: string, input: { day: string; name: L10n }): Promise<{ ok: true; id: string } | { ok: false; code: HolidayCode }> {
  if (!isLocalDate(input?.day) || !seedable(Number(input.day.slice(0, 4)))) return { ok: false, code: "day" };
  const name = nameOf(input.name);
  if (!name) return { ok: false, code: "name" };
  const rows = await q<{ id: string }>(
    `insert into holidays (business_id, day, name, kind, created_by) values ($1, $2::date, $3::jsonb, 'occasion', $4)
     on conflict do nothing returning id`,
    [businessId, input.day, JSON.stringify(name), UUID.test(actor) ? actor : null],
  );
  if (!rows.length) return { ok: false, code: "exists" };
  await q(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'holiday', $2, 'create', $3::jsonb)`, [actor, rows[0].id, JSON.stringify({ day: input.day, name, kind: "occasion" })]);
  return { ok: true, id: rows[0].id };
}

/** Delete a day Renat added; a seeded one is switched off instead («seeded»). */
export async function removeHoliday(q: Querier, businessId: string, actor: string, id: string): Promise<HolidayResult> {
  if (!UUID.test(String(id)) || !UUID.test(String(businessId))) return { ok: false, code: "not_found" };
  const [h] = await q<Row>(`select ${COLS} from holidays where id = $1 and business_id = $2`, [id, businessId]);
  if (!h) return { ok: false, code: "not_found" };
  if (h.code !== null) return { ok: false, code: "seeded" };
  await q("delete from holidays where id = $1", [id]);
  await q(`insert into audit (actor, entity, entity_id, action, before, business_id) values ($1, 'holiday', $2, 'delete', $3::jsonb, $4)`, [actor, id, JSON.stringify({ day: h.day, name: h.name, kind: h.kind, active: h.active }), businessId]);
  return { ok: true };
}


/**
 * The reminder a month ahead (Review Focus 4): in the morning on the
 * salon's clock (HOLIDAY_NOTICE), for each active day exactly HOLIDAY_NOTICE.leadDays ahead, each
 * active barber with an active login who is still on the schedule that day
 * gets one bell entry per login, and one push per login that has a phone
 * and wants `holiday_ahead`. Once per holiday and barber (holiday_notices),
 * however often the cron runs; a day the cron missed is not caught up the
 * day after (the day ahead has moved on). One statement per holiday, so a
 * barber is marked told only together with what tells him. `push`: queue
 * the pushes (the deployment can send them). The pushes queued.
 */
export async function holidayNotices(q: Querier, business: { id: string; timezone: string }, now = Date.now(), o: { push?: boolean } = {}): Promise<number> {
  const local = localParts(now, business.timezone);
  if (local.time < HOLIDAY_NOTICE.at || local.time >= HOLIDAY_NOTICE.until) return 0;
  const day = addDays(local.date, HOLIDAY_NOTICE.leadDays);
  let pushed = 0;
  for (const h of await holidaysBetween(q, business.id, day, day)) {
    const payload: HolidayPayload = { holidayId: h.id, day: h.day, name: h.name };
    const [r] = await q<{ pushed: number }>(
      `with told as (
         insert into holiday_notices (holiday_id, staff_id)
         select $2, s.id from staff s
          where s.business_id = $1 and s.active and (s.schedule_until is null or s.schedule_until >= $3::date)
            and exists (select 1 from member_logins u where u.staff_id = s.id and u.business_id = $1 and u.active)
         on conflict do nothing
         returning staff_id
       ), logins as (
         select u.id, u.locale, coalesce((u.notify ->> 'holiday_ahead')::boolean, $6::boolean) as wants,
                exists (select 1 from push_subscriptions p where p.user_id = u.id and p.retired_at is null) as phone
           from member_logins u join told t on t.staff_id = u.staff_id
          where u.business_id = $1 and u.active
       ), bell_rows as (
         insert into bell (business_id, user_id, kind, payload, created_at)
         select $1, l.id, 'holiday_ahead', $4::jsonb, $5 from logins l
         returning 1
       ), push_rows as (
         insert into notifications (business_id, channel, kind, recipient, user_id, locale, payload, send_at)
         select $1, 'push', 'holiday_ahead', l.id::text, l.id, l.locale, $4::jsonb, $5 from logins l
          where $7::boolean and l.wants and l.phone
         returning 1
       )
       select (select count(*) from push_rows)::int as pushed, (select count(*) from bell_rows)::int as rang`,
      [business.id, h.id, h.day, JSON.stringify(payload), new Date(now), DEFAULT_ON.holiday_ahead, o.push ?? true],
    );
    pushed += r?.pushed ?? 0;
  }
  return pushed;
}
