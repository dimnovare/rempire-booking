-- 057_whatsapp.sql: WhatsApp first, SMS as the fallback, sent by us
-- through Meta's WhatsApp Cloud API (Renat, 16.12.2026; Messaggio sells
-- this account SMS only, so its WhatsApp channel can never work). The rules
-- are in src/lib/whatsapp.ts and docs/whatsapp.md. Two messages may go by
-- WhatsApp: the booking code (booking_codes, 051) and the visit reminder
-- (notifications, kind «reminder»). Both tables get the same columns:
--
--   via              'whatsapp': WhatsApp went first; null: the SMS alone,
--                    as before this file (the row's own channel);
--   wa_id            Meta's id of the WhatsApp message (a «wamid»), by which
--                    the webhook (src/app/api/webhooks/whatsapp) finds it;
--                    null when the send itself failed;
--   wa_status        what Meta last said: 'accepted' (its answer to the
--                    send), 'sent', 'delivered', 'read' or 'failed'. Only a
--                    later step is kept (accepted < sent < failed <
--                    delivered < read), so a status that comes twice or late
--                    changes nothing;
--   wa_status_at     its time (Meta's own, else ours);
--   wa_error         Meta's error code and title of a failed one, short
--                    («131026 Message undeliverable»);
--   wa_wait_until    the SMS goes when WhatsApp is not delivered (delivered
--                    or read) by then: the send's time plus the kind's wait;
--   sms_fallback     the SMS went after WhatsApp, and why: 'failed' (the
--                    send failed, or Meta said failed), 'timeout' (not
--                    delivered in time), 'asked' (the client's «Не пришло?»;
--                    the booking code only);
--   sms_fallback_at  when it was claimed. Set by one conditional update, so
--                    the SMS goes once whoever asks for it (the poll, the
--                    webhook, the cron, the link).
--
-- booking_codes also keeps the code itself, sealed (code_box: AES-256-GCM,
-- the key derived from WHATSAPP_APP_SECRET, which is never in the database),
-- while its SMS may still have to go, so the fallback SMS carries the same
-- code as the WhatsApp. It is cleared once the SMS went, the code is used
-- or dead, or its ten minutes are over. Nothing else of the code is
-- readable, as before (051).
--
-- Never edit this file once it has run anywhere; add a new one.

alter table notifications
  add column via text check (via is null or via = 'whatsapp'),
  add column wa_id text check (wa_id is null or length(wa_id) between 1 and 200),
  add column wa_status text check (wa_status is null or wa_status in ('accepted', 'sent', 'delivered', 'read', 'failed')),
  add column wa_status_at timestamptz,
  add column wa_error text,
  add column wa_wait_until timestamptz,
  add column sms_fallback text check (sms_fallback is null or sms_fallback in ('failed', 'timeout', 'asked')),
  add column sms_fallback_at timestamptz;
create unique index notifications_wa_id on notifications (wa_id) where wa_id is not null;
-- the cron's question: WhatsApp rows still waiting to be delivered
create index notifications_wa_waiting on notifications (wa_wait_until) where via = 'whatsapp' and sms_fallback is null;

alter table booking_codes
  add column via text check (via is null or via = 'whatsapp'),
  add column wa_id text check (wa_id is null or length(wa_id) between 1 and 200),
  add column wa_status text check (wa_status is null or wa_status in ('accepted', 'sent', 'delivered', 'read', 'failed')),
  add column wa_status_at timestamptz,
  add column wa_error text,
  add column wa_wait_until timestamptz,
  add column sms_fallback text check (sms_fallback is null or sms_fallback in ('failed', 'timeout', 'asked')),
  add column sms_fallback_at timestamptz,
  add column code_box text check (code_box is null or length(code_box) between 20 and 200);
create unique index booking_codes_wa_id on booking_codes (wa_id) where wa_id is not null;
