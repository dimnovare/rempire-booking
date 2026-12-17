# WhatsApp first, SMS as the fallback

Renat asked for it on 16.12.2026. Built on `feat/whatsapp-meta` and shipped dark: nothing
changes until the env vars below are filled. Until then every message goes by SMS, exactly
as before.

WhatsApp goes straight through **Meta's WhatsApp Cloud API**, from the salon's own number,
with no partner in between. The SMS stays Messaggio's. Messaggio sells this account SMS
only, so the earlier `MESSAGGIO_WA_*` cascade (16.12, `feat/whatsapp-first`) could never
have worked; it is gone from the code. If any `MESSAGGIO_WA_*` var is set in Vercel, delete
it: it does nothing now.

Where the code is:

- `src/lib/whatsapp.ts`: the header comment explains it all.
- `src/lib/booking-code.ts`: `codeStatus`, `codeFallback`.
- `src/lib/outbox.ts`: the reminder.
- `src/app/api/webhooks/whatsapp/route.ts`: the webhook.
- `src/app/api/bookings/code/route.ts`: the code step's question.
- `db/migrations/057_whatsapp.sql`: the new columns.

Tests: `tests/whatsapp.test.ts` and `e2e/whatsapp.spec.ts`.

## What goes by WhatsApp

Only two messages:

| Message | Template (Meta category) | Parameters | Wait for «delivered» |
|---|---|---|---|
| Booking code (`booking-code.ts`) | `WHATSAPP_TEMPLATE_CODE` (Authentication, copy-code button) | body `{{1}}` = the code; the button's parameter = the code | `WHATSAPP_WAIT_CODE_SEC`, default 60 s |
| Visit reminder (outbox kind `reminder`) | `WHATSAPP_TEMPLATE_REMINDER` (Utility) | `{{1}}` date (`17.11`), `{{2}}` time (`12:00`), `{{3}}` master. These are the reminder SMS's own values | `WHATSAPP_WAIT_REMINDER_SEC`, default 600 s |

Everything else stays SMS only: birthday, no-show, review request, messages written by hand,
mass messages. Meta counts those as marketing, which costs more.

The language is the client's: the booking page's for the code, the visit's for the reminder.
`ru` and `et` go as they are; anything else goes as `en`. The SMS fallback is today's SMS
text, unchanged.

## The request

`POST https://graph.facebook.com/<version>/<WHATSAPP_PHONE_NUMBER_ID>/messages` with the
header `Authorization: Bearer <WHATSAPP_TOKEN>`. The body is a `template` message, built by
`whatsappPayload()`:

```json
{ "messaging_product": "whatsapp", "recipient_type": "individual", "to": "3725…", "type": "template",
  "template": { "name": "<template>", "language": { "code": "ru" }, "components": [
    { "type": "body", "parameters": [{ "type": "text", "text": "1234" }] },
    { "type": "button", "sub_type": "url", "index": "0", "parameters": [{ "type": "text", "text": "1234" }] } ] } }
```

The button component goes with the code template only.

- **Success:** `messages[0].id` in the answer is the message's **wamid**. It is kept on the
  row, and the webhook finds the row by it.
- **Error:** the answer is `{ error: { code, … } }`.
- **Logging:** only the HTTP status and Meta's error code are logged, never the token, the
  number or a parameter.
- **Timeout:** 10 s.

The Graph version is `WHATSAPP_GRAPH_VERSION`, default **`v24.0`**. Meta released v24.0 on
08.10.2025 and supports it until 18.02.2028. The newest is v26.0, from 29.07.2026.

## The fallback: the SMS goes exactly once

The SMS never goes as well by accident, and never fails to go when it should:

- **At once**, when the send fails: no answer, 4xx or 5xx, or no wamid. A send that timed out
  counts as failed, so there is a small chance that both arrive.
- **At once**, when the webhook says `failed`. 131026, for example, means the number has no
  WhatsApp or cannot receive it.
- **When it is not delivered within the wait.** «Delivered» means Meta said `delivered` or
  `read`; `sent` alone is not enough, because a phone that is switched off shows only `sent`.
  - Code: the code step asks `POST /api/bookings/code` every 5 s. The first question past the
    wait sends the SMS.
  - Reminder: the outbox cron (every 5 minutes) sends it.
- **Code only:** «Не пришло? Отправить SMS» («Ei tulnud? Saada SMS», "Didn't get it? Send an
  SMS") shows 20 s after the code went. A tap sends the SMS now.

**How «once» holds.** Each row keeps where it stands:

- `via`;
- `wa_id`;
- `wa_status` and `wa_status_at`;
- `wa_error`;
- `wa_wait_until`;
- `sms_fallback` (`failed` / `timeout` / `asked`) and `sms_fallback_at`.

One conditional `UPDATE … where sms_fallback is null and (due)` claims the SMS
(`fallbackDueSql`), so a poll, a tap and the webhook racing each other send one SMS.

**The same code by SMS.** The booking code is stored only as an HMAC. To send the *same* code
by SMS later, it is sealed in `booking_codes.code_box` together with its number:

- AES-256-GCM, with a key derived from `WHATSAPP_APP_SECRET`, bound to the row.
- The box is cleared once the SMS went, the code was used or died, or its 10 minutes are over.
- Changing `WHATSAPP_APP_SECRET` while a code is waiting kills that code. «Отправить ещё раз»
  then sends a new code by SMS.

**What the code step says** (`src/lib/i18n.ts`):

- «Код отправлен в WhatsApp на …» when the code went by WhatsApp.
- «Код отправлен по SMS на …» when it went by SMS.
- «… в WhatsApp и по SMS …» when the SMS went too.

**«Отправить ещё раз» after a WhatsApp code** that was not delivered, or whose SMS went: the
new code goes by **SMS only**. After a delivered one, it goes by WhatsApp again.

**The message log («Сообщения»)** shows a reminder that went by WhatsApp as:

- «WhatsApp», plus Meta's last status and its time;
- or «WhatsApp → SMS», plus why the SMS went.

The booking code is not in the log; it never was.

## The webhook

Path: **`/api/webhooks/whatsapp`**. On production that is
`https://<the booking site's host>/api/webhooks/whatsapp`. Subscribe it to the field
**`messages`**.

**GET** is Meta's check when the URL is saved:

| Request | Answer |
|---|---|
| `hub.mode=subscribe`, and `hub.verify_token` equal to `WHATSAPP_VERIFY_TOKEN` | `hub.challenge`, as it came |
| anything else | 403 |
| `WHATSAPP_VERIFY_TOKEN` not set | 503 |

**POST**:

- **Signature.** `X-Hub-Signature-256` must be `sha256=` followed by the hex HMAC-SHA256 of the
  **raw** body, keyed with `WHATSAPP_APP_SECRET`. It is compared in constant time. Otherwise
  the answer is 401, or 503 when the secret is not set.
- **Answer.** Every signed request gets 200 at once, even when nothing in it is ours or storing
  it failed (the failure is logged, and the waits send the SMS anyway). This matters because
  Meta retries a webhook that fails, and in the end disables it.
- **Storing.** It reads `entry[].changes[].value.statuses[]`. A status is stored only when it
  is later in the order `accepted < sent < failed < delivered < read`, so repeats and
  out-of-order statuses change nothing. A `failed` status sends the SMS right after the
  answer.
- **Incoming messages.** Messages that clients write to the salon's number
  (`value.messages`) are not read yet. They are passed over without an error.

## Env vars (Vercel)

| Name | Needed | Meaning |
|---|---|---|
| `WHATSAPP_TOKEN` | yes | the system user's permanent access token. **Sensitive** |
| `WHATSAPP_PHONE_NUMBER_ID` | yes | the *Phone number ID* (not the number itself) from WhatsApp → API Setup |
| `WHATSAPP_APP_SECRET` | yes | the app's *App secret* (App settings → Basic). It signs the webhook and seals the waiting code. **Sensitive** |
| `WHATSAPP_VERIFY_TOKEN` | yes | any long random string of ours; the same string goes in Meta's webhook form. **Sensitive** |
| `WHATSAPP_TEMPLATE_CODE` | for the code | the approved authentication template's name |
| `WHATSAPP_TEMPLATE_REMINDER` | for the reminder | the approved utility template's name |
| `WHATSAPP_GRAPH_VERSION` | no | default `v24.0` |
| `WHATSAPP_WAIT_CODE_SEC` | no | default 60; a whole number of seconds, 5–86400 |
| `WHATSAPP_WAIT_REMINDER_SEC` | no | default 600; the same range |

**When it is on.**

- WhatsApp is on only when **all four** of the first vars are filled. Then a kind goes by
  WhatsApp once its template name is filled too.
- With anything missing, that kind goes by SMS alone, as today.
- To switch it off, clear one of the four, or just one template name to switch off that
  message alone.
- «Настройки → Каналы отправки» shows which messages go WhatsApp first. It shows the var
  names' effect only, never a value.

**Staging (the test run).** WhatsApp goes only to the numbers in `SMS_TEST_TO`, as the SMS
does. For any other number WhatsApp is not tried, and the SMS is printed as always.

**Local and e2e.** With `SMS_TRANSPORT=console`, WhatsApp is printed too (`[whatsapp:console]`
in the log, with a made-up wamid). This never happens on a deployed site.

## How to test

1. **Unit tests:** `npx vitest run tests/whatsapp.test.ts`. They mock fetch, so nothing
   leaves the machine. They cover:
   - the signature (good, bad, missing, wrong length);
   - the payload;
   - Meta's answers;
   - the status order;
   - the sealed code;
   - the reminder's and the code's SMS, including a race of six questions.
2. **e2e:** `npx playwright test e2e/whatsapp.spec.ts`. The e2e server never calls Meta:
   - The numbers in its `WHATSAPP_CONSOLE_TO` go WhatsApp first, printed.
   - The spec plays Meta's webhook, signed with the server's test secret.
   - The code's wait there is 25 s.
   - It covers delivered (no SMS), failed (SMS at once), not delivered (SMS after the wait),
     and «Не пришло?» (one SMS however many ask).
   - Every other e2e number is SMS only, as before.
3. **Staging, with the real Meta app:**
   - Fill the vars in Preview and keep `SMS_TEST_TO` to the testers' own numbers.
   - Book with a new number, and check that the code arrives in WhatsApp and that the step
     says so.
   - A tester **without** WhatsApp checks that the SMS arrives at once (Meta's `failed`).
   - Book a visit about 2 h 10 min ahead to see the reminder.
   - In «Сообщения», the row should show WhatsApp and its status.
4. Then production.

## Meta setup checklist, in this order

Placeholders only. Real ids and tokens go into Vercel, never into this repo.

1. **Business portfolio.** On business.facebook.com, create the business «REMPIRE» (or use
   Renat's existing one), with the company's legal name and address. Business verification
   (documents of Rempire OÜ) lifts the sending limits. Without it, Meta allows messages to
   only a limited number of new people a day.
2. **WhatsApp Business Account (WABA)** under that portfolio.
3. **The app.** On developers.facebook.com, create an app of type *Business*, linked to the
   portfolio, and add the product **WhatsApp**. Its WABA is the one from step 2.
4. **The salon's number:**
   - Add it under WhatsApp → API Setup → *Add phone number*, and register it with the code
     Meta sends **by SMS or a voice call**.
   - The number **must not be in use on the WhatsApp or WhatsApp Business app**. If it is,
     delete that WhatsApp account on the phone first. Its chats are lost, so back them up.
   - Copy the *Phone number ID* → `WHATSAPP_PHONE_NUMBER_ID`.
5. **Display name.** «REMPIRE», which Meta reviews. It must match the business, and messages
   show it once approved.
6. **The system user:**
   - In Business settings → Users → System users, create a system user of role *Admin*.
   - Give it the app and the WABA as assets.
   - *Generate token* with the scopes `whatsapp_business_messaging` and
     `whatsapp_business_management` (plus `business_management` if Meta asks for it), and
     expiry **Never**.
   - The token → `WHATSAPP_TOKEN`.
7. **App secret.** App settings → Basic → App secret → `WHATSAPP_APP_SECRET`.
8. **Webhook:**
   - In WhatsApp → Configuration → Webhook, set the callback URL to
     `https://<booking host>/api/webhooks/whatsapp`.
   - Set the verify token to a new random string, the same as `WHATSAPP_VERIFY_TOKEN`. Deploy
     with that var set *before* pressing «Verify and save».
   - Then subscribe to the field **`messages`**.
   - Switch the app to *Live* mode.
9. **Payment method** on the WABA (WhatsApp Manager → Payment settings). Meta bills per
   template message: authentication and utility rates for Estonia.
10. **The two templates** (WhatsApp Manager → Message templates), each with the languages
    **Russian, Estonian, English** under one name. Suggested texts are below.
11. **Vercel.** Fill `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`,
    `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_TEMPLATE_CODE` and `WHATSAPP_TEMPLATE_REMINDER`:
    - Preview first, with `SMS_TEST_TO`.
    - Production at the switch night (02→03.01.2027) or after.
    - The token, the app secret and the verify token as **Sensitive**.
    - Leave the optional ones unset.

### Template: booking code

Category **Authentication**. Suggested name `rempire_code`.

Meta writes the text of an authentication template itself, in each language. We cannot word
it. In English it reads «*1234* is your verification code.». Switch on:

- «For your security, do not share this code.»;
- the footer «This code expires in 10 minutes.» (the code lives 10 minutes).

Button: **Copy code**. Meta writes the Russian and Estonian versions too; check how they
read in WhatsApp Manager's preview.

### Template: reminder

Category **Utility**. Suggested name `rempire_reminder`.

- **No link.** Today's SMS has the change link. A template could carry it only as a URL button
  with a dynamic suffix (`https://<host>/v/{{1}}`), which this code does not send.
- **Sample values** for the review: `{{1}}` = 17.11, `{{2}}` = 12:00, `{{3}}` = Renat.
- **Ending.** Each text ends in words, not a variable: Meta refuses a template that starts or
  ends with one.

| Language | Text |
|---|---|
| ru | `Напоминаем о записи в REMPIRE {{1}} в {{2}}, барбер {{3}}. До встречи!` |
| et | `Meeldetuletus: sinu aeg salongis REMPIRE {{1}} kell {{2}}, meister {{3}}. Kohtumiseni!` |
| en | `Reminder: your visit to REMPIRE on {{1}} at {{2}} with {{3}}. See you soon!` |

A native speaker should read the Estonian text before it is submitted.

## Not settled, or not yet seen against Meta

- **The copy-code button.** The send carries the code as a `url` button parameter at index 0,
  as Meta's authentication docs show. Meta's docs also mention a «handshake» for its
  *one-tap* and *zero-tap* buttons. We use *copy code*, which should not need one; the first
  real send proves it.
- **The signature format.** Meta's page does not literally say that the signature is the hex
  HMAC of the raw bytes. This is the widely documented format; the first real webhook proves
  it.
- **`recipient_id` in a status** may be missing (BSUID). Statuses are matched by wamid only,
  so that does not matter.
- **The Russian and Estonian wording** of the authentication template is Meta's own; not seen
  yet.
- **Incoming WhatsApp messages** to the salon's number are not handled. Clients who answer get
  no reply from this system.
