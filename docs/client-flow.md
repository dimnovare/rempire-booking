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
| The link in a confirmation, an SMS or a reminder | `/{locale}/visit/{token}` | The visit page |
| «Перенести» on the visit page | `/{locale}/visit/{token}/move` | Step 3 alone, for that visit |
| A shared or reloaded salon page | `/{locale}/about` | The salon's page, step 1 under it |
| A shared or reloaded barber page | `/{locale}/barber/{staff-slug}` | The barber's page, step 1 under it. A barber who is not booked online (an old link): step 1 |

`{locale}` is `ru`, `et` or `en`. The language button is top right on every
step: Altegio has a client-account icon there, and we have no client
accounts.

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
     `null` for none); the server takes only a lead of that list and
     keeps it on the visit (`appointments.reminder_min`), where the SMS
     queue reads it. A request with the old yes/no switch still books,
     at the salon's time. «Вы записаны» names the lead picked, and a
     moved visit keeps it.
5. **«Вы записаны».** The visit again, then «Добавить в календарь»,
   «Перенести или отменить», «Записаться снова», the reminder as a
   notification (when the salon offers it) and the install offer.
6. **«Скоро увидимся».** After «Добавить в календарь» (Renat, 19.11): a
   goodbye by name, and after a few seconds the start again by itself, so
   nobody wonders what else to press. The start then shows «Ваш визит».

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
  opens the same screen with the barber it was given ticked; left as it
  is, it stays «первый свободный».

## Moving and cancelling (the visit's own link)

REMPIRE's Altegio is set to «Разрешить клиентам переносить записи онлайн»
and «… отменять записи онлайн», both «Без ограничений» (read in its
settings, 19.11). Ours does the same from `/{locale}/visit/{token}`:

- **«Перенести»** opens `/{locale}/visit/{token}/move`: the day and time
  step alone. The barber and the services stay as booked; the visit's own
  time does not stand in its way; the time it has now is greyed. «Перенести
  сюда» moves the visit itself (the same record, the same link), and its
  page then says «Визит перенесён».
  - Only a time the booking page would offer is taken, at the price shown
    (special time is priced again for the new time).
  - The barber hears of it by push; the client gets the «moved» letter if
    the booking had an e-mail.
  - Code: `src/lib/client-move.ts`, `/api/visit/{token}/slots` and
    `/api/visit/{token}/move`.
- **«Отменить визит»**: two taps, at any time before the visit.
- A salon that sets `cancel_cutoff_min` above 0 closes both inside that
  time, and the page says to call.

## What differs from Altegio, on purpose

| Altegio | Ours | Why |
|---|---|---|
| Their texts; «Комментарий к записи» in Russian inside the English page | Our own texts in RU, ET, EN | Dim: our texts |
| A client-account icon | The language button | No client accounts |
| «Powered by Altegio» | Nothing | Never their name |
| A «Service» category chip above the list | No chip | REMPIRE has one category; a chip that does nothing is noise |
| The reminder: 16 choices, from 1 hour to 7 days | Five: 1, 2 or 3 hours before, the day before, none (and the salon's own time, when it is another) | Round 19: a short list. One SMS per visit, at the lead picked |
| Privacy policy and user agreement links at the tick | Our own privacy policy at the tick (`/{locale}/privacy`, 23.11) | No user agreement: nothing to agree to beyond the booking |
| The salon's page: an Apple map you can pan | An OpenStreetMap picture, one tap to the maps app | No map keys |
| Change or cancel until the salon's cutoff | At any time before the visit | Renat, 19.11: no «позвоните в салон». `cancel_cutoff_min` is 0 |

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
