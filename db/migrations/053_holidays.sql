-- 053_holidays.sql: holidays and the salon's own days (round 20, board 6;
-- Dim and Renat, 14.12.2026; docs/superpowers/specs/2026-12-14-round20-design.md § 6).
--
-- holidays: one row per day and salon. Two kinds:
--   public    Estonia's public holidays, worked out per year by the code
--             (src/lib/holidays.ts: the fixed days, Good Friday, Easter
--             Sunday, Pentecost) and written for a year the first time
--             that year is read, so Renat can switch one off;
--   occasion  a day that sells: Valentine's, 08.03, Mother's Day, Father's
--             Day and 31.12 come seeded and on; Renat adds his own.
--   name        {ru, et, en}; a day Renat adds has the same name in each
--               language unless he typed another.
--   code        the key of a day the code seeds (new_year, easter,
--               valentine, …): it is never seeded twice, whatever its
--               words become. Null for a day Renat added: only those can be
--               deleted; a seeded one is switched off instead.
--   active      off: no ring in the calendars, no name in the day headers,
--               no reminder.
--   created_by  the login that added it; null for a seeded day.
--
-- holiday_notices: the reminder a month ahead (push `holiday_ahead` and the
-- bell), once per holiday and barber however often the cron runs that
-- morning (src/lib/holidays.ts, holidayNotices).
--
-- Never edit this file once it has run anywhere; add a new one.

create table holidays (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id),
  day         date not null,
  name        jsonb not null check (jsonb_typeof(name) = 'object'),
  kind        text not null check (kind in ('public', 'occasion')),
  code        text check (code is null or length(code) between 1 and 40),
  active      boolean not null default true,
  created_by  uuid,
  created_at  timestamptz not null default now()
);
create unique index holidays_name_once on holidays (business_id, day, kind, (name->>'en'));
create unique index holidays_code_once on holidays (business_id, day, code) where code is not null;
create index holidays_day_idx on holidays (business_id, day);

create table holiday_notices (
  holiday_id uuid not null references holidays (id) on delete cascade,
  staff_id   uuid not null references staff (id),
  created_at timestamptz not null default now(),
  primary key (holiday_id, staff_id)
);
