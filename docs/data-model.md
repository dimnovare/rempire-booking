# Data model: draft 1

*17.11.2026. A draft for Dim to read, not built yet. It follows kickoff §6
(generic from the start) and copies patterns that already work in the shop
(`rempire-web/db/migrations`). Points that wait on an answer are marked
**[open]** with the question they wait on.*

## Rules for every table

- **Generic.** Business → Location → Staff. Every row carries `business_id`,
  so tattoo or another salon needs no reshaping later (Renat Q14, Q15).
- **Money** in integer cents (`*_cents int`), EUR. **VAT rates** in basis
  points (`2400` = 24 %), stored on every line, never looked up later.
- **Durations** in whole minutes.
- **Time.**
  - A moment is `timestamptz`.
  - A schedule is local wall-clock (`date` + `time`) read in the location's
    `timezone` (`Europe/Tallinn`).
  - Slot maths runs in local time and converts each slot with a tz library,
    never a fixed +02/+03, so both DST change days come out right.
- **IDs:** `uuid default gen_random_uuid()` (core on PG 13+, built into
  PGlite, as the shop's `001_core.sql` notes).
- **Texts clients see** (service names, role labels) are `jsonb`
  `{ru, et, en}`.
- **No hard deletes** of appointments or invoices. Status columns instead.
- **Every create is idempotent.** Copy the shop's `180_idempotency.sql`: the
  client mints a key per intention, so a double tap on «Book» books once.
- **Migrations:** numbered plain SQL, recorded by name, tests on PGlite, as
  in the shop. **[open]** Dim's answer on `db-layer`.
- **Seeds and tests use fake people only.**

## Map (Phase A)

```mermaid
erDiagram
  businesses ||--o{ locations : has
  businesses ||--o{ staff : employs
  businesses ||--o{ services : offers
  staff ||--o{ staff_services : "own price + duration"
  services ||--o{ staff_services : ""
  staff ||--o{ staff_hours : "weekly template"
  staff ||--o{ staff_day_overrides : "one-off days"
  staff ||--o{ time_off : "vacation, block"
  staff ||--o| staff_photo : "uploaded portrait"
  clients ||--o{ appointments : books
  clients ||--o| client_photo : "photo, admin only"
  clients ||--o{ client_comments : "dated comments"
  clients ||--o{ client_files : "papers, admin only"
  clients ||--o{ notifications : "messages by hand"
  staff ||--o{ appointments : serves
  appointments ||--|{ appointment_services : lines
  appointments ||--o{ notifications : "SMS, e-mail, push"
  users }o--o| staff : "login of"
```

## Phase A: booking core

### Who and where

| Table | Key columns | Notes |
|---|---|---|
| `businesses` | `slug`, `name`, `timezone`, `default_locale`, `settings jsonb` | `settings` holds the cancellation window, slot grid (15 min, as Altegio), the default reminder (120 min). |
| `locations` | `business_id`, `name`, `address`, `timezone`, `phone`, `lat`, `lng`, `about jsonb`, `schedule jsonb`, `website`, `email` (050), socials and messengers, `photos jsonb`, `logo` | One today (Mardi 1). Altegio shows a location switcher, so keep it. The salon's page reads it (028). Renat edits it in «Настройки → Бренд, Контакты, Галерея» (031, `src/lib/admin/location.ts`). `photos` is the one list of picture addresses, at most 8; `logo` is one address, `''` meaning REMPIRE's own mark. `email` (050; round 19, 12.12.2026) is the salon's address for clients, `''` for none: the letters show it under the phone in «how to find us»; «Настройки → Контакты» edits it. |
| `location_images` | `id`, `location_id`, `kind` (`logo`/`photo`), `mime`, `bytes bytea` (≤ 600 KB), `created_at` | The uploaded logo and gallery photos (031), served at `/api/salon/image/<id>` and cached for good: every upload is a new row, and a replaced or removed one is deleted. Same idea as `staff_photo`. |
| `staff` | `business_id`, `location_id`, `slug`, `display_name`, `role jsonb`, `photo_url`, `bio jsonb`, `bookable`, `sort`, `active`, `schedule_until` | `role` is the label: «Барбер» / «Tattoo artist». `slug` gives each rempire.ee card its own link with the barber pre-selected (kickoff §3, the free win). `schedule_until` is «График до», Altegio's schedule_till (042; Dim, round 15, 24.11.2026): the last day clients may book him online, null = only the salon's horizon; the staff still book later days. |
| `staff_photo` | PK `staff_id`; `mime`, `bytes bytea` (≤ 600 KB), `updated_at` | A portrait uploaded in the admin (Dim, 17.11.2026; migration 007). The browser shrinks it to a JPEG that fits 800×1000, about 100 KB. Kept in the database: a handful of barbers, no storage service, no keys. An upload sets `staff.photo_url` to `/api/staff-photo/<id>?v=<when>`; old links to files in `/public` keep working. Move to a bucket only if photos grow (galleries). |
| `client_push_subscriptions` | (`endpoint`, `appointment_id`) key, `business_id`, `p256dh`, `auth`, `label`, `retired_at` | One browser for one visit, for the reminder as a notification (012, 013, docs/apps.md). Turned on by the visit's own link; never tied to the client; no client account. |
| `users` | `email` unique, `password_hash`, `google_sub` unique, `role` (`owner`/`admin`/`staff`), `staff_id`, `locale`, `active`, `favourites text[]`, `client_columns text[]`, `rights_preset`, `rights text[]`, `rights_values jsonb` | Logins for Renat and barbers. Clients are not users. What a login may do is the three `rights…` columns (020), under «Access rights» below; `role` is only which side of the app opens. `favourites` (017): the admin pages this login has starred, by the section's key, in the order added; the sidebar's «Избранное» (`src/lib/admin/favourites.ts`). `client_columns` (019): the columns this login keeps in the client table, of `phone`, `email`, `sold`, `visits`, `discount`, `last`, `first` (the name is always shown); null until the login chooses, which means all of them (`src/lib/admin/client-columns.ts`). The export to Excel has the same columns. Dim's choice: a password, or Google, with an e-mail code as the backup. `password_hash` is scrypt (built into Node, no native module). `google_sub` is Google's stable user id, never the e-mail. **`deleted_at`, `deleted_was jsonb` (048; Dim, 25.11.2026):** «Доступ» → «⋯» → «Удалить вход». The row stays (visits, sales, invoices, requests and the audit point at it); its `email` becomes `deleted-<id>@deleted.invalid`, freeing the address for a new login, `google_sub` is cleared, `active` is false and its sessions end. `deleted_was` keeps `{email, google_sub, active}` for the toast's «Вернуть» (10 minutes, `src/lib/auth/login.ts` → `restoreUser`). Every list of logins asks `deleted_at is null`; the history shows `deleted_was->>'email'`. The audit gets `delete` and `restore` on entity `user`. |
| `login_codes` | `email`, `code_hash`, `expires_at`, `attempts`, `used_at` | The 6-digit backup code by e-mail: a forgotten password, or Google not working. 10 minutes, 5 tries. |
| `sessions` | `token_hash`, `user_id`, `expires_at`, `device` | Long-lived for the barber PWA. |

### Access rights (020; the owner, 19.11.2026: «add all switches»)

Three columns on `users` hold what one login may do. The list of rights
itself is not in the database: it is `src/lib/auth/rights-catalogue.ts`
(213 rights in 13 groups and 4 single ones, from `docs/altegio-rights.md`).

| Column | Holds | Notes |
|---|---|---|
| `rights_preset` | `SM`, `VW`, `SP`, `AD`, `CC`, `AC`, `MG` or `OW` | The role preset the set was last filled from. **`users.role` follows it on save:** `OW` → `owner`, `SP` → `staff` (the login must be a barber), the other six → `admin`. `role` stays the coarse gate: which side of the app opens. |
| `rights` | `text[]`, null until the login has a set | The switches that are on: a right's key (`journal.phones`) or a group's switch (`group:journal`). Stored as it counts: a right under a group or a parent that is off is dropped; a right with a value is on exactly while its group is (`normalizeRights` in `src/lib/auth/rights.ts`). |
| `rights_values` | `jsonb`, by right key | Only the rights that carry a value. **Whose** (`journal.staff`: whose columns; `clients.show`: whose clients): `"all"`, or an array of `staff.id`. **How far back** (`journal.history`): `null` for no limit, or whole days (`0`: no past days). **A period** (`visit.edit`, `visit.sell.create`, `visit.sell.edit`): `"all"`, or `"today"` (nothing dated before today). |

- **One door.** `can(user, right, scope?)` in `src/lib/auth/rights.ts` reads
  these three and nothing else. A session carries them (`StaffUser.rights`,
  `src/lib/auth/sessions.ts`), read on every request, so a change takes
  hold at the login's next click.
- **The backfill, once.** A login whose `rights` is null gets the set its
  role had before the rights (`legacyRights` in
  `src/lib/auth/rights-store.ts`): on the first read of any login of the
  business after the migration, and when a login is added. A barber's set
  also reads `businesses.settings.barber_self_time` and
  `barber_self_price` as they stand; nothing else reads those two keys any
  more, and they have no control left in the app.
- **The history is the audit log.** Every save writes one `audit` row:
  `entity` «user», `entity_id` the login, `action` «rights», `actor` who
  saved, `before` `{preset, role}`, `after` `{preset, role, on: [keys],
  off: [keys], values: {key: new value}}`. «История изменений прав» on the
  login's page lists those rows; there is no table of its own.
- **No rows are copied.** «Скопировать права» fills the form from another
  login's three columns; the save is then an ordinary one.

**Google login, to test early:** an iPhone home-screen PWA opens Google's
sign-in page outside the app. Check on a real iPhone that the session
lands back in the installed app. If it doesn't, the barber app offers
password and code first there. Google needs an OAuth client in a Google
Cloud project. **[open]** Which Google account owns it, the shop's or
Dim's. Env var names: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.

### What and when

| Table | Key columns | Notes |
|---|---|---|
| `services` | `name jsonb`, `description jsonb`, `duration_min`, `price_cents`, `price_max_cents`, `buffer_after_min`, `online`, `sort`, `active` | `price_max_cents` covers «30–35 €» (grey coverage). «Father and son» is a service of its own, as in Altegio. |
| `staff_services` | PK (`staff_id`, `service_id`); `duration_min`, `price_cents`, `price_max_cents` (null = the service default), `active` | Prices and durations differ per barber (kickoff §3). **[open]** Renat Q8: who sets them. |
| `staff_hours` | `staff_id`, `weekday` 1–7, `starts time`, `ends time`, `valid_from`, `valid_to` | Several rows a day allowed. A break is the gap between two rows. |
| `staff_day_overrides` | `staff_id`, `date`, `intervals jsonb` (empty = day off) | A swapped shift or a short day without touching the template. |
| `staff_online_hours` | PK (`staff_id`, `day`); `spans jsonb` (1–6 wall-clock spans) | «Изменить время для онлайн-записи» from the journal (043; round 15): the hours clients may book him online that day, inside his working day. No row = all his hours. The salon's own bookings ignore it. |
| `time_off` | `staff_id`, `starts_at`, `ends_at`, `kind` (`vacation`/`sick`/`block`), `status` (`requested`/`approved`/`declined`), `note`, `created_by` | A barber blocking an hour is `kind = block`. **[open]** Renat Q9: whether barbers need approval. |
| `invoices.free` | `boolean`, default false | A free invoice (015; Dim, 19.11.2026: Renat's «new invoice → pick who gets it»). Beside the month's own invoice, which stays one per receiver and month; its period is the day it was made; it carries only typed lines, never the rent or a sale. |
| `special_time` | `staff_id`, `starts_at`, `ends_at`, `extra_cents`, `extra_pct`, `created_by` | Time a barber sets himself, any time of day, at a higher price (Renat via Dim, 17.11.2026). Each window has its own extra: an amount (`extra_cents`) **or** a whole percent of the visit's price (`extra_pct`, 0–300; Renat, 19.11.2026: «+50 %»), never both (014). The percent becomes money per visit, from that barber's prices for the visit's services (`extraFor` in `src/lib/slots.ts`). By adding it the barber commits to working it, so clients book it at once, no confirmation. Inside his hours it replaces the normal price for that time; outside his hours it adds bookable time. «Every Wednesday» in the app writes one row per week. The appointment keeps the extra in `appointments.extra_cents`. **[open]** Renat Q16: whether the extra goes to the barber whole. |

### Clients and appointments

| Table | Key columns | Notes |
|---|---|---|
| `clients` | `name`, `phone_e164`, `email`, `locale`, `sms_opt_out`, `email_opt_out`, `staff_note`, `labels text[]`, `source`, `altegio_id`, `merged_into` | Unique (`business_id`, `phone_e164`). `labels` are the client's categories (016; Dim, 19.11.2026): free words such as «VIP», «дети», set in the admin's «Клиенты» (`src/lib/admin/clients.ts`: trimmed, at most 30 characters, no word twice, at most 12 a client); the list to pick from is the words in use, there is no table of categories. Erasure on request, as the shop's `223_account_erasure.sql`. |
| `clients`, the full card (018; the owner, 19.11.2026) | `phone2_e164`, `birth_day`, `birth_month`, `birth_year`, `gender`, `importance`, `card_no`, `discount_pct`, `no_online`, `marketing_opt_out`, `push_opt_out`, `notify_off text[]` | Every earlier column stays. **The birthday is three numbers, not a date:** the year may be unknown («14.03»), so `birth_year` is null then; day and month come together (a check), and 29 February in a year that had none is refused by `src/lib/birthday.ts`. `gender` is `male`, `female` or null (not chosen); `importance` is `bronze`, `silver`, `gold` or null (no class). **`discount_pct` (0–100) is stored and shown only:** no booking, sale or invoice reads it. `no_online`: an online booking with either of his phones is refused as any refused request is, with no reason given (`src/lib/booking.ts`); the staff still book him. `phone2_e164` is not a key: two clients may share one. `marketing_opt_out` («Рекламные сообщения: не отправлять»): a mass message from the client base is advertising and goes to nobody who has it (019, below). `sms_opt_out`, `email_opt_out` and `push_opt_out` are the channels he accepts; `notify_off` lists the kinds he has switched off, of the four we send a client by ourselves: `confirmation`, `reminder` (the SMS and the notification), `moved`, `cancelled` (`src/lib/client-notify.ts`). Whoever queues a message asks first, so a kind or a channel that is off is never queued for him, and a queued reminder is cancelled at the next cron run. A client is deleted only when nothing names him: no visit (cancelled ones count: visits are never deleted), no product sale, no client merged into him. |
| `clients`, the client base (019; the owner, 19.11.2026) | `mass_sent_at` | When a mass message was last queued for him; null: never. Set together with the outbox rows (`src/lib/admin/client-bulk.ts`), so the list's condition «получал рассылку» still holds after the outbox is cleaned. Nothing else is new for the list in full: its conditions (visits, their status, number and dates, the barber, the services, sums, gender, category, importance class, birthday, age, «no online booking») are read from the columns above and from `appointments`, each as one small unit with placeholders (`src/lib/admin/client-filter.ts`), joined by «И» or «Или»; a segment is three of those conditions filled in for today (new: a visit in the last 30 days and none before them; returning: one in the last 30 days and one before them; lost: has visits, none in the last 60 days and none ahead). |
| `clients`, the blacklist (065; Renat, 23.12.2026) | `blacklisted_at`, `blacklisted_by`, `blacklisted_by_name`, `blacklist_reason` | A mark and nothing more: a barber adds a client with a reason (300 characters at most), every barber sees it, the client is not told and books online as before (`no_online` is the other thing: a refusal). `blacklisted_at` null: not on the list, and the rest is empty (a check). The name is copied, so it stays after the login is gone. Only who added him, or the owner, takes him off (`src/lib/blacklist.ts`). The audit keeps `blacklist_add` and `blacklist_remove` without the words. An anonymised client is never on it (a check). |
| `client_photo` (018) | `client_id` (key), `mime`, `bytes`, `updated_at` | His photo, kept as `staff_photo` keeps a barber's: in the database, shrunk by the browser first, 600 KB at most. Never public: only `/admin/clients/<id>/photo` serves it, to a login of the business. |
| `client_comments` (018) | `client_id`, `author_id`, `author_name`, `body`, `created_at` | The dated history beside the one shared note (`clients.staff_note`, «Примечание»). `author_name` is copied, so a comment still says who wrote it after the login is gone. Anyone in the admin adds one; Renat and the front desk delete anyone's (finer rights come later). 2000 characters at most. |
| `client_files` (018) | `client_id`, `name`, `mime`, `size`, `bytes`, `uploaded_by`, `uploaded_name`, `created_at` | A client's papers, in the database: 5 MB each, 20 a client. Nine kinds (jpeg, png, gif, pdf, doc, docx, xls, xlsx, txt), told three ways that must agree: the name's ending, the type the browser declared and, for the kinds that have a signature, the first bytes (`src/lib/admin/client-card.ts`). `mime` is ours, by the name's ending. Never public: only `/admin/clients/<id>/files/<file id>` serves one, to a login of the business, always as a download (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`). Uploaded by `POST /admin/clients/<id>/files`, one file a request, from our own pages only. |
| `appointments` | `location_id`, `staff_id`, `client_id`, `starts_at`, `ends_at`, `status`, `source`, `any_staff`, `client_comment`, `staff_note`, `reminder_min`, `total_cents`, `locale`, `manage_token_hash`, `cancelled_at`, `cancelled_by`, `confirmed_at` (021), `altegio_id` | See the status list below. `any_staff` records that the client picked «anyone». `reminder_min` null = no reminder, the client's choice as in Altegio; the SMS is planned from it; the reminder e-mail goes `settings.reminder_email_min` (12 hours) before, unless this is null (`src/lib/outbox.ts`; Renat, 23.12.2026). `confirmed_at`: «Подтвердил», the client said he comes; a flag on a `booked` visit, cleared by any other status, kept by a move. |
| `appointments`, the number check (051; Renat, 12.12.2026) | `phone_unconfirmed boolean not null default false` | Booked online for a number the salon had not seen when SMS could not go to any number (not set up or unable to reach a phone from here, the provider refusing our account or failing, a timeout): the booking went through all the same. A number the provider refuses, a far country, or a salon whose 60 codes for the day are used up is refused instead, never marked (security review, 13.12.2026). The staff see «номер не подтверждён» under the number on the visit's card and in the barber app. False for every other visit, those before 051 included. A client who exists only through such visits is asked for a code again next time (`knownPhone` in `src/lib/booking-code.ts`). |
| `booking_codes` (051) | `business_id`, `kind`, `phone_hash`, `ip_hash`, `request_key`, `code_hash`, `created_at`, `expires_at`, `attempts`, `dead_at`, `used_at`, `appointment_id` | The SMS code for a new number (docs/client-flow.md, «The code for a new number»): one row a code sent (`kind` «code»), and one a «probe» (a code typed for a number with no live code; no `code_hash`), which counts against the address. The number, the address and the code are only HMACs keyed with `review_salt` (035), the code's over the request it was sent for (number, Idempotency-Key, services, barber, start). 4 digits, 10 minutes (`expires_at`), 5 tries (`attempts`, then `dead_at`); a newer code for the same request kills the older (`dead_at`), another request's stays; the one that booked is `used_at` with its visit. The rows are the spend limits too, rolling, counted under a lock per salon: a number 3 codes an hour and 5 a day, an address 5 an hour and 10 a day (probes included), a salon 60 in 24 hours. A code the provider refused or that timed out is kept (dead), so it counts; one that failed for every number is deleted. Rows go after two days. Switch: `businesses.settings.sms_code_on` («Код по SMS для новых номеров», on unless switched off). WhatsApp first (057, docs/whatsapp.md): the columns of `notifications` below, and `code_box`, the code and its number sealed (AES-256-GCM, a key derived from `WHATSAPP_APP_SECRET`, bound to the row) for the SMS that may still have to carry the same code; cleared once that SMS went, the code was used or died, or its ten minutes are over. |
| `booking_code_alerts` (051) | (`business_id`, `day`) key, `sent_at` | The salon's 60 codes in 24 hours were used up and its owner logins were mailed (`codeCapLetter` in `src/lib/letters.ts`): one row a salon day, so the letter goes once a day at most. |
| `appointment_services` | (`appointment_id`, `position`); `service_id`, `duration_min`, `price_cents` | Several services in one visit. Duration and price are copied at booking, so a later price change never rewrites history. |
| `notifications` | `appointment_id`, `channel` (`sms`/`email`/`push`), `kind`, `send_at`, `status`, `provider`, `provider_ref`, `segments`, `cost_cents`, `attempts`, `last_error` | An outbox. A cron picks due rows with `for update skip locked`. Moving a visit cancels its queued rows and adds new ones. `cost_cents` lets Renat see the SMS bill. `client_id` (018) is set on a message written by hand on a client's card (`kind` «manual», its words in `payload.text`): it belongs to no visit, so it names its client; rows about a visit find their client through the visit. A «manual» row goes like any other: an SMS waits while there is no provider, a letter passes the staging mail guard, a notification goes to the phones turned on for the client's next visit (`appointment_id`). **A mass message** from the client base (019) is one row per client and channel of `kind` «mass», the same words in every `payload.text`, the client in `client_id`, and `payload.batch` the same for the whole sending; it goes out exactly as a «manual» row does. It is queued only for a client who has not ticked «Рекламные сообщения: не отправлять», and by a channel only if he accepts it and has an address for it (a phone, an e-mail, a phone turned on for a visit ahead). **WhatsApp first** (057, docs/whatsapp.md): a reminder that went by WhatsApp is an `sms` row with `via` «whatsapp», `provider` «meta», `wa_id` (the wamid, unique), `wa_status` (accepted/sent/failed/delivered/read, only a later one replaces the one kept) and `wa_status_at`, `wa_error` when failed, `wa_wait_until` (its SMS is due if not delivered by then), and `sms_fallback` (failed/timeout/asked) with `sms_fallback_at` once its SMS went: the row is then queued again as that SMS, `provider` Messaggio. The same columns are on `booking_codes`. |
| `audit` | `at`, `user_id`, `entity`, `entity_id`, `action`, `before`, `after`, `device` | Who moved or cancelled what. The shop has the same idea (`207_audit_prev.sql`). The client base (019) writes four actions on `entity` «client», none with a client's name, phone or words in it: `export` (one row per file: who, when, `rows` and `columns`, never the rows themselves), `mass_message` (one row per sending: `batch`, `channels`, how many clients were chosen and reached, the rows by channel and the SMS `parts`), `bulk_label` (the category, how many clients, to how many it was added) and, for each client deleted with many, the `delete` row a single delete writes, marked `bulk`. A client's own late cancel or move has `late: true` in `after` (`src/lib/late.ts`); how often he cancelled, moved or did so late is counted from these rows (`src/lib/client-marks.ts`), not stored. |
| `idempotency_keys` | copied from the shop | |

**Appointment status:** `pending` → `booked` → `arrived` → `done`, or
`cancelled`, or `no_show`. `pending` is only used if barbers must accept a
booking first. **[open]** Renat Q10.

### No double booking, enforced by the database

```sql
create extension if not exists btree_gist;

alter table appointments add constraint appointments_no_overlap
  exclude using gist (staff_id with =, tstzrange(starts_at, ends_at) with &&)
  where (status not in ('cancelled'));
```

- The constraint covers appointment against appointment.
- Time off lives in another table, so one constraint can't cover it.
  - Every booking and every time-off write first takes the staff row:
    `select 1 from staff where id = $1 for update`.
  - That queues writes per barber. The slot check and the insert run inside
    that lock.
- **To check in the first test:** PGlite ships `btree_gist` as a contrib
  extension. The shop's tests run on PGlite, so ours must load it.

### How a slot is found

1. Take the barber's intervals for that local date: the template, or that
   day's override.
2. Remove approved time off, then existing appointments plus their buffers.
3. Walk the free intervals on the 15-minute grid. A slot fits if the sum of
   the chosen services' durations for **that barber** fits.
4. Convert each local slot to `timestamptz` with the location's time zone.
5. «Anyone» means the union of all bookable barbers. The tie goes to the
   barber with fewer bookings that day.
6. «Nearest free» searches forward day by day, up to 60 days. Altegio shows
   this as «Next available date».

## Phase B: barber PWA

| Table | Key columns | Notes |
|---|---|---|
| `push_subscriptions` | `user_id`, `endpoint` unique, `keys jsonb`, `last_ok_at` | Copy the shop's `200_push_subscriptions.sql`, with new VAPID keys. |
| `bell` | `id` (identity), `business_id`, `user_id`, `kind`, `payload jsonb`, `appointment_id` (null), `created_at`; unique (`user_id`, `kind`, `payload->>'date'`) for the evening plan; `users.bell_seen_at` | The admin sidebar's bell (046; Dim, 24.11.2026). One row per login per event the staff pushes carry, written with the push in the same transaction and by the same rules (active, role or column, not the actor, `users.notify`), minus «has a live phone», so a login with no phone gets it too; the outbox rows are unchanged. The words are `pushText` at read time, in the reader's language; the evening plan keeps its 20:00 numbers. Unread = newer than `users.bell_seen_at`, which opening the bell moves to the newest row shown. The bell lists the newest 30 of 30 days; the cron deletes older rows. «Обезличить клиента» takes the client's name out of `payload`. |

Everything else in Phase B reads and writes the Phase A tables.

## Phase C: sales and invoices (outline)

Built as `db/migrations/010_sales_invoices.sql` (17.11.2026). The columns
there are the truth; the outline below was the plan. The main additions:
`product_sales` keeps the shop's purchase and list price, its sync state
and `reverses_id` (a minus row); `invoices` has `kind`
(`invoice`/`credit`) and the two parties frozen at «Выставить» (`seller`, `buyer`); `invoice_lines` has
`rent_month`; and the 17 %, its basis and the billing day live in
`businesses.settings`.

| Table | Key columns | Notes |
|---|---|---|
| `product_sales` | `ref` unique, `staff_id`, `mode` (`client`/`self`), `shop_product_id text`, `shop_variant text`, `name`, `qty`, `unit_cents`, `vat_bp`, `commission_bp` (1700), `commission_cents`, `shop_order_ref`, `sync_status`, `invoice_id`, `client_id` | `shop_product_id` + `shop_variant` match the shop's `stock_levels` key (`090_inventory.sql`). `client_id` (017): the client who bought, when the admin's «Продажа товара» names one; null for a sale from the barber app. `ref` is the idempotency key sent to the shop's partner endpoint. **[open]** Renat Q2: the 17 % basis. |
| `invoice_issuers` | `legal_name`, `reg_code`, `vat_number`, `address`, `iban`, `email`, `prefix` | REMPIRE's company, or companies. **[open]** Renat Q1. |
| `invoice_receivers` | `kind` (`person`/`fie`/`ou`), `legal_name`, `reg_code`, `vat_number`, `address`, `email`, `phone`, `staff_id`, `vat_mode`, `terms_days`, `active` | The CRUD from decision 7. `phone` (044; round 15) as Isolta's contacts have one; never printed on the invoice. |
| `chair_rents` | `staff_id`, `receiver_id`, `amount_cents`, `period` (`month`/`week`), `valid_from`, `valid_to` | **[open]** Renat Q3. |
| `invoices` | `issuer_id`, `receiver_id`, `number` unique per issuer, `issued_on`, `due_on`, `period_from`, `period_to`, `status`, `net_cents`, `vat_cents`, `gross_cents`, `pdf_key`, `sent_at`, `paid_at`, `credit_of`, `note` | Never edited once issued; a correction is a credit invoice, refused like an invoice while the issuer has no IBAN or address. `note` is «Заметка к счёту», the staff's own words, never printed: up to 4000 characters as Isolta's (045; round 15, was 300), also what the Isolta import keeps of its free text. The issuer's printed foot text (`invoice_issuers.note`) stays at 300. |
| `invoice_lines` | `invoice_id`, `position`, `kind` (`rent`/`product`/`self`/`other`), `text`, `qty`, `unit_cents`, `discount_cents`, `vat_bp`, `net_cents`, `vat_cents`, `sale_id` | `product` is a client sale: only the barber's share of it, as a minus price (23.12.2026). `self` is a product he took, at the purchase price. |
| `invoice_counters` | PK (`issuer_id`, `year`), `last` | The shop's `141_invoices.sql` pattern. One `insert … on conflict do update … returning` hands out the next number with no gaps or twins. |

### Two invoice points to clear before building

- **VAT.** On a domestic invoice, VAT usually follows the **issuer's**
  registration, not the receiver's.
  - Decision 13 says it depends on the receiver. That fits if REMPIRE has two
    companies, one VAT-registered and one not.
  - The model keeps both: `vat_number` on the issuer, `vat_mode` on the
    receiver.
  - Renat Q1 and his accountant settle it.
- **Netting the 17 %.** The commission is money REMPIRE owes the barber:
  the client pays for the product on REMPIRE's terminal (23.12.2026).
  - Built so: it is a minus line on REMPIRE's invoice, which nets the two. A
    client sale bills nothing else.
  - If a barber's company is VAT-registered, the commission is their sale to
    REMPIRE, with their VAT. That may need its own document, such as
    self-billing.
  - The accountant has still to confirm it (`docs/phase-c.md`, «Points for
    the accountant»), and how a month below zero is paid out.

## Altegio import

| Altegio | Goes to |
|---|---|
| Staff | `staff` + `staff_hours` |
| Services and each barber's price and duration | `services` + `staff_services` |
| Clients | `clients` (`source = altegio`, `altegio_id`) |
| Future appointments | `appointments` (`source = import`) |
| Reviews | a `reviews` table, only if Renat wants them moved (Q12) |

The import runs from Altegio's export files once Dim has the login (§11.4).
Real client data goes straight to the database, never into the repo.

**What Altegio's admin gives (looked at 19.11.2026, nothing pressed):**

- **«Операции с Excel» → «Выгрузить в Excel»** on three pages: «Клиентская
  база», «Записи» and «Категории услуг».
  - The client list shows: name, phone, e-mail, sold, account balance,
    visits, discount, last visit, first visit. A client's card also has: a
    second phone, category, gender, importance class, card number, birthday,
    note, «no online booking».
  - «Записи» shows: staff, service, client, visit time, created by, visit
    status, source; it filters by visit date and by created date.
- **«График работы»** only prints to PDF. Six staff, so the hours are typed
  in by hand.
- **Services:** one category with 12 services; three have no staff and are
  not offered. Where the duration reads «Индивидуально», each barber has his
  own.
- **The file's own columns are not known yet:** that needs one export of
  each, which is a download of real client data, so it waits for Dim's OK.
- **The way in:** an owner-only «Импорт» page in the admin takes the three
  files as they are; the same page runs again on the cut-over day.
