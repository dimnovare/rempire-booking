-- 052_staff_commission.sql: each barber's own % on the products he sells to
-- a client (round 20, board 5; docs/superpowers/specs/2026-12-14-round20-design.md
-- § 5). Renat wants to reward the barbers who sell more: his own % for each,
-- from a day on, with the history kept.
--
--   bp          the barber's share in basis points (1700 = 17 %), 0–50 %,
--               the bounds of the salon's own settings.commission_bp;
--   valid_from  the salon's local day it starts on. A change is a new row
--               from its own day, and the row before ends the day before
--               (the chair_rents pattern, 010). The same day again replaces
--               that row's % (a typo);
--   created_by  the login that set it.
--
-- A barber with no row takes the salon's settings.commission_bp. A sale
-- keeps the % and the cents it was made with (product_sales.commission_bp,
-- commission_cents): only setCommission() (src/lib/billing/commission.ts)
-- counts sales again, and only back to the 1st of the current month and
-- never into what an issued invoice already billed.
--
-- Never edit this file once it has run anywhere; add a new one.

create table staff_commission (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id),
  staff_id    uuid not null references staff (id),
  bp          int not null check (bp between 0 and 5000),
  valid_from  date not null,
  created_by  uuid references users (id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (staff_id, valid_from)
);
create index staff_commission_business_idx on staff_commission (business_id, staff_id, valid_from desc);
