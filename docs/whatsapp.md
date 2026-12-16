# WhatsApp first, SMS as the fallback

Built 16.12.2026 on `feat/whatsapp-first`, shipped dark: nothing changes
until `MESSAGGIO_WA_FROM` is set. Code: `src/lib/sms.ts` (the header
comment), `src/lib/booking-code.ts`, `src/lib/outbox.ts`; tests in
`tests/sms.test.ts` and `tests/booking-code.test.ts`.

## How it works

Messaggio takes one request with a priority list of channels. With
`channels: ["whatsapp", "sms"]` it tries WhatsApp first; if that is not
delivered within `options.ttl` seconds (or fails), it sends the SMS of the
same request instead (Messaggio's API, `channels`: «In case of
unsuccessful delivery to channel or expired TTL, next channel in order will
be used»).

Only two messages ask for it:

| Message | WhatsApp template (Meta category) | Parameters | Wait before the SMS |
|---|---|---|---|
| Booking code (`booking-code.ts`) | `MESSAGGIO_WA_TEMPLATE_CODE` (Authentication) | `{{1}}` the code; the «Copy code» button carries it too | `MESSAGGIO_WA_TTL_CODE`, default 90 s |
| Visit reminder (outbox kind `reminder`) | `MESSAGGIO_WA_TEMPLATE_REMINDER` (Utility) | `{{1}}` date (`17.11`), `{{2}}` time (`12:00`), `{{3}}` master: the same values as the reminder SMS | `MESSAGGIO_WA_TTL_REMINDER`, default 300 s |

Birthday, no-show, review request, messages by hand and mass messages stay
SMS only: Meta counts them as marketing, which costs more.

The language is the client's: the booking page's for the code, the visit's
for the reminder; `ru` and `et` as they are, anything else `en`. The SMS
part is exactly today's text, in English, so the fallback is unchanged.

Falls back to today's SMS-only request (byte for byte) when:

- `MESSAGGIO_WA_FROM` or that kind's template name is unset;
- the transport is not Messaggio (local runs, `SMS_TRANSPORT=console`);
- a parameter would be empty (a reminder without a master's name): Meta
  refuses an empty one;
- Messaggio refuses the WhatsApp-first request itself (400, 422, or the
  number refused inside a 200): the code sends it once more as SMS only and
  logs `[sms] WhatsApp first was refused, sending SMS only: …`. A 5xx or a
  timeout is not resent at once; the outbox retries as before.

Staging's test run is unchanged: a number outside `SMS_TEST_TO` is printed,
never sent, WhatsApp included. The printed line ends
`whatsapp-first=<template>/<language>` when WhatsApp would have gone first.

The message log: a reminder row that went WhatsApp first gets
`payload.channels = ["whatsapp", "sms"]`. Which channel actually delivered
only Messaggio knows (its delivery report); `segments` still counts the SMS
parts, which are billed only when the SMS went.

## Env vars

| Name | Needed | Meaning |
|---|---|---|
| `MESSAGGIO_WA_FROM` | to switch it on | the WhatsApp sender's API code in Messaggio |
| `MESSAGGIO_WA_TEMPLATE_CODE` | for the code | the approved authentication template's name |
| `MESSAGGIO_WA_TEMPLATE_REMINDER` | for the reminder | the approved utility template's name |
| `MESSAGGIO_WA_TTL_CODE` | no | seconds before the SMS, default 90 |
| `MESSAGGIO_WA_TTL_REMINDER` | no | seconds before the SMS, default 300 |

A wait is a whole number of seconds, 60 to 86400 (Messaggio's minimum is
60); anything else is the default. One name per template: Meta keeps the
ru, et and en versions under that one name, the request names the language.

Switch off: unset `MESSAGGIO_WA_FROM` (or one template name for that
message alone).

## Templates to submit to Meta (in Messaggio's account)

### Reminder: category Utility, languages ru, et, en

Suggested name `rempire_reminder`. No link: today's SMS has the change
link, a WhatsApp template could carry it only as a URL button with a
dynamic suffix (`https://book.rempire.ee/v/{{1}}`), which Meta allows for
utility templates but this code does not send yet. Sample values for the
review: `{{1}}` = 17.11, `{{2}}` = 12:00, `{{3}}` = Renat. Each text ends
in words, not a variable (Meta refuses a template that starts or ends with
one).

- **ru**: `Напоминаем о записи в REMPIRE {{1}} в {{2}}, барбер {{3}}. До встречи!`
- **et**: `Meeldetuletus: Teie aeg salongis REMPIRE {{1}} kell {{2}}, meister {{3}}. Kohtumiseni!`
- **en**: `Reminder: your visit to REMPIRE on {{1}} at {{2}} with {{3}}. See you soon!`

The ru and et wording follows the reminder notification
(`clientReminderText` in `outbox.ts`); a native speaker should read the et
one before it goes in.

### Booking code: category Authentication, languages ru, et, en

Suggested name `rempire_code`. Meta writes the text of an authentication
template itself, in each language: «*<code>* is your verification code.»,
optionally «For your security, do not share this code.» and a footer «This
code expires in 10 minutes.» (switch both on; the code lives 10 minutes).
Button: «Copy code». The request fills the body parameter and the button
with the code.

## Before switching it on

1. Renat's Messaggio account: a WhatsApp sender (WhatsApp Business account
   with the display name REMPIRE) approved, and its API code.
2. Both templates approved in all three languages.
3. On staging: set the five vars, keep `SMS_TEST_TO` to the testers'
   numbers, book with a new number and wait for a reminder; one tester
   without WhatsApp checks the SMS still arrives.
4. Ask Messaggio (open): does `options.ttl` also limit the SMS leg? Their
   text says the TTL is per channel and one value per request. If it does,
   a phone switched off for longer than 300 s at reminder time might get
   neither; the reminder wait may then need to be longer.
5. Then production.
