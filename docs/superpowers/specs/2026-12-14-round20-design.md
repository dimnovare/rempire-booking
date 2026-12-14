# Round 20 — launch changes (design)

Approved by Dim on 14.12.2026 from the design canvas «Booking launch round 20»
(https://claude.ai/artifact/638QMnM8q5gHpdu6aSFbXp, boards 1–7), after his meeting
with Renat. Build deadline: Wednesday 16.12.2026. Switch from Altegio: night
02→03.01.2027; 03.01 and 04.01 the salon is closed and the staff test the app.

Every visible word in RU, ET and EN (the i18n rule). Every change of data leaves an
audit row. Nothing is deleted that an invoice or a visit points at: switched off.

## Why

Renat (owner and barber) and his barbers move off Altegio and Isolta on 03.01. These
seven items are what he asked for at the meeting so the first days work without
Altegio/Isolta habits breaking: clients find the booking from rempire.ee, invoices
come from the right company, the shared desk computer is safe, supplier products are
quick to add, barbers are paid a fair % and can price holidays, and every barber sees
the whole salon as in Altegio.

Non-goals: new client-facing screens beyond what the boards show; a second product
list in booking (one-place rule: products live only in the shop); per-change «who is at
the desk» on the reception login.

## 1 · Entry points (board 1) — no booking code

- rempire.ee «book now» under each barber opens `https://book.rempire.ee/<lang>?b=<slug>`
  (lang = the rempire.ee page's: en, et, ru). `?b=` already picks the barber
  (booking-page.tsx `initialBarber`). Only the five links on rempire.ee change, on the
  switch night, with Dim's OK (rempire.ee's GitHub is shared with the shop account).
- Install offer stays where it is: after a booking (install-offer.tsx). Nothing new at
  the booking start (Dim, 14.12).
- Staff: Renat sends `staff.rempire.ee` to each barber by message. No printed QR card.
- Build: docs/launch.md switch-night step with the slug for each of the five barbers,
  checked against the catalogue.

## 2 · Invoice companies (board 2)

The data model already holds several issuers (`invoice_issuers`, each with its own
number series; a receiver may name its issuer). Missing: the screens.

- Счета → Настройки: the single company card becomes a list «Компании»: add, edit,
  switch off / on, make default. One default at a time. Owner only (as today).
  The number-series fields and «last number used in Isolta» stay per company.
- Draft invoice: «От кого» row at the top with one button per active company when there
  are two or more. A click moves the draft to that company: every line's VAT is
  recomputed with `vatFor(issuer, receiver, sale vat)`; audit row. Only a draft can
  change; an issued invoice is locked. The number comes from the chosen company's
  series when it is issued (unchanged rule).
- A new draft starts on the receiver's issuer, else the default (unchanged).

## 3 · Reception computer (board 3)

- A ninth role preset «Ресепшн» / «Vastuvõtt» / «Reception» (users.role «admin»):
  the «Администратор» preset's rights minus the groups finance, staff, services
  editing, notify, settings, online, licence, the money reports (analytics), and
  `clients.export` (already owner-only by default). Derived in code from AD's list, not
  210 hand edits, so it follows the catalogue.
- New working right «Счета и компании» (finance group, key e.g. `finance.invoices`):
  today every admin login opens «Счета» (`requireAdmin`); after this, only logins with
  the right. On by default for OW, MG, AC; off for Ресепшн.
- SMS setup is already behind existing switches («Уведомления», «Онлайн-запись»);
  client export already is a right. So the board's «SMS и Messaggio» and «Экспорт
  клиентов» are covered by existing rights; only invoices needed a new one.
- The Messaggio key lives in the server environment, never in the app.
- One login for the desk, created by Renat in Сотрудники → Доступ; its changes are
  logged under its own name.

## 4 · Supplier price lists (board 4) — mostly in the shop (rempire-web)

- New tool on the shop's Claude connector, `import_price_list`: rows (brand, name,
  size, barcode, purchase price without VAT, supplier RRP / retail price). Match by
  barcode, then by brand + name + size; a dry run returns the table (new hidden /
  new purchase price / no barcode / unclear); `apply: true` writes after Renat's yes.
  New products are created hidden (existing create_product path) with the retail price
  and the purchase price (`purchase-prices.ts`); known products get the new purchase
  price only. Audit `via: claude`. A row without barcode and without a sure match is
  skipped and named.
- Partner search `?q=` (used by the barber app's sale picker) also returns hidden
  products, marked hidden, so a new product is sellable by name at once. Barcode and
  id lookups already include hidden ones. The storefront and feeds stay unchanged.
- Booking: «Себе» = purchase price, no % (exists). «Клиенту» = the shop's price; the
  barber's % (item 5) of the price with VAT (commission basis «gross-list», as today).
- Shop changes are pushed only with Dim's OK (live shop).

## 5 · Barber % on product sales (board 5)

- New table `staff_commission` (migration 052): staff_id, bp (0–5000), valid_from
  (local date), created_by, created_at; unique (staff_id, valid_from). A barber with no
  row uses the salon's `settings.commission_bp` (17 %).
- The % of a client sale = the barber's row valid on the sale's local date, else the
  salon's. Each sale keeps its own bp and cents (exists), so later changes never touch it.
- A start day may be in the past only back to the first day of the current month, and
  never inside a period already on an issued invoice for that barber. Then that barber's
  client sales from that day are recounted, and an open draft invoice's lines follow.
- Счета → Настройки → «Процент с продаж» (owner): every active barber with his % now and
  since when; a sheet with 15 / 17 / 20 / 25 % and «другой», the start day, the history
  (from–to). The salon's % for new barbers stays editable there.

## 6 · Holidays and special days (board 6)

- Table `holidays` (migration 053): business_id, day, name (ru/et/en), kind
  (public | occasion), active, created_by. Estonian public holidays are computed per
  year (fixed days, Good Friday, Easter Sunday, Pentecost) and stored for this and next
  year on first read, so Renat can switch one off. Occasions seeded active and editable:
  14.02 Valentine's, 08.03 Women's Day, Mother's Day (2nd Sunday of May), Father's Day
  (2nd Sunday of November), 31.12.
- Настройки → «Праздники» (settings right): by year, switch on/off, add a day with a
  name, remove an added one.
- 30 days before each active holiday, in the morning (salon time), each barber with a
  login gets one push (new kind `holiday_ahead`, on by default, in the push switches)
  and a bell entry: «Через месяц: 14.02 — День святого Валентина. Сделать день
  особым?», opening «Моё время» with the special-time sheet on that date. Once per
  holiday and barber (deduped through the outbox).
- «Моё время»: a month calendar on top — special-time days filled, holidays ringed in
  red; a tap on a day opens the special sheet for it. The special sheet takes several
  days at once (chips, «+ день»), whole day (his working hours that day) or hours, +% or
  +€. Each entry in «Впереди» opens again for editing (days, hours, extra), not only
  removal. The barber's rights decide «now» or «after approval» exactly as today.
- Holidays show by name in the barber's day header and the salon journal's day header.
- Visits already booked keep the price they were booked at (exists).

## 7 · Whole salon in the barber app (board 7)

- A switch «Мой день | Весь салон» on top of the barber's day; the device remembers it
  (like `rb_mine`). «Весь салон»: every column the login may see (`journal.staff` scope,
  on for Специалист by default), his own first, then the journal's order; sideways
  scroll on a phone with the time column fixed; a wide screen shows all columns.
- A colleague's visit opens read-only: time, service, client name (Dim, 14.12), status.
  Never a phone number. No moving or booking in a colleague's column from the barber
  app (rights may open it later).
- Same week strip and day navigation as «Мой день».

## Calls made by Claude (Dim may overrule)

- Backdated % only within the current month and outside issued invoices.
- Reception gets no per-change «who is at the desk» question.
- Holiday occasions seeded active; Renat switches off what he does not want.
- «Whole day» special time = the barber's working hours that day.

## Open for Renat (canvas notes)

Company details and last Isolta numbers; starting % per barber; the occasion list;
whether the desk sells products (default yes) and sees client phones (default yes).
