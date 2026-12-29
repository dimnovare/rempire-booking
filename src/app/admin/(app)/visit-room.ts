/**
 * How much room a visit has before the next one in its barber's column: what
 * «+» stops at and the pull on the grid (src/lib/visit-length.ts counts the
 * minutes, src/lib/admin/visits.ts refuses an overlap in any case).
 */
import type { CalendarData } from "@/lib/admin/calendar";
import { momentAt } from "@/lib/admin/grid";
import { addDays, startOfDay } from "@/lib/tz";
import { MAX_VISIT_MIN } from "@/lib/visit-length";

/** What else stands in the column: another visit (its client's name), or time off (`name` null), which may be stepped over with a second «yes». */
export type Busy = { from: number; to: number; name: string | null };
export type Room = {
  /** the longest the visit may be, in minutes; 0: its start is inside another visit */
  max: number;
  /** when the next visit begins; null: none that day */
  next: number | null;
  /** the start stands inside another visit */
  taken: boolean;
};

const MIN = 60_000;

/** `tidy`: the minutes kept free after the visit (the services' own); `dayEnd`: midnight, which no visit crosses. */
export function roomAt(start: number, busy: readonly Busy[], dayEnd: number, tidy = 0): Room {
  let next: number | null = null;
  let taken = false;
  for (const b of busy) {
    if (b.name === null || b.to <= start || b.from >= dayEnd) continue;
    if (b.from <= start) taken = true;
    else if (next === null || b.from < next) next = b.from;
  }
  if (taken) return { max: 0, next, taken };
  const free = Math.floor(((next ?? dayEnd) - start) / MIN) - (next === null ? 0 : tidy);
  return { max: Math.max(0, Math.min(MAX_VISIT_MIN, free)), next, taken };
}

/**
 * Where a visit dragged over the grid lands: at the time under the mouse, or
 * right before or after the visits it would run into; null when there is no
 * room within `reach` minutes. All in minutes of the day; `busy`: the other
 * visits of that column, each up to when its barber is free again.
 */
export function landAt(min: number, len: number, busy: readonly (readonly [number, number])[], reach = 60): number | null {
  const fits = (m: number) => m >= 0 && m + len <= 24 * 60 && busy.every(([a, b]) => m + len <= a || m >= b);
  const spots = [min, ...busy.flatMap(([a, b]) => [a - len, b])].filter((m) => Math.abs(m - min) <= reach && fits(m));
  return spots.length ? spots.reduce((x, m) => (Math.abs(m - min) < Math.abs(x - min) ? m : x)) : null;
}

/**
 * A visit carried by a finger to the end of what is on the screen: which way
 * and how fast the grid runs under it, from -1 (up, or left) to 1; 0 away
 * from both ends. `p`, `from`, `to`: the finger and the two ends, in px.
 */
export function edgePull(p: number, from: number, to: number, zone = 56): number {
  const z = Math.min(zone, (to - from) / 3);
  if (p < from + z) return -Math.min(1, (from + z - p) / z);
  if (p > to - z) return Math.min(1, (p - to + z) / z);
  return 0;
}

/** The room a new visit has at that time, by the journal's own data; null: that day is not in it. */
export function roomIn(data: CalendarData, sid: string, day: string, min: number): Room | null {
  if (!data.dates.includes(day)) return null;
  const near = data.visits.filter((v) => v.staffId === sid).map((v) => ({ from: v.start, to: v.blockedUntil, name: v.clientName }));
  return roomAt(momentAt(day, min, data.tz), near, startOfDay(addDays(day, 1), data.tz));
}
