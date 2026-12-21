-- 063_location_email_clear.sql: REMPIRE's salon e-mail, info@rempire.me,
-- goes. Migration 050 filled it in from Altegio's letters, but the address
-- does not exist (the domain is not registered: docs/launch.md), so a client
-- who wrote to it got nothing back.
--
-- Dim, 21.12.2026: in its place the letters and the visit page offer a chat
-- with the salon's Instagram (locations.instagram, src/lib/instagram.ts).
-- With the e-mail '' they show no e-mail row. Renat can still type a real
-- address in «Настройки → Контакты»; this touches only the one that never
-- worked.
--
-- Never edit this file once it has run anywhere; add a new one.

update locations
   set email = ''
 where email = 'info@rempire.me';
