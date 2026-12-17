-- 061_business_profile.sql: what a business is, beyond its name
-- (docs/multi-business.md, M3–M5).
--
--   businesses.kind          barber, tattoo, beauty, other: the staff word
--                            («Барбер», «Тату-мастер», «Мастер») and the
--                            ready service list follow it. REMPIRE: barber.
--   businesses.status        draft while «Добавить бизнес» is not finished:
--                            its link shows «Запись скоро откроется» and it
--                            is not bookable. «Открыть запись» makes it open.
--                            REMPIRE: open.
--   businesses.setup_step    the wizard's last saved step (1–6), so leaving
--                            at step 3 and coming back resumes at step 3.
--   businesses.brand_colour  its one main colour on its booking page
--                            (round 16, «look»: its own logo and one colour);
--                            null = REMPIRE's yellow.
--   businesses.shop_sales    shop products in the barber app (round 16,
--                            «shop»: a switch per business, off for a new
--                            one). REMPIRE keeps SHOP_SALES (the env).
--   businesses.issuer_from   step 2's «Компания в счетах»: null = its own
--                            company (Счета → Настройки), or another
--                            business whose company it uses («Как у REMPIRE»).
--   business_hosts           a business's own domain, later (M8). REMPIRE's
--                            two hosts are not rows: SITE_URL and STAFF_URL
--                            name them (src/lib/hosts.ts). The neutral
--                            booking domain is not a row either:
--                            PLATFORM_HOST, where the path's first part
--                            names the business.
--   staff.person_id          one person in two businesses (M6, «Работает
--                            также в»): his staff rows share it, the first
--                            row's id. Null: a row of its own. Slots leave
--                            out the times he is booked in his other rows
--                            (src/lib/availability.ts), and a booking locks
--                            all of them (src/lib/booking.ts).
--
-- Logo, address, phone and e-mail stay on the business's one location
-- (028, 031, 034, 050).
--
-- Never edit this file once it has run anywhere; add a new one.

alter table businesses add column kind text not null default 'barber' check (kind in ('barber', 'tattoo', 'beauty', 'other'));
alter table businesses add column status text not null default 'open' check (status in ('draft', 'open'));
alter table businesses add column setup_step smallint not null default 0 check (setup_step between 0 and 6);
alter table businesses add column brand_colour text check (brand_colour is null or brand_colour ~ '^#[0-9a-f]{6}$');
alter table businesses add column shop_sales boolean;
alter table businesses add column issuer_from uuid references businesses (id);
alter table businesses add column created_by uuid references users (id) on delete set null;

create table business_hosts (
  host        text primary key check (host = lower(host) and length(host) between 3 and 253),
  business_id uuid not null references businesses (id),
  purpose     text not null check (purpose in ('booking', 'staff')),
  status      text not null default 'pending' check (status in ('pending', 'verified')),
  created_at  timestamptz not null default now()
);
create index business_hosts_business_idx on business_hosts (business_id);

alter table staff add column person_id uuid references staff (id) on delete set null;
create index staff_person_idx on staff (person_id) where person_id is not null;
