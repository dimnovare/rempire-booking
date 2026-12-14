"use server";

/**
 * The salon's holidays that are on, a year at a time (round 20,
 * src/lib/holidays.ts), for the holiday's name in a day's header: the
 * barber's day and the salon's journal. Any login of the business; nobody
 * signed in gets none.
 */
import { currentStaffUser } from "@/lib/auth/current";
import { query } from "@/lib/db";
import { holidaysBetween } from "@/lib/holidays";
import type { L10n } from "@/lib/catalog";

export async function holidayYear(year: number): Promise<{ day: string; name: L10n }[]> {
  if (!Number.isInteger(year) || year < 2020 || year > 2100) return [];
  const user = await currentStaffUser();
  if (!user) return [];
  const list = await holidaysBetween(query, user.businessId, `${year}-01-01`, `${year}-12-31`);
  return list.map((h) => ({ day: h.day, name: h.name }));
}
