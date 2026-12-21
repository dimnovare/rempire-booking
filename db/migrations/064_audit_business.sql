-- 064_audit_business.sql: every change-log row belongs to one business.
--
-- «Изменения данных» (src/lib/admin/change-log.ts) read every row of
-- `audit`, whatever the business: an owner of a second business could page
-- through REMPIRE's clients, visits, logins and invoices (audit 21.12.2026,
-- au-sec-log). From here a row carries its business, and the page shows
-- only the rows of the business it is opened in.
--
-- Who fills it in: a writer may name the business itself (it must when the
-- row's object cannot tell: an export, a mass message, a login, a row
-- written after its object was deleted). Otherwise the trigger below finds
-- it from the object the row is about. A row it cannot place stays without
-- a business and is shown to nobody. The tests turn on
-- `rempire.audit_strict`, which makes such a row an error, so a writer that
-- forgets is caught there and never breaks a save in production.
--
-- Never edit this file once it has run anywhere; add a new one.

alter table audit add column business_id uuid;

create index audit_business_idx on audit (business_id, at desc, id desc);

-- The business of the object a row is about, or null when it is gone or
-- the kind is unknown. A login («user») is placed only when it belongs to
-- one business: a login of two businesses has to be named by the writer.
create function audit_business_of(p_entity text, p_id uuid) returns uuid
language sql stable as $$
  select case p_entity
    when 'business'         then (select b.id from businesses b where b.id = p_id)
    when 'appointment'      then (select a.business_id from appointments a where a.id = p_id)
    when 'client'           then (select c.business_id from clients c where c.id = p_id)
    when 'staff'            then (select s.business_id from staff s where s.id = p_id)
    when 'chair_rent'       then (select s.business_id from staff s where s.id = p_id)
    when 'special_time'     then (select x.business_id from special_time x where x.id = p_id)
    when 'time_off'         then (select s.business_id from time_off t join staff s on s.id = t.staff_id where t.id = p_id)
    when 'staff_request'    then (select r.business_id from staff_requests r where r.id = p_id)
    when 'product_sale'     then (select ps.business_id from product_sales ps where ps.id = p_id)
    when 'invoice'          then (select i.business_id from invoices i where i.id = p_id)
    when 'invoice_receiver' then (select r.business_id from invoice_receivers r where r.id = p_id)
    when 'invoice_issuer'   then (select i.business_id from invoice_issuers i where i.id = p_id)
    when 'service'          then (select s.business_id from services s where s.id = p_id)
    when 'service_category' then (select c.business_id from service_categories c where c.id = p_id)
    when 'review'           then (select r.business_id from reviews r where r.id = p_id)
    when 'location'         then (select l.business_id from locations l where l.id = p_id)
    when 'holiday'          then (select h.business_id from holidays h where h.id = p_id)
    when 'user'             then (select min(m.business_id::text)::uuid from memberships m where m.user_id = p_id
                                   having count(distinct m.business_id) = 1)
  end
$$;

create function audit_set_business() returns trigger language plpgsql as $$
declare
  named text;
begin
  if new.business_id is null and new.entity_id is not null then
    new.business_id := audit_business_of(new.entity, new.entity_id);
  end if;
  if new.business_id is null then
    -- a row about the business as a whole may name it in its values (the holidays' yearly seed)
    named := coalesce(new.after->>'business_id', new.before->>'business_id');
    if named ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      new.business_id := named::uuid;
    end if;
  end if;
  if new.business_id is null and current_setting('rempire.audit_strict', true) = 'on' then
    raise exception 'audit row without a business: entity %, action %, entity_id %', new.entity, new.action, new.entity_id;
  end if;
  return new;
end $$;

create trigger audit_business before insert on audit
  for each row execute function audit_set_business();

-- The rows written so far: from their object where it still exists, then
-- from their values.
update audit set business_id = audit_business_of(entity, entity_id)
 where business_id is null and entity_id is not null;
update audit set business_id = coalesce(after->>'business_id', before->>'business_id')::uuid
 where business_id is null
   and coalesce(after->>'business_id', before->>'business_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   and exists (select 1 from businesses b where b.id::text = coalesce(after->>'business_id', before->>'business_id'));
-- What is left from before a second business existed was the one salon's.
-- Later rows that nothing places stay without a business: shown to nobody.
update audit set business_id = (select id from businesses order by created_at, id limit 1)
 where business_id is null
   and at < coalesce((select created_at from businesses order by created_at, id offset 1 limit 1), 'infinity'::timestamptz);
