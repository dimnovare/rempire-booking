/**
 * How long before the visit a client may ask to be reminded (Dim, decision
 * page round 19, 12.12.2026): a short list on the details step, not the
 * sixteen choices of the widget we follow. One hour, two, three, the day
 * before, or no reminder at all.
 *
 * The salon's own lead («Уведомления», businesses.settings.reminder_min) is
 * the one picked when the form opens. When it is none of the four, it is
 * in the list too, in its place by length.
 *
 * The booking page offers these, those whose time is still ahead for the
 * chosen time (src/app/[biz]/[locale]/booking-flow.tsx), and the booking takes
 * them; a whole number off the list, from a page opened before the salon
 * changed its own lead, gets the salon's lead now (src/lib/booking.ts,
 * review of round 19). The visit keeps the lead in
 * appointments.reminder_min, which the reminders are planned from
 * (src/lib/outbox.ts). No database and no Node: the page, the booking and
 * the tests share this.
 */

/** Minutes before the visit: 1 hour, 2 hours, 3 hours, the day before. */
export const REMINDER_LEADS: readonly number[] = [60, 120, 180, 1440];

/** The leads a client of this salon may pick, shortest first: the four, and the salon's own when it is another. */
export function reminderLeads(salonMin: number): number[] {
  const all = new Set(REMINDER_LEADS);
  if (Number.isInteger(salonMin) && salonMin > 0) all.add(salonMin);
  return [...all].sort((a, b) => a - b);
}

/** Is this a lead the booking takes for this salon? */
export function isReminderLead(min: unknown, salonMin: number): min is number {
  return typeof min === "number" && reminderLeads(salonMin).includes(min);
}
