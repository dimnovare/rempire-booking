# Accounts in use (booking)

*First written 17.11.2026. Rewritten 23.11.2026 at Dim's request: every
outside account the booking app uses, how it is signed in, which env var
names it fills, its state today, and what has to happen at the launch on
rempire.ee. The launch order itself is `docs/launch.md`; the tests before
it are `docs/test-plan.md`. The shop's own registry is
`rempire-web/docs/accounts.md`; this file covers the booking app only.
How the two sets become one: `docs/accounts-plan.md` (23.11).*

## Rules

- **Names only.** No passwords, keys, tokens or recovery codes here. The
  values live in Vercel env vars or GitHub secrets; the logins are on Dim's
  login sheet.
- **One business identity:** the shop's Google account
  rempireshopinfo@gmail.com, with 2FA on Renat's phone. GitHub user
  `rempireshop` signs in to Vercel and Railway.
- Staff login addresses (`ADMIN_BOOTSTRAP_EMAIL`) are in Vercel only.
- **Which browser holds what:** Rempire's Chrome profile (`ec8c7d97`) has
  the shop's accounts (Vercel, Railway, Resend, Google Cloud) and Renat's
  Altegio and Isolta logins, used read-only. Dim's own profile (`dc8ea0e6`)
  has GitHub `dimnovare` and Cloudflare `diipsolutions.eu`.

## The deadline

Altegio costs 92,99 € a month and **renews itself on 02.12.2026** (paid
to 04.12; `docs/port-check.md`). Isolta costs 94,80 € + VAT a year, renews
itself, and must be cancelled a month before; its renewal date is only on
Renat's last Isolta invoice (asked on his page, `switch.isolta`).

## Registry

«Since 17.11» says what changed against the first version of this file.

| Service | What it does for booking | Account / sign-in | Env var names | Pays | State on 23.11 | At the launch | Since 17.11 |
|---|---|---|---|---|---|---|---|
| **GitHub** `dimnovare/rempire-booking` (public; Dim kept it public, 24.11.2026) | The code; Actions `ci.yml`: check → deploy → noindex check | Dim's `dimnovare`; commits use his noreply address | secret `VERCEL_TOKEN` (token `rempire-booking-ci`, this project only, expires **17.11.2027**); variables `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`; `DOMAIN` is written in `ci.yml` | free | set up | `ci.yml`: change `DOMAIN`; drop `SEED_DEMO`, `SEED_BUSY` and `DB_DRIVER=auto` from the deploy line (with `auto` and no `DATABASE_URL`, production would quietly run on an in-memory demo database); keep the noindex check for staging only. Who owns the repo is still open | `SEED_BUSY=yes` added to the deploy line (c60169d) |
| **Vercel** team «Rempire» (Pro), project `rempire-booking`, region `fra1` | Hosting; the cron (`vercel.json`, every 5 minutes) | GitHub `rempireshop`; CI deploys with the project token | see «Env vars» | Dim's card; Pro ($20 a month) shared with the shop | set up | Add the two hosts, set `SITE_URL` and `STAFF_URL` (`docs/launch.md`, «Two addresses»), production database vars, then `ALLOW_INDEXING=yes` last. The shop wants to go back to Hobby; the 5-minute cron needs Pro | `SHOP_API_URL`, `SHOP_API_SECRET` set 18.11 |
| **Vercel cron** `/api/cron/outbox` | Sends every message; since 17.11 also sends barber sales to the shop and makes the month's invoice drafts | — | `CRON_SECRET` | — | runs | stays | does more |
| **Railway**, workspace «rempireshop's Projects» (Hobby), project `rempire-booking-staging` | Postgres 18, EU West: demo, generated and masked data | GitHub `rempireshop`; the local `railway` CLI cannot see it | `DATABASE_URL` (its `DATABASE_PUBLIC_URL`), `DATABASE_SSL_CA` (the CA expires **14.02.2029**) | Dim's card | set up | A production Postgres of its own, without demo data, with its own URL and CA. Staging never becomes production. Open: what carries over (`docs/launch.md`, decision «data») | — |
| **Cloudflare**, Dim's zone `diipsolutions.eu` | Staging DNS: CNAME `rempire-booking` → Vercel, TXT `_vercel`; Resend: CNAME `send.rempire-booking`, CNAME `rsend.rempire-booking`, TXT `resend._domainkey.rempire-booking` (all DNS only, no MX) | Dim's browser | — | free | set up | Stays while staging lives. The zone's own `send.`/`rsend.` records are Dim's Resend: leave them | — |
| **Cloudflare**, zone `rempire.ee` | Booking CNAMEs (`booking`, `staff`) and the Resend records (`send`, `rsend`, `resend._domainkey`); also rempire.ee's site (Pages project `rempire`) | Renat's account; the shop login `rempireshopinfo@` is a member with **Super Administrator** (kept, Dim 21.12). Nameservers on Cloudflare, mail MX at zone.ee | — | free | set up 21.12 | Never add Resend's root `MX @`; never touch Renat's own membership | stays |
| **Resend**, booking account (free) | Staff login codes, client letters, invoice PDFs; the «Открыт» mark from its webhook | rempireshopinfo+booking@gmail.com | `RESEND_API_KEY`, `EMAIL_FROM` (`booking@rempire-booking.diipsolutions.eu`), `RESEND_WEBHOOK_SECRET` | free: 1 domain, 100 a day, 3 000 a month | sends. Webhook secret: not recorded as set (the route answers 503 without it). Open tracking is off on the staging domain, so no «Открыт» arrives | The free plan holds one domain: remove the staging one (or pay), add a rempire.ee sending subdomain with its 3 records (region Ireland, eu-west-1: the privacy page says so), change `EMAIL_FROM`, add the webhook `https://<host>/api/webhooks/resend` (event `email.opened`) with its secret. Altegio sends about 1 100 e-mails a month: inside the cap, but staging and production would share it | webhook added (514e424) |
| **Messaggio** | 2-hour SMS reminder, birthday SMS, no-show invitation (`src/lib/sms.ts`) | **Renat's own account** (decision 30). Altegio sends its SMS through it today. Dim has no login | `MESSAGGIO_LOGIN` (Sensitive), `MESSAGGIO_SENDER`, `SMS_TEST_TO` (staging only) | Renat, prepaid; about 600 SMS a month | code built and tested; **never run against the live account**; vars not recorded as set | Renat gives the project login and the sender code of «REMPIRE» (a new sender takes Messaggio 1–5 working days). Test on staging with `SMS_TEST_TO`. **Switch Altegio's own SMS off at the cut-over**, or imported visits get two reminders | chosen 19.11 (was «not chosen») |
| **Meta**: business portfolio, WhatsApp Business Account, an app with the WhatsApp product (WhatsApp Cloud API) | The booking code and the reminder by WhatsApp first, the SMS as their fallback (`src/lib/whatsapp.ts`, webhook `/api/webhooks/whatsapp`) | **Not created yet.** Whose portfolio (Renat's or a new one for Rempire OÜ) is open; the salon's number must leave the WhatsApp app first | `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` (all Sensitive), `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE_CODE`, `WHATSAPP_TEMPLATE_REMINDER` | Meta per template message (authentication / utility rates), a card on the WABA | code built 17.12 on `feat/whatsapp-meta`, dark; **never run against Meta** | the checklist in `docs/whatsapp.md`, then the vars on Preview with `SMS_TEST_TO`, then Production | new 17.12 (Messaggio sells SMS only) |
| **Google Cloud**, project «REMPIRE Booking» (`rempire-booking`) | Staff «Войти через Google» | rempireshopinfo@gmail.com, the only Owner; consent screen in **Testing**, 3 test users | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | free | set up. A staging sign-in failed on 18.11 (Google answered 400); logging improved (ab0848b); cause not recorded | Redirect URI per staff host; Branding needs the **privacy policy page** (drafted 23.11, `/ru/privacy`; marks resolved 16.12 except the launch date, the salon phone fallback, the salon e-mail and push-subscription deletion: `docs/launch.md`, B6); then «Publish app». Details below | open bug |
| **Shop partner API** (`rempire-web`) | Product lookup, search, photo match; later the barbers' sales into shop stock | — | booking: `SHOP_API_URL` (`https://rempireshop.com`), `SHOP_API_SECRET` (read key), `SHOP_API_WRITE_SECRET` (write key, production only, at the move), `SHOP_SALES`; shop: `BOOKING_API_SECRET` (read, Production, Sensitive), `BOOKING_API_WRITE_SECRET` (write, at the move) | photo match runs on the shop's OpenAI account (fractions of a cent a photo) | **read half live** since 18.11; both secrets set. The sales half (barber-sales, purchase prices, shop migrations 230 and 231) is on the local shop branch `booking-partner-api-2`, **not pushed** (25.11); merged with no new variable its sale route stays 503 | Merge into the shop's `main` only with Dim's OK: it runs migrations 230 and 231 on the shop's live database (checklist: the shop's `docs/partner-api.md` § «Merge day»). At the move: the write key in both, then `SHOP_SALES=on`; Renat enters purchase prices | new row |
| **Web Push** (VAPID) | Pushes to the staff app; since 18.11 also clients' reminder notifications | no account: one key pair, only in Vercel | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:rempireshopinfo@gmail.com`) | free | set up | Keep the same two keys: new keys cut off every subscribed phone | clients use it too |
| **Staff logins** (the app's own) | Owner, admin and barber logins | — | `ADMIN_BOOTSTRAP_EMAIL`, `ADMIN_BOOTSTRAP_PASSWORD` | — | staging: the owners, plus the barber test login rempireshopinfo+barber@gmail.com | A fresh production database gets the owners on its first deploy. Barbers need their e-mails from Renat. Delete both vars once everyone is in | — |
| **Altegio** | The live booking system; source of the import | Renat's login, read-only in Rempire's browser | — | Renat, 92,99 € a month | read access since 19.11. **The client and visit import (A7) is not built.** Its Excel exports e-mail a link to Renat's address; never pressed from here | Renat forwards the clients, visits and services exports. Reviews: `scripts/import-reviews.ts` (`--no-mask` at the move). Freeze Altegio during the import, switch off its client notifications, cancel before 02.12 | — |
| **Isolta** (Finago) | Invoices to the barbers today; history to import | Renat's login, read-only | — | Renat, 94,80 € + VAT a year | read access; importer built (`scripts/import-isolta-invoices.ts`) | Isolta's data export zip from Renat; import the 422 issued invoices; numbering goes on at 423 | importer built |
| **Google Business Profile** | Altegio's «Записаться» on Google Maps is on today; ours replaces it | rempireshopinfo@gmail.com | — | free | not yet | Set the booking link to the client host. How Altegio's button is wired is not known | new row |
| **OpenStreetMap** (tiles and Nominatim) | Map on the salon page; «Найти» in «Настройки → Контакты» (`src/lib/geocode.ts`) | no account; its usage policy kept (1 request a second, own User-Agent) | `GEOCODER` (`fake` in e2e only) | free | built | nothing | new row |
| **rempire.ee website** | Its «book» buttons go to Altegio | **unknown who runs it** | GA4 and GTM live on that site only; booking has no analytics | ? | — | Point the buttons at the client host | — |
| **Renat's questions page** `/ru/q/<token>` | Renat's answers, autosaved | token only with Dim; stored in the staging database | — | — | live on staging; set 4.2 (13 questions, 23.11) **answered**, read into `docs/launch.md` on 16.12 | Save the answers before staging is ever torn down | new row |
| **Telegram** | **Not used.** Renat (18.11): barber notifications in the app. Never touch `@rempireshop_bot` | — | — | — | — | — | dropped |
| Montonio | Not used: no deposits (decision 15) | Renat | — | — | — | — | — |

Plain links with no account behind them: Google Maps, WhatsApp, Instagram,
Facebook (salon page, letters, visit window). Fonts are self-hosted.

## Env vars

«Staging» says whether a doc or commit records the value as set in
Vercel's Production environment of `rempire-booking`; «?» = not recorded.
On staging «Настройки → Уведомления → Каналы отправки» shows which
channels are live, without values.

| Name | Production | Staging | Note |
|---|---|---|---|
| `ALLOW_INDEXING` | `yes`, set **last** | unset | Also ends the test run (`src/lib/test-run.ts`): the mail guard (`TEST_MAIL_TO`, `MAIL_TEST_TO`), the `SMS_TEST_TO` filter, `TEST-` invoice numbers and «Сообщить о проблеме» go (there is no test banner since 17.12.2026). From then on real clients get real SMS and e-mails. Never on staging |
| `SITE_URL` | yes: `https://booking.rempire.ee` | unset (trial: `https://book-rempire.diipsolutions.eu`) | the **client** address: every link a client gets. Unset falls back to the staging URL |
| `STAFF_URL` | yes: `https://staff.rempire.ee` | unset (trial: `https://staff-rempire.diipsolutions.eu`) | the **staff** address: staff letters, Google's way back. Unset = `SITE_URL`, one address for both. Set with `SITE_URL` on another host, each host serves its own half (`docs/launch.md`, «Two addresses») |
| `DATABASE_URL` | yes | yes (Dim) | Railway's public URL |
| `DATABASE_SSL_CA` | yes | yes | the database's CA, public |
| `DATABASE_SSL_NO_VERIFY`, `DATABASE_POOL_MAX` | no | ? | last resort / tuning |
| `DB_DRIVER` | `pg` or unset | `auto`, by CI | |
| `SEED_DEMO`, `SEED_BUSY` | **must be unset** | `yes`, by CI | `SEED_BUSY` is not in `.env.example` yet |
| `DEMO_LOGINS`, `PGLITE_PATH`, `SALES_MINUTE_MS`, `GEOCODER` | never | — | local, tests, e2e |
| `BUSINESS_SLUG` | optional (`rempire`) | ? | |
| `ADMIN_BOOTSTRAP_EMAIL`, `ADMIN_BOOTSTRAP_PASSWORD` | first deploy only | yes (Dim) | delete once everyone is in |
| `RESEND_API_KEY`, `EMAIL_FROM` | yes; `EMAIL_FROM` on rempire.ee | yes | |
| `RESEND_WEBHOOK_SECRET` | if «Открыт» is wanted | ? | one per webhook endpoint |
| `EMAIL_TRANSPORT`, `SMS_TRANSPORT` | **must be unset** | ? | `console` silently stops sending, even with the Resend or Messaggio keys set (e-mail since 23.11) |
| `TEST_MAIL_TO` | no | ? | where staging redirects letters to non-staff; default rempireshopinfo@gmail.com. Dim kept that default (round 13, 23.11): leave it unset. The letter itself is unmarked since 17.12; who it was for is in its `X-Original-To` header |
| `MAIL_TEST_TO` | no (ignored once indexing is on) | ? | the testers' own inboxes, split by «,» or «;», any case: on staging their letters go to them as they are, not to `TEST_MAIL_TO` (staff logins' letters do anyway). Not to be confused with `TEST_MAIL_TO`, the inbox for everyone else. New 17.12 |
| `MESSAGGIO_LOGIN`, `MESSAGGIO_SENDER` | yes | ? | the login Sensitive |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | optional: only once the Meta app, the number and the templates are ready (`docs/whatsapp.md`, the checklist) | unset | WhatsApp first through Meta's Cloud API, SMS as the fallback, for the booking code and the reminder. All four or none: anything missing = SMS only, as before. Token, app secret and verify token Sensitive. Built 17.12 on `feat/whatsapp-meta`, dark |
| `WHATSAPP_TEMPLATE_CODE`, `WHATSAPP_TEMPLATE_REMINDER` | with the four | unset | the approved template names (one name per kind; ru/et/en are its languages). One unset = that message SMS only |
| `WHATSAPP_GRAPH_VERSION`, `WHATSAPP_WAIT_CODE_SEC`, `WHATSAPP_WAIT_REMINDER_SEC` | no (defaults `v24.0`, 60, 600) | unset | the Graph API version; seconds to wait for «delivered» before the SMS, 5–86400 |
| `MESSAGGIO_WA_FROM`, `MESSAGGIO_WA_TEMPLATE_*`, `MESSAGGIO_WA_TTL_*` | **never**: removed 17.12 (Messaggio sells SMS only) | delete if set | do nothing any more |
| `SMS_TEST_TO` | no (ignored once indexing is on) | ? | the testers' own numbers, E.164 |
| `CRON_SECRET` | yes | yes (Dim) | Sensitive |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | yes | yes (Dim) | the same client can stay |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | yes, the same keys | yes (Dim) | private key Sensitive |
| `SHOP_API_URL`, `SHOP_API_SECRET` | yes | yes (18.11) | the read key; equals the shop's `BOOKING_API_SECRET`. `SHOP_API_READ_SECRET` is the same key under a newer name and wins when both are set |
| `SHOP_API_WRITE_SECRET` | yes, at the move | **never** | the write key, 32+ characters, not the read key; equals the shop's `BOOKING_API_WRITE_SECRET`. Sensitive. Staging could not use it anyway: the test run never sells into a live shop (`src/lib/shop.ts`) |
| `SHOP_SALES` | `on` once the shop's sales half is live | off | |

The full list with comments is `.env.example`.

## Production (set up 21.12.2026)

Created by Claude in the shop's browser on Dim's go-ahead of 21.12.2026. Both projects' Vercel avatar is the booking tower (`public/icon.svg`).
Nothing in it serves clients until the switch night.

| What | Where | Value |
|---|---|---|
| Database | Railway, «rempireshop's Projects» (Hobby), project `rempire-booking-production` | Postgres 18 (`postgres-ssl:18`), EU West (Amsterdam): Railway's only EU region, the closest to Tallinn. Empty. Public access (TCP proxy, port 5432) turned on 21.12, as staging, which sets `DATABASE_PUBLIC_URL`; its TLS chain checked against `DATABASE_SSL_CA` (OK, without logging in) |
| Backups | — | **none**: Railway Hobby makes no backups (its Backups tab: «Upgrade to Pro to create new backups»). Dim 21.12: stay on Hobby. See `docs/launch.md` «Backups» |
| Vercel project | team `rempire` (Pro), `rempire-booking-production`, **no Git connection** | ID `prj_eZFYuoTWUR8AF42Q0lFUFQz9n4S9`, repo variable `VERCEL_PROJECT_ID_LIVE` (set 21.12). Node 26.x and build settings as staging; region from `vercel.json` (`fra1`, next to Amsterdam) |
| Domains | that project's Production | `booking.rempire.ee`, `staff.rempire.ee` |
| CI token | Vercel → rempireshop → Account Settings → Tokens | **to create (Dim):** name `rempire-booking-production-ci`, scope the `rempire-booking-production` project, 1 year; stored as repo secret `VERCEL_TOKEN_LIVE`. Nobody else reads the value. The one new key: Vercel tokens cannot be widened (their menu offers only Delete), and `rempire-booking-ci` is scoped to `rempire-booking` |
| Variables | that project's Production, all **Config** (Dim 21.12: reuse staging's values, no new keys, no Secret type) | **Set by Claude 21.12:** `SITE_URL`, `STAFF_URL`, `EMAIL_FROM` (`booking@rempire.ee`), `SHOP_API_URL`, `GOOGLE_CLIENT_ID`, `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT` (staging's values), `DATABASE_SSL_CA` (production's own CA: `CN=root-ca`, SHA-256 `AC:9F:70:54:D9:91:65:1D:8F:FE:50:61:C6:83:29:68:E8:77:45:CD:88:7E:90:D7:A7:7A:80:1D:1A:F6:9D:E5`, expires 18.12.2036; read in Railway's console from `/var/lib/postgresql/data/certs/root.crt`). **Dim copies from staging:** `RESEND_API_KEY`, `CRON_SECRET`, `GOOGLE_CLIENT_SECRET`, `VAPID_PRIVATE_KEY`, `SHOP_API_SECRET`, `ADMIN_BOOTSTRAP_EMAIL`, `ADMIN_BOOTSTRAP_PASSWORD`, `MESSAGGIO_LOGIN`, `MESSAGGIO_SENDER`; **new:** `DATABASE_URL` = this project's `DATABASE_PUBLIC_URL`. **Never copied:** `SMS_TEST_TO`. **Switch night:** `ALLOW_INDEXING=yes` last; `SHOP_API_WRITE_SECRET`, `SHOP_SALES` per «Shop partner API» |
| Resend | booking account (free: 3 domains, 100 letters a day, 3 000 a month) | domain `rempire.ee`, Ireland (eu-west-1), no tracking, opportunistic TLS, as staging; receiving **off**; **Verified** 21.12 |
| Watcher | Our own Cloudflare Worker `rempire-watcher` (`docs/watcher.md`), in place of UptimeRobot (Dim 21.12) | `booking.rempire.ee/api/health`, `/api/health/cron`, `staff.rempire.ee/api/health` every 5 minutes; an SMS from REMPIRE through Messaggio to Dim and Renat when one stays down 10 minutes, and when it is back. Cloudflare Free + KV Free: €0; SMS a few cents. Secrets `MESSAGGIO_LOGIN`, `ALERT_TO` typed by Dim. Runs in the shop's Cloudflare account (rempireshopinfo@), deployed 21.12.2026; Dim's own Cloudflare login is a member there with Workers Admin + Workers KV Storage Admin only. Status page: https://rempire-watcher.rempireshopinfo.workers.dev/ (no numbers on it). The UptimeRobot account (shop's Google login) keeps its three monitors paused; nothing depends on it |

DNS added on 21.12.2026 in the `rempire.ee` zone (Renat's Cloudflare
account, through the shop's membership), all **DNS only**:

| Type | Name | Value |
|---|---|---|
| CNAME | `booking` | `f829272612bce8f2.vercel-dns-016.com` |
| CNAME | `staff` | `f829272612bce8f2.vercel-dns-016.com` |
| CNAME | `send` | `send.forge.rmta.net` (Resend) |
| CNAME | `rsend` | `rsend-euw1.forge.rmta.net` (Resend) |
| TXT | `resend._domainkey` | Resend's DKIM key (`p=MIGfMA0…IDAQAB`) |

- **Never add Resend's `MX @` record.** Resend offers it for receiving; on
  the root it would take rempire.ee's mail away from Zone (`zonemx.eu`),
  i.e. Renat's own mail.
- Root records (site, Zone MX, SPF, DMARC `p=none`, Google verification)
  were not touched.

## Google Cloud (staff Google login)

Set up 17.11.2026 by Dim, with Claude filling the forms in Rempire's
browser.

- **Account:** the shop's Google account rempireshopinfo@gmail.com, the
  only principal (Owner) in IAM. No organization, no billing account.
- **Project:** «REMPIRE Booking», ID `rempire-booking`.
- **Google Auth Platform → Branding:** app name «REMPIRE»; support and
  developer contact rempireshopinfo@gmail.com. No logo (a logo would
  require Google's verification). Home page, privacy policy and authorized
  domains are empty.
- **Audience:** External, publishing status **Testing**. Only test users
  can sign in with Google (cap 100); today 3: Dim's, Renat's and the shop's
  Google accounts. New staff who want the Google button are added under
  Audience → Test users until the app is published. Staff without a Google
  account log in with the password or the e-mail code.
- **Exact addresses:** the app compares the address from Google exactly,
  dots included. Renat's Google account has no dot, so
  `ADMIN_BOOTSTRAP_EMAIL` lists it that way.
- **Client:** «rempire-booking», Web application. Redirect URIs:
  `https://rempire-booking.diipsolutions.eu/api/auth/google/callback`,
  `http://localhost:3400/api/auth/google/callback`,
  `https://staff-rempire.diipsolutions.eu/api/auth/google/callback` and,
  since 21.12.2026, production's
  `https://staff.rempire.ee/api/auth/google/callback`.
- **Secret:** shown once, at creation; only in Vercel. If lost: add a new
  secret on the client, put it in Vercel, redeploy, delete the old one.

**To hand it over** to another Google account: IAM → Grant access → the
new account as Owner; they accept; change the support and contact
e-mails under Branding; remove rempireshopinfo@gmail.com if wanted. The
client ID and secret stay, so Vercel needs no change.

**The staging trial of the two addresses** (`docs/launch.md`, B3): added
25.11.2026 as the third redirect URI,
`https://staff-rempire.diipsolutions.eu/api/auth/google/callback`. While
the two addresses are split, Google always comes back to the staff
address; today's staging address keeps its own URI.

**At the move to rempire.ee:** add the redirect URI
`https://staff.rempire.ee/api/auth/google/callback`; under Branding the home
page, the privacy policy on rempire.ee and the authorized domain
`rempire.ee`; then Audience → Publish app (scopes `openid email` need no
review). Remove the staging and localhost URIs once staging is gone.
