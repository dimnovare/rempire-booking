-- 051_booking_code.sql: an SMS code for a number the salon has not seen
-- (Renat's choice, 12.12.2026: fake online bookings block the barbers'
-- time; a code only for new numbers, regulars notice nothing, about three
-- cents a new client). The rules are in src/lib/booking-code.ts and
-- docs/client-flow.md, «The code for a new number».
--
-- 1. booking_codes: one row for each code sent. Nothing in it is readable:
--      phone_hash   HMAC of the number (E.164), keyed with review_salt (035),
--                   so the codes a number got can be counted, and the
--                   number itself is never kept;
--      ip_hash      the sender's address as booking_limit keeps it (041): an
--                   HMAC of it and the salon's day; null when the address is
--                   not counted (none, or this machine itself);
--      request_key  the booking request the code was sent for: the
--                   Idempotency-Key of its «Book», which the client holds;
--      code_hash    HMAC of the number, that key, the request's services,
--                   barber and start, and the code, keyed with review_salt:
--                   never the code itself;
--      attempts     wrong tries; at 5 the code is dead;
--      dead_at      replaced by a newer code, or out of tries;
--      used_at      the visit it booked (appointment_id).
--    A code lives 10 minutes. The rows are also the spend log of the limits
--    (3 codes a number and 5 an address an hour, 60 a salon a day); rows
--    older than two days are deleted on the way.
--
-- 2. appointments.phone_unconfirmed: the visit was booked online for a new
--    number that got no code, because none could be sent (the salon's day
--    of codes used up, SMS not set up, the provider refused). The admin's
--    visit card and the barber's visit sheet say «номер не подтверждён».
--
-- The switch «Код по SMS для новых номеров» is businesses.settings
-- .sms_code_on (src/lib/settings.ts), on unless switched off.
--
-- Never edit this file once it has run anywhere; add a new one.

create table booking_codes (
  id             uuid primary key default gen_random_uuid(),
  business_id    uuid not null references businesses (id),
  phone_hash     text not null check (phone_hash ~ '^[0-9a-f]{64}$'),
  ip_hash        text check (ip_hash is null or ip_hash ~ '^[0-9a-f]{64}$'),
  request_key    text not null check (length(request_key) between 16 and 200),
  code_hash      text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  created_at     timestamptz not null,
  expires_at     timestamptz not null,
  attempts       int not null default 0 check (attempts >= 0),
  dead_at        timestamptz,
  used_at        timestamptz,
  appointment_id uuid references appointments (id) on delete set null
);
create index booking_codes_phone_idx on booking_codes (business_id, phone_hash, created_at desc);
create index booking_codes_ip_idx on booking_codes (business_id, ip_hash, created_at) where ip_hash is not null;
create index booking_codes_at_idx on booking_codes (business_id, created_at);

alter table appointments add column phone_unconfirmed boolean not null default false;
