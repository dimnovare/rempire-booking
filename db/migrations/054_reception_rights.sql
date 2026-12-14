-- 054_reception_rights.sql: «Ресепшн» and «Счета и компании» (round 20,
-- docs/superpowers/specs/2026-12-14-round20-design.md, section 3).
--
--   rights_preset     takes «RC», «Ресепшн»: a ninth preset, ours, for
--                     the shared desk computer every barber uses
--                     (src/lib/auth/rights-catalogue.ts, presetRights:
--                     «Администратор» without money and setup).
--                     users.role follows it as «admin».
--   finance.invoices  «Счета и компании», new in the group «Финансы»: the
--                     door of «Счета» (src/lib/auth/current.ts,
--                     requireInvoices). Until now every login of the
--                     salon's side opened it (requireAdmin). A login whose
--                     set was written before this, under «Владелец»,
--                     «Менеджер», «Бухгалтер» or «Администратор», keeps
--                     it: it gets the right, and the group's switch it
--                     needs. Nobody else: a new «Ресепшн» starts without.
--
-- A login with no set yet gets its set at its next read (legacyRights):
-- the owner's and the front desk's have the right there. Each login
-- changed gets one audit row, as a save on «Доступ» writes, so the
-- rights' history shows it.
--
-- Never edit this file once it has run anywhere; add a new one.

alter table users drop constraint if exists users_rights_preset_check;
alter table users add constraint users_rights_preset_check check (rights_preset in ('SM', 'VW', 'SP', 'AD', 'RC', 'CC', 'AC', 'MG', 'OW'));

with given as (
  select u.id, u.role, u.rights_preset as preset, u.rights
    from users u
   where u.rights is not null
     and u.rights_preset in ('OW', 'MG', 'AC', 'AD')
     and not (u.rights @> array['group:finance', 'finance.invoices']::text[])
),
changed as (
  update users u
     set rights = (select array_agg(distinct x order by x) from unnest(g.rights || array['group:finance', 'finance.invoices']) as x),
         updated_at = now()
    from given g
   where u.id = g.id
  returning u.id
)
insert into audit (actor, entity, entity_id, action, before, after)
select 'migration', 'user', g.id, 'rights',
       jsonb_build_object('preset', g.preset, 'role', g.role),
       jsonb_build_object('preset', g.preset, 'role', g.role,
                          'on', (select jsonb_agg(k order by k) from unnest(array['group:finance', 'finance.invoices']) as k where not (k = any(g.rights))),
                          'off', '[]'::jsonb, 'values', '{}'::jsonb)
  from given g
  join changed c on c.id = g.id;
