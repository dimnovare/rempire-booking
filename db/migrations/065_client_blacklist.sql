-- 065_client_blacklist.sql: the salon's blacklist (Renat, 23.12.2026).
--
-- A barber puts a client on it with a reason; every barber then sees the
-- mark on that client's visits and decides for himself whether to take
-- them. It is a mark and nothing more: the client is not told, nothing of
-- his is deleted, and he books online as before («no online booking» is
-- another switch, clients.no_online).
--
--   blacklisted_at       when; null: he is not on the list;
--   blacklisted_by       the login that added him: it and the owner may take
--                        him off again (src/lib/blacklist.ts);
--   blacklisted_by_name  that login's name, copied as a comment's author is
--                        (018), so the mark still says who after it is gone;
--   blacklist_reason     what the barber wrote; may be empty.
--
-- A client who is not on the list has none of the rest. An anonymised one
-- (040) is never on it: the reason is about him.
--
-- Never edit this file once it has run anywhere; add a new one.

alter table clients
  add column blacklisted_at      timestamptz,
  add column blacklisted_by      uuid references users (id) on delete set null,
  add column blacklisted_by_name text not null default '' check (length(blacklisted_by_name) <= 120),
  add column blacklist_reason    text not null default '' check (length(blacklist_reason) <= 300);

alter table clients add constraint clients_blacklist_check check (
  blacklisted_at is not null
  or (blacklisted_by is null and blacklisted_by_name = '' and blacklist_reason = '')
);
alter table clients add constraint clients_blacklist_anon_check check (anonymised_at is null or blacklisted_at is null);
