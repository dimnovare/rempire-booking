# Client flow: Altegio's path, our words

*19.11.2026, built. It replaces design v2 (17.11), which had REMPIRE's own
dark look and a shorter path. Round 19 (12.12.2026): Dim set ours beside the
widget once more and chose «as the widget» for six things; they are marked
«round 19» below.*

## Why it changed

Renat, 19.11.2026, after trying the staging booking:

> «По поводу оформления, оставить все так же как в оригинале (цвета,
> последовательность, дизайн).»

In his voice notes he added: all light, «чтобы не давило»; he likes the
colours, the order and how it clicks. Dim's ruling the same day:
**Altegio's visuals, our texts.** The same colours, layout, order of steps
and wording sense, in our own code and icons. Never Altegio's logo, name or
«Powered by».

- **Reference:** the live widget, `b353848.alteg.io/company/337850/…`,
  walked up to the details form (nothing booked) and measured. The numbers
  are in `docs/brand.md`, «Booking look».
- **Drawing Dim approved:** <https://claude.ai/artifact/5F78oNUN8bRrPQzoBcFLyr>
  (a clickable phone prototype).
- **Code:** `src/app/[locale]/booking-flow.tsx`, `src/app/globals.css`;
  the barber's page and the barbers to choose from:
  `src/app/[locale]/barber/[slug]/page.tsx`, `src/app/[locale]/barber-page.css`;
  the reminder's list: `src/lib/reminder-leads.ts`.

## Entry points

| From | Link | Lands on |
|---|---|---|
| A barber's «book now» on rempire.ee | `/{locale}?b={staff-slug}` | Step 1, that barber picked and first among the barbers, right under «any»; the others keep their order (round 19, as rempire.ee's links to Altegio do) |
| Any other «book now», the installed app | `/{locale}` | Step 1, «Любой свободный барбер» picked (round 19); on a device that booked before, the barber of its last booking is picked instead, in his own place in the list |
| «Повторить» in «Мои записи», a cancelled visit's notification | `/{locale}?b={staff-slug}&s={service ids}` | Step 3, that barber and those services chosen, when he still does them all; else step 1 with him picked |
| The link in a confirmation, an SMS or a reminder | `/{locale}/visit/{token}` | The visit page |
| «Перенести» on the visit page | `/{locale}/visit/{token}/move` | Step 3 alone, for that visit |
| A shared or reloaded salon page | `/{locale}/about` | The salon's page, step 1 under it |
| A shared or reloaded barber page | `/{locale}/barber/{staff-slug}` | The barber's page, step 1 under it. A barber who is not booked online (an old link): step 1 |

`{locale}` is `ru`, `et` or `en`. The language button is top right on every
step; on the first one the client-account icon is left of it, as Altegio
has it: «Мои записи», `/{locale}/me` (29.12.2026; docs/client-app.md).

## Steps

Each step ends on one «Продолжить» at the bottom, as in Altegio.

1. **Barber.** The salon's mark, name and address (the name opens the
   salon's page, below). «Любой свободный барбер», then each
   barber with photo, name and surname, role, stars and review count, an
   «i» and a radio. The «i» is on every row and opens the barber's own
   page (below). «Любой» is picked from the start, so «Продолжить» is
   ready at once (round 19). Only when the salon has «Любой специалист»
   switched off is nobody picked, and «Продолжить» waits.
   - The names are name and surname, as in Altegio (round 19), and in the
     data itself (`staff.display_name`, migration
     `049_staff_full_names.sql`), so the journal, the letters and the SMS
     say the same. The link's slug stays the first name.
2. **Services.** That barber's services with his own time and price, each
   with a tick box; several can be ticked. With «любой» the price is a
   range, and a service nobody does together with the ticked ones is
   greyed. The bar with the count, the time and the price comes with the
   first tick.
3. **Day and time.** A month calendar, Monday first, that stays on top; the
   month's name folds it to one week. Full days are grey: tapping one says
   «На этот день свободного времени нет» and offers the nearest date. Times
   are pills under «Утро / День / Вечер», each foldable. «Продолжить» comes
   once a time is picked.
   - The page opens on the nearest day with a free time, not on a full
     «today»: one dead end less than Altegio.
   - Special time carries its extra on the pill («+20 €») and one line of
     legend under the times.
4. **Details.** The visit with a pencil on the barber, the day and the
   services (each changes that one thing and comes straight back, below);
   «Ваши данные»: name, phone, e-mail, comment, the reminder and a consent
   tick; the total; «Записаться».
   - **The reminder** is a short list (round 19): an hour, two hours,
     three hours before, the day before, or none. The salon's own time
     (`reminder_min`, two hours unless changed) is picked from the start;
     a salon whose time is none of the four has it in the list too, in
     its place. The booking carries the lead in minutes (`reminderMin`,
     `null` for none); the server keeps a lead of that list on the visit
     (`appointments.reminder_min`), where the SMS queue reads it. A whole
     number that is not on the list (a page opened before the salon
     changed its own time) books with the salon's time now; no number,
     zero or less is refused. A request with the old yes/no switch still
     books, at the salon's time. A moved visit keeps its lead.
   - Only leads whose time is still 15 minutes ahead or more are offered
     for the chosen time (worked out again when a pencil changes the
     time; review of round 19). The salon's time picked from the start,
     when its moment has passed, gives way to the longest lead still
     ahead; «Не напоминать» is always there. A visit so soon that no
     lead is ahead has no reminder row at all, and the booking carries
     the salon's time: its moment has passed, so the SMS (with the link
     to change or cancel) goes at the next run of the queue.
   - «Вы записаны» says what will really happen: «Напомним по SMS за …»
     with the lead booked; «В ближайшие минуты пришлём SMS с деталями
     визита» when that moment had already passed; nothing when no SMS
     goes (no reminder, or a visit less than 15 minutes away, which the
     queue never texts).
   - **«Записаться»** for a number the salon has not seen asks for the
     SMS code first (below, «The code for a new number»).
5. **«Вы записаны».** The visit again, then «Добавить в календарь»,
   «Перенести или отменить», «Записаться снова», the reminder as a
   notification (when the salon offers it) and the install offer. On an
   Android phone the first one opens Google Calendar where it is
   (docs/client-app.md).
6. **«Скоро увидимся».** After «Добавить в календарь» (Renat, 19.11): a
   goodbye by name, and after a few seconds the start again by itself, so
   nobody wonders what else to press. The start then shows «Ваш визит».
   The seconds count only while he looks at it (he comes back from the
   calendar), and a quiet link adds the visit once more (30.12.2026).

## The salon's page («REMPIRE ▾»)

*20.11.2026, built.* Dim: the small sheet with the address did not match
the widget, where the same tap opens a whole «about» page. Ours now opens
one too, in the widget's order (screenshots of it at 375 px, 20.11):

1. A back arrow on the grey band; scrolled down, a white bar with the
   back arrow, the small mark and the name.
2. The mark over the white panel's edge; the name.
3. «★ 4,9 · 7 отзывов»: the average and the count of the reviews about the
   salon itself; a tap scrolls down to them. Not there when there are none.
4. The address (opens the maps app) and the hours line.
5. «Контакты»: every phone (each a `tel:` link, the main one first, its
   label in grey under it) and the site; Instagram, Facebook, WhatsApp,
   Telegram and Viber by name when set (none is today).
6. «О компании» and the salon's own words.
7. «Фото»: a strip of photos (today the logo on black).
8. «Как нас найти»: the address again, the postcode and the country under
   it, and a map with the pin. The map is our own picture of
   OpenStreetMap's tiles (`src/components/osm-map.tsx`, no key, no map
   library), its tiles loaded only when scrolled near, «© OpenStreetMap» a
   link of its own; the rest of the map is one tap into the phone's maps
   app (Google Maps at the pin). No pin, no map.
9. «Отзывы», «7 отзывов» (or «Отзывов пока нет»), the card «Оцените и
   напишите отзыв» with five empty stars, then the reviews, the newest
   first: initials in a grey circle, the name as signed, the stars, the
   date, the text; six, then «Ещё отзывы» for six more.
10. «Записаться» at the bottom: the booking start (a visit being moved goes
    back to its times).

- **Opening and closing:** it opens over whatever step is on, and the
  address becomes `/{locale}/about` (a pushed entry). The back arrow, the
  phone's back and Escape close it, and the step is as it was, scrolled
  where it was. Opened by its own address, the booking start is under it.
- **Data:** `locations` (migrations 028 and 034): `schedule` and `about`
  per language, `website`, `photos`, `lat`/`lng`, `phones` (the main one
  also in `phone`), `country`, `postcode`, the socials and messengers.
  REMPIRE's public values are filled in by the migrations and by the demo
  seed. The reviews are `reviews` with no barber and not hidden
  (`src/lib/reviews.ts`, `salonReviews`; `/api/salon/reviews`): the name
  as signed, no client and no phone.
- **Writing a review** (decision page round 11): a tap on a star of the
  card opens the sheet (`src/app/[locale]/salon-review.tsx`): the stars and
  their word, «О ком отзыв» (the salon or a barber), «Имя», «Отзыв»,
  «Отправить» and «Отзыв появится после проверки салоном»; sent, «Спасибо
  за отзыв!». POST `/api/salon/reviews` keeps it waiting (pending and
  hidden, migration 035) until the owner presses «Одобрить» in «Отзывы»,
  where the new ones come first with «Новый». No captcha, no phone, no
  e-mail: a field no person sees, a few seconds' minimum, no links, three
  an hour and five a day from one address (kept only as a day's hash,
  cleared after two days) and fifty a day for the whole site.
- **The admin:** «Настройки → Контакты» (the address found on the map with
  «Найти», the pin dragged, several phones), «Бренд» and «Галерея».

## The barber's page (the «i» on a row)

*12.12.2026, round 19.* The widget has an «i» on every barber and a page
of his own behind it; ours had a small sheet, and only for a barber with
words about himself. Now every row has the «i», on step 1 and on the
barbers to choose from:

1. A back arrow on the grey band; scrolled down, a white bar with the
   back arrow, his small photo and his name.
2. His photo, large and round, over the white panel's edge; his name and
   surname; his role.
3. His stars and «N отзывов», when he has reviews.
4. «О барбере» and his own words, when `staff.bio` has any.
5. «Отзывы»: the same card «Оцените и напишите отзыв» as on the salon's
   page (the sheet opens with him already chosen under «О ком отзыв»),
   then the published reviews about him, the newest first, six and then
   «Ещё отзывы».
6. «Выбрать барбера» at the bottom: he is ticked in the list the page was
   opened from, and that list is back where it was.

- **Opening and closing** are the salon's page's: a pushed entry at
  `/{locale}/barber/{staff-slug}`; the back arrow, the phone's back and
  Escape close it, and the step under it is as it was, scrolled where it
  was. Reloaded or opened by its address, the booking start is under it.
- **Data:** `salonReviews(…, { staffId })` in `src/lib/reviews.ts` and
  `GET /api/salon/reviews?staff={id}`: only the reviews about him that
  the owner approved. The count and the stars are the ones his row shows.
- Opened from the barbers to choose from, the button reads «Это время
  занято» and cannot be pressed for a barber who is not free then.

## Changing one thing from the details (the pencils)

*12.12.2026, round 19.* A pencil used to send the client back through
the steps after it. Now each changes its one thing and returns to the
details, as in the widget. Whatever was typed into the form stays: the
name, the phone, the e-mail, the comment, the reminder, the tick. «Back»
on a step a pencil opened leaves the visit as it was.

- **Services.** The services step with the ticks as they are.
  «Продолжить» asks whether the chosen time still fits the new services
  for that barber (`/api/slots`, asked exactly as the time step asks). It
  does: the details, the same start, the new end and total. It does not:
  the time step opens on the same day with one line, «Выбранное время не
  подходит для этих услуг. Выберите другое.»; a time picked there goes
  to the details, and «Back» there returns to the services.
- **Time.** The day and time step with the chosen time marked; a time
  and «Продолжить»: the details.
- **Barber.** A screen of its own, «Выберите барбера»: only the barbers
  who do every chosen service; each row with photo, name, role, stars and
  count, the «i» and *his* total for these services; the barber of the
  visit ticked. A barber who is not free at the chosen time is grey, says
  «Это время занято» and cannot be ticked (each is asked for that one
  day when the screen opens). The usual bar (count, time, price) and
  «Продолжить», which returns to the details with the new barber, his
  time and his price, at the same start. A visit booked with «любой»
  opens the same screen with the barber it was given ticked; «Продолжить»
  makes whoever is ticked there the client's own choice, the barber
  «любой» gave too (review of round 19: before, he stayed «первый
  свободный» and the booking could go to another). So does «Выбрать
  барбера» on his page opened from that screen: it ticks him, and
  «Продолжить» pins him. «Back» leaves the visit as it was.
- **Services with «любой».** The barber the details show stays when he
  does the new services at that time (he is asked first); only when he
  does not is «любой» asked again. The booking sends him along
  (`preferStaffId`), and the server books him first while he is free at
  the price shown (`src/lib/booking.ts`).

## The code for a new number

*Renat, 12.12.2026.* Fake online bookings block the barbers' time. An SMS
code for numbers the salon has not seen; regulars notice nothing. About
3 cents a new client. Code: `src/lib/booking-code.ts`, migration 051. Once
WhatsApp is set up (docs/whatsapp.md) the code goes by WhatsApp first and the
step says so («Код отправлен в WhatsApp на …», «Код из WhatsApp»); the same
code follows by SMS when WhatsApp fails, is not delivered within 60 s, or
the client taps «Не пришло? Отправить SMS» (after 20 s). Without it,
everything below is SMS, as written.

- **Who.** At «Записаться» the phone is normalised as always. A number
  that is a client's of this salon (his phone or his second phone, not
  anonymised; every client the staff added and every Altegio import
  counts) books as before. So does every number while the switch
  «Код по SMS для новых номеров» («Настройки → Онлайн-запись», on unless
  switched off) is off. A client who exists only through online visits
  booked without a code (none could be sent then) is asked again, until
  one of his visits is confirmed by a code, made by the staff, or
  attended. Visits the staff make (admin, barber app) and a client
  moving his own visit by its link never meet a code.
- **The step** («Подтвердите номер», after «Записаться»): «Мы отправили
  код на +372 …» with the number alone (never the client's name or
  anything from his card), a 4-digit field (numeric keyboard,
  `autocomplete="one-time-code"`, a pasted text keeps its four digits; the
  phone can fill it in from the SMS, docs/client-app.md),
  «Подтвердить», «Отправить ещё раз» after a minute with its countdown,
  and «Изменить номер», back to the details with everything typed kept.
  A wrong code: one line under the field with the tries left. The time
  is **not held** while the code is typed: taken by then, «Подтвердить»
  brings the details back with the nearest free times, as any booking.
- **The code.** 4 digits, 10 minutes, 5 wrong tries (then dead), tied to
  the number and to the very request: its Idempotency-Key (the id the
  page holds; a new time or barber is a new key), services, barber and
  start. Kept only as an HMAC keyed with the database's own salt (035),
  the number too; never in a log, the outbox or the database in clear.
  «Отправить ещё раз» replaces that request's old code (another
  request's code for the number stays alive, so nobody locks a stranger
  out by asking for codes to his number); the same «Записаться» again
  within the minute sends nothing new, two at once included (asked under
  the salon's lock). The SMS is English, one
  GSM-7 part: «REMPIRE: your booking code is 1234. Valid for 10
  minutes.» (the salon's name in front).
- **What it may cost** (security review, 13.12.2026). A number: 3 codes an
  hour, 5 a day. An address: 5 an hour, 10 a day (the address as the
  booking limit counts it: none, or this machine, is not counted; its
  hash starts afresh at the salon's midnight, accepted). The salon: 60 in
  24 hours. Every window rolls. A code typed for a number that has no
  live code («expired»: none sent, or ten minutes gone) costs the address
  one of its codes too: whether a number is a client's (it books) or new
  (it is asked) is visible by design, but not for free. Past any limit,
  and after five wrong tries, nothing is sent and nothing is booked: a
  line asks to call the salon, with its number.
  - **The salon's 60 used up** refuses every new number («Сейчас мы не
    можем отправить код на новый номер. Позвоните в салон…»; regulars
    book as always) and mails the salon's owner logins, once a salon
    day, in each login's language: there is no alert address of ours in
    the code yet (`docs/launch.md` B7 has none), so the owner hears of
    it, and may switch the check off. Before the review the 60th code
    booked the rest unconfirmed: one address and two numbers could burn
    the salon's day and keep it burnt.
- **Only to these countries** (`CODE_COUNTRIES` in
  `src/lib/booking-code.ts`, by calling code): Estonia and the rest of
  the EU (27) and the EEA (Iceland, Liechtenstein, Norway), the United
  Kingdom, Switzerland and Ukraine, 33 in all. Why: REMPIRE's clients
  come from there, and an SMS elsewhere can cost many times as much.
  «SMS pumping» lives on that: fake sign-ups that make a site text
  premium-rate numbers in expensive countries, the site paying. A new
  number from anywhere else gets «На номер этой страны мы не можем
  отправить код. Позвоните в салон…» under the phone and the salon's
  number; it is never booked unconfirmed. A client the salon knows books
  from any number. France's overseas departments (+262, +590, +594, +596)
  and the Faroes and Greenland have calling codes of their own and are
  not in the list.
- **Deliverability: a code is asked for only when an SMS can reach the
  number** (`smsReaches` in `src/lib/sms.ts`):
  - Messaggio set up, and the number one it may text now (on the live
    site every number; in staging's test run, `ALLOW_INDEXING` not
    `yes`, only the numbers in `SMS_TEST_TO`): yes.
  - Otherwise the SMS would only be printed (the console transport, or a
    staging number outside `SMS_TEST_TO`) or not sent at all (no SMS set
    up in production). On a deployed site (`VERCEL_ENV` production or
    preview) nobody reads the print, so no: and a code is never printed
    there. Locally and in tests the printed SMS stands in for the real
    one (Vitest reads `sentSms`, Playwright the server's log), so yes.
  - «Deployed» fails closed: a production build (`NODE_ENV=production`)
    counts as deployed even when `VERCEL_ENV` is missing, unless it is the
    e2e server, which says so itself (`E2E_SERVER=yes`, never set on
    Vercel; `VERCEL_ENV` production or preview wins over it).
- **The provider refuses this number** (a junk number such as
  `+3721234567`, which is a number to us but not to the network): nothing
  is booked; under the phone «Не удалось отправить SMS на этот номер.
  Проверьте его или позвоните в салон.» and the salon's number. The try
  counts toward the number's, the address's and the salon's limits.
- **When SMS cannot go to any number** — SMS not set up or not able to
  reach a phone from here (the rule above), the provider refusing our
  account (401, 403) or failing (429, 5xx, no answer) — the booking goes
  through all the same, marked `appointments.phone_unconfirmed`; nothing
  went, so the try is not counted. A request that timed out may still
  have been delivered: booked, marked, and the try counts. The staff see
  «номер не подтверждён» under the number on the visit's card (the
  admin's wide window and phone sheet, the barber app's sheet). The
  client sees no difference. A dead SMS provider never costs the salon a
  real client.
- **One visit per «Записаться».** The Idempotency-Key still guarantees
  it: «Подтвердить» twice with the right code books once (the second
  gets the same visit back), and the code is used up in the visit's own
  transaction.
- **API.** `POST /api/bookings` answers 202 `{ code: "sent", to,
  resendIn }` instead of booking; the same request with `code` books (201)
  or answers 422 `code_wrong` (`left`) / `code_expired`, 429 `code_tries`
  / `code_limit` / `code_cap`. A number no code can go to: 422
  `phone_unreachable` or `phone_country`, both with `field: "phone"`.

## Moving and cancelling (the visit's own link)

REMPIRE's Altegio is set to «Разрешить клиентам переносить записи онлайн»
and «… отменять записи онлайн», both «Без ограничений» (read in its
settings, 19.11). Ours does the same from `/{locale}/visit/{token}`.

The page is in Altegio's layout (Dim, 12.12; built in round 20, canvas
boards 8 and 9): the day and time on a dark band, one «EN» button that
opens the booking's language sheet, the barber's photo over the band's edge
with his stars, our buttons, the reminder, the services, then the salon
(logo, map, address, phone, e-mail, site) and, last, the quiet «Keep
REMPIRE on your phone» line. A cancelled visit has a grey band with
«Отменено»; one that is over says «Прошёл»; straight after a move,
«Перенесён». Both show «Записаться снова» first.


Both buttons stand on the booking's last screen too («Вы записаны»; Dim,
29.12.2026): «Перенести» opens the times at once, «Отменить визит» asks
there. Before, one link led from it to this page, with the same choice once
more. The visit's page stays where the letters, the SMS and «Ваш визит» lead.

- **«Перенести»** opens `/{locale}/visit/{token}/move`: the day and time
  step alone. The barber and the services stay as booked; the visit's own
  time does not stand in its way; the time it has now is greyed. «Перенести
  сюда» moves the visit itself (the same record, the same link), and its
  page then says «Перенесён» on the band.
  - Only a time the booking page would offer is taken, at the price shown
    (special time is priced again for the new time).
  - The barber hears of it by push; the client gets the «moved» letter if
    the booking had an e-mail.
  - Code: `src/lib/client-move.ts`, `/api/visit/{token}/slots` and
    `/api/visit/{token}/move`.
- **«Отменить визит»**: two taps, at any time before the visit.
- **Less than two hours before** (`late_change_min`, 120; Renat,
  23.12.2026; `src/lib/late.ts`): either button first asks the client to
  call the salon and warn his barber: «Позвонить в салон», «Оставить»,
  and last «Всё равно отменить» / «Всё равно перенести». It is never
  refused. The barber's notice, the visit's history and the client's
  counts then say «поздно»; the client is not told so. A letter's link to
  the move page comes back to the same question (`?ask=move`). A page left
  open past the line asks at the tap (`cancelByClient` answers `ask`).
- A salon that sets `cancel_cutoff_min` above 0 closes both inside that
  time, and the page says to call.

## What differs from Altegio, on purpose

| Altegio | Ours | Why |
|---|---|---|
| Their texts; «Комментарий к записи» in Russian inside the English page | Our own texts in RU, ET, EN | Dim: our texts |
| A client-account icon that opens their own app's account | The same icon opens «Мои записи» here | One place for his visits, no other app (29.12.2026) |
| «Powered by Altegio» | Nothing | Never their name |
| A «Service» category chip above the list | No chip | REMPIRE has one category; a chip that does nothing is noise |
| The reminder: 16 choices, from 1 hour to 7 days | Five: 1, 2 or 3 hours before, the day before, none (and the salon's own time, when it is another); only those still ahead | Round 19: a short list. One SMS per visit, at the lead picked |
| No check of the number | An SMS code for a number the salon has not seen | Renat, 12.12.2026: fake bookings; regulars never see it |
| Privacy policy and user agreement links at the tick | Our own privacy policy at the tick (`/{locale}/privacy`, 23.11) | No user agreement: nothing to agree to beyond the booking |
| The salon's page: an Apple map you can pan | An OpenStreetMap picture, one tap to the maps app | No map keys |
| Change or cancel until the salon's cutoff | At any time before the visit | Renat, 19.11: no cutoff, `cancel_cutoff_min` is 0. Since 23.12.2026 the last two hours first ask to call the salon |

## Kept from before

- **«Ваш визит»** on step 1: the visit this device booked, until it is over
  or cancelled, with the way to change it.
- **A returning client:** name, phone and e-mail are filled in; the barber
  of last time is picked, where he stands in the list (only a barber's
  own link moves him to the top).
- **A time taken meanwhile:** the details show the nearest free times, and
  what was typed stays.
- **Desktop:** the same 600 px column, centred, as Altegio's.

## Open

- **The «booked» screen** is ours in the same look: Altegio's cannot be seen
  without booking. A screenshot from Renat makes it exact.
- **The privacy policy** (`/{locale}/privacy`, linked at the tick and on
  the salon's page since 23.11) is a draft until Renat agrees its text.
- **«The main page»** after the goodbye is the booking start. Once booking
  sits on rempire.ee it may be the site's home.
