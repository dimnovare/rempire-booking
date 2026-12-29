-- 067_barbers_visit_price.sql: a barber changes what a service costs in one
-- visit, as his login lets him in Altegio today (Dim, 29.12.2026: the
-- barbers' way of working stays as it is there). The price list, a barber's
-- prices and his usual times stay Renat's
-- (056_barbers_prices_by_renat.sql).
--
-- In the rights (020_rights.sql) that is «Изменять стоимость услуг»
-- (visit.edit.price), built with this change: it goes on for every
-- «Специалист» login that may change a visit at all (visit.edit). The other
-- roles have had it in their sets since they were made, as Altegio's list
-- gives it to them.
--
-- Renat can take it from one barber by hand on «Доступ». A barber's login
-- added later starts with it (src/lib/auth/rights-store.ts, legacyRights).
-- Each login changed gets one audit row, as a save on «Доступ» writes, so
-- the rights' history shows the change. A login's rights are its
-- membership's since 060; the trigger there copies them to its users row.
--
-- Never edit this file once it has run anywhere; add a new one.

with barbers as (
  select m.user_id, m.business_id, m.role, m.rights
    from memberships m
   where m.rights_preset = 'SP'
     and m.rights is not null
     and 'visit.edit' = any(m.rights)
     and not 'visit.edit.price' = any(m.rights)
),
changed as (
  -- the set in its usual order, each right once
  update memberships m
     set rights = (select array_agg(distinct r order by r) from unnest(b.rights || 'visit.edit.price'::text) r)
    from barbers b
   where m.user_id = b.user_id and m.business_id = b.business_id
  returning m.user_id, m.business_id
)
insert into audit (actor, entity, entity_id, action, before, after, business_id)
select 'migration', 'user', b.user_id, 'rights',
       jsonb_build_object('preset', 'SP', 'role', b.role),
       jsonb_build_object('preset', 'SP', 'role', b.role,
                          'on', '["visit.edit.price"]'::jsonb,
                          'off', '[]'::jsonb,
                          'values', '{}'::jsonb),
       b.business_id
  from barbers b
  join changed c on c.user_id = b.user_id and c.business_id = b.business_id;
