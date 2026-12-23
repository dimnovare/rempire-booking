/**
 * A late cancel or move (Renat, 23.12.2026): the client changes his visit
 * less than `late_change_min` (2 hours) before it starts. His page then asks
 * him to call the salon and warn the barber first; he may still do it
 * online. The barber's notice, the visit's history and the client's counts
 * say «поздно»; the client is told nothing of that.
 *
 * Not the salon's limit (cancel_cutoff_min, canChange in visits.ts), after
 * which nothing can be changed online at all. Pure: the page uses it too.
 */
export const isLate = (start: number, settings: { late_change_min: number }, now = Date.now()): boolean => start - now < settings.late_change_min * 60_000;
