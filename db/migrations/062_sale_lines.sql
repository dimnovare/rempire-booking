-- 062_sale_lines.sql: several products in one sale (Dim, 19.12.2026,
-- boards «Several products in one sale» and «Клиенту / Себе», A).
--
--   product_sales.sale_ref   the sale a row belongs to: the ref the phone
--                            (or the admin's drawer) made before the first
--                            send. Each product stays its own row, so
--                            commission, invoices and reports go on per
--                            product; the rows of one sale share the mode
--                            («Клиенту» or «Себе» for all of it), go to the
--                            shop as one order (its ref is sale_ref) and
--                            are undone or sent again together.
--                            Null: a row from before, its own sale (ref).
--                            The first row's ref is sale_ref itself, the
--                            others sale_ref-2, -3 …
alter table product_sales add column if not exists sale_ref text check (sale_ref is null or sale_ref ~ '^[A-Za-z0-9_-]{8,64}$');
create index if not exists product_sales_sale_ref_idx on product_sales (sale_ref) where sale_ref is not null;
