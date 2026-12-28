-- 066_barbers_visit_length.sql: a barber changes how long his own visit is,
-- and which services are in it. Renat, 28.12.2026, asked about both («1. Да.
-- 2. Да.»), as his barbers have it in Altegio today. The price list, a
-- barber's prices and his usual times stay Renat's
-- (056_barbers_prices_by_renat.sql).
--
-- In the rights (020_rights.sql) that is «Изменять длительность»
-- (visit.edit.duration), built with this change, and «Изменять состав услуг»
-- (visit.edit.services): both go on for every «Специалист» login that may
-- change a visit at all (visit.edit). A barber's login reaches his own
-- column only, so these are his own visits.
--
-- Renat can take either from one barber by hand on «Доступ». A barber's
-- login added later starts with both (src/lib/auth/rights-store.ts,
-- legacyRights). Each login changed gets one audit row, as a save on
-- «Доступ» writes, so the rights' history shows the change. A login's
-- rights are its membership's since 060; the trigger there copies them to
-- its users row.
--
-- Never edit this file once it has run anywhere; add a new one.

with keys(k) as (values ('visit.edit.duration'), ('visit.edit.services')),
barbers as (
  select m.user_id, m.business_id, m.role, m.rights
    from memberships m
   where m.rights_preset = 'SP'
     and m.rights is not null
     and 'visit.edit' = any(m.rights)
     and not m.rights @> array['visit.edit.duration', 'visit.edit.services']::text[]
),
changed as (
  -- the set in its usual order, each right once
  update memberships m
     set rights = (select array_agg(distinct r order by r) from unnest(b.rights || array['visit.edit.duration', 'visit.edit.services']::text[]) r)
    from barbers b
   where m.user_id = b.user_id and m.business_id = b.business_id
  returning m.user_id, m.business_id
)
insert into audit (actor, entity, entity_id, action, before, after, business_id)
select 'migration', 'user', b.user_id, 'rights',
       jsonb_build_object('preset', 'SP', 'role', b.role),
       jsonb_build_object('preset', 'SP', 'role', b.role,
                          'on', (select jsonb_agg(k order by k) from keys where not k = any(b.rights)),
                          'off', '[]'::jsonb,
                          'values', '{}'::jsonb),
       b.business_id
  from barbers b
  join changed c on c.user_id = b.user_id and c.business_id = b.business_id;
