-- 060_memberships.sql: one login, several businesses (docs/multi-business.md,
-- M1; kickoff decision 39). A person keeps one login (users: e-mail,
-- password, Google, name, language) and has one membership per business he
-- works in: his role, his barber there, his rights, his notification
-- switches. Owners are members of every business they own; everyone else
-- only of the businesses an owner adds him to.
--
--   memberships            the per-business half of a login. Filled from
--                          today's users rows, one per login. A login deleted
--                          before this (048) gets a removed membership, so the
--                          change history still names it.
--   memberships.removed_at «Удалить вход» in one business: the login leaves
--                          that business's lists. The users row is tombstoned
--                          (048) only when no membership is left.
--   memberships.staff_id   his barber row in THAT business: a composite key
--                          on staff (id, business_id) makes the database
--                          refuse another business's barber.
--   sessions.business_id   the business this device has open (the switch).
--   member_logins          a view: a users row joined with one membership,
--                          with the columns the code read from users before
--                          (business_id, role, staff_id, rights, notify, …).
--                          Every read of «the logins of a business» reads it.
--
-- users.business_id, role, staff_id, the rights, notify and bell_seen_at
-- stay until a later migration drops them (docs/multi-business.md, «051»:
-- only after this one has run on staging). Until then a trigger copies what
-- an old writer (a seed, a tool, a test) puts there into the membership of
-- users.business_id, and a second one copies the app's writes to that
-- membership back onto the users row, so an old reader sees what the app
-- sees. A membership in any other business has no copy there.
--
-- Never edit this file once it has run anywhere; add a new one.

alter table staff add constraint staff_id_business_uq unique (id, business_id);

create table memberships (
  user_id       uuid not null references users (id) on delete cascade,
  business_id   uuid not null references businesses (id),
  role          text not null default 'staff' check (role in ('owner', 'admin', 'staff')),
  staff_id      uuid,
  rights_preset text check (rights_preset in ('SM', 'VW', 'SP', 'AD', 'RC', 'CC', 'AC', 'MG', 'OW')),
  rights        text[],
  rights_values jsonb not null default '{}',
  notify        jsonb not null default '{}'::jsonb check (jsonb_typeof(notify) = 'object'),
  bell_seen_at  timestamptz,
  -- the switch opens the business used last
  last_used_at  timestamptz,
  -- «Выключить» in this business. users.active stays «may log in at all»:
  -- true while any membership is on (src/lib/auth/login.ts, setUserActive)
  active        boolean not null default true,
  removed_at    timestamptz,
  created_at    timestamptz not null default now(),
  primary key (user_id, business_id),
  foreign key (staff_id, business_id) references staff (id, business_id)
);
create index memberships_business_idx on memberships (business_id);
create index memberships_staff_idx on memberships (staff_id) where staff_id is not null;

insert into memberships (user_id, business_id, role, staff_id, rights_preset, rights, rights_values, notify, bell_seen_at, last_used_at, active, removed_at, created_at)
select id, business_id, role, staff_id, rights_preset, rights, rights_values, notify, bell_seen_at, last_login_at, active, deleted_at, created_at
  from users;

alter table sessions add column business_id uuid references businesses (id);
update sessions s set business_id = u.business_id from users u where u.id = s.user_id;

create view member_logins as
select u.id, m.business_id, u.email, u.name, u.password_hash, u.google_sub, m.role, m.staff_id, u.locale,
       (u.active and m.active and m.removed_at is null) as active,
       u.created_at, u.updated_at, u.last_login_at,
       m.rights_preset, m.rights, m.rights_values, m.notify, m.bell_seen_at,
       u.favourites, u.client_columns,
       coalesce(u.deleted_at, m.removed_at) as deleted_at, u.deleted_was,
       m.last_used_at, m.removed_at, m.active as member_active
  from users u join memberships m on m.user_id = u.id;

-- An old writer's users row → its membership in users.business_id. An
-- update copies only the columns it changed, so it never puts back a value
-- the app has since changed in the membership.
create function users_to_membership() returns trigger language plpgsql as $$
begin
  -- a copy made by membership_to_users below is not copied back
  if new.business_id is null or pg_trigger_depth() > 1 then
    return new;
  end if;
  if tg_op = 'INSERT' then
    insert into memberships (user_id, business_id, role, staff_id, rights_preset, rights, rights_values, notify, bell_seen_at, created_at)
    values (new.id, new.business_id, new.role, new.staff_id, new.rights_preset, new.rights, new.rights_values, new.notify, new.bell_seen_at, new.created_at)
    on conflict (user_id, business_id) do nothing;
    return new;
  end if;
  insert into memberships (user_id, business_id, role, staff_id, rights_preset, rights, rights_values, notify, bell_seen_at)
  values (new.id, new.business_id, new.role, new.staff_id, new.rights_preset, new.rights, new.rights_values, new.notify, new.bell_seen_at)
  on conflict (user_id, business_id) do update set
    role          = case when new.role is distinct from old.role then new.role else memberships.role end,
    staff_id      = case when new.staff_id is distinct from old.staff_id then new.staff_id else memberships.staff_id end,
    rights_preset = case when new.rights_preset is distinct from old.rights_preset then new.rights_preset else memberships.rights_preset end,
    rights        = case when new.rights is distinct from old.rights then new.rights else memberships.rights end,
    rights_values = case when new.rights_values is distinct from old.rights_values then new.rights_values else memberships.rights_values end,
    notify        = case when new.notify is distinct from old.notify then new.notify else memberships.notify end,
    bell_seen_at  = case when new.bell_seen_at is distinct from old.bell_seen_at then new.bell_seen_at else memberships.bell_seen_at end;
  return new;
end
$$;

create trigger users_to_membership_ins after insert on users
  for each row execute function users_to_membership();
create trigger users_to_membership_upd after update of role, staff_id, rights_preset, rights, rights_values, notify, bell_seen_at on users
  for each row execute function users_to_membership();

-- The app's write to the membership in users.business_id → the users row.
create function membership_to_users() returns trigger language plpgsql as $$
begin
  if pg_trigger_depth() > 1 then
    return new;
  end if;
  update users
     set role = new.role, staff_id = new.staff_id, rights_preset = new.rights_preset, rights = new.rights,
         rights_values = new.rights_values, notify = new.notify, bell_seen_at = new.bell_seen_at
   where id = new.user_id and business_id = new.business_id
     and (role, staff_id, rights_preset, rights, rights_values, notify, bell_seen_at)
         is distinct from (new.role, new.staff_id, new.rights_preset, new.rights, new.rights_values, new.notify, new.bell_seen_at);
  return new;
end
$$;

create trigger membership_to_users_ins after insert on memberships
  for each row execute function membership_to_users();
create trigger membership_to_users_upd after update of role, staff_id, rights_preset, rights, rights_values, notify, bell_seen_at on memberships
  for each row execute function membership_to_users();
