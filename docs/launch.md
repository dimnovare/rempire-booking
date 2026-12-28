# Launch on rempire.ee

*23.11.2026, at Dim's request. What must be true before REMPIRE's bookings
move from Altegio to this app, in what order the move happens, and how to
go back if it fails. Accounts and env vars: `docs/accounts.md`. The tests
that must pass first: `docs/test-plan.md`. Everything that lives only on
staging, and what each becomes at the move: `docs/move-log.md`. The
night itself, step by step with times: `docs/switch-night.md`.*

## The date

- Altegio renews itself on **02.12.2026** (92,99 € a month, paid to
  04.12). Cancelling the renewal before 02.12 still leaves it running to
  04.12: that is our safety net for the first days.
- Renat never answered «до 2 декабря подходит» (`switch.ok`); that
  question left his page on 23.11.
- **Dim chose one more month of Altegio** (round 13, 23.11): Altegio renews
  on 02.12 as usual. Dim is away **30.11–13.12** without internet, so the
  switch comes after that: **Dim's plan is day one Monday 04.01.2027**
  (round 14; not agreed with Renat, so his page names no date),
  the import runs on Sunday 03.01 (nobody works on Sundays in Altegio).
  Whether Altegio and Isolta renew for a year or 1–2 months is Renat's
  call (his page, «Altegio и Isolta»).
- **Agreed with Renat on 14.12.2026 (Dim's meeting):** the switch runs in
  the **night from Saturday 02.01 to Sunday 03.01.2027**. On 03.01 and
  04.01 the salon is closed: the staff test the app, download what they
  need and report bugs, which we fix before the first working day.
  Round 20 (`docs/superpowers/specs/2026-12-14-round20-design.md`) is
  built by Wednesday 16.12.
- While Dim is away, Renat is invited (not asked) to try the admin on
  staging and report with
  «Сообщить о проблеме» (round 14; message 2 of
  `docs/renat-before-30-11.ru.md`).

## Blockers: none is fully done yet

| # | What | Who | Why it blocks |
|---|---|---|---|
| B1 | **Altegio import (A7):** clients with phones, future visits. Staff, services, prices and hours are already in from Altegio's public widget. **The importer is built (12.12)** (below, «Altegio import»). Still: the dress rehearsal on the real exports (step 6). Clients whose last visit is over 3 years ago are not imported, as the privacy page promises (built 21.12, «Altegio import») | Renat forwards the exports; the import is run against production the way the setup copy is (below) | Without the future visits, barbers lose every booking made in Altegio |
| B2 | **rempire.ee DNS:** who holds the Cloudflare zone, and access for one DNS change per host | Renat (or whoever runs rempire.ee) | No address, no Resend domain on rempire.ee, no Google publish |
| B3 | **Two addresses:** `booking.rempire.ee` for clients, `staff.rempire.ee` for staff (round 13). **Built 25.11** (below, «Two addresses»): on staging's trial addresses since 25.11 (`book-rempire.`, `staff-rempire.diipsolutions.eu`). **The two apps on one Android phone: done 12.12.2026** (Dim: «REMPIRE» from `book-rempire.` and «REMPIRE Team» from `staff-rempire.` installed side by side and working). Still: the rempire.ee DNS (B2) | Dim: two DNS records, two Vercel domains, two env vars, one Google redirect URI (below) | On Android only one of the two apps installs while they share an address (`docs/apps.md`). Renat's iPhone holds both, so his test does not need it |
| B4 | **Messaggio:** project login and the sender code «REMPIRE» | Renat → Dim puts them into Vercel | No SMS reminders. A new sender name takes 1–5 working days |
| B5 | **Production database** on Railway, empty, its own URL and CA | Waits for Renat's answer on which side the accounts go (`payer.side`): the shop's Railway or another. Two databases, one for staging and one live: the same app and setup, but live clients never mix with test data and a change is tried on staging first. Reusing today's database as the live one works too; staging then gets a new empty one (Dim, 23.11: asked) | Staging's database holds demo data |
| B6 | **Privacy policy** page in RU, ET, EN | **Drafted 23.11:** `/ru/privacy`, text in `src/lib/privacy-content.ts`. **Marks resolved 16.12 (Dim):** processors' countries (Railway: the Netherlands; Resend: sent from Ireland; Messaggio Ltd: Malta, SMS and WhatsApp), Cloudflare DNS only, no health data on the card, clients and visits moved at launch, legitimate interest for mass messages, 3 years / 12 months retention. Left, 4 marks per language: the launch date, the salon phone fallback, the salon e-mail (Renat), when to delete a retired push subscription. The rempire.ee sending domain in Resend must use region Ireland (eu-west-1), as the privacy page says. The erasure request is built: «Обезличить» on the client's card (23.11) | Google needs it to publish the login; we hold clients' phones and e-mails (GDPR) |
| B7 | **Error page and monitoring:** a friendly error page with the salon's phone, an uptime check that alerts Dim, database backups | **Built 23.11:** the error pages and `/api/health`, `/api/health/cron`. The down alert: our own watcher, SMS to Dim and Renat (`docs/watcher.md`, 21.12); backups start with the live database, after Renat's OK on the tests (Dim, 23.11); the nightly workflow is built (21.12, «Backups» below) and waits for its two secrets | Today an error shows Next's bare page; nobody would know the booking is down |
| B8 | **The full test pass** in `docs/test-plan.md`, all green, on the production build | Claude runs it; Dim and Renat do the real-phone part | «The booking can never go down» |

**Decided 16.12.2026 (Dim):**
- B5: the live database goes in the shop's Railway workspace «rempireshop's Projects» (where staging already is); hosting stays on the Vercel team «Rempire» (the shop's). Accounts are consolidated on the shop side.
- Resend: the same booking account moves from staging to live at go-live (free plan, one domain: remove the staging domain, add rempire.ee). We start on the free cap of 100 e-mails a day.
- Messaggio (B4): test first with our own connection on staging (`SMS_TEST_TO` = Dim's phone) before touching Altegio's setup; no support message for now. Read 16.12: one project «Rempire-YC» (API type `yclients-acc`, Altegio's), one SMS sender «REMPIRE» (active since 2020), no WhatsApp sender, balance about €35 on the «messaging-offer-yclients» contract.
- B2: rempire.ee's Cloudflare zone is on Renat's account and Dim can open it (DNS read 16.12: apex and www on Cloudflare Pages, MX Zone.eu, `book.`, `staff.`, `send.` free). Renat has two Cloudflare accounts: ask him whether to keep both or move to one.
- B7: when booking is down Renat wants a notification on his phone and an e-mail; the address is to be asked.
- The salon e-mail in letters, `info@rempire.me` (copied from Altegio's letters, migration 050), does not exist: the domain is not registered. **Done 21.12.2026 (Dim):** migration 063 clears it; the letters and the visit page offer a chat with the salon's Instagram instead (`ig.me/m/rempire.official`, `src/lib/instagram.ts`); the privacy page names `info@rempireshop.com`.

**Decided 17.12.2026 (Dim):**
- B7: the down alert is our own watcher (`docs/watcher.md`, Dim 21.12): an SMS from REMPIRE to Dim and Renat. UptimeRobot is no longer used.
- B1: Renat is asked to add Dim as his own Altegio user with «Выгружать список клиентов» and «Выгружать список записей в Excel»: Altegio e-mails an export link to the account that asks, so Dim can export himself, once for the dress rehearsal and again on the switch night.
- Online move and cancel stay «Без ограничений» (`cancel_cutoff_min` 0; since 23.12.2026 the last two hours first ask to call the salon, `docs/client-flow.md`) unless Renat sets a limit; with no limit the letters now say «Вопросы — по телефону …» instead of an orphaned «Позже — по телефону …».

**Decided 21.12.2026 (Dim):**
- The client address is **`booking.rempire.ee`** (not `book.`); staff stays `staff.rempire.ee`. Switch night Sat 02.01 → Sun 03.01.2027; the salon is closed 03–04.01, first working day Tue 05.01.
- Production is a **new Vercel project** in the team «Rempire», beside staging; staging keeps running as it is.
- Cloudflare: both accounts stay; the shop login (rempireshopinfo@gmail.com) is a member of Renat's account since 21.12, so the DNS steps need no one else.
- Resend: one booking account for staging and live (rempireshopinfo+booking@gmail.com), the sending domain becomes rempire.ee for both. Reply-To stays unset: the letters offer the phone and Instagram chat; `info@rempireshop.com` is only the privacy contact.
- Messaggio: as it is (login, sender «REMPIRE»); the staging run already reached Dim's phone.
- Web push: production uses **the same VAPID keys** as staging, so nobody re-subscribes.
- Staff Google login stays in Google's «Testing» mode (barbers' addresses as test users); no publish review.
- Imported clients: Russian names get Russian, every other name English.
- Backups: no GitHub backup while this repository is public (a run's artifact can be downloaded by any GitHub user, encrypted or not). **Railway Hobby makes no backups at all** (found 21.12; Dim: stay on Hobby), so `.github/workflows/backup.yml` is production's only backup and starts once the repository is private and its two secrets exist. Open: when the repository goes private.
- rempire.ee is the Cloudflare Pages project `rempire` (Renat's account), built from `fops/rempire` `main`: the barbers' «book» buttons change by one merge on the night.

**Renat's answers on his questions page (set 4.2, read 16.12.2026; the page is in the staging database):** Altegio and Isolta: renew for 1–2 months. Booking on rempire.ee. Google Maps access: yes. Altegio exports: «Сделаю». Accounts' side: «Обсудим» (Dim since decided: the shop's side). Uptime alert: «Да, пусть пишет мне». Privacy (health data, retention): «Не знаю», salon e-mail left empty. Visit payments: only for barbers who want it. Review request after the visit: no. Barbers' invoice payments: seen in the bank, enough. Isolta drafts: not needed. Accountant: takes nothing from Isolta or Altegio. His note on «Уже решено»: he changes prices, services and service times for the barbers (barbers change only their own schedule, holidays and days off).

Not blocking the launch (they can follow):
- A8 «Мои визиты» with an SMS code (the visit link in every letter and SMS
  already lets a client move or cancel).
- The shop's sales half (`SHOP_SALES`): the shop side is live since 25.11
  with sales shut; at the move the write key, then `SHOP_SALES=on`
  (`docs/move-log.md`, S1). Renat fills «Закупка без НДС» in the shop's
  «Склад» before then, for «Себе» sales.
- Isolta's invoice history and all its contacts (`npm run import:isolta`,
  built; needs Isolta's export, and REMPIRE's company in «Счета →
  Настройки» first; then «Последний номер» is set to Isolta's last).
- A cleanup job for what the privacy page promises: the message log after
  12 months, client cards 3 years after the last visit (deleted or
  anonymised), and retired push subscriptions older than 12 months. Due before January 2028.

## Two addresses (B3, built 25.11.2026)

**What it does.** `SITE_URL` is the client address, `STAFF_URL` (new) the
staff one (`src/lib/site.ts`). The split is on only when both are set,
both are addresses, and their hosts differ; one function decides what a
host serves (`hostRole` in `src/lib/hosts.ts`), and `src/proxy.ts` acts
on it:

| Request comes to | Client pages (`/`, `/ru…`, `/v/…`) | Staff pages (`/admin…`, `/b…`) |
|---|---|---|
| `SITE_URL`'s host | served | 308 to `STAFF_URL`, same path and query |
| `STAFF_URL`'s host | 308 to `SITE_URL`, same path and query; `/` alone is a 307 to the staff app's start `/b/start` | served |
| any other host (today's `rempire-booking.diipsolutions.eu`, localhost, `*.vercel.app` previews) | served | served |

- **Served on every host, no redirect:** `/api/*`, `/_next/*` and every
  file with an extension: both manifests (`/b/manifest.webmanifest`,
  `/<lang>/manifest.webmanifest`), the icons (`/b/icons/…`, `/icons/…`),
  both service workers (`/b/sw.js`, `/sw.js`), the letters' pictures
  (`/mail/…`, `/brand/…`), `/favicon.ico`, `/icon.svg`. Exception:
  `/api/auth/google` on the client host first goes to the staff host, so
  Google's round trip and the login land there.
- **robots.txt** on the staff host is `Disallow: /` for everyone, also
  after `ALLOW_INDEXING=yes`; the client host keeps `src/app/robots.ts`.
- **noindex:** every redirect between the two hosts and every answer the
  proxy gives on the staff host carries `X-Robots-Tag`, also after the move.
  `npm run check:noindex -- <url>` now follows redirects, so it passes on
  all three hosts (checked on a local split server 25.11).
- **Links:** staff letters (the login code, the invoice letter) and
  Google's way back use `STAFF_URL`; everything a client gets (letters,
  SMS, `.ics`, the QR plaque, the link to copy in «Онлайн-запись», link
  previews) uses `SITE_URL`. Push and bell links are paths, opened on the
  host the app runs on.
- **Logins and devices:** cookies are per host, so a login on one host is
  not one on another (the staff host needs its own login once). What a
  client's phone remembers (his visit, his name) is per host too.
- **Installed apps:** the manifests' `id`, `scope` and `start_url` are
  paths, so each installs as the app of the host it came from. The ids are
  unchanged: apps installed from today's address keep working there.
- **Tests:** `tests/hosts.test.ts`; `e2e/hosts.spec.ts` on a server with
  the two addresses, `E2E_SPLIT=yes npm run e2e -- e2e/hosts.spec.ts
  --project=android` (127.0.0.1 is the client address, localhost the
  staff one; the default run skips it).

**Staging trial: steps 1–5 done 25.11.2026** (Claude, at Dim's word;
`docs/move-log.md`, H2). Step 6 is Dim's on a phone. Today's address
keeps serving everything, so Renat's links do not change. CI's noindex
step checks all three hosts (`TRIAL_HOSTS` in `.github/workflows/ci.yml`).
1. Vercel, project `rempire-booking` → Settings → Domains: add
   `book-rempire.diipsolutions.eu` and `staff-rempire.diipsolutions.eu`,
   both to Production. Vercel shows the CNAME value for each, and maybe a
   `_vercel` TXT value.
2. Cloudflare, zone `diipsolutions.eu`: CNAME `book-rempire` and CNAME
   `staff-rempire` with those values, **DNS only**, as `rempire-booking`
   is (`docs/staging-setup.md`, «DNS»). A `_vercel` TXT goes **beside** the
   one there, never instead of it. Then «Refresh» on each domain in Vercel.
3. Vercel → Environment Variables (Production): `SITE_URL` =
   `https://book-rempire.diipsolutions.eu`, `STAFF_URL` =
   `https://staff-rempire.diipsolutions.eu`. Redeploy.
4. Google Cloud → Clients → «rempire-booking»: add the redirect URI
   `https://staff-rempire.diipsolutions.eu/api/auth/google/callback`
   (the e-mail code and the password work without it).
5. `npm run check:noindex -- <url>` on all three:
   `https://book-rempire.diipsolutions.eu`,
   `https://staff-rempire.diipsolutions.eu`,
   `https://rempire-booking.diipsolutions.eu`.
6. On an Android phone: install the booking from `book-rempire`, then the
   staff app from `staff-rempire`; both must install and open on their own.
   **Done 12.12.2026** (Dim's phone).

Undo: delete `STAFF_URL` and redeploy; every host serves everything again.
Letters sent meanwhile keep pointing at `book-rempire` (client) and
`staff-rempire` (staff), so keep both domains until those links are old.
Note: with `SITE_URL` set, client letters and SMS from staging point at
`book-rempire`, not at today's address.

**At the move:** the same with `booking.rempire.ee` and `staff.rempire.ee`
(B2), in the order of «The move» below.
`book.` must stay **DNS only** (no Cloudflare proxy): proxied, every client reaches the app from Cloudflare's address, and the per-address limits (bookings, SMS codes) count them all as one.

## Decisions for Dim

Round 13 (artifact `4VNZQCdY9mHDAdYTSzZhrs`, answered 23.11): hosts
`book.` and `staff.rempire.ee`; staging stays; production starts with the
setup from staging (no clients, no visits), then the Altegio import;
staging's redirected letters keep going to the shop inbox; one more month
of Altegio.

Round 14 (artifact `1dwcFR6gRYqkwAF23iVkiA`, answered 23.11): day one
Monday 04.01; Renat tests on staging while Dim is away; two free Resend
accounts; BrowserStack for the test month plus 10 minutes on a real phone.
Asked of Renat (his page, set 4): Altegio and Isolta terms (he decides),
where the booking lives, Google access, Altegio's exports, which side the
accounts move to (rempire.ee or rempireshop.com); then whether he wants
the down alert (it would go to him, not Dim) and the privacy draft to
read (`docs/renat-before-30-11.ru.md`). Settled the same evening (Dim,
kickoff decision 38): no client app of our own, and another business
(tattoo or other) is added when Renat wants it.

## Setup copy (D3, built 26.11.2026)

`tools/setup-copy.mjs` copies the salon's setup from staging into an
empty production database: the business and its «Настройки», the location
with its profile, logo and gallery, service categories, services, barbers
with their photos, prices, times and weekly hours, and shifts and online
hours from today on. Nothing made-up comes along: no clients, visits,
logins, time off, special time, sales, invoices or logs. Every table is
sorted into SETUP or DATA in the tool, and `tests/setup-copy.test.ts` fails
when a new migration adds a table that is in neither.

Two steps, so the two database addresses are never in one shell. Dim runs
them in his terminal, pasting each database's public address into a
hidden prompt (`Read-Host -MaskInput`) that sets `DATABASE_URL` for that run
only (plus `DATABASE_SSL_NO_VERIFY=1` when the CA is not at hand), the way
staging's one-off imports ran; Claude never sees the address. The file
goes outside the repository (the tool refuses a path inside it: the repo
is public):

```
node tools/setup-copy.mjs export --out <file outside the repo>   # DATABASE_URL = staging
node tools/setup-copy.mjs import <file> --dry-run                # DATABASE_URL = production
node tools/setup-copy.mjs import <file>                          # DATABASE_URL = production
```

- The import refuses a database that is not empty, or that is at another
  migration than the file. It writes everything in one transaction or
  nothing.
- The invoice setup (the salon's company, the barbers' companies, chair
  rents) comes only with `--with-invoices`. The export refuses it while any
  of it is still the demo's «Näidis» rows, so it goes in by hand in
  production's «Счета → Настройки» unless the real details are entered on
  staging first.
- Both steps print what the file holds: the barbers, the services on and
  off, the settings keys, and a warning when a value holds staging's
  address. Read it before the real import.

## Altegio import (B1, built 12.12.2026)

`tools/import-altegio.mjs` loads the salon's clients and its upcoming visits
from Altegio's two Excel exports («Клиенты» and «Записи»). The real files
were read with `--dry-run --local-demo` on 12.12 (the demo salon in memory,
nothing written); the rehearsal against production is step 6 below.

**The exports.** Altegio cuts one export at 5 000 rows, newest first: a
file of exactly 5 000 rows is not the whole list. Export «Записи» for the
dates that matter (day one onwards) and compare the report's «read» with
Altegio's own count. The report warns when a file has exactly 5 000 rows,
and for the visits file shows the earliest start in it: that has to be
before `--from`, or visits from day one on may be missing. Deleted visits
are in the file too, marked «Удалена»; the import leaves them out and counts
them. The files hold real clients and this repository is public: they stay
outside it, and both tools refuse a path inside it (as it is written, or
behind a link or a junction).

**Two steps.** Altegio's files are old-format `.xls`; a small Python helper
(Python 3 and `xlrd`: `pip install xlrd`) turns each into plain rows, and the
importer reads those. `DATABASE_URL` is set for the run as in «Setup copy»
above.

```
python tools/altegio-xls-to-json.py <clients.xls> <clients.json>
python tools/altegio-xls-to-json.py <visits.xls> <visits.json>

# no database at all: the demo salon in memory, to see that the files are read
node tools/import-altegio.mjs import --clients <clients.json> --visits <visits.json> --from 2027-01-04 --dry-run --local-demo

# DATABASE_URL = production
node tools/import-altegio.mjs import --clients <clients.json> --visits <visits.json> --lengths <lengths.json> --from 2027-01-04 --dry-run
node tools/import-altegio.mjs import --clients <clients.json> --visits <visits.json> --lengths <lengths.json> --from 2027-01-04
node tools/import-altegio.mjs undo --dry-run
node tools/import-altegio.mjs undo --yes-remove-import
```

`--from` is the first day whose visits come over, on the salon's clock: day
one. `--default-locale` (default `en`) is the language of a client whose name
has no Cyrillic letters. `--details` adds names and phones to the report;
without it the report is counts, barbers, starts and row numbers of the file.

- **How long a visit is** (28.12.2026): the export does not say, and a barber
  may have made a visit longer or shorter in Altegio. `--lengths` is a file
  of `{"format": "altegio-visit-lengths", "version": 1, "visits": [{"barber",
  "date", "time", "minutes"}]}`, no client in it, taken from Altegio's
  «Отчеты» → «Визиты» (coming visits) the same night as the export. The
  report lists the visits it has no length for and the lengths no visit was
  found for: both lists are looked through before «YES». Without the file
  the report warns: a long visit would leave its time open for others.
- One transaction: everything or nothing. `--dry-run` does it all and rolls
  back. A header row that is not Altegio's layout is refused. The tool says
  «nothing was written» only before a commit and «was written» after one;
  if the commit itself fails it says that it does not know, and to look
  with `undo --dry-run`.
- **Phones:** nothing is guessed in silence. A number is taken as written
  when it has its country code (the real exports have it). 7 or 8 digits
  with no «+» or «00» are an Estonian number: 372 goes in front, and the
  report counts them. «372» with anything but 7 or 8 digits after it is no
  phone (Dim, 26.12): the client is left out and counted, unless a visit to
  come has the number. A cell that looks like two numbers (a «/», «,» or «;»
  between two groups of digits, two local numbers side by side, more than
  15 digits) is not read: the client row is skipped, the visit is listed to
  enter by hand, both counted. The report lists every number that is not
  Estonian by its country code («+358 Finland 3, +55 Brazil 1»): a country
  nobody expects is a number to look at before the real run.
- **3 years (privacy):** a client whose «Последний визит» is more than 3
  years before the run's day (salon clock) is not imported, unless a visit
  to come in the visits file (not deleted, from `--from`) has his phone or
  second phone; the report counts both with their file rows. An empty date
  is imported; one that is no date is imported and counted. So run the
  clients and the visits together. (Dry run 21.12: 3 247 rows, 328 with a
  last visit, 27 over 3 years.)
- **Clients:** by phone. One the database has already is left as he is; of
  two rows with one phone the first wins; a phone that is no phone is
  skipped and counted. A client with no name (or an e-mail address for a
  name) is named by his phone, as when the desk books by phone alone. Notes,
  second phones and birthdays come along. Nobody is open to advertising
  (`clients.marketing_opt_out` on every imported card: a mass message skips
  him), since Altegio's consent column says «Нет» for all; reminders of
  their own visits stay on.
- **Visits:** the barber by his name as «Сотрудники» has it (name and
  surname since migration 049, as the export writes them; else the one
  barber with that first name), the services by their Russian names, the
  price from the export, the length from the barber's own times here. The
  report names each barber as the database does.
  An unknown barber or service stops the run with the whole list (a dry run
  lists them and goes on): rename here or in the file, or add the service.
  A visit that would run into the barber's next one ends where that one
  starts. Blocked time, visits with no service or no phone, and visits that
  clash with something already here are **not** imported: the report lists
  them with barber and start, to enter by hand. A row the import does not
  understand stops a real run only if it matters: one that is deleted or
  starts before `--from` is left out and counted.
- **Whose visit:** the card that owns the row's phone, whatever name and
  e-mail the row has: the client with that phone, else the one client who
  has it as his second phone (two such clients: listed to enter by hand),
  else a new card made from the row. The report counts the visits whose
  row names somebody other than the card (`--details` shows both names):
  look at those.
- **Messages:** the import itself sends nothing: no confirmation of ours,
  no push. An imported visit has the salon's reminder lead («Уведомления»,
  2 hours unless changed), the one a client who picks no other gets, and
  its SMS reminder goes then like any visit's, with its own
  change-or-cancel link, once messages are live (`ALLOW_INDEXING=yes`,
  step 11).
- **The SMS code for new numbers (051):** an imported client's number, and
  his second one, is a number the salon knows: he books online without a
  code from the first time. No imported visit is marked «номер не
  подтверждён». After `undo` the numbers are new again.
- **E-mail, as Altegio gives it today:** Altegio confirmed each visit by
  e-mail to the address in its row («Клиент → Email»). The import writes
  that confirmation down as one outbox row, already sent, provider
  `altegio`, dated «Создал → Дата»: the row our letters look for, so the
  visit gets the e-mail reminder (12 hours before, as Altegio sent it)
  and the «moved», «cancelled», no-show and review-request
  letters at that address; once the client has come to such a visit, a
  visit the desk books for him later is confirmed there too. Since the
  visit is on the card that owns the phone, the address counts only when
  it is that card's own: the same as the card's e-mail (capitals aside),
  or, for a card the import made with no e-mail, the first address of its
  visits' rows, which the card then takes. Never a placeholder: an address
  that 5 or more clients have in the two files (a client's own two phones
  are one client)
  is nobody's own, and the report counts those visits as «e-mail of 5 or
  more clients (a placeholder)». Fewer clients with one address are a
  family or one person's two numbers: it is each card's own, and each gets
  his letters, as in Altegio. And never for a card that was here before
  the import with no e-mail or another one. Those visits, and the ones
  with no address in the row, get the SMS only; the report counts each
  kind with its file rows. The sender never takes the row (it is sent).
  The visit's window and the client's card show it as «Подтверждение
  отправил Altegio»; the «Сообщения» report and the booking form's
  five-letters-a-day limit leave it out; `undo` removes it with its visit.
  The reminder letter greets the client by the card's name («Здравствуйте,
  …!», round 19) when the clients and the visits came in one run, since
  the card and the visit were then written together; so look at the rows
  the report counts as «the row's name is not the card's name» before the
  real run. With the clients in one run and the visits in a later one the
  letter has no name until a visit took place.
- **Import and go-live in one evening.** The real import (step 8) and the
  redeploy with `ALLOW_INDEXING=yes` (step 11) go in the same evening, with
  no imported visit's reminder coming due in between (the letter 12 hours
  before the visit, the SMS 2, unless «Уведомления» says otherwise): a
  reminder that comes due before that
  redeploy goes to the shop inbox (e-mail) or into the server log (SMS),
  counts as sent, and is not sent to the client again.
- The visit's window shows «Импорт из Altegio» in its history. The same
  files twice add nothing.
- **`undo`** takes the import out again, and is the dress rehearsal's
  tool: every imported visit nobody has touched since (no status, move,
  edit, message of ours or review), then every imported client nothing
  hangs on. What it keeps is counted with the reason. `undo --dry-run`
  only counts; a real one is asked for with `undo --yes-remove-import`, and
  is refused once any imported visit has started: the salon is live then,
  and what is wrong is moved or cancelled in the journal.
- **A fresher export after an earlier run: `undo` first.** A real `import`
  refuses, and writes nothing, while a visit still to come from an earlier
  run is not in the new file (moved, cancelled or deleted in Altegio since:
  it would stay here beside its new time). It prints the count and
  `run undo first`; a `--dry-run` lists them and goes on. A visit cancelled
  here since, or one that has started, does not count. If `undo` keeps such
  a visit (somebody touched it), or refuses because the salon is live,
  cancel it by hand in the journal.

## The move, in order

**Days before**
1. Production database (B5); Vercel Production vars (`docs/accounts.md`);
   CI on a branch: built 21.12 as the `deploy-live` job in
   `.github/workflows/ci.yml`, a push to the `live` branch after the tests,
   into the project named by the repo variable `VERCEL_PROJECT_ID_LIVE`
   (until it exists the job only prints a notice); no `SEED_*`, no
   `DB_DRIVER`. A `SEED_DEMO=yes` there by mistake fails the build
   (`tools/seed-demo.mjs`).
2. DNS for both hosts; Vercel domains; `SITE_URL` (client) and
   `STAFF_URL` (staff), «Two addresses» above.
3. Resend: the rempire.ee sending domain, `EMAIL_FROM`, webhook. The
   domain's region must be Ireland (eu-west-1), as the privacy page says.
4. Google: the redirect URI on the staff host; the app stays in «Testing» with the barbers as test users (decided 21.12).
5. Deploy production **with `ALLOW_INDEXING` still unset**: the test run
   stays on, so nothing reaches a real client. Its build migrates the empty
   database. Copy the salon's setup from staging («Setup copy» below), then
   redeploy so the owner logins are made (`tools/bootstrap-owner.mjs` skips
   while there is no business). From here on the setup is changed in
   production, not on staging. Run the production smoke test
   (`docs/test-plan.md` § 9).
6. Dress rehearsal: import Altegio's exports into production («Altegio
   import» above: `--dry-run` first), compare counts and 20 random visits
   with Altegio, then take them out again with `undo --yes-remove-import`.
   Import and `undo` go in one sitting: while the visits are there the
   5-minute cron plans and sends their reminders. Nothing reaches a
   client, because the test run is still on: SMS is on the console
   transport, so a reminder is printed into the server log (Vercel's
   runtime logs: the line has the client's phone); an e-mail reminder goes
   to the shop inbox, not to the client. A visit an e-mail reminder went
   about is one `undo` keeps («a message about it went out»), and it then
   has to be cancelled by hand. So rehearse while the first imported visit
   is further away than the salon's reminder lead (2 hours unless
   «Уведомления» says otherwise; the SMS and the letter both go then), and
   run `undo` before leaving: once an imported visit has started, `undo`
   refuses.

**The switch night, 02→03.01.2027** (after the salon closes on Saturday)
7. Renat stops changes in Altegio (no new bookings by staff).
8. Fresh Altegio exports → import clients and future visits («Altegio
   import» above, `--from` day one); enter by hand what the report lists
   (blocked time, visits it could not place); reviews with
   `npm run import:reviews -- <file> --no-mask`;
   check counts against Altegio.
9. «Настройки → Уведомления»: check every switch; Renat switches Altegio's
   client SMS and e-mails off.
10. Barbers' logins in «Доступ»; each barber installs the staff app.
11. `ALLOW_INDEXING=yes` in the live project and the repo variable
    `LIVE_INDEXING=yes`, then redeploy with a push to `live`: CI's
    production check turns round. By hand:
    `npm run check:noindex -- --expect-indexed https://booking.rempire.ee --staff https://staff.rempire.ee`.
    The first address is the client host: its public pages (`/`, `/en`,
    `/ru`, `/et`) must be open (no `noindex` header or meta, robots.txt
    allows them), while its staff pages (`/admin`, `/b`, their logins) still
    say noindex and robots.txt keeps `/admin`, `/b`, `/api/`, `/v/` closed.
    `--staff` names the staff host, which must stay hidden as a whole.
    Staging stays hidden: `npm run check:noindex -- <url>` without the flag.
12. rempire.ee's «book» buttons and Google Maps «Записаться» point to the
    client host (Dim's OK; rempire.ee's GitHub and Cloudflare are shared
    with the shop account). Each barber's «book now» on
    `rempire.ee/{en,et,ru}/barbershop` opens his column already picked:
    `https://booking.rempire.ee/<lang>?b=<slug>` with `<lang>` the page's own
    (`en`, `et`, `ru`) and the slugs `renat`, `valentin`, `milena`,
    `jevgeni`, `slava` (checked on staging 14.12). The install offer stays
    after a booking; staff get `https://staff.rempire.ee` from Renat by
    message (no printed card, Dim 14.12).
13. Claude books, moves and cancels one real visit with Dim's own phone and
    e-mail; checks the letter, the SMS, the barber's push.

**Day one and the week after**
- Claude watches errors, the outbox and the cron every few hours.
- Altegio stays open read-only to 04.02; Renat cancels its renewal before 02.02.
- Isolta is cancelled a month before its renewal, once invoices run here.

## Backups

`.github/workflows/backup.yml` dumps the live database every night (01:13
UTC, 03:13 in Tallinn in winter; or by hand: Actions → «Database backup» →
«Run workflow»), restores the dump into a throwaway Postgres 18 and compares
row counts, encrypts it with gpg and keeps it 30 days as an artifact. The
repository is public, so the artifact is only the encrypted file and the
log never shows the address. It needs two secrets, set by Dim:
`BACKUP_DATABASE_URL` (the live database's public address) and
`BACKUP_PASSPHRASE` (kept by Dim and Renat outside GitHub); without them it
prints a notice and makes nothing.

To restore, with a Postgres 18 client and outside the repository:
1. The run's artifact `booking-db-<time>` from its Actions page (or
   `gh run download <run id>`): a zip holding `booking-<time>.dump.gpg`.
2. `gpg --output booking.dump --decrypt booking-<time>.dump.gpg` (asks for
   the passphrase).
3. Into an empty database:
   `pg_restore --no-owner --no-privileges --exit-on-error --dbname "<new database address>" booking.dump`;
   then delete `booking.dump`.

## Going back

If bookings fail on day one and the fix is not quick:
1. Point rempire.ee's buttons and Google's link back to Altegio's widget.
2. Visits booked in the new app since the switch are listed in «Записи»
   (filter «Онлайн») and entered in Altegio by hand.
3. Vercel's «Instant Rollback» returns the previous deploy within a
   minute when only the code is at fault.
