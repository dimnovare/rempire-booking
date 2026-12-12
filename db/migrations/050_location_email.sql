-- 050_location_email.sql: the salon's e-mail address, shown to clients in
-- the letters' «how to find us», under the phone (Dim, decision page round
-- 19, 12.12.2026). Renat edits it in «Настройки → Контакты»
-- (src/lib/admin/location.ts).
--
--   email   as typed; '' for none, and then the letters have no such line.
--
-- REMPIRE's own address is filled in where the field is still empty (the
-- business with slug «rempire»). It is the salon's public contact address.
--
-- Never edit this file once it has run anywhere; add a new one.

alter table locations
  add column email text not null default '' check (length(email) <= 200);

update locations l
   set email = 'info@rempire.me'
  from businesses b
 where b.id = l.business_id and b.slug = 'rempire' and l.email = '';
