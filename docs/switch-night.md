# Switch night, Saturday 02.01 → Sunday 03.01.2027

Dim and Claude, about 90 minutes, after the salon closes. **Renat is not
needed at night**: everything he holds is handed over before (below). The
salon is closed on 03–04.01 for the staff days; the first working day is
Tuesday 05.01. Background and the why of each step: `docs/launch.md`. The
day-by-day plan and who does what: the go-live tracker page.

## Ready by Thursday 31.12

Each line is checked off before the night; any line not done moves the
night, not the other way round.

| # | What | Who | Checked by |
|---|------|-----|------------|
| 1 | Railway: production Postgres in «rempireshop's Projects»; its CA saved as a `.pem` in Dim's private folder | Dim | `switch-night.ps1` connects with `-SslCaFile` |
| 2 | Vercel, team «Rempire»: the live project **with no Git connection** (CI deploys it from `live`; a connected repo would put every push to `main` straight into production), its variables (`docs/accounts.md`), domains `booking.rempire.ee` and `staff.rempire.ee`; repo variable `VERCEL_PROJECT_ID_LIVE`; branch `live` | Dim, Claude | CI's production job deploys; `/api/health` 200 |
| 3 | rempire.ee's Cloudflare zone: `booking` and `staff` CNAMEs (**DNS only**), Vercel's `_vercel` TXT, Resend's three records | Claude with Dim's OK | Vercel and Resend show «Valid» / «Verified» |
| 4 | Resend (booking account): rempire.ee verified, region Ireland; `EMAIL_FROM` on rempire.ee on staging and production; webhook to `staff.rempire.ee` | Dim | a staging login code arrives from rempire.ee |
| 5 | Google Cloud: staff.rempire.ee's redirect URI; the barbers' Google addresses as test users | Dim | «Войти через Google» on staff.rempire.ee |
| 6 | Setup copy from staging (`docs/launch.md` «Setup copy»); owner logins work; each barber's login in «Доступ»; **January's shifts and time off entered** (Altegio's exports carry no schedules) | Dim, Claude | each barber's column shows January's hours |
| 7 | Rehearsal on production with a fresh export: `tools/switch-night.ps1 -Rehearsal` (import, compare, undo) | Dim, Claude | counts match; `undo` clean |
| 8 | The reviews file (Altegio's reviews as JSON, `scripts/import-reviews.ts`), outside the repository | Claude | its `--dry-run` on the rehearsal |
| 9 | This computer: main checkout at `live`, `npm ci` done (brings `tsx`); a Python with `xlrd` 2 | Claude | `switch-night.ps1` passes its own checks |
| 10 | Altegio, in Renat's login: where «online booking» is switched off, where its client SMS and e-mails are switched off, and that both exports download here (not only as a link mailed to Renat) | Dim | found and noted; nothing pressed |
| 11 | rempire.ee's site (`fops/rempire`): the change of every «book» button to `https://booking.rempire.ee/<lang>?b=<slug>`, ready as a branch, not merged | Claude | the branch's preview opens each barber's column |
| 12 | Google Business Profile: manager access for the shop's Google account | Renat | the profile opens in that account |
| 13 | UptimeRobot: two monitors on production (`/api/health`, `/api/health/cron`), paused; alerts to Renat's and the shop's e-mails and Renat's phone | Dim | a test alert arrives |
| 14 | Texts ready: the barbers' afternoon note (02.01), the barbers' staff-app message (03.01), Renat's Instagram/Facebook link change (03.01) | Claude | in the tracker |

## The night

Times are from the salon's closing. Each step names its check; a failed
check stops the night and «Going back» in `docs/launch.md` applies.

**0:00 Freeze.** Barbers had the afternoon note: no changes in Altegio after
closing. Dim switches Altegio's online booking off. *Check:* Altegio's
booking page no longer offers times.

**0:05 Exports.** «Клиенты», all clients; «Записи» from 03.01.2027 to the last
booked day. Both into a new folder outside the repository, e.g.
`Rempire\booking-night-2027-01-02`. *Check:* the visits file's newest day is
the last booked one, and it has fewer than 5 000 rows.

**0:15 Import.** From the repository's root, in Dim's terminal:

```
./tools/switch-night.ps1 -ExportDir <night folder> -Python <python with xlrd> -SslCaFile <railway-ca.pem> -Reviews <reviews.json>
```

It converts, dry-runs, waits for a typed YES, imports, then the reviews.
*Check:* clients read = Altegio's count; visits from 03.01 = Altegio's;
unknown barbers and services 0.

**0:35 By hand.** What the report lists under «enter by hand» and «blocked
time», in the admin.

**0:45 Messages.** Dim switches Altegio's client SMS and e-mails off. In
production's «Настройки → Уведомления» every switch is as on staging.

**0:55 Live.** In the live Vercel project `ALLOW_INDEXING=yes`, and the
repo variable `LIVE_INDEXING=yes`; then deploy through CI, not Vercel's
«Redeploy» button, so the check below runs too:
`git commit --allow-empty -m "Go live" && git push origin live`. *Check*
(CI runs it; by hand too):
`npm run check:noindex -- --expect-indexed https://booking.rempire.ee --staff https://staff.rempire.ee`
passes; `/api/health` is 200 (it now also checks the SMS and e-mail
channels and the two addresses).

**1:05 Links.** Merge the `fops/rempire` branch (Cloudflare Pages deploys in
about a minute); the Google profile's booking link to
`https://booking.rempire.ee`. *Check:* each barber's button on
`rempire.ee/{en,et,ru}/barbershop` opens his column.

**1:15 Real test.** Dim books, moves and cancels one visit with his own phone
and e-mail. *Check:* the letter, the SMS, the barber's push.

**1:30 Watch.** UptimeRobot monitors on. Done.

## Sunday 03.01, Renat (5 minutes)

- Sends the barbers the staff-app message (`https://staff.rempire.ee`, how
  to install it).
- Changes the Instagram and Facebook booking link, if it points to Altegio.

Staff days 03–04.01: barbers install the app and look at their January.
Claude watches errors, the outbox and the cron from day one (05.01).
