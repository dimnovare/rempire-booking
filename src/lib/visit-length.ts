/**
 * How long a visit is, when somebody set it by hand (Renat, 28.12.2026: as
 * in Altegio, a barber makes a visit longer or shorter himself).
 *
 * The length is the visit's own: ends_at minus starts_at. Its service lines
 * keep the usual time of each service, so the difference is what was set by
 * hand. A move keeps the length; a service added or taken away adds or takes
 * its own time. The price never follows the length.
 *
 * Pure: the server (src/lib/admin/visits.ts) and the screens count the same.
 */

/** The shortest and the longest a visit may be, in minutes. */
export const MIN_VISIT_MIN = 5;
export const MAX_VISIT_MIN = 12 * 60;
/** One press of − or +. */
export const LENGTH_STEP = 15;

export const isVisitLength = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= MIN_VISIT_MIN && n <= MAX_VISIT_MIN;

/**
 * The length once the services changed: `now` minutes with services of
 * `was` minutes becomes the new services' `next`, plus or minus what was
 * set by hand. Too little left to be a visit: the services' own time.
 */
export function lengthAfter(now: number, was: number, next: number): number {
  const kept = next + (now - was);
  return kept >= Math.min(LENGTH_STEP, next) ? Math.min(kept, MAX_VISIT_MIN) : next;
}

/**
 * The length a change comes to when nobody says one: a move keeps the
 * visit's own; other services add or take their time; another barber's own
 * time stands only where nobody set the length by hand. `kept` and `next`:
 * the services' own minutes before and after.
 */
export function usualLength(o: { now: number; kept: number; next: number; services: boolean; staff: boolean }): number {
  if (o.services) return lengthAfter(o.now, o.kept, o.next);
  return o.staff && o.now === o.kept ? o.next : o.now;
}

/** One press of +: the next quarter of an hour, and never past `max` (the next client). */
export const longer = (n: number, max = MAX_VISIT_MIN) => Math.max(n, Math.min(max, MAX_VISIT_MIN, Math.floor(n / LENGTH_STEP) * LENGTH_STEP + LENGTH_STEP));

/** One press of −: the quarter before, down to one quarter. */
export const shorter = (n: number) => Math.min(n, Math.max(LENGTH_STEP, Math.ceil(n / LENGTH_STEP) * LENGTH_STEP - LENGTH_STEP));
