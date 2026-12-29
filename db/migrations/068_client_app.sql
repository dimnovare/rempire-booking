-- 068_client_app.sql: the client's own app (Dim, 29.12.2026): «Мои записи»,
-- one row a phone with its three switches, and notifications about a visit
-- the salon moved, cancelled or wrote in. The rules are in
-- src/lib/client-session.ts, src/lib/client-push.ts and docs/client-app.md.
--
-- 1. client_sessions: a phone that signed in with a code sent to a number.
--      token_hash   sha-256 of the cookie's token; the token itself is
--                   nowhere but in that browser;
--      phone_e164   the number the code went to. The session holds the
--                   NUMBER, never a client: whose visits it opens is asked
--                   each time, by the card that has this number then. A
--                   number no card has opens an empty list (so signing in
--                   tells nobody whether a number is a client's), and a card
--                   whose number changed, or that was anonymised, is out of
--                   the old number's reach at once.
--    013's rule stands: anyone can book with somebody else's number, so a
--    visit's link opens that visit alone. Only a code proves a number.
--
-- 2. client_phones: one browser of a client in one business, by its push
--    address, with its three switches («Настроить» on the visit page):
--      visits_on     his visits: the reminder, a move, a cancel, a visit
--                    the salon wrote in, a message written to him by hand;
--      greetings_on  the birthday, the invitation after a missed visit, the
--                    request for a review;
--      news_on       the salon's messages to many: off until he turns it on;
--      session_id    the sign-in of this browser, while it has one: then it
--                    hears of every visit of that number, not only of those
--                    it was turned on for (client_push_subscriptions, 013).
--
-- 3. client_visit_phones: the phones that may hear of a visit, by either
--    way, with the switches. A phone can be in it twice for one visit (its
--    link and its sign-in): whoever sends takes each address once.
--
-- 4. booking_codes.purpose: «signin» for a code of «Мои записи». A code of
--    one purpose never works for the other, and the day's cap is counted
--    apart, so signing in never uses up the codes of new clients' bookings.
--
-- Never edit this file once it has run anywhere; add a new one.

create table client_sessions (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id),
  token_hash  text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  phone_e164  text not null check (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  created_at  timestamptz not null default now(),
  -- the last day it was used (moved at most once a day)
  seen_at     timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index client_sessions_phone_idx on client_sessions (business_id, phone_e164);
create index client_sessions_expires_idx on client_sessions (expires_at);

create table client_phones (
  endpoint       text not null check (length(endpoint) between 20 and 2000),
  business_id    uuid not null references businesses (id),
  p256dh         text not null check (length(p256dh) between 1 and 255),
  auth           text not null check (length(auth) between 1 and 255),
  label          text not null default '' check (length(label) <= 100),
  session_id     uuid references client_sessions (id) on delete set null,
  visits_on      boolean not null default true,
  greetings_on   boolean not null default true,
  news_on        boolean not null default false,
  created_at     timestamptz not null default now(),
  -- the last time the push service accepted a push to it
  last_ok_at     timestamptz,
  -- 'gone' (the push service said so) or 'user' (turned off on the phone)
  retired_at     timestamptz,
  retired_reason text,
  primary key (endpoint, business_id)
);
create index client_phones_session_idx on client_phones (session_id) where retired_at is null;

-- the phones that are on already keep what they had: their visits' messages and the greetings
insert into client_phones (endpoint, business_id, p256dh, auth, label, created_at, last_ok_at)
select distinct on (endpoint, business_id) endpoint, business_id, p256dh, auth, label, created_at, last_ok_at
  from client_push_subscriptions
 where retired_at is null
 order by endpoint, business_id, created_at desc;

create view client_visit_phones as
  select s.appointment_id, p.endpoint, p.p256dh, p.auth, p.created_at, p.visits_on, p.greetings_on, p.news_on
    from client_push_subscriptions s
    join client_phones p on p.endpoint = s.endpoint and p.business_id = s.business_id and p.retired_at is null
   where s.retired_at is null
  union all
  select a.id, p.endpoint, p.p256dh, p.auth, p.created_at, p.visits_on, p.greetings_on, p.news_on
    from client_phones p
    join client_sessions s on s.id = p.session_id and s.expires_at > now()
    join clients k on k.business_id = s.business_id and k.phone_e164 = s.phone_e164 and k.anonymised_at is null
    join appointments a on a.business_id = s.business_id and a.client_id in (k.id, k.merged_into)
   where p.retired_at is null;

alter table booking_codes add column purpose text not null default 'book' check (purpose in ('book', 'signin'));
