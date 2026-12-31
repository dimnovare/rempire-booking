# The client's app: «Мои записи» and his notifications

Dim, 29.12.2026 («We do all of them now and test. Turn on only the ones
currently Altegio on»), from three boards he approved that evening. The
app itself (manifest, icon, install offer) is in docs/apps.md; the booking's
steps in docs/client-flow.md.

Three parts:

- **A.** «Включить уведомления» instead of «Напомнить уведомлением», and
  notifications when the salon cancels, moves or writes in a visit.
- **B.** The booking follows the client into the iPhone app.
- **C.** «Мои записи»: a sign-in by phone number, all his visits, and three
  switches of his own.

## What the client sees

| Where | What |
|---|---|
| First screen, left of the language button | A person icon → `/{locale}/me`. The widget we follow has its client account in the same place |
| After a booking, and on the visit's page while it is ahead | «Включить уведомления» with one line of what comes; on: «Уведомления включены» and «Настроить» |
| The same, an iPhone's browser | The three steps to the home screen (iOS gives notifications to the installed app only), and that the booking will be there |
| `/{locale}/me`, nobody signed in | His number → a code by SMS → signed in on this phone |
| `/{locale}/me` | The visits ahead, each with «Перенести» and «Отменить»; one the salon wrote in says «от барбера»; the past ones (20) with «Повторить»; the row «Уведомления» |
| `/{locale}/me/notifications` | Three switches, and the number with «Выйти» |

- The line under the button promises only what «Настройки → Уведомления»
  has on (`remindLead` in `remind-me.tsx`): with a move off, as at first, it
  is «Напомним о визите и сразу напишем, если запись отменят.»
- «Повторить» is `/{locale}?b=<barber>&s=<service ids>`: straight to the
  times, when he still does all of them; else the first step, him picked.
- «Перенести» goes to the visit's own time step and «Отменить» uses the
  visit page's own rules, the question to call first included.
- The barber's line of a visit ahead («›») opens the visit's own page, and
  so does «Ваш визит» on the first screen, signed in or not (Dim,
  30.12.2026: signed in, it led to the list, and the page could not be
  reached). Signed in with the visit's number, that page has an arrow back
  to the list.

## The notifications

| Kind | When | At first | Text |
|---|---|---|---|
| `client_reminder` | Before the visit | on | docs/apps.md |
| `confirmation` | The salon wrote a visit in | on | «Вы записаны: чт 11.02, 15:00, Slava. Записал барбер.» |
| `moved` | The salon moved it | **off** | «Запись перенесена: чт 14.01, 13:30 → пт 15.01, 12:00, Slava.» |
| `cancelled` | The salon cancelled it | on | «Запись отменена: … Нажмите, чтобы выбрать другое время.» |

- What is on at first is what was on in the salon's tool before. Renat
  switches them on «Настройки → Уведомления» (the chip «Push» of the type;
  `OFF_CHANNELS` in `src/lib/admin/notifications.ts`).
- Never for what the client did himself. Several moves in a row make one
  message (two minutes, as the letter), and a visit put back where it was
  makes none; written in and cancelled before he heard of it: nothing.
- «Записал барбер» needs a phone that is signed in: nothing else ties a
  phone to a visit he did not book on it.

The three switches (`client_phones`, one row a browser):

| Switch | At first | Kinds |
|---|---|---|
| «Мои записи» | on | the four above, and a message written to him by hand |
| «Поздравления и приглашения» | on | birthday, after a missed visit, the request for a review |
| «Новости и предложения» | off | a message to many clients |

So a message to many by notification reaches only the phones that turned
the third one on.

## The sign-in

`POST /api/me/signin` (`src/lib/booking-code.ts`, `signInCode`;
`src/lib/client-session.ts`).

- A code goes by SMS (about three cents) to whatever number is typed. No
  answer says whether it is a client's, and a number with no visits opens an
  empty list.
- The code: four digits, ten minutes, three wrong tries, works once, only
  for the request it was sent for. A booking's code never fits here, nor
  the other way round (`booking_codes.purpose`).
- Limits, rolling: a number 3 an hour and 5 a day, an address 5 an hour and
  10 a day, the salon 60 a day; and 40 wrong tries a day in the whole salon,
  past which no code is sent and none is compared until they are a day old.
- A booking confirmed by a code signs him in too, when nobody is signed in
  in that browser and the code was right within the sign-in's own limits
  (three tries, and fewer than 40 wrong booking tries that day in the
  salon); past them it only books. A booking by a number the salon knows
  signs nobody in: nothing proved the number.
- The session: a random token in an HttpOnly cookie (`__Host-rb_me`), its
  sha-256 in `client_sessions`, 400 days from the last use. It holds the
  **number**, never a client; whose visits it opens is asked each time
  (`src/lib/my-visits.ts`): the card with that first phone now. A second
  phone opens nothing. Anonymising a card ends the sessions of its numbers.
- «Выйти» ends the session, takes this phone off that number's visits and
  clears what the page kept (name, number, last visit).

What stands from the security review of 18.11 (migration 013): **anyone can
book with somebody else's number, so a visit's link opens that visit alone.**
Only a code sent to a number opens its visits. The list never shows a link
to a visit; the visit's line and «Перенести» make one when they are tapped,
after asking again whose visit it is (`me/open-mine.ts`, `me/actions.ts`).

The requests of these pages are refused when the browser says another site
made them (`ownRequest`), and a push address goes in the body, never in an
address, so no log keeps it.

### The code's screen, and the phone that types it in

Dim, 30.12.2026, as ProcuLink's (`code-boxes.tsx`, one for the sign-in and
the booking): a wrong code turns the four boxes red, says so under them, and
they empty themselves; a right one closes into a tick before the next screen.

The SMS ends with a line for the phone: «@booking.rempire.ee #1234», the
page's own address and the code (`codeLine` in `src/lib/booking-code.ts`).

- Android, in Chrome and in the installed app: the page waits for the SMS
  from before it is sent (`sms-code.ts`, WebOTP). The phone asks once
  whether the page may read it; «Allow» fills the code in and sends it.
- iPhone: the keyboard offers the code; one tap.
- A phone that does neither, or «No»: he types it.

The code never comes as a notification: it proves that he holds the number,
and a notification goes to whichever phone once turned them on for it.

## «Добавить в календарь»

`add-to-calendar.tsx`, on «Вы записаны» and on the visit's page. An iPhone
opens the calendar file by itself. Android downloads it, and it then has to
be found and tapped; so Chrome on Android opens Google Calendar with the
visit filled in, and a phone without that app gets the file as before
(`src/lib/calendar-link.ts`). No page can open another calendar app there:
tried on 30.12.2026 with Samsung's. An entry made in Google Calendar has
that calendar's own reminder, and does not change when the visit does: no
page can take an entry out of a client's own calendar. The pages do not
remind him of that after a cancel or a move: he knows it himself (Dim,
30.12.2026).

Google Calendar may refuse the first time («No calendars have been
synchronised with this device yet», Dim's phone, 30.12.2026): it was asked
before it had loaded its own calendars. The same link worked half a minute
later. The page cannot see that; so «Скоро увидимся» counts its seconds only
while it is on the screen, and offers «Добавить ещё раз».

## From page to page

*30.12.2026, from Dim's recording.* The booking, «Мои записи», a visit and
the notifications are pages of their own; a tap loads the next one. Chrome
on Android draws its own thin loading line at the top while it does, in the
installed app too; a page cannot turn it off.

Between two pages the screen was empty for 0.2–0.3 s: Next sent the page's
empty frame at once, and React holds what comes after a frame for 0.3 s. Now
each of these pages waits for its data and comes whole (no `<Suspense>`
around it, `export const instant = false`), so the browser keeps the old page
on the screen until the new one is there. With 150 ms of data: 0.3 s of empty
screen before, none now, and the next page about 0.2 s sooner.

The start shows a visit only this device remembers after asking about it
(`recall` in booking-flow.tsx): a visit cancelled a moment ago used to stand
there until the answer came.

«Back» is different: the browser wakes the page he left, frozen as it stood,
and only then does the page ask the server («A page left open», below). For a
quarter of a second the visit he had just cancelled was there again (Dim's
second recording that day). So the pages leave word for each other
(`visit-news.tsx`, sessionStorage): the visit's page and «Мои записи» write
down how a visit stands, and the start, «Мои записи» and the visit's page
read it as they wake, before they are drawn: a cancelled visit is gone, a
moved one has its new time. The server is still asked after that. (Chrome
keeps no frozen «Вы записаны»: back from there, the start is loaded anew.)

After «Yes, cancel» the visit's page shows its head, with «Cancelled» and the
way back; it used to stay where the question had scrolled it.

*31.12.2026, a real iPhone.* The page a cancel leads to takes the place of
the one it was made on (`RedirectType.replace`). After a move the address
ends in `?moved=1`; the cancelled visit's page came on top of that one, and
«back» showed the visit as it stood, with both its buttons, for as long as he
looked: Next drew it from its own memory, no page woke, and nobody asked the
server. The page he moved it on, behind that, goes to the visit's page when
the visit is off. The same for a cancel in «Мои записи» after `?ask=` and on
«Вы записаны» itself.

«Вы записаны» opens at its top. On that iPhone it opened at its bottom in two
bookings of three. An empty page that did the same did not (58 rounds), so
the cause is not proven; the page now goes to the top before it is drawn and
three times more within 0.6 s, until he touches it.

## Into the iPhone app

«Add to Home Screen» copies the site's cookies into the app and nothing
else (WebKit, iOS 17.2). So the booking keeps its visit's link in a cookie as
well (`__Host-rb_visit`, until the visit is over), and the visit page keeps
its own when an iPhone opens it (`POST /api/visit/<token>/keep`: he may have
come from an SMS). The booking page reads it on the server
(`src/lib/kept-visit.ts`) and shows «Ваш визит»; a sign-in comes along the
same way. What the device itself remembers (localStorage) wins where it is.

The three steps name Safari's own buttons. On iOS 26 «Add to Home Screen» is
folded under the Share list's round button with a down arrow («View More»),
so step 2 says where to look, by its look: its name in the phone's language
is Apple's.

## A page left open

An app on the home screen stays open for days. When it is on the screen
again (`stay-fresh.tsx`: `visibilitychange`, or `pageshow` of a page the
browser kept), the visit's page and «Мои записи» are drawn anew, «Ваш визит»
is asked again, and «Вы записаны» gives way to the visit's own page if the
salon moved or cancelled it meanwhile. The server is asked first: without a
network the page stays as it was. The steps of a booking being made, the
code and the sign-in are never touched.

## Where

- Database: `db/migrations/068_client_app.sql` (`client_sessions`,
  `client_phones`, the view `client_visit_phones`).
- Sending: `src/lib/client-push.ts` (`queueClientPush`), `src/lib/outbox.ts`
  (`composeVisitPush`), `src/lib/push-kinds.ts` (the texts).
- Pages: `src/app/[biz]/[locale]/me/`, `remind-me.tsx`, `phone-push.ts`,
  `stay-fresh.tsx`, `visit-news.tsx`.
- Routes: `src/app/api/me/{signin,signout,phone}`, `api/visit/[token]/{push,keep}`.
- Tests: `tests/client-session.test.ts`, `tests/client-push.test.ts`,
  `tests/notifications.test.ts`, `e2e/client-app.spec.ts`,
  `e2e/come-back.spec.ts`, `e2e/app.spec.ts`.

## Not checked by a test

A real notification, and an iPhone's own «Add to Home Screen» with the
cookies: both need a real phone. So does a code filled in from a real SMS
(the test plays the phone's part). Checked by hand on staging on 30.12.2026,
on an iPhone 17 with iOS 26.5: the app from the home screen opens with «Ваш
визит», «Включить уведомления» asks once and holds for the next booking, the
salon's cancel arrives in seconds, and opening it leads to the times of the
same barber and services. The calendar's link the same day: on a Pixel 9 it
opens Google Calendar, on a Galaxy S25 without that app the file.
