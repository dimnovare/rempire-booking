-- 055_barbers_see_salon.sql: every barber sees the whole salon's day
-- (round 20, board 7; Dim 14.12.2026: barbers check their colleagues'
-- days too, so «Весь салон» is on for them by default).
--
--   journal.staff  «Просматривать расписание и записи сотрудников»: a
--                  barber's login was written with his own column only.
--                  A login still on that default (its value is exactly
--                  its own column) gets «all». One narrowed or widened by
--                  hand on «Доступ» keeps what was chosen there.
--
-- What a barber sees of a colleague is cut on the server
-- (src/lib/barber/salon.ts): time, service, client's name, status; never a
-- phone, a note or a sum; read only. A login with no set yet gets «all» at
-- its next read (legacyRights). Each login changed gets one audit row, as a
-- save on «Доступ» writes.
--
-- Never edit this file once it has run anywhere; add a new one.

with given as (
  select u.id, u.role, u.rights_preset as preset, u.rights
    from users u
   where u.role = 'staff'
     and u.rights is not null
     and u.staff_id is not null
     and u.rights_values -> 'journal.staff' = jsonb_build_array(u.staff_id::text)
),
changed as (
  update users u
     set rights_values = jsonb_set(u.rights_values, '{journal.staff}', '"all"'::jsonb),
         rights = (select array_agg(distinct x order by x) from unnest(g.rights || array['journal.staff']) as x),
         updated_at = now()
    from given g
   where u.id = g.id
  returning u.id
)
insert into audit (actor, entity, entity_id, action, before, after)
select 'migration', 'user', g.id, 'rights',
       jsonb_build_object('preset', g.preset, 'role', g.role),
       jsonb_build_object('preset', g.preset, 'role', g.role,
                          'on', (select coalesce(jsonb_agg(k), '[]'::jsonb) from unnest(array['journal.staff']) as k where not (k = any(g.rights))),
                          'off', '[]'::jsonb, 'values', jsonb_build_object('journal.staff', 'all'))
  from given g
  join changed c on c.id = g.id;
