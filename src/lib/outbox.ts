/**
 * The message outbox (db/migrations/004_notifications.sql): a row is one
 * message to one recipient; /api/cron/outbox sends the due ones.
 *
 * Reminders are planned from the appointments themselves on every run, so
 * neither the booking code nor the admin has to remember them:
 *   - a booked visit with reminder_min and a phone gets one SMS row, due at
 *     starts_at − reminder_min;
 *   - a visit that moved, was cancelled or lost its reminder gets its queued
 *     row cancelled (and, if still booked, a new one at the new time);
 *   - at send time it gets a short change link of its own (/v/…).
 *
 * The e-mail confirmation is queued by the booking itself (src/lib/booking.ts,
 * online and admin) and, for online bookings, sent by sendForVisit right
 * after the response; the cron sends the rest and retries. Its letter is built at send time from the visit as it is
 * then (a visit cancelled meanwhile gets no letter), with a change link of
 * its own (visit_links, 006) and the .ics attached.
 *
 * When the admin moves or cancels a visit, a «moved» or «cancelled» letter
 * goes to the address the confirmation went to (queueChangeLetter); the cron
 * sends it, a moved one 2 minutes later, so quick moves make one letter.
 *
 * Sending claims rows with `for update skip locked`, so two runs never send
 * one message twice; a claimed row whose run died is retried after
 * locked_until. A channel whose transport is «disabled» (production with no
 * provider yet) is not claimed at all: its rows wait, nothing is lost.
 *
 * Push (Phase B, B5): rows to one login each (user_id; src/lib/push.ts),
 * claimed only when the VAPID keys are set. Their text is built at send time
 * in that login's language (src/lib/push-kinds.ts); a push more than two
 * hours late is dropped, not sent. From 20:00 the cron also queues each
 * login's plan for tomorrow (planEveningPush), once per day.
 *
 * The client's reminder as a notification (docs/apps.md, step 4;
 * src/lib/client-push.ts): a push row of kind «client_reminder» to the
 * client's own phone, planned like the SMS for every visit some phone was
 * turned on for (a phone is tied to one visit, never to the client: 013), a
 * minute before the SMS's time. The business's switch
 * (settings.client_reminder) says how the two go together: «sms» plans no
 * notification; «both» sends both; «push» skips the SMS of a visit whose
 * notification went out, so only clients without it cost an SMS.
 *
 * What the salon did to a client's visit, on his phone (Dim, 29.12.2026;
 * docs/client-app.md): push rows of the letters' own kinds «confirmation»
 * (the salon wrote him in), «moved» (two minutes later, as its letter) and
 * «cancelled», queued by the change itself (src/lib/client-push.ts,
 * queueClientPush) and built here when they go. Each phone's own three
 * switches decide too (PUSH_GROUP), whatever the kind.
 *
 * A client's own switches (his card's «Уведомления» in the admin;
 * src/lib/client-notify.ts): a channel he does not accept and a kind he has
 * switched off are never queued for him, and a reminder that was queued
 * before he switched it off is cancelled at the next run.
 *
 * A message written by hand on a client's card is a row of kind «manual»
 * with its text in the payload and the client in client_id
 * (src/lib/admin/client-card.ts queues it). By SMS it goes as its words;
 * by e-mail inside the frame of the other letters (letters.ts
 * messageLetter: REMPIRE on top, the booking button, the salon's footer;
 * Dim, 16.12.2026), its text part still the words alone; as a notification
 * it goes to the phones turned on for the visit named in the row, the
 * client's next one.
 *
 * A mass message from the client base is a row of kind «mass» per client
 * and channel (src/lib/admin/client-bulk.ts queues them): the same words in
 * the payload, the client in client_id, and it goes exactly as a «manual»
 * row does.
 *
 * The client messages Altegio sends and we added (Dim, 20.11.2026: «All
 * three now, as Altegio does»; docs/altegio-pages.md, «Уведомления, per
 * type»; 022_client_messages.sql). Each has the business's on / off switch
 * (src/lib/settings.ts) and the client's own kind (src/lib/client-notify.ts):
 *   - «reminder_email»: the reminder by e-mail, the salon's
 *     settings.reminder_email_min (12 h) before, as Altegio sends it
 *     (Renat, 23.12.2026: the letter 12 hours before, the SMS 2; between
 *     round 19, 12.12.2026, and then it went with the SMS), planned and
 *     re-planned from the visits as the SMS is, to the address this visit's
 *     confirmation went to and in its language, only once that letter went.
 *     A visit booked without a reminder (reminder_min null) gets none, and
 *     neither does one booked or moved after its time: the letter about
 *     that has just told it.
 *   - «birthday»: at 10:00 on the salon's clock on the client's birthday
 *     (29 February in another year: the 28th), once per client and day. The
 *     letter and the notification go at once; the SMS is planned
 *     OUTBOX.fallbackMin later and goes only if neither of them was sent by
 *     then (Altegio's «если не удалось доставить в предыдущий канал»).
 *   - «no_show»: «Приглашение недошедших», queued by the status change
 *     itself (planNoShow, from src/lib/admin/visits.ts adminSetStatus), by
 *     every channel, OUTBOX.noShowDelayMin later so a mis-tap put right
 *     sends nothing. Once per visit and channel; the status back from «Не
 *     пришёл» before it went drops it.
 *   - «review_request»: «Запрос отзыва после визита» (Dim, round 13; the
 *     tool's types 6 / 20), off until the salon switches it on. Planned by
 *     every run for a visit marked «Пришёл» whose end is reviewDelay ago
 *     (3 h unless «Уведомления» says another), at most reviewLateMaxMin
 *     late: the letter and the notification at once, the SMS
 *     reviewSmsAfterMin later and only if neither went. Not for a client
 *     who has written a review already. Once per visit and channel
 *     (039_review_request.sql). It links the salon's page at its review
 *     card.
 * SMS are in English for everyone and one part (decision 30, docs/kickoff.md);
 * the reminder too. Letters and notifications are in the visit's or the
 * client's language.
 *
 * The reminder SMS goes by WhatsApp first where that is set up and reaches
 * the number (src/lib/whatsapp.ts, docs/whatsapp.md; 057_whatsapp.sql):
 * Meta's reminder template in the visit's language with the SMS's own
 * date, time and master. Its row is «sent» with `via` whatsapp and the
 * message's wamid. The SMS goes instead, once:
 *   - at once, in the same run, when the send fails;
 *   - when the webhook says «failed» (whatsappFallbackNow, right after it);
 *   - when it is not delivered by wa_wait_until (the send's time plus
 *     WHATSAPP_WAIT_REMINDER_SEC, 10 minutes): every run looks first.
 * Such a row goes back to the queue as a plain SMS (sms_fallback says why),
 * with the retries every SMS has; it never tries WhatsApp again.
 *
 * «Уведомления» (src/lib/admin/notifications.ts; Dim, round
 * 11): the salon's switch per type and per channel, the leads, hours and
 * delays, its own SMS texts and the text in each letter (read when the
 * letter is built, so a change reaches letters not sent yet). Nothing
 * stored there is everything as
 * above. Every message is asked about twice:
 *   - when it is planned: a type or channel that is off plans nothing, and
 *     the planners above cancel the reminders it had queued;
 *   - when it goes (compose): one queued before it was switched off is
 *     skipped («switched off»), whoever queued it.
 * A changed SMS lead is written into the visits still to come
 * (appointments.reminder_min), which the SMS and the notification are
 * planned from; the letter's lead is the business's. Either moves every
 * reminder not sent yet at the next run (the planners compare each queued
 * row's planned time, payload.dueAt, with the one in force).
 * A changed hour (birthday, the evening plan) or delay (the
 * invitation) applies to what is planned from then on; rows already queued
 * keep their time. A changed SMS text applies to every SMS not sent yet:
 * the words are built at send time.
 */
import { after } from "next/server";
import { atOf, emailText, NOTIFY_DEFAULTS, noShowDelay, readNotify, reviewDelay, sends, sendsKind, smsTemplate, type NotifySettings } from "./admin/notifications";
import { smsWords, tokensIn, type SmsType, type SmsValues } from "./admin/notification-text";
import { getBusinessById, type Business } from "./availability";
import { pruneBell } from "./bell";
import { birthdayMatch } from "./birthday";
import { isAnonName } from "./client-anon";
import { clientTakes, refusesSql, takesSql, visitClientTakes } from "./client-notify";
import { CLIENT_LOCALE, PUSH_GROUP, phoneOnSql, sendPushToClient, type PushGroup } from "./client-push";
import { query, type Querier } from "./db";
import { emailTransport, sendEmail, type LetterBody } from "./email";
import { holidayNotices } from "./holidays";
import { birthdayLetter, clientHome, confirmationLetter, messageLetter, noShowLetter, reviewFormUrl, reviewLetter, visitLetter } from "./letters";
import { placeTagged, pushConfigured, sendPushToUser, type PushSendResult } from "./push";
import { DEFAULT_ON, clientPushText, clientVisitPushText, isClientVisitKind, pushText, type ClientVisitKind, type PushText } from "./push-kinds";
import { siteUrl } from "./site";
import { sendSms, smsTransport } from "./sms";
import { mailGuard } from "./test-run";
import { addDays, localParts, startOfDay } from "./tz";
import { againPath, mintVisitLink, visitById } from "./visits";
import { fallbackDueSql, fallbackReasonSql, sendWhatsApp, whatsappRoute, whatsappWaitSec, type WhatsAppMessage } from "./whatsapp";

type Env = Record<string, string | undefined>;
export type Channel = "sms" | "email" | "push";
type Locale = "ru" | "et" | "en";

export const OUTBOX = {
  /** rows claimed per run */
  batch: 50,
  /** a claimed row is free again after this, if its run died */
  lockMin: 5,
  /** tries before a row is «failed» */
  maxAttempts: 5,
  /** reminders are planned this far ahead of their send time */
  planAheadHours: 48,
  /** a reminder is not sent closer to the visit than this */
  reminderMinLeadMin: 15,
  /** a push this late is dropped: old news on a lock screen confuses */
  pushStaleMin: 120,
  /** the salon's local time from which tomorrow's plan goes out, unless «Уведомления» says another */
  planAt: NOTIFY_DEFAULTS.at.day_plan,
  /** the salon's local time of the birthday greeting (Altegio's type 3), unless «Уведомления» says another */
  birthdayAt: NOTIFY_DEFAULTS.at.birthday,
  /** the birthday SMS waits this long for the letter or the notification (their retries take ~30 min) */
  fallbackMin: NOTIFY_DEFAULTS.birthdaySmsAfterMin,
  /** «Не пришёл» → the invitation, this much later: a mis-tap put right sends nothing («Уведомления» may say another) */
  noShowDelayMin: NOTIFY_DEFAULTS.noShowDelayMin,
  /** a visit marked «Не пришёл» this long after its start is not invited any more */
  noShowWithinDays: 7,
  /** the review request's SMS waits this long for the letter or the notification */
  reviewSmsAfterMin: NOTIFY_DEFAULTS.reviewSmsAfterMin,
  /** a review request this late (a visit marked «Пришёл» long after) is not sent */
  reviewLateMaxMin: 6 * 60,
};

export type OutboxRow = {
  id: string;
  business_id: string;
  appointment_id: string | null;
  /** the client a row names itself (018): a hand-written or mass message, a birthday, a no-show */
  client_id?: string | null;
  channel: Channel;
  kind: string;
  recipient: string;
  locale: Locale;
  payload: Record<string, unknown>;
  send_at: Date;
  attempts: number;
  /** «whatsapp»: this row went WhatsApp first already (057); with sms_fallback set, it is its SMS now */
  via?: string | null;
  sms_fallback?: string | null;
};

export type NewMessage = {
  businessId: string;
  appointmentId?: string | null;
  channel: Channel;
  kind: string;
  recipient: string;
  locale?: Locale;
  payload?: Record<string, unknown>;
  sendAt?: number;
};

/** Queue one message. */
export async function enqueue(q: Querier, m: NewMessage, now = Date.now()): Promise<string> {
  const [r] = await q<{ id: string }>(
    `insert into notifications (business_id, appointment_id, channel, kind, recipient, locale, payload, send_at)
     values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8) returning id`,
    [m.businessId, m.appointmentId ?? null, m.channel, m.kind, m.recipient, m.locale ?? "ru", JSON.stringify(m.payload ?? {}), new Date(m.sendAt ?? now)],
  );
  return r.id;
}

/**
 * The SMS reminder's time: the visit's start less its own lead
 * (appointments.reminder_min: the one the client picked on the booking
 * page, or the business's when it was booked). A new lead on
 * «Уведомления» is written into the visits still to come
 * (src/lib/admin/notification-store.ts), so their queued reminders move at
 * the next run. A visit booked without the reminder has no reminder_min.
 */
const REMINDER_AT = "a.starts_at - make_interval(mins => a.reminder_min)";
// the time a reminder was planned for; send_at moves on retries, this does not
const PLANNED_AT = "(n.payload->>'dueAt')::timestamptz";

// the business's switch as SQL: anything but «sms» or «push» is the default, «both» (src/lib/settings.ts)
const REMINDER_MODE = "(case when b.settings->>'client_reminder' in ('sms', 'push') then b.settings->>'client_reminder' else 'both' end)";
// the notification goes with the SMS; a visit booked without the SMS reminder is still reminded by a
// notification, the business's usual time before ($2)
const PUSH_REMINDER_AT = "a.starts_at - make_interval(mins => coalesce(a.reminder_min, $2::int))";

/**
 * Where the reminder planners look: the visits whose reminder falls in the
 * next planAheadHours and that start more than reminderMinLeadMin from now;
 * or, given `only` (src/lib/remind-now.ts), that one visit while it is still
 * ahead, whatever its reminder's time. `to` null: no upper bound.
 */
function planWindow(now: number, only: string | null): { from: Date; to: Date | null } {
  if (only) return { from: new Date(now), to: null };
  return { from: new Date(now + OUTBOX.reminderMinLeadMin * 60_000), to: new Date(now + OUTBOX.planAheadHours * 3_600_000) };
}

/** The businesses and what «Уведомления» has in force for each. */
async function businessesWithNotify(q: Querier): Promise<{ id: string; name: string; timezone: string; ns: NotifySettings }[]> {
  const rows = await q<{ id: string; name: string; timezone: string; settings: unknown }>("select id, name, timezone, settings from businesses");
  return rows.map((b) => ({ id: b.id, name: b.name, timezone: b.timezone, ns: readNotify(b.settings) }));
}

/** The same for the clients' notifications: a row per visit that a live phone was turned on for. */
async function planClientPush(q: Querier, b: { id: string; ns: NotifySettings }, now: number, only: string | null = null): Promise<{ added: number; cancelled: number }> {
  const on = sends(b.ns, "reminder", "push");
  const w = planWindow(now, only);
  const cancelled = await q<{ id: string }>(
    `update notifications n set status = 'cancelled', locked_until = null
       from appointments a, clients c
      where n.appointment_id = a.id and c.id = a.client_id and a.business_id = $1 and n.kind = 'client_reminder' and n.status = 'queued'
        and ($4::uuid is null or a.id = $4::uuid)
        and (not $3::boolean or a.status not in ('booked', 'pending') or ${PLANNED_AT} is distinct from ${PUSH_REMINDER_AT}
             or ${refusesSql("c", "push", "reminder")})
      returning n.id`,
    [b.id, b.ns.base.reminder_min, on, only],
  );
  if (!on) return { added: 0, cancelled: cancelled.length };
  const added = await q<{ id: string }>(
    `insert into notifications (business_id, appointment_id, channel, kind, recipient, locale, payload, send_at)
     select a.business_id, a.id, 'push', 'client_reminder', a.id::text, ${CLIENT_LOCALE},
            jsonb_build_object('startsAt', a.starts_at, 'dueAt', ${PUSH_REMINDER_AT}, 'staff', s.display_name,
                               'business', b.name, 'address', l.address, 'tz', l.timezone),
            ${PUSH_REMINDER_AT} - interval '1 minute'
       from appointments a
       join clients c on c.id = a.client_id
       join staff s on s.id = a.staff_id
       join businesses b on b.id = a.business_id
       join locations l on l.id = a.location_id
      where a.business_id = $1 and a.status in ('booked', 'pending')
        and ${takesSql("c", "push", "reminder")}
        and ${phoneOnSql("a.id", "visits")}
        and a.starts_at > $3
        and ($4::timestamptz is null or ${PUSH_REMINDER_AT} < $4)
        and ($5::uuid is null or a.id = $5::uuid)
        and not exists (select 1 from notifications n
                         where n.appointment_id = a.id and n.kind = 'client_reminder'
                           and n.status <> 'cancelled' and ${PLANNED_AT} = ${PUSH_REMINDER_AT})
     returning id`,
    [b.id, b.ns.base.reminder_min, w.from, w.to, only],
  );
  return { added: added.length, cancelled: cancelled.length };
}

/** Bring the queued reminders in line with the visits and with «Уведомления». */
export async function planReminders(q: Querier, now = Date.now(), only: string | null = null): Promise<{ added: number; cancelled: number }> {
  let added = 0;
  let cancelled = 0;
  const w = planWindow(now, only);
  for (const b of await businessesWithNotify(q)) {
    const on = sends(b.ns, "reminder", "sms");
    const gone = await q<{ id: string }>(
      `update notifications n set status = 'cancelled', locked_until = null
         from appointments a, clients c
        where n.appointment_id = a.id and c.id = a.client_id and a.business_id = $1 and n.kind = 'reminder' and n.status = 'queued'
          and ($3::uuid is null or a.id = $3::uuid)
          and (not $2::boolean or a.status not in ('booked', 'pending') or a.reminder_min is null or ${PLANNED_AT} is distinct from ${REMINDER_AT}
               or ${refusesSql("c", "sms", "reminder")})
        returning n.id`,
      [b.id, on, only],
    );
    cancelled += gone.length;
    if (on) {
      const rows = await q<{ id: string }>(
        `insert into notifications (business_id, appointment_id, channel, kind, recipient, locale, payload, send_at)
         select a.business_id, a.id, 'sms', 'reminder', c.phone_e164, a.locale,
                jsonb_build_object('startsAt', a.starts_at, 'dueAt', ${REMINDER_AT}, 'staff', s.display_name,
                                   'business', b.name, 'address', l.address, 'tz', l.timezone),
                ${REMINDER_AT}
           from appointments a
           join clients c on c.id = a.client_id
           join staff s on s.id = a.staff_id
           join businesses b on b.id = a.business_id
           join locations l on l.id = a.location_id
          where a.business_id = $1 and a.status in ('booked', 'pending') and a.reminder_min is not null
            and c.phone_e164 is not null and ${takesSql("c", "sms", "reminder")}
            and a.starts_at > $2
            and ($3::timestamptz is null or ${REMINDER_AT} < $3)
            and ($4::uuid is null or a.id = $4::uuid)
            and not exists (select 1 from notifications n
                             where n.appointment_id = a.id and n.kind = 'reminder'
                               and n.status <> 'cancelled' and ${PLANNED_AT} = ${REMINDER_AT})
         returning id`,
        [b.id, w.from, w.to, only],
      );
      added += rows.length;
    }
    const push = await planClientPush(q, b, now, only);
    added += push.added;
    cancelled += push.cancelled;
  }
  return { added, cancelled };
}

/** The e-mail reminder's time: the business's lead before the visit; `p` is the parameter with its minutes. */
const emailReminderAt = (p: number) => `(a.starts_at - make_interval(mins => $${p}::int))`;

/**
 * The reminder by e-mail, per business: planned, moved and dropped with
 * the visits exactly as the SMS is, but at the salon's own time for it,
 * reminder_email_min (12 hours) before the visit, whatever time the client
 * picked for the SMS (Renat, 23.12.2026). A visit with no reminder_min
 * («no reminder») gets none, nor does one whose time for it has passed
 * when it is planned: booked or moved that late, a letter has just told
 * the client. One planned in time and held up still goes. It goes to the
 * address the visit's confirmation went to, in that letter's language, and
 * only after that letter went: no address learns of a visit it was not told
 * about (as src/lib/booking.ts queueChangeLetter). When the salon raises
 * the lead and the new time has already passed, the letter queued for the
 * old one stays: without it the client would get none.
 */
export async function planEmailReminders(q: Querier, now = Date.now(), only: string | null = null): Promise<{ added: number; cancelled: number }> {
  let added = 0;
  let cancelled = 0;
  const w = planWindow(now, only);
  for (const b of await businessesWithNotify(q)) {
    // the type and its e-mail channel (email_reminder_on), and the salon's lead for the letter
    const lead = b.ns.base.reminder_email_min;
    const on = sends(b.ns, "reminder", "email");
    const gone = await q<{ id: string }>(
      `update notifications n set status = 'cancelled', locked_until = null
         from appointments a, clients c
        where n.appointment_id = a.id and c.id = a.client_id and a.business_id = $1
          and n.kind = 'reminder_email' and n.status = 'queued'
          and ($3::uuid is null or a.id = $3::uuid)
          and (not $2::boolean or a.status not in ('booked', 'pending') or a.reminder_min is null
               or (${PLANNED_AT} is distinct from ${emailReminderAt(4)}
                   and not ((n.payload->>'startsAt')::timestamptz is not distinct from a.starts_at and ${emailReminderAt(4)} < $5::timestamptz))
               or ${refusesSql("c", "email", "reminder")})
        returning n.id`,
      [b.id, on, only, lead, new Date(now)],
    );
    cancelled += gone.length;
    if (!on) continue;
    const rows = await q<{ id: string }>(
      `insert into notifications (business_id, appointment_id, client_id, channel, kind, recipient, locale, payload, send_at)
       select a.business_id, a.id, a.client_id, 'email', 'reminder_email', conf.recipient, conf.locale,
              jsonb_build_object('startsAt', a.starts_at, 'dueAt', ${emailReminderAt(5)}), ${emailReminderAt(5)}
         from appointments a
         join clients c on c.id = a.client_id
         cross join lateral (select n.recipient, n.locale, n.created_at from notifications n
                              where n.appointment_id = a.id and n.kind = 'confirmation' and n.channel = 'email' and n.status = 'sent'
                              order by n.created_at limit 1) conf
        where a.business_id = $1 and a.status in ('booked', 'pending') and a.reminder_min is not null
          and ${takesSql("c", "email", "reminder")}
          and a.starts_at > $2
          and ($3::timestamptz is null or ${emailReminderAt(5)} < $3)
          and ($4::uuid is null or a.id = $4::uuid)
          -- booked or moved after its time: the letter about that has just told; the test button
          -- (only, src/lib/remind-now.ts) sends it anyway, as it is asked to
          and ($4::uuid is not null or ${emailReminderAt(5)} >= $6::timestamptz)
          and not exists (select 1 from notifications n
                           where n.appointment_id = a.id and n.kind = 'reminder_email'
                             and n.status <> 'cancelled'
                             -- one letter per time of the visit, whatever the lead was when it went
                             and ((n.payload->>'startsAt')::timestamptz = a.starts_at or ${PLANNED_AT} = ${emailReminderAt(5)}))
       returning id`,
      [b.id, w.from, w.to, only, lead, new Date(now)],
    );
    added += rows.length;
  }
  return { added, cancelled };
}

/**
 * The birthday greeting (Altegio's type 3), from 10:00 on each salon's
 * clock: one row per client, channel and day (the unique index of 022 makes
 * a second run add nothing).
 *   e-mail  to the address on his card, as a hand-written message goes;
 *   push    if a live phone was turned on for one of his visits;
 *   SMS     planned fallbackMin later, and sent only if neither of the two
 *           above went by then; at once when neither could be planned.
 * Every channel and the kind «birthday» as the client accepts them, and as
 * «Уведомления» has them on; the hour is the one set there (10:00 unless).
 */
export async function planBirthdays(q: Querier, now = Date.now()): Promise<number> {
  let added = 0;
  for (const b of await businessesWithNotify(q)) {
    const on = { email: sends(b.ns, "birthday", "email"), push: sends(b.ns, "birthday", "push"), sms: sends(b.ns, "birthday", "sms") };
    if (!on.email && !on.push && !on.sms) continue;
    const local = localParts(now, b.timezone);
    if (local.time < atOf(b.ns, "birthday")) continue;
    const m = birthdayMatch(local.date);
    const rows = await q<{ id: string }>(
      `insert into notifications (business_id, client_id, channel, kind, recipient, locale, payload, send_at)
       select c.business_id, c.id, ch.channel, 'birthday', ch.recipient, c.locale,
              jsonb_build_object('date', $2::text, 'tz', $6::text, 'business', $7::text),
              case when ch.channel = 'sms' and (f.email or f.push) then $9::timestamptz else $8::timestamptz end
         from clients c
         cross join lateral (select $10::boolean and c.email is not null and ${takesSql("c", "email", "birthday")} as email,
                                    $11::boolean and ${takesSql("c", "push", "birthday")}
                                      and exists (select 1 from appointments a
                                                   where a.client_id = c.id and a.status <> 'cancelled' and ${phoneOnSql("a.id", "greetings")}) as push,
                                    $12::boolean and c.phone_e164 is not null and ${takesSql("c", "sms", "birthday")} as sms) f
         cross join lateral (values ('email', c.email, f.email), ('push', c.id::text, f.push), ('sms', c.phone_e164, f.sms)) ch(channel, recipient, fits)
        where c.business_id = $1 and c.merged_into is null and ch.fits
          and ((c.birth_month = $3 and c.birth_day = $4) or ($5::boolean and c.birth_month = 2 and c.birth_day = 29))
       on conflict (client_id, channel, (payload->>'date')) where kind = 'birthday' do nothing
       returning id`,
      [b.id, local.date, m.month, m.day, m.feb29, b.timezone, b.name, new Date(now), new Date(now + OUTBOX.fallbackMin * 60_000), on.email, on.push, on.sms],
    );
    added += rows.length;
  }
  return added;
}

/**
 * «Приглашение недошедших» (Altegio's type 72). Call it in the status
 * change's own transaction, with the new status: «no_show» queues the
 * invitation by every channel the client accepts, noShowDelayMin later;
 * any other status takes back one still queued. Idempotent per visit and
 * channel (the unique index of 022): marking it again adds nothing, and one
 * that went is never sent twice.
 *   e-mail  to the address this visit's confirmation went to, in its language;
 *   push    to the phones turned on for this visit;
 *   SMS     to his phone, in English.
 * Only a visit that has started, at most noShowWithinDays ago: a visit to
 * come marked by mistake, or an old one tidied up, invites nobody. The
 * channels and the delay are the ones «Уведомления» has in force.
 */
export async function planNoShow(q: Querier, business: Pick<Business, "id" | "settings">, appointmentId: string, status: string, now = Date.now()): Promise<number> {
  if (status !== "no_show") {
    await q("update notifications set status = 'cancelled', locked_until = null where appointment_id = $1 and kind = 'no_show' and status = 'queued'", [appointmentId]);
    return 0;
  }
  // the settings as stored now: `business` may have been read before a change on the page
  const [b] = await q<{ settings: unknown }>("select settings from businesses where id = $1", [business.id]);
  const ns = readNotify(b?.settings);
  const on = { email: sends(ns, "no_show", "email"), push: sends(ns, "no_show", "push"), sms: sends(ns, "no_show", "sms") };
  if (!on.email && !on.push && !on.sms) return 0;
  const rows = await q<{ id: string }>(
    `insert into notifications (business_id, appointment_id, client_id, channel, kind, recipient, locale, payload, send_at)
     select a.business_id, a.id, c.id, ch.channel, 'no_show', ch.recipient, ch.locale, '{}'::jsonb, $3::timestamptz
       from appointments a
       join clients c on c.id = a.client_id
       left join lateral (select n.recipient, n.locale from notifications n
                           where n.appointment_id = a.id and n.kind = 'confirmation' and n.channel = 'email' and n.status = 'sent'
                           order by n.created_at limit 1) conf on true
       cross join lateral (values
         ('email', conf.recipient, coalesce(conf.locale, a.locale), $6::boolean and conf.recipient is not null and ${takesSql("c", "email", "no_show")}),
         ('push', a.id::text, ${CLIENT_LOCALE}, $7::boolean and ${takesSql("c", "push", "no_show")} and ${phoneOnSql("a.id", "greetings")}),
         ('sms', c.phone_e164, a.locale, $8::boolean and c.phone_e164 is not null and ${takesSql("c", "sms", "no_show")})
       ) ch(channel, recipient, locale, fits)
      where a.id = $1 and a.business_id = $2 and a.status = 'no_show' and ch.fits
        and a.starts_at <= $4 and a.starts_at > $5
     on conflict (appointment_id, channel) where kind = 'no_show' and status <> 'cancelled' do nothing
     returning id`,
    [appointmentId, business.id, new Date(now + noShowDelay(ns) * 60_000), new Date(now), new Date(now - OUTBOX.noShowWithinDays * 86_400_000), on.email, on.push, on.sms],
  );
  return rows.length;
}

/**
 * «Запрос отзыва после визита» (Altegio's types 6 / 20), from every run: a
 * row per visit and channel once the visit is marked «Пришёл» (arrived or
 * done) and ended reviewDelay ago, not more than reviewLateMaxMin later
 * than that (switching it on, or marking yesterday's visits, asks nobody
 * about an old visit). Nobody who has a review on his card already.
 *   e-mail  to the address this visit's confirmation went to, else his card's;
 *   push    to the phones turned on for this visit;
 *   SMS     reviewSmsAfterMin later, sent only if neither of the two went.
 * Every channel as the client accepts the kind, and as «Уведомления» has
 * it on (off until switched on).
 */
export async function planReviewRequests(q: Querier, now = Date.now()): Promise<number> {
  let added = 0;
  for (const b of await businessesWithNotify(q)) {
    const on = { email: sends(b.ns, "review_request", "email"), push: sends(b.ns, "review_request", "push"), sms: sends(b.ns, "review_request", "sms") };
    if (!on.email && !on.push && !on.sms) continue;
    const delay = reviewDelay(b.ns);
    const rows = await q<{ id: string }>(
      `insert into notifications (business_id, appointment_id, client_id, channel, kind, recipient, locale, payload, send_at)
       select a.business_id, a.id, c.id, ch.channel, 'review_request', ch.recipient, ch.locale, '{}'::jsonb,
              case when ch.channel = 'sms' and (f.email or f.push) then $4::timestamptz else $3::timestamptz end
         from appointments a
         join clients c on c.id = a.client_id
         left join lateral (select n.recipient, n.locale from notifications n
                             where n.appointment_id = a.id and n.kind = 'confirmation' and n.channel = 'email' and n.status = 'sent'
                             order by n.created_at limit 1) conf on true
         cross join lateral (select $6::boolean and coalesce(conf.recipient, c.email) is not null and ${takesSql("c", "email", "review_request")} as email,
                                    $7::boolean and ${takesSql("c", "push", "review_request")}
                                      and ${phoneOnSql("a.id", "greetings")} as push,
                                    $8::boolean and c.phone_e164 is not null and ${takesSql("c", "sms", "review_request")} as sms) f
         cross join lateral (values
           ('email', coalesce(conf.recipient, c.email), coalesce(conf.locale, a.locale), f.email),
           ('push', a.id::text, ${CLIENT_LOCALE}, f.push),
           ('sms', c.phone_e164, a.locale, f.sms)
         ) ch(channel, recipient, locale, fits)
        where a.business_id = $1 and a.status in ('arrived', 'done') and ch.fits and c.merged_into is null
          and a.ends_at + make_interval(mins => $2::int) <= $3::timestamptz
          and a.ends_at + make_interval(mins => $2::int) > $5::timestamptz
          and not exists (select 1 from reviews r where r.client_id = c.id)
       on conflict (appointment_id, channel) where kind = 'review_request' and status <> 'cancelled' do nothing
       returning id`,
      [b.id, delay, new Date(now), new Date(now + OUTBOX.reviewSmsAfterMin * 60_000), new Date(now - OUTBOX.reviewLateMaxMin * 60_000), on.email, on.push, on.sms],
    );
    added += rows.length;
  }
  return added;
}

/** Claim due rows of the given channels for this run, or for one visit only, or these rows only. */
export async function claimDue(
  q: Querier,
  channels: Channel[],
  now = Date.now(),
  limit = OUTBOX.batch,
  appointmentId: string | null = null,
  ids: string[] | null = null,
): Promise<OutboxRow[]> {
  if (!channels.length) return [];
  const rows = await q<OutboxRow>(
    `update notifications set status = 'sending', locked_until = $2, attempts = attempts + 1
      where id in (select id from notifications
                    where channel = any($3::text[]) and send_at <= $1
                      and (status = 'queued' or (status = 'sending' and locked_until < $1))
                      and ($5::uuid is null or appointment_id = $5::uuid)
                      and ($6::uuid[] is null or id = any($6::uuid[]))
                    order by send_at
                    limit $4
                    for update skip locked)
      returning id, business_id, appointment_id, client_id, channel, kind, recipient, locale, payload, send_at, attempts, via, sms_fallback`,
    [new Date(now), new Date(now + OUTBOX.lockMin * 60_000), channels, limit, appointmentId, ids],
  );
  // an UPDATE returns its rows in no promised order; they go out oldest first,
  // so a visit's notification (due a minute earlier) is sent before its SMS decides
  return rows.sort((a, b) => new Date(a.send_at).getTime() - new Date(b.send_at).getTime());
}

function enabledChannels(env: Env): Channel[] {
  const channels: Channel[] = [];
  if (smsTransport(env) !== "disabled") channels.push("sms");
  if (emailTransport(env) !== "disabled") channels.push("email");
  if (pushConfigured(env)) channels.push("push");
  return channels;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The reminder as a notification: the salon's name is the title, so the line starts with the visit. */
export function clientReminderText(row: Pick<OutboxRow, "locale" | "payload" | "appointment_id">, url: string): PushText | null {
  const p = row.payload as { startsAt?: string; staff?: string; business?: string; address?: string; tz?: string };
  if (!p.startsAt) return null;
  const when = localParts(Date.parse(p.startsAt), p.tz || "Europe/Tallinn");
  const [, m, d] = when.date.split("-").map(Number);
  const day = `${pad(d)}.${pad(m)}`;
  const staff = p.staff ? p.staff : "";
  const head =
    row.locale === "et"
      ? `Meeldetuletus: Teie aeg ${day} kell ${when.time}${staff ? `, ${staff}` : ""}.`
      : row.locale === "en"
        ? `Reminder: your visit on ${day} at ${when.time}${staff ? ` with ${staff}` : ""}.`
        : `Напоминаем о записи ${day} в ${when.time}${staff ? `, барбер ${staff}` : ""}.`;
  return { title: p.business || "REMPIRE", body: `${head}${p.address ? ` ${p.address}.` : ""}`, url, tag: `visit-${row.appointment_id ?? "x"}` };
}

/** What an SMS of ours may name (src/lib/admin/notification-text.ts), from its payload and the extras looked up for a salon's own text. */
function smsValues(p: { startsAt?: string; staff?: string; business?: string; address?: string; tz?: string; client?: string; service?: string }, link: string): SmsValues {
  const v: SmsValues = { salon: p.business || "REMPIRE", master: p.staff || "", address: p.address || "", client: p.client || "", service: p.service || "", link };
  if (p.startsAt && !Number.isNaN(Date.parse(p.startsAt))) {
    const when = localParts(Date.parse(p.startsAt), p.tz || "Europe/Tallinn");
    const [, m, d] = when.date.split("-").map(Number);
    v.date = `${pad(d)}.${pad(m)}`;
    v.time = when.time;
  }
  return v;
}

const OUR_SMS = new Set<string>(["reminder", "birthday", "no_show", "review_request"]);

/**
 * The text of an SMS, built at send time from its payload. The ones we
 * write ourselves are in English for everyone and one part (decision 30,
 * docs/kickoff.md: «as today»); each drops what it can spare, the address
 * first, until it fits. `link` is the reminder's change link (Dim,
 * 17.11.2026: a short one), or the booking page for the other two. A
 * message written by hand is its own words, in whatever parts they take.
 *
 * `template`: the salon's own text from «Уведомления», sent as written with
 * its variables filled in. Left out, a row that went with one keeps it in
 * its payload (`template`), so the report «Сообщения» shows those words.
 */
export function messageText(row: Pick<OutboxRow, "kind" | "locale" | "payload">, link = "", template?: string | null): string | null {
  const p = row.payload as { startsAt?: string; staff?: string; business?: string; address?: string; tz?: string; text?: string; template?: unknown };
  if (OUR_SMS.has(row.kind)) {
    const own = template !== undefined ? template : typeof p.template === "string" && p.template ? p.template : null;
    const words = smsWords(row.kind as SmsType, smsValues(p, link), own);
    if (words) return words;
  }
  if (typeof p.text === "string" && p.text) return p.text;
  return null;
}

export type Senders = {
  sms: typeof sendSms;
  email: typeof sendEmail;
  /** optional: left out, the real one is used */
  push?: (q: Querier, userId: string, msg: PushText, env: Env) => Promise<PushSendResult>;
  /** the same for the phones turned on for one visit (kind «client_reminder») */
  pushClient?: (q: Querier, appointmentId: string, msg: PushText, group: PushGroup, env: Env) => Promise<PushSendResult>;
  /** the reminder's WhatsApp (src/lib/whatsapp.ts); left out, the real one */
  whatsapp?: typeof sendWhatsApp;
};

export type OutboxResult = { planned: number; cancelled: number; sent: number; retry: number; failed: number; skipped: number; waiting: number };

/**
 * A push to a client's phones names the visit they were turned on for; by
 * default the row's own. An SMS in the salon's own words keeps them in its
 * payload once it went (`keep`), for the report «Сообщения». `whatsapp`:
 * the reminder may go by WhatsApp first where that reaches the number
 * (src/lib/whatsapp.ts); its SMS is the fallback.
 */
type Composed =
  | { skip: string }
  | { subject: string; body: string | LetterBody; keep?: Record<string, unknown>; whatsapp?: WhatsAppMessage }
  | { push: PushText; visitId?: string; keep?: Record<string, unknown> };

/** «Уведомления» per business and its name (the letters' sender), read once per run. */
type Ctx = { ns: (businessId: string) => Promise<NotifySettings>; name: (businessId: string) => Promise<string> };

function notifyCache(q: Querier): Ctx {
  const seen = new Map<string, Promise<{ ns: NotifySettings; name: string }>>();
  const of = (id: string) => {
    let p = seen.get(id);
    if (!p) {
      p = q<{ name: string | null; settings: unknown }>("select name, settings from businesses where id = $1", [id]).then(([b]) => ({ ns: readNotify(b?.settings), name: b?.name ?? "" }));
      seen.set(id, p);
    }
    return p;
  };
  return { ns: (id) => of(id).then((b) => b.ns), name: (id) => of(id).then((b) => b.name) };
}

// a client «name» with three digits in a row is a phone typed as the name (src/lib/push-kinds.ts)
const nameOnly = (s: unknown) => {
  const n = String(s ?? "").trim().replace(/\s+/g, " ");
  return /\d{3}/.test(n) ? "" : n.slice(0, 40);
};

/**
 * The name a confirmation or a reminder may greet by («Здравствуйте,
 * {имя}!»; Dim, decision page round 19), or '' for no greeting.
 *
 * The name on a client's card belongs to the phone, and anyone can book
 * online with any phone and an e-mail of their own: the letter goes to
 * that e-mail while the card keeps the name it had (and, when it had no
 * address yet, takes the stranger's). Greeting by the card's name would
 * tell him whose number it is. So the name goes into a letter only when
 * the letter goes to the address on the card AND that address is known to
 * be the client's own:
 *   - this booking made the card (the name is what the booker typed a
 *     moment ago: card and visit were written in one transaction), or
 *   - a confirmation to this address went out for a visit of his that
 *     took place, the proof src/lib/admin/visits.ts asks for before it
 *     writes to an address.
 * Never an anonymised client, never a phone typed as the name (nameOnly).
 */
async function greetingName(q: Querier, appointmentId: string, recipient: string): Promise<string> {
  const [c] = await q<{ name: string | null }>(
    `select c.name
       from appointments a join clients c on c.id = a.client_id
      where a.id = $1 and c.anonymised_at is null and lower(c.email) = lower($2)
        and (c.created_at = a.created_at
             or exists (select 1 from notifications n join appointments p on p.id = n.appointment_id
                         where p.client_id = c.id and p.status in ('arrived', 'done')
                           and n.kind = 'confirmation' and n.channel = 'email' and n.status = 'sent'
                           and lower(n.recipient) = lower($2)))`,
    [appointmentId, recipient.trim()],
  );
  const name = nameOnly(c?.name);
  return name && !isAnonName(name) ? name : "";
}

/**
 * What a salon's own SMS text names beyond the payload: the client's name
 * and the visit's services (in English, as the SMS is). Looked up only
 * when the text names them.
 */
async function smsExtras(q: Querier, template: string, o: { appointmentId?: string | null; clientId?: string | null }): Promise<{ client?: string; service?: string }> {
  const t = tokensIn(template);
  const out: { client?: string; service?: string } = {};
  if (!t.includes("client") && !t.includes("service")) return out;
  if (o.appointmentId) {
    const [r] = await q<{ client: string | null; service: string | null }>(
      `select c.name as client,
              (select string_agg(coalesce(nullif(x.name->>'en', ''), nullif(x.name->>'ru', ''), x.name->>'et'), ' + ' order by x.position)
                 from appointment_services x where x.appointment_id = a.id) as service
         from appointments a join clients c on c.id = a.client_id where a.id = $1`,
      [o.appointmentId],
    );
    if (t.includes("client")) out.client = nameOnly(r?.client);
    if (t.includes("service")) out.service = r?.service ?? "";
  } else if (o.clientId && t.includes("client")) {
    const [r] = await q<{ name: string | null }>("select name from clients where id = $1", [o.clientId]);
    out.client = nameOnly(r?.name);
  }
  return out;
}

/** An SMS of ours in the salon's own words, or the standard ones; `keep` is what the report needs to show them. */
async function ourSms(q: Querier, ns: NotifySettings, row: OutboxRow, payload: Record<string, unknown>, link: string): Promise<Composed> {
  const type = row.kind as SmsType;
  const template = smsTemplate(ns, type);
  if (!template) {
    const text = messageText({ ...row, payload }, link, null);
    return text ? { subject: "REMPIRE", body: text } : { skip: "no text" };
  }
  const extras = await smsExtras(q, template, { appointmentId: row.appointment_id, clientId: row.client_id });
  const text = messageText({ ...row, payload: { ...payload, ...extras } }, link, template);
  return text ? { subject: "REMPIRE", body: text, keep: { template, ...extras } } : { skip: "no text" };
}

const LIVE = new Set(["booked", "pending"]);

/** Push kinds that go to the phones of a client's visit, not to a staff login. */
const TO_CLIENT_PHONE = new Set(Object.keys(PUSH_GROUP));

/**
 * The birthday greeting and the no-show invitation, built now from the
 * client and the visit as they are; or why one is not sent: the business or
 * the client switched it off since, the day is over, the visit is no longer
 * «Не пришёл», or (the birthday SMS) the letter or the notification went.
 * (Switched off on «Уведомления» is asked before, in compose.)
 */
async function composeClientMessage(q: Querier, row: OutboxRow, now: number, env: Env, ns: NotifySettings): Promise<Composed> {
  const kind = row.kind as "birthday" | "no_show" | "review_request";
  if (row.channel === "push" && now - new Date(row.send_at).getTime() > OUTBOX.pushStaleMin * 60_000) return { skip: "stale" };
  const business = await getBusinessById(q, row.business_id);
  if (!business) return { skip: "business gone" };
  if (!row.client_id || !(await clientTakes(q, row.client_id, row.channel, kind))) return { skip: "the client takes none" };
  const origin = siteUrl(env).origin;
  const book = `${clientHome(origin, business)}/${row.locale}`;
  if (kind === "birthday") {
    const p = row.payload as { date?: string; tz?: string; business?: string };
    if (!p.date || localParts(now, p.tz || business.timezone).date !== p.date) return { skip: "not the day any more" };
    if (row.channel === "email") {
      const loc = await salonPlace(q, business.id);
      const letter = birthdayLetter({ locale: row.locale, origin, business, address: loc?.address, website: loc?.website, extra: emailText(ns, "birthday") });
      return { subject: letter.subject, body: letter };
    }
    if (row.channel === "push") {
      // the phones of his latest visit that one was turned on for
      const [v] = await q<{ id: string }>(
        `select a.id from appointments a
          where a.client_id = $1 and a.status <> 'cancelled'
            and ${phoneOnSql("a.id", "greetings")}
          order by a.starts_at desc limit 1`,
        [row.client_id],
      );
      if (!v) return { skip: "no phone" };
      const text = clientPushText("birthday", { ...p, business: business.name }, row.locale);
      return text ? { push: text, visitId: v.id } : { skip: "no text" };
    }
    const [went] = await q<{ channel: string }>(
      "select channel from notifications where client_id = $1 and kind = 'birthday' and payload->>'date' = $2 and channel <> 'sms' and status = 'sent' limit 1",
      [row.client_id, p.date],
    );
    if (went) return { skip: `sent by ${went.channel}` };
    return ourSms(q, ns, row, { business: business.name }, book);
  }
  const v = row.appointment_id ? await visitById(q, row.appointment_id) : null;
  if (!v) return { skip: "visit gone" };
  if (kind === "review_request") {
    if (v.status !== "arrived" && v.status !== "done") return { skip: `visit ${v.status}` };
    const [wrote] = await q<{ id: string }>("select id from reviews where client_id = $1 limit 1", [row.client_id]);
    if (wrote) return { skip: "the client wrote a review" };
    if (row.channel === "email") {
      const letter = reviewLetter(v, { business, origin, locale: row.locale, extra: emailText(ns, "review_request") });
      return { subject: letter.subject, body: letter };
    }
    const seen = { business: business.name, startsAt: v.startsAt, tz: business.timezone, visitId: v.id };
    if (row.channel === "push") {
      const text = clientPushText("review_request", seen, row.locale);
      return text ? { push: text } : { skip: "no text" };
    }
    const [went] = await q<{ channel: string }>(
      "select channel from notifications where appointment_id = $1 and kind = 'review_request' and channel <> 'sms' and status = 'sent' limit 1",
      [v.id],
    );
    if (went) return { skip: `sent by ${went.channel}` };
    // the SMS is in English: the salon's page in English
    return ourSms(q, ns, row, { ...seen, staff: v.staffName, client: nameOnly(v.clientName) }, reviewFormUrl(clientHome(origin, business), "en"));
  }
  if (v.status !== "no_show") return { skip: `visit ${v.status}` };
  if (row.channel === "email") {
    const letter = noShowLetter(v, { business, origin, locale: row.locale, extra: emailText(ns, "no_show") });
    return { subject: letter.subject, body: letter };
  }
  const seen = { business: business.name, startsAt: v.startsAt, tz: business.timezone, visitId: v.id };
  if (row.channel === "push") {
    const text = clientPushText("no_show", seen, row.locale);
    return text ? { push: text } : { skip: "no text" };
  }
  return ourSms(q, ns, row, { ...seen, staff: v.staffName, client: nameOnly(v.clientName) }, book);
}

/** The salon's first open place: the address and the site a letter about no visit shows. */
async function salonPlace(q: Querier, businessId: string): Promise<{ address: string; website: string } | undefined> {
  const [loc] = await q<{ address: string; website: string }>("select address, website from locations where business_id = $1 and active order by sort, name limit 1", [businessId]);
  return loc;
}

/**
 * A message written by hand on a client's card or to many clients, as a
 * letter: the salon's words in the frame of the other letters
 * (letters.ts messageLetter), the text part the words alone. Its subject is
 * the sender's own when he gave one; the card and the mass message put the
 * salon's name there, which is no subject of his: «Сообщение от REMPIRE».
 */
async function composeWritten(q: Querier, row: OutboxRow, env: Env, ctx: Ctx): Promise<Composed> {
  const words = messageText(row);
  if (!words) return { skip: "no text" };
  const name = await ctx.name(row.business_id);
  const p = row.payload as { subject?: unknown };
  const given = typeof p.subject === "string" ? p.subject.trim() : "";
  const loc = await salonPlace(q, row.business_id);
  // another business's own page for «Записаться» (src/lib/letters.ts, clientHome)
  const biz = await getBusinessById(q, row.business_id);
  const letter = messageLetter({
    locale: row.locale,
    origin: siteUrl(env).origin,
    text: words,
    subject: given && given !== name.trim() ? given : null,
    business: { name, slug: biz?.slug, kind: biz?.kind },
    address: loc?.address,
    website: loc?.website,
  });
  return { subject: letter.subject, body: letter };
}

/** What a claimed row sends, built now; or why it is not sent at all. */
async function compose(q: Querier, row: OutboxRow, now: number, env: Env, ctx: Ctx): Promise<Composed> {
  // «Уведомления»: a type or a channel switched off since this row was queued
  const ns = await ctx.ns(row.business_id);
  if (!sendsKind(ns, row.kind, row.channel)) return { skip: "switched off" };
  if (row.kind === "birthday" || row.kind === "no_show" || row.kind === "review_request") return composeClientMessage(q, row, now, env, ns);
  if (row.channel === "push") return composePush(q, row, now);
  if ((row.kind === "manual" || row.kind === "mass") && row.channel === "email") return composeWritten(q, row, env, ctx);
  const p = row.payload as { startsAt?: string; subject?: string };
  if (row.kind === "reminder_email" && row.channel === "email") {
    // planned by planEmailReminders; built from the visit as it is now, with a change link of its own
    const v = row.appointment_id ? await visitById(q, row.appointment_id) : null;
    if (!v) return { skip: "visit gone" };
    if (!LIVE.has(v.status)) return { skip: `visit ${v.status}` };
    if (Date.parse(v.startsAt) <= now) return { skip: "visit already started" };
    const business = await getBusinessById(q, row.business_id);
    if (!business) return { skip: "business gone" };
    const token = await mintVisitLink(q, v.id, "email");
    const letter = visitLetter("reminder", v, {
      business,
      origin: siteUrl(env).origin,
      token,
      locale: row.locale,
      now,
      extra: emailText(ns, "reminder"),
      greetName: await greetingName(q, v.id, row.recipient),
    });
    return { subject: letter.subject, body: letter };
  }
  if (row.kind === "confirmation" && row.channel === "email") {
    const v = row.appointment_id ? await visitById(q, row.appointment_id) : null;
    if (!v) return { skip: "visit gone" };
    if (!LIVE.has(v.status)) return { skip: `visit ${v.status}` };
    if (Date.parse(v.startsAt) <= now) return { skip: "visit already started" };
    const business = await getBusinessById(q, row.business_id);
    if (!business) return { skip: "business gone" };
    // a link of this letter's own: only its hash is kept (006_visit_links.sql)
    const token = await mintVisitLink(q, v.id, "email");
    const letter = confirmationLetter(v, {
      business,
      origin: siteUrl(env).origin,
      token,
      locale: row.locale,
      now,
      extra: emailText(ns, "confirmation"),
      greetName: await greetingName(q, v.id, row.recipient),
    });
    return { subject: letter.subject, body: letter };
  }
  if ((row.kind === "moved" || row.kind === "cancelled") && row.channel === "email") {
    // queued by src/lib/booking.ts queueChangeLetter; built from the visit as it is now
    const v = row.appointment_id ? await visitById(q, row.appointment_id) : null;
    if (!v) return { skip: "visit gone" };
    if (Date.parse(v.startsAt) <= now) return { skip: "visit already started" };
    const from = row.payload as { fromStart?: string; fromStaffId?: string; fromStaff?: string };
    if (row.kind === "moved") {
      if (!LIVE.has(v.status)) return { skip: `visit ${v.status}` };
      // moved and moved back before the letter went
      if (from.fromStart && Date.parse(from.fromStart) === Date.parse(v.startsAt) && from.fromStaffId === v.staffId) return { skip: "back where it was" };
    } else if (v.status !== "cancelled") return { skip: `visit ${v.status}` };
    const business = await getBusinessById(q, row.business_id);
    if (!business) return { skip: "business gone" };
    const token = await mintVisitLink(q, v.id, "email");
    const letter = visitLetter(row.kind, v, {
      business,
      origin: siteUrl(env).origin,
      token,
      locale: row.locale,
      now,
      from: from.fromStart ? { startsAt: from.fromStart, staffName: from.fromStaff } : undefined,
      extra: emailText(ns, row.kind),
    });
    return { subject: letter.subject, body: letter };
  }
  if (row.kind === "invoice" && row.channel === "email") {
    // Phase C: the issued invoice with its PDF (src/lib/billing/send.ts); loaded only when one is due
    const { invoiceMessage } = await import("./billing/send");
    return invoiceMessage(q, row, env);
  }
  let link = "";
  if (row.kind === "reminder") {
    if (Date.parse(String(p.startsAt)) <= now) return { skip: "visit already started" };
    // «push» mode: this visit's notification went out, so the SMS is not needed
    if (row.appointment_id) {
      const [told] = await q<{ id: string }>(
        `select n.id from notifications n join businesses b on b.id = n.business_id
          where n.appointment_id = $1 and n.kind = 'client_reminder' and n.status = 'sent'
            and ${PLANNED_AT} = ($2::text)::timestamptz and ${REMINDER_MODE} = 'push' limit 1`,
        [row.appointment_id, String((row.payload as { dueAt?: unknown }).dueAt ?? "")],
      );
      if (told) return { skip: "sent as a notification" };
    }
    // a short link of this SMS's own: /v/<16 characters> (src/app/v/[token])
    if (row.appointment_id) link = `${siteUrl(env).origin}/v/${await mintVisitLink(q, row.appointment_id, "sms", 12)}`;
    const sms = await ourSms(q, ns, row, row.payload, link);
    if (!("body" in sms)) return sms;
    // tried by WhatsApp already: this is its SMS (the fallback), never a second WhatsApp
    if (row.via) return sms;
    // WhatsApp first where it reaches the number: Meta's reminder template with the SMS's own date, time and master
    const v = smsValues(row.payload as Parameters<typeof smsValues>[0], link);
    return { ...sms, whatsapp: { kind: "reminder", locale: row.locale, params: [v.date ?? "", v.time ?? "", v.master ?? ""] } };
  }
  const text = messageText(row, link);
  if (!text) return { skip: "no text" };
  return { subject: String(p.subject || "REMPIRE"), body: text };
}

const emptyResult = (): OutboxResult => ({ planned: 0, cancelled: 0, sent: 0, retry: 0, failed: 0, skipped: 0, waiting: 0 });

/** One cron run: plan reminders, then send what is due on the channels that are set up. */
export async function runOutbox(q: Querier, now = Date.now(), env: Env = process.env, senders: Senders = { sms: sendSms, email: sendEmail }): Promise<OutboxResult> {
  const plan = await planReminders(q, now);
  const mail = await planEmailReminders(q, now);
  const res: OutboxResult = { ...emptyResult(), planned: plan.added + mail.added + (await planBirthdays(q, now)) + (await planReviewRequests(q, now)), cancelled: plan.cancelled + mail.cancelled };
  if (pushConfigured(env)) res.planned += await planEveningPush(q, now);
  // the bell's own: tomorrow's plan, push or no push, and nothing older than the bell lists (046_bell.sql)
  await planEveningBell(q, now).catch((e) => console.error("[bell] the evening plan failed:", e instanceof Error ? e.message : e));
  await pruneBell(q, now).catch((e) => console.error("[bell] pruning failed:", e instanceof Error ? e.message : e));
  // a holiday a month ahead, once a morning: the bell always, the push where it can go (round 20, src/lib/holidays.ts)
  res.planned += await planHolidayNotices(q, now, pushConfigured(env)).catch((e) => {
    console.error("[holidays] the reminder failed:", e instanceof Error ? e.message : e);
    return 0;
  });
  // WhatsApp reminders not delivered in time (or failed): their SMS joins this run's queue
  await queueWhatsAppFallbacks(q, now);
  await deliver(q, await claimDue(q, enabledChannels(env), now), now, env, senders, res);
  const [w] = await q<{ n: number }>(`select count(*)::int as n from notifications where status = 'queued' and send_at <= $1`, [new Date(now)]);
  res.waiting = w.n;
  return res;
}

/**
 * Send what is due for one visit now: the confirmation, right after the
 * booking's response. Whatever this misses, the next cron run sends.
 */
export async function sendForVisit(q: Querier, appointmentId: string, now = Date.now(), env: Env = process.env, senders: Senders = { sms: sendSms, email: sendEmail }): Promise<OutboxResult> {
  const res = emptyResult();
  await deliver(q, await claimDue(q, enabledChannels(env), now, OUTBOX.batch, appointmentId), now, env, senders, res);
  return res;
}

async function deliver(q: Querier, rows: OutboxRow[], now: number, env: Env, senders: Senders, res: OutboxResult) {
  const ctx = notifyCache(q);
  for (const row of rows) {
    try {
      const msg = await compose(q, row, now, env, ctx);
      if ("skip" in msg) {
        await q(`update notifications set status = 'skipped', locked_until = null, last_error = $2 where id = $1`, [row.id, msg.skip]);
        res.skipped++;
        continue;
      }
      if (row.channel === "sms" && "body" in msg) {
        // WhatsApp first where it reaches this number; sent, the SMS waits for its delivery (see the top of this file)
        if (msg.whatsapp && whatsappRoute(msg.whatsapp.kind, row.recipient, env)) {
          if (await whatsappFirst(q, row, msg.whatsapp, msg.keep, now, env, senders)) {
            res.sent++;
            continue;
          }
        }
        const r = await senders.sms(row.recipient, typeof msg.body === "string" ? msg.body : msg.body.text, env, { externalId: row.id });
        await q(
          `update notifications set status = 'sent', sent_at = $2, provider = $3, provider_ref = $4, segments = $5, locked_until = null, last_error = null,
                  payload = payload || $6::jsonb where id = $1`,
          [row.id, new Date(now), r.provider, r.ref, r.segments, JSON.stringify({ ...msg.keep })],
        );
      } else if (row.channel === "push" && "push" in msg) {
        // a login's phones, or the phones that may hear of this visit and have its kind's switch on
        const r = TO_CLIENT_PHONE.has(row.kind)
          ? await (senders.pushClient ?? sendPushToClient)(q, msg.visitId ?? row.appointment_id ?? "", msg.push, PUSH_GROUP[row.kind], env)
          : await (senders.push ?? sendPushToUser)(q, row.recipient, await placeTagged(q, row.recipient, row.business_id, msg.push), env);
        if (!r.devices) {
          await q(`update notifications set status = 'skipped', locked_until = null, last_error = 'no phone' where id = $1`, [row.id]);
          res.skipped++;
          continue;
        }
        await q(
          `update notifications set status = 'sent', sent_at = $2, provider = 'webpush', provider_ref = $3, locked_until = null, last_error = null,
                  payload = payload || $4::jsonb where id = $1`,
          [row.id, new Date(now), `${r.sent}/${r.devices}`, JSON.stringify({ ...msg.keep })],
        );
      } else if (row.channel === "email" && "subject" in msg) {
        // staging: a letter reaches only staff and MAIL_TEST_TO; the rest goes to the test inbox, the letter
        // itself as in production, who it was for in a header only (src/lib/test-run.ts)
        const body = typeof msg.body === "string" ? { text: msg.body } : msg.body;
        const g = await mailGuard(q, row.recipient, env);
        const letter = { ...body, ...(g.originalTo ? { headers: { "X-Original-To": g.originalTo } } : {}) };
        // from the salon by its name: «REMPIRE <address>» (src/lib/email.ts fromHeader)
        const r = await senders.email(g.to, msg.subject, letter, env, { fromName: await ctx.name(row.business_id) });
        await q(`update notifications set status = 'sent', sent_at = $2, provider = $3, provider_ref = $4, locked_until = null, last_error = null where id = $1`, [
          row.id,
          new Date(now),
          r.provider,
          r.ref,
        ]);
        const invoiceId = row.kind === "invoice" ? row.payload.invoiceId : null;
        if (typeof invoiceId === "string" && /^[0-9a-f-]{36}$/i.test(invoiceId)) await q("update invoices set sent_at = coalesce(sent_at, $2) where id = $1", [invoiceId, new Date(now)]);
      } else {
        throw new Error(`no sender for ${row.channel}`);
      }
      res.sent++;
    } catch (e) {
      const error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      // a provider's «never» (src/lib/sms.ts SmsRejected): the same message would be refused again
      const permanent = typeof e === "object" && e !== null && (e as { permanent?: unknown }).permanent === true;
      if (permanent || row.attempts >= OUTBOX.maxAttempts) {
        await q(`update notifications set status = 'failed', locked_until = null, last_error = $2 where id = $1`, [row.id, error]);
        res.failed++;
      } else {
        // 2, 4, 8, 16 minutes
        const next = new Date(now + 2 ** row.attempts * 60_000);
        await q(`update notifications set status = 'queued', locked_until = null, send_at = $2, last_error = $3 where id = $1`, [row.id, next, error]);
        res.retry++;
      }
    }
  }
}

/* ---------- WhatsApp first (src/lib/whatsapp.ts) ---------- */

/**
 * The reminder by WhatsApp: true when it went (the row «sent», its wamid
 * kept, its SMS due at wa_wait_until unless delivered by then). False when
 * the send failed: the row says so (sms_fallback «failed») and the caller
 * sends the SMS at once. Never the number or a parameter in the log.
 */
async function whatsappFirst(q: Querier, row: OutboxRow, wa: WhatsAppMessage, keep: Record<string, unknown> | undefined, now: number, env: Env, senders: Senders): Promise<boolean> {
  try {
    const r = await (senders.whatsapp ?? sendWhatsApp)(row.recipient, wa, env);
    await q(
      `update notifications set status = 'sent', sent_at = $2, provider = $3, provider_ref = null, segments = null, locked_until = null, last_error = null,
              via = 'whatsapp', wa_id = $4, wa_status = 'accepted', wa_status_at = $2, wa_wait_until = $5, payload = payload || $6::jsonb
        where id = $1`,
      [row.id, new Date(now), r.provider, r.wamid, new Date(now + whatsappWaitSec(wa.kind, env) * 1000), JSON.stringify({ ...keep })],
    );
    return true;
  } catch (e) {
    const why = (e instanceof Error ? e.message : String(e)).slice(0, 160);
    await q(
      `update notifications set via = 'whatsapp', wa_status = 'failed', wa_status_at = $2, wa_error = $3, sms_fallback = 'failed', sms_fallback_at = $2
        where id = $1`,
      [row.id, new Date(now), why],
    );
    console.error(`[whatsapp] the reminder did not go (${why}); the SMS instead`);
    return false;
  }
}

/**
 * WhatsApp reminders whose SMS is due (failed, or not delivered by
 * wa_wait_until; whatsapp.ts fallbackDueSql): back in the queue as their
 * SMS, now. One update claims each, so the SMS is queued once. `ids`: only
 * these rows (the webhook's), else all.
 */
export async function queueWhatsAppFallbacks(q: Querier, now = Date.now(), ids: string[] | null = null): Promise<string[]> {
  const rows = await q<{ id: string }>(
    `update notifications set status = 'queued', send_at = $1, locked_until = null, last_error = null,
            sms_fallback = ${fallbackReasonSql("false")}, sms_fallback_at = $1
      where ${fallbackDueSql("false", "$1")} and channel = 'sms' and status = 'sent'
        and ($2::uuid[] is null or id = any($2::uuid[]))
      returning id`,
    [new Date(now), ids],
  );
  return rows.map((r) => r.id);
}

/** The webhook said «failed»: these reminders' SMS now, not at the next run (which sends whatever this misses). */
export async function whatsappFallbackNow(q: Querier, ids: string[], now = Date.now(), env: Env = process.env, senders: Senders = { sms: sendSms, email: sendEmail }): Promise<OutboxResult> {
  const res = emptyResult();
  if (!ids.length) return res;
  const queued = await queueWhatsAppFallbacks(q, now, ids);
  if (queued.length) await deliver(q, await claimDue(q, enabledChannels(env).filter((c) => c === "sms"), now, OUTBOX.batch, null, queued), now, env, senders, res);
  return res;
}

/* ---------- push (Phase B, B5) ---------- */

const VISIT_KINDS = new Set(["visit_new", "visit_moved", "own_online"]);

/** A push row's words, built now; or why it is not sent. */
async function composePush(q: Querier, row: OutboxRow, now: number): Promise<Composed> {
  if (now - new Date(row.send_at).getTime() > OUTBOX.pushStaleMin * 60_000) return { skip: "stale" };
  if (row.kind === "client_reminder") {
    // the visit as it is now; the notification opens the client's own change link
    if (!row.appointment_id) return { skip: "no visit" };
    const [a] = await q<{ status: string; starts_at: Date }>("select status, starts_at from appointments where id = $1", [row.appointment_id]);
    if (!a) return { skip: "visit gone" };
    if (!LIVE.has(a.status)) return { skip: `visit ${a.status}` };
    if (new Date(a.starts_at).getTime() <= now) return { skip: "visit already started" };
    const text = clientReminderText(row, `/v/${await mintVisitLink(q, row.appointment_id, "push", 12)}`);
    return text ? { push: text } : { skip: "no text" };
  }
  if (isClientVisitKind(row.kind)) return composeVisitPush(q, row, row.kind, now);
  if (row.kind === "manual" || row.kind === "mass") {
    // written by hand on the client's card, or to many clients at once: its own words, to the phones of the visit it names
    if (!row.appointment_id) return { skip: "no visit" };
    const p = row.payload as { text?: unknown; subject?: unknown };
    const body = typeof p.text === "string" ? p.text.trim() : "";
    if (!body) return { skip: "no text" };
    return { push: { title: String(p.subject || "REMPIRE"), body, url: `/v/${await mintVisitLink(q, row.appointment_id, "push", 12)}`, tag: `msg-${row.id}` } };
  }
  let payload = row.payload;
  if (VISIT_KINDS.has(row.kind) && row.appointment_id) {
    // a visit cancelled since: no «new visit» about it
    const [a] = await q<{ status: string }>("select status from appointments where id = $1", [row.appointment_id]);
    if (!a || a.status === "cancelled") return { skip: "visit cancelled" };
  }
  if (row.kind === "day_plan" || row.kind === "own_plan") {
    // the plan as it is when it goes, not when it was queued
    const p = row.payload as { date?: string; tz?: string; staffId?: string | null };
    if (!p.date || !p.tz) return { skip: "no date" };
    payload = await planNumbers(q, row.kind, row.business_id, { ...p, date: p.date, tz: p.tz });
  }
  const text = pushText(row.kind, payload, row.locale);
  return text ? { push: text } : { skip: "no text" };
}

/**
 * What the salon did to a client's visit (src/lib/client-push.ts,
 * queueClientPush), built from the visit as it is now; what it said (the
 * time and the barber) stays in the row, so the log shows it as it went
 * after the visit moves again. It opens the visit; a cancelled one opens
 * the booking page at the same barber and services, to pick another time.
 */
async function composeVisitPush(q: Querier, row: OutboxRow, kind: ClientVisitKind, now: number): Promise<Composed> {
  const v = row.appointment_id ? await visitById(q, row.appointment_id) : null;
  if (!v) return { skip: "visit gone" };
  if (Date.parse(v.startsAt) <= now) return { skip: "visit already started" };
  if (kind === "cancelled" ? v.status !== "cancelled" : !LIVE.has(v.status)) return { skip: `visit ${v.status}` };
  const from = row.payload as { fromStart?: string; fromStaffId?: string; fromStaff?: string };
  // moved and moved back before it went
  if (kind === "moved" && from.fromStart && Date.parse(from.fromStart) === Date.parse(v.startsAt) && from.fromStaffId === v.staffId) return { skip: "back where it was" };
  if (!(await visitClientTakes(q, v.id, "push", kind))) return { skip: "the client takes none" };
  const business = await getBusinessById(q, row.business_id);
  if (!business) return { skip: "business gone" };
  const url = kind === "cancelled" ? await againPath(q, business, row.locale, v) : `/v/${await mintVisitLink(q, v.id, "push", 12)}`;
  const told = { startsAt: v.startsAt, staff: v.staffName, tz: business.timezone, business: business.name };
  const text = clientVisitPushText(kind, { ...told, fromStart: from.fromStart, fromStaff: from.fromStaff, visitId: v.id }, row.locale, url);
  return text ? { push: text, keep: told } : { skip: "no text" };
}

type PlanSeed = { date: string; tz: string; staffId?: string | null };

/**
 * The evening plan's numbers for a day, as they are now: a login's own
 * column (day_plan), or the whole salon's, a count per barber (own_plan).
 */
async function planNumbers(q: Querier, kind: "day_plan" | "own_plan", businessId: string, p: PlanSeed): Promise<Record<string, unknown>> {
  const from = new Date(startOfDay(p.date, p.tz));
  const to = new Date(startOfDay(addDays(p.date, 1), p.tz));
  if (kind === "day_plan") {
    const [d] = await q<{ n: number; first: Date | null; total: number }>(
      `select count(*)::int as n, min(starts_at) as first, coalesce(sum(total_cents), 0)::int as total
         from appointments where staff_id = $1 and status in ('pending', 'booked') and starts_at >= $2 and starts_at < $3`,
      [p.staffId, from, to],
    );
    return { ...p, count: d.n, firstAt: d.first ? new Date(d.first).toISOString() : null, totalCents: d.total };
  }
  const per = await q<{ name: string; n: number }>(
    `select s.display_name as name, count(*)::int as n
       from appointments a join staff s on s.id = a.staff_id
      where a.business_id = $1 and a.status in ('pending', 'booked') and a.starts_at >= $2 and a.starts_at < $3
      group by s.display_name, s.sort order by s.sort, s.display_name`,
    [businessId, from, to],
  );
  return { ...p, count: per.reduce((n, s) => n + s.n, 0), perStaff: per };
}

/**
 * Who gets tomorrow's plan, as SQL: each login with a column its own day,
 * Renat and the front desk the salon's, if they want it. The push's rules
 * and the bell's are these same lines; only the push asks for a live phone.
 * $1 the business, $5 and $6 the two kinds' defaults, $7 the kinds due.
 */
const planAudience = (phone: boolean) =>
  `from member_logins u
         cross join lateral (values ('day_plan', u.staff_id is not null), ('own_plan', u.role <> 'staff')) k(kind, fits)
        where u.business_id = $1 and u.active and k.fits and k.kind = any($7::text[])
          and coalesce((u.notify ->> k.kind)::boolean, case when k.kind = 'day_plan' then $5::boolean else $6::boolean end)` +
  (phone ? `\n          and exists (select 1 from push_subscriptions p where p.user_id = u.id and p.retired_at is null)` : "");

/** The kinds of the evening plan due now in this salon, and the day they are for. */
function planDue(b: { timezone: string; ns: NotifySettings }, now: number): { kinds: ("day_plan" | "own_plan")[]; date: string } {
  const local = localParts(now, b.timezone);
  const kinds = (["day_plan", "own_plan"] as const).filter((k) => sends(b.ns, k, "push") && local.time >= atOf(b.ns, k));
  return { kinds, date: addDays(local.date, 1) };
}

/**
 * Tomorrow's plan, once a day from 20:00 on the salon's clock: each login
 * with a column its own day, Renat and the front desk the salon's (Renat,
 * who cuts too, may get both). Only logins with a live phone that want it;
 * the unique index (008_push.sql) keeps each to one. Each of the two goes
 * from its own hour on «Уведомления» (20:00 unless), and not at all while
 * the salon has it off there.
 */
export async function planEveningPush(q: Querier, now = Date.now()): Promise<number> {
  let added = 0;
  for (const b of await businessesWithNotify(q)) {
    const { kinds, date } = planDue(b, now);
    if (!kinds.length) continue;
    const rows = await q<{ id: string }>(
      `insert into notifications (business_id, channel, kind, recipient, user_id, locale, payload, send_at)
       select u.business_id, 'push', k.kind, u.id::text, u.id, u.locale,
              jsonb_build_object('date', $2::text, 'tz', $3::text, 'staffId', u.staff_id), $4
         ${planAudience(true)}
       on conflict (user_id, kind, (payload->>'date')) where kind in ('day_plan', 'own_plan') do nothing
       returning id`,
      [b.id, date, b.timezone, new Date(now), DEFAULT_ON.day_plan, DEFAULT_ON.own_plan, kinds],
    );
    added += rows.length;
  }
  return added;
}

/** holidayNotices for each business: the pushes queued. */
export async function planHolidayNotices(q: Querier, now = Date.now(), push = true): Promise<number> {
  let n = 0;
  for (const b of await businessesWithNotify(q)) n += await holidayNotices(q, b, now, { push });
  return n;
}

/**
 * The same plan into the bell (046_bell.sql) of every login the push would
 * reach, phone or not, once per login and day, and also where push is not
 * set up. Its numbers are those of the moment it is written, as the push's
 * are of the moment it goes. The rows written.
 */
export async function planEveningBell(q: Querier, now = Date.now()): Promise<number> {
  let added = 0;
  for (const b of await businessesWithNotify(q)) {
    const { kinds, date } = planDue(b, now);
    if (!kinds.length) continue;
    const due = await q<{ user_id: string; kind: "day_plan" | "own_plan"; staff_id: string | null; date: string; tz: string; at: Date }>(
      `select u.id as user_id, k.kind, u.staff_id, $2::text as date, $3::text as tz, $4::timestamptz as at
         ${planAudience(false)}
          and not exists (select 1 from bell x where x.user_id = u.id and x.kind = k.kind and x.payload->>'date' = $2::text)`,
      [b.id, date, b.timezone, new Date(now), DEFAULT_ON.day_plan, DEFAULT_ON.own_plan, kinds],
    );
    // the salon's plan is the same for each of its readers
    let salon: Record<string, unknown> | null = null;
    for (const r of due) {
      const payload =
        r.kind === "own_plan" ? (salon ??= await planNumbers(q, "own_plan", b.id, { date: r.date, tz: r.tz })) : await planNumbers(q, "day_plan", b.id, { date: r.date, tz: r.tz, staffId: r.staff_id });
      const rows = await q<{ id: string }>(
        `insert into bell (business_id, user_id, kind, payload, created_at) values ($1, $2, $3, $4::jsonb, $5)
         on conflict (user_id, kind, (payload->>'date')) where kind in ('day_plan', 'own_plan') do nothing
         returning id`,
        [b.id, r.user_id, r.kind, JSON.stringify(payload), r.at],
      );
      added += rows.length;
    }
  }
  return added;
}

/** Send the push rows that are due now. */
export async function sendDuePush(q: Querier, now = Date.now(), env: Env = process.env, senders: Senders = { sms: sendSms, email: sendEmail }): Promise<OutboxResult> {
  const res = emptyResult();
  if (!pushConfigured(env)) return res;
  await deliver(q, await claimDue(q, ["push"], now), now, env, senders, res);
  return res;
}

/**
 * After a change in the admin or the barber app: send its push right after
 * the response instead of at the next cron run. Outside a request (tests,
 * scripts) it does nothing; the cron sends it.
 */
/**
 * A visit's due messages right after the answer, not at the next cron run
 * (up to 5 minutes later): the «cancelled» letter when the client, the salon
 * or the barber cancels (Dim, 20.12.2026: he cancelled and the letter came
 * 4 minutes later). Only what is already due goes; a «moved» letter still
 * waits its CHANGE_LETTER_DELAY_MS. Outside a request the cron sends it.
 */
export function sendVisitSoon(appointmentId: string): void {
  try {
    after(async () => {
      try {
        await sendForVisit(query, appointmentId);
      } catch (err) {
        // the row stays queued for the cron; never log the address
        console.error("[outbox] send after the change failed:", err instanceof Error ? err.message : err);
      }
    });
  } catch {
    /* not in a request: the cron sends it */
  }
}

export function sendPushSoon(): void {
  if (!pushConfigured()) return;
  try {
    after(async () => {
      try {
        await sendDuePush(query);
      } catch (err) {
        console.error("[push] send after the change failed:", err instanceof Error ? err.message : err);
      }
    });
  } catch {
    /* not in a request: the cron sends it */
  }
}
