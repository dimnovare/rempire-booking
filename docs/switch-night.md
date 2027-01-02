# Switch night, Saturday 02.01 → Sunday 03.01.2027

Dim and Claude, about 90 minutes, after the salon closes. **Renat is not
needed at night**: everything he holds is handed over before (below). The
salon is closed on 03–04.01 for the staff days; the first working day is
Tuesday 05.01. One exception (Renat, 25.12): Valentin works on Monday 04.01
from 10:00, so his login and his column are checked first, on Sunday. Background and the why of each step: `docs/launch.md`. The
day-by-day plan and who does what: the go-live tracker page.

## Lines (set 21.12)

- **Code: Sunday 27.12** is the last day for new features and updates on
  staging. Monday 28.12 `main` goes to `live`; that build is rehearsed and
  switched to. From then to Sunday 10.01 only fixes for what the rehearsal,
  the staff days and the first week find, each with Dim's OK. New features
  again from Monday 11.01. One exception, agreed by Renat and Dim on 02.01:
  the booking window on rempire.ee.
- **Setup: Tuesday 29.12, morning.** The setup copy (row 6). January's shifts
  go onto staging first. The import only goes into an empty database, so it
  is done once; after it, prices, services, hours and shifts change in
  production only.
- **Altegio: Saturday 02.01 at closing** (0:00 below).

## Ready by Thursday 31.12

Each line is checked off before the night; any line not done moves the
night, not the other way round.

| # | What | Who | Checked by |
|---|------|-----|------------|
| 1 | **Done 21.12** (`rempire-booking-production`, EU West; CA in Dim's folder `Rempire/booking-production/railway-production-ca.pem`, valid to 2036). Railway: production Postgres in «rempireshop's Projects»; its CA saved as a `.pem` in Dim's private folder | Dim | `switch-night.ps1` connects with `-SslCaFile` |
| 2 | **Created 21.12** (`rempire-booking-production`, no Git, domains added, `VERCEL_PROJECT_ID_LIVE` set); all variables in, `VERCEL_TOKEN_LIVE` set, branch `live` made; **first production deploy 21.12** (554c943): 59 migrations applied, noindex on both hosts, cron heartbeat ok. `/api/health` answers 503 `db: down` only because the database holds no business yet: copy the salon's setup from staging (`docs/launch.md`, «The move», step 5), then redeploy so the owner logins are made. Vercel, team «Rempire»: the live project **with no Git connection** (CI deploys it from `live`; a connected repo would put every push to `main` straight into production), its variables (`docs/accounts.md`), domains `booking.rempire.ee` and `staff.rempire.ee`; repo variable `VERCEL_PROJECT_ID_LIVE`; branch `live` | Dim, Claude | CI's production job deploys; `/api/health` 200 |
| 3 | **Added 21.12** (no `_vercel` TXT was needed; Resend's `MX @` deliberately left out). rempire.ee's Cloudflare zone: `booking` and `staff` CNAMEs (**DNS only**), Vercel's `_vercel` TXT, Resend's three records | Claude with Dim's OK | Vercel and Resend show «Valid» / «Verified» |
| 4 | **Verified 21.12**; production's `EMAIL_FROM` set (`booking@rempire.ee`); left: webhook (optional). Resend (booking account): rempire.ee verified, region Ireland; `EMAIL_FROM` on rempire.ee on staging and production; webhook to `staff.rempire.ee` | Dim | a staging login code arrives from rempire.ee |
| 5 | **Redirect URI added 21.12.** Google Cloud: staff.rempire.ee's redirect URI; the barbers' Google addresses as test users | Dim | «Войти через Google» on staff.rempire.ee |
| 6 | Setup copy from staging (`docs/launch.md` «Setup copy»); owner logins work; each barber's login in «Доступ»; **January's shifts and time off entered** (Altegio's exports carry no schedules). January is on staging since 24.12 and comes with the copy; left to do right after it: the few days staging's demo visits blocked (list in Dim's private `january-2027-schedule.md`), and «График до» 31.01.2027 on every barber's card, or February opens on the sample weekly hours | Dim, Claude | each barber's column shows January's hours |
| 7 | Rehearsal on production with a fresh export: `tools/switch-night.ps1 -Rehearsal` (import, compare, undo) | Dim, Claude | counts match; `undo` clean |
| 8 | The reviews file (Altegio's reviews as JSON, `scripts/import-reviews.ts`), outside the repository | Claude | its `--dry-run` on the rehearsal |
| 9 | This computer: main checkout at `live`, `npm ci` done (brings `tsx`); a Python with `xlrd` 2 | Claude | `switch-night.ps1` passes its own checks |
| 10 | Altegio (Renat's login, open in the shop's Chrome): **found 21.12**, nothing pressed. Exports come as a link to Renat's e-mail (his login); he forwards them to Dim. No single «online booking off» switch: it is each barber's toggle (0:00 below). The session must still be open on 31.12, or Renat's password is needed on the night | Dim, Claude | Altegio opens in the shop's Chrome on 31.12 |
| 11 | rempire.ee's site (`fops/rempire`): the change of every «book» button to `https://booking.rempire.ee/<lang>?b=<slug>`, ready as a branch, not merged. **Ready 21.12**: branch `booking-buttons` (`src/data/team.json` links, `src/pages/Barbershop.js` adds the page's language; the site says `ee`, booking `et`); preview `booking-buttons.rempire.pages.dev/{en,ee,ru}/barbershop` checked | Claude | the branch's preview opens each barber's column |
| 12 | Google Business Profile: manager access for the shop's Google account | Renat | the profile opens in that account |
| 13 | **Our own watcher** (`docs/watcher.md`, Dim 21.12, in place of UptimeRobot): a Cloudflare Worker, SMS from REMPIRE to Dim and Renat. Built and tested 21.12; watches staging until 29.12, then rempire.ee | Dim, Claude | «включён» arrives on both phones |
| 14 | Texts ready: the barbers' afternoon note (02.01), the barbers' staff-app message (03.01), Renat's Instagram/Facebook link change (03.01) | Claude | in the tracker |
| 15 | **Invoices** (after the copy): both companies in «Счета → Настройки» (Dim or Renat types the bank account), the one that invoices the barbers as the default, no prefix, 0 digits, not yearly; then `npm run import:isolta`, «Последний номер» = Isolta's last, each barber's company linked and the monthly rent entered in two rows: from 01.01.2027, and the new amount from 01.02.2027 (figures in Dim's private notes; nothing earlier than 01.01, or the 1 January drafts bill December again) | Dim, Claude | the number on a draft's page is Isolta's last + 1 |
| 16 | **The barbers' percent is 15 %** (Renat, 25.12): set on staging in «Счета → Процент с продаж → Для новых барберов», it comes with the copy | Claude | «Процент с продаж» in production shows 15 % for all five |
| 17 | **Shop sales**: the write key, made by Dim, the same value in the shop's `BOOKING_API_WRITE_SECRET` and booking production's `SHOP_API_WRITE_SECRET`; redeploy the shop. `SHOP_SALES` stays off until the night | Dim | both variables are set |

## The night

Times are from the salon's closing. Each step names its check; a failed
check stops the night and «Going back» in `docs/launch.md` applies.

**Dim starts at 22:00 (31.12); the salon closes at 19:00.** So 0:00 is
22:00: online booking goes off then, and the exports are made right after, so
whatever clients book or cancel until 22:00 is in them. Renat is online at
22:00 to forward the two mails at once. Barbers change nothing in Altegio
after closing.

**0:00 Freeze.** Barbers had the afternoon note: no changes in Altegio after
closing. Altegio's online booking off, in the shop's Chrome (Claude clicks
on Dim's go-ahead that night, or Dim):
- `https://app.alteg.io/settings/sidebar/staff/337850/`: in the
  «Онлайн-запись» column, each of the 5 barbers off. This also stops the
  Altegio.me app and Altegio's AI booking, which offer the same times.
- `https://app.alteg.io/appstore/337850/applications/installed`: both
  «Google Maps» entries, the switch at the top right off, so Google stops
  sending bookings to Altegio.

- `https://app.alteg.io/online_booking/337850/settings/records` (found
  02.01): «Разрешить клиентам переносить записи онлайн» and «Разрешить
  клиентам отменять записи онлайн» both off, then «Сохранить». Both are on,
  with no time limit: the links in Altegio's old SMS and letters would still
  cancel a visit there, and we would never hear of it.

*Check:* `n353848.alteg.io` and `b353848.alteg.io` (one booking page, two
addresses; rempire.ee and Google use them) offer no times.

**0:05 Exports.** Altegio mails each download link to Renat, whose login it is; he forwards both to Dim. «Клиенты», all clients; «Записи» from 03.01.2027 to the last
booked day. Both into a new folder outside the repository, e.g.
`Rempire\booking-night-2027-01-02`. *Check:* the visits file's newest day is
the last booked one, and it has fewer than 5 000 rows.

Then the lengths: the export has none, and barbers make visits longer or
shorter in Altegio. Claude reads «Отчеты» → «Визиты» (coming visits; nothing
is changed there; Dim's yes of 28.12) into `lengths.json` in the same folder
(`docs/launch.md`, «How long a visit is»). «предстоящие» is pressed first: without it
«Подробнее» loads the past visits. *Check:* the script's «Files»
names it, and the report's «no length for it» is empty or looked through.

**0:15 Import.** From the repository's root, in Dim's terminal:

```
./tools/switch-night.ps1 -ExportDir <night folder> -Python <python with xlrd> -SslCaFile <railway-ca.pem> -Reviews <reviews.json>
```

It converts, dry-runs, waits for a typed YES, imports, then the reviews.

Blocked time does not come over: the report lists it under «blocked time», and
Claude enters it by hand («Перерыв» in the journal). January's was entered on
29.12 after the rehearsal (19 blocks). **Before the import** the night's list
is compared with ours: a block Altegio no longer has is removed first, as a
visit under a block is not imported. *Check:* the dry run's «clashes» is empty.
*Check:* clients read = Altegio's count; visits from 03.01 = Altegio's;
unknown barbers and services 0.

**0:35 By hand.** What the report lists under «enter by hand» and «blocked
time», in the admin.

**0:45 Messages.** Altegio's client messages off (same hands as 0:00):
`https://app.alteg.io/notifications/337850`, «Типы уведомлений», block
«Клиент». On 21.12 these were on, all go off: «Создание записи через виджет
онлайн-записи», «Создание записи через журнал записи», «Уведомление о
подтверждении записи», «Напоминание о визите», «Отмена записи»,
«Приглашение на визит недошедших клиентов», «Поздравление с днём рождения».
The staff block stays as it is. Then production's «Настройки →
Уведомления»: every switch as on staging.

**0:55 Live.** In the live Vercel project `ALLOW_INDEXING=yes` and
`SHOP_SALES=on` (row 17; it must be on before the first working day, or what the
barbers sell is invoiced but never leaves the shop's stock), and the
repo variable `LIVE_INDEXING=yes`; then deploy through CI, not Vercel's
«Redeploy» button, so the check below runs too:
`git commit --allow-empty -m "Go live" && git push origin live`. *Check*
(CI runs it; by hand too):
`npm run check:noindex -- --expect-indexed https://booking.rempire.ee --staff https://staff.rempire.ee`
passes; `/api/health` is 200 (it now also checks the SMS and e-mail
channels and the two addresses).

**1:05 Links.** Merge the `fops/rempire` branch (Cloudflare Pages deploys in
about a minute; since 02.01 it also brings the one line of the booking
window, `docs/booking-window.md`, agreed by Renat); the Google profile's booking link to
`https://booking.rempire.ee`. *Check:* each barber's button on
`rempire.ee/{en,ee,ru}/barbershop` opens his column (the site's Estonian path is
`/ee/`), in the window over the page, and the cross closes it. If the window
misbehaves: take the line out of `public/index.html`; the buttons then open a
tab. Merge as `rempireshop`: github.com/fops/rempire → «Compare & pull
request» for `booking-buttons` → «Create» → «Merge».

**1:15 Real test.** Dim books, moves and cancels one visit with his own phone
and e-mail. *Check:* the letter, the SMS, the barber's push.

**1:30 Watch.** The watcher's page (`docs/watcher.md`) shows `booking`, `staff` and `cron` as `ok`. Done.

## Sunday 03.01, Renat (5 minutes)

- Sends the barbers the staff-app message (`https://staff.rempire.ee`, how
  to install it).
- Changes the Instagram and Facebook booking link, if it points to Altegio.

Staff days 03–04.01: barbers install the app and look at their January.
Valentin first: he works on Monday 04.01 from 10:00. Claude watches errors,
the outbox and the cron from that morning on.
