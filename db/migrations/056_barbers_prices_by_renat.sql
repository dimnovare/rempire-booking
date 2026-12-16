-- 056_barbers_prices_by_renat.sql: a barber no longer changes his prices,
-- his services or their times; Renat does. On his questions page (set 4.2,
-- read 16.12.2026) Renat corrected his answer of 18.11
-- (030_barbers_change_own.sql): «я меняю цены, услуги и время для
-- барберов». Dim, 16.12.2026: do as Renat wrote.
--
-- In the rights (020_rights.sql) that is «Изменять услуги сотрудников и их
-- длительность» (services.staff) and the switch of its group «Услуги»
-- (group:services), which 030 turned on for every barber's login: both go
-- off on every «Специалист» login that has either. A barber's login used
-- the group for nothing else (the section «Услуги» is the admin's, which a
-- barber never opens). «Изменять график работы…» (journal.schedule) stays:
-- a barber still changes his own schedule, vacation and days off himself.
--
-- Renat can still give one barber the right by hand on «Доступ». A
-- barber's login added later starts without it (src/lib/auth/rights-store.ts,
-- legacyRights). A price request still waiting is answered as before.
-- Each login changed gets one audit row, as a save on «Доступ» writes, so
-- the rights' history shows the change.
--
-- Never edit this file once it has run anywhere; add a new one.

with keys(k) as (values ('group:services'), ('services.staff')),
barbers as (
  select u.id, u.role, u.rights
    from users u
   where u.rights_preset = 'SP'
     and u.rights is not null
     and u.rights && array['group:services', 'services.staff']::text[]
),
changed as (
  -- array_remove keeps the order and leaves an empty set empty, never null (null is «no set yet»)
  update users u
     set rights = array_remove(array_remove(b.rights, 'group:services'), 'services.staff'),
         updated_at = now()
    from barbers b
   where u.id = b.id
  returning u.id
)
insert into audit (actor, entity, entity_id, action, before, after)
select 'migration', 'user', b.id, 'rights',
       jsonb_build_object('preset', 'SP', 'role', b.role),
       jsonb_build_object('preset', 'SP', 'role', b.role,
                          'on', '[]'::jsonb,
                          'off', (select jsonb_agg(k order by k) from keys where k = any(b.rights)),
                          'values', '{}'::jsonb)
  from barbers b
  join changed c on c.id = b.id;
