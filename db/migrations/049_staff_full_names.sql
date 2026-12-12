-- 049_staff_full_names.sql: the barbers under their name and surname, as
-- the booking widget REMPIRE's clients know shows them (Dim, decision page
-- round 19, 12.12.2026). staff.display_name holds the whole name: the
-- booking page, the letters, the journal and the barber app all read it.
--
-- Only REMPIRE (the business with slug «rempire»), and only a barber whose
-- name is still the bare first name the demo seed and the first set-up
-- wrote: a name Renat has since changed in «Сотрудники» stays as he wrote
-- it. The slugs stay (the «book now» links on rempire.ee: /{locale}?b=…).
-- The names are public on rempire.ee.
--
-- Never edit this file once it has run anywhere; add a new one.

update staff s
   set display_name = x.full_name
  from (values
         ('Jevgeni', 'Jevgeni Hair'),
         ('Slava', 'Slava Krasytel'),
         ('Renat', 'Renat Gayanov'),
         ('Valentin', 'Valentin Nachinov'),
         ('Milena', 'Milena Orehhova')
       ) as x(first_name, full_name),
       businesses b
 where b.id = s.business_id
   and b.slug = 'rempire'
   and s.display_name = x.first_name;
