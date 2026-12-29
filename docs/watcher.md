# The outage watcher

Dim, 21.12.2026: our own watcher instead of UptimeRobot. UptimeRobot's free
plan alerts only by e-mail to its own account and by its phone app; SMS to
other people needs a paid plan. We already have what it takes: a Cloudflare
Worker (free) and Messaggio (Renat's SMS account, the sender REMPIRE).

Code: `tools/watcher/worker.mjs`, one file. Tests: `tests/watcher.test.ts`.
Deploy settings: `tools/watcher/wrangler.jsonc`.

## What it does

Every 5 minutes it opens three pages:

| Check | Page | Down means |
|---|---|---|
| booking | `booking.rempire.ee/api/health` | clients cannot book |
| staff | `staff.rempire.ee/api/health` | the admin and the barber app do not open |
| cron | `booking.rempire.ee/api/health/cron` | SMS, e-mails and reminders do not go out |

- A page is down after **two failed runs in a row** (10 minutes), so one slow
  answer sends nothing.
- Then **one SMS** to every number in `ALERT_TO`, naming what is down and
  since when, in Russian: «REMPIRE: не работает сайт записи с 10:05.»
- When it works again: «REMPIRE: снова работает сайт записи (сбой 10:05–10:25).»
- If Messaggio does not take the SMS, the next run tries again.
- «REMPIRE: наблюдатель записи включён…» goes once when the watched hosts or
  the numbers change. It is the test that the SMS path works.
- On the 1st of each month from 9:00, the **first** number gets «наблюдатель
  записи работает. Сбоев за декабрь: 0.» If that SMS does not come, the
  watcher itself has stopped.
- `GET /` on the Worker's address shows the last run and each check. It
  sends nothing and shows no phone numbers.

It runs outside Vercel and Railway, so it still works when they are down.

Not covered: when Messaggio itself fails (no balance), no SMS can go out.
The booking's own SMS stop then too, and `/api/health` on the live site
reports it (`problems`), but the alert cannot reach anyone.

## What it costs

- Cloudflare Workers Free: €0. 288 runs a day, 4 requests each; the free
  plan allows 100 000 requests a day and 5 cron triggers per account.
- Workers KV Free: €0. One read and one write per run (the free plan
  allows 1 000 writes a day).
- SMS: Messaggio's price, about 3–4 cents per SMS per number. In Russian an
  SMS holds 70 characters, so a message naming all three checks is 2 SMS.
  An outage with 2 numbers costs about 15–30 cents. The monthly note is one SMS.

## Settings

| Name | Kind | Value |
|---|---|---|
| `BOOKING_URL` | variable | `https://booking.rempire.ee` |
| `STAFF_URL` | variable | `https://staff.rempire.ee` |
| `MESSAGGIO_SENDER` | variable | `REMPIRE` |
| `MESSAGGIO_LOGIN` | typed in the dashboard | Messaggio's project login, the one in Vercel's `MESSAGGIO_LOGIN` |
| `ALERT_TO` | typed in the dashboard | the numbers, split by commas, Dim's first |
| `STATE` | KV binding | the namespace `rempire-watcher-state` |

Both were typed as plain values, not Secrets (found 26.12). A deploy deletes
such values unless `keep_vars` is on, so `wrangler.jsonc` has it on: leave it.

Without `MESSAGGIO_LOGIN` or `ALERT_TO` it only watches (`armed: false` on
its page). Look at `armed` after every deploy.

## Steps

1. **Until 29.12, on staging**, with Dim's number only. Deploy with the
   staging hosts (the command is at the top of `wrangler.jsonc`), then Dim
   types the two Secrets. «включён» arrives on Dim's phone.
2. **29.12, after the setup copy** (done, both numbers in): a plain
   `npx wrangler deploy` switched to rempire.ee, and Claude added Renat's
   number with `npx wrangler deploy --var "ALERT_TO:<Dim>,<Renat>"`
   (`keep_vars` keeps the rest). «включён» arrives on
   both phones, and the page says `armed: true`.
3. **Switch night, 1:30:** the watcher's page shows all three `ok`.

## Where it runs

The shop's Cloudflare account (id `d8438477d739fa31c8b912e80acfff03`), Worker
`rempire-watcher`, KV `rempire-watcher-state`. Status page:
https://rempire-watcher.rempireshopinfo.workers.dev/

Deploy as Dim's login (a member there: Workers Admin + Workers KV Storage
Admin), from `tools/watcher` with `CLOUDFLARE_ACCOUNT_ID` set to that id. If
wrangler says «Authentication error [code: 10000]», its login predates the
membership: `npx wrangler login` again and tick the shop's account.

First deploy 21.12.2026, watching staging. See also `docs/accounts.md`, «Watcher».
