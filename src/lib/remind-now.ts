/**
 * «Отправить напоминание сейчас» (Dim, 19.12.2026: «for test purposes a
 * button which sends the reminder on request»): the visit window's
 * «Уведомления о визите» sends this visit's reminder at once, instead of at
 * its time, so a walkthrough need not wait hours for it.
 *
 * The test run only (src/lib/test-run.ts): on the live site the button is
 * not drawn and this refuses. It invents nothing: the planners of
 * src/lib/outbox.ts plan this one visit's reminders by their own rules (the
 * channels on in «Уведомления», what the client accepts, his phone, the
 * address his confirmation went to, a live phone for the notification),
 * with no time window; what is planned and not sent yet is made due now and
 * sent as the booking's confirmation is (sendForVisit). On staging the mail
 * guard and SMS_TEST_TO still decide who really receives it.
 *
 * A reminder is a reminder for the visit's time: each row keeps its planned
 * moment (payload.dueAt), so the cron's next run finds it there and plans
 * no second one. A moved visit has a new moment and gets its own, as always.
 */
import type { Querier } from "./db";
import { planEmailReminders, planReminders, sendForVisit, type Senders } from "./outbox";
import { sendEmail } from "./email";
import { deployed, sendSms } from "./sms";
import { testRun } from "./test-run";

type Env = Record<string, string | undefined>;

/** The outbox kinds that are the visit's reminder: the SMS (or WhatsApp), the letter, the notification. */
export const REMINDER_KINDS = ["reminder", "reminder_email", "client_reminder"] as const;

export type RemindNow =
  | {
      ok: true;
      /** the channels whose reminder went out (sms also when WhatsApp took it), sorted */
      went: string[];
      /**
       * the channels only written to the server log: on a deployed test run, an SMS to a number outside
       * SMS_TEST_TO, or a channel with no provider yet. Locally the log stands in for the phone, so: went.
       */
      logged: string[];
      /** the channels that did not go (refused, skipped, to be tried again by the cron) */
      failed: string[];
    }
  | {
      ok: false;
      /**
       * off: not the test run; gone: no such visit; past: cancelled, done or begun;
       * none: booked without a reminder; sent: its reminder already went;
       * nobody: nothing to send (the channels are off, or the client has neither phone nor letter)
       */
      code: "off" | "gone" | "past" | "none" | "sent" | "nobody";
    };

export async function remindNow(
  q: Querier,
  businessId: string,
  appointmentId: string,
  now = Date.now(),
  env: Env = process.env,
  senders: Senders = { sms: sendSms, email: sendEmail },
): Promise<RemindNow> {
  if (!testRun(env)) return { ok: false, code: "off" };
  const [a] = await q<{ status: string; starts_at: Date; reminder_min: number | null }>(
    `select status, starts_at, reminder_min from appointments where id = $1 and business_id = $2`,
    [appointmentId, businessId],
  );
  if (!a) return { ok: false, code: "gone" };
  if (!["booked", "pending"].includes(a.status) || new Date(a.starts_at).getTime() <= now) return { ok: false, code: "past" };
  if (a.reminder_min == null) return { ok: false, code: "none" };

  await planReminders(q, now, appointmentId);
  await planEmailReminders(q, now, appointmentId);
  const due = await q<{ id: string }>(
    `update notifications set send_at = $3
      where appointment_id = $1 and kind = any($2::text[]) and status = 'queued'
      returning id`,
    [appointmentId, REMINDER_KINDS, new Date(now)],
  );
  if (!due.length) {
    const [went] = await q<{ n: number }>(
      `select count(*)::int as n from notifications where appointment_id = $1 and kind = any($2::text[]) and status in ('sent', 'sending')`,
      [appointmentId, REMINDER_KINDS],
    );
    return { ok: false, code: went.n ? "sent" : "nobody" };
  }
  await sendForVisit(q, appointmentId, now, env, senders);
  const after = await q<{ channel: string; status: string; provider: string | null }>(
    `select channel, status, provider from notifications where id = any($1::uuid[])`,
    [due.map((d) => d.id)],
  );
  const went = new Set<string>();
  const logged = new Set<string>();
  const failed = new Set<string>();
  for (const r of after) {
    if (r.status !== "sent") failed.add(r.channel);
    else if (r.provider === "console" && deployed(env)) logged.add(r.channel);
    else went.add(r.channel);
  }
  const list = (s: Set<string>) => [...s].sort();
  return { ok: true, went: list(went), logged: list(logged), failed: list(failed) };
}
