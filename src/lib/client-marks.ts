/**
 * What a visit says about its client before he comes (Renat, 23.12.2026):
 * the salon's blacklist, and how often he did not come, cancelled or moved.
 * The barber's day (barber/day.ts) and the journal (admin/calendar.ts) read
 * both with their visits, and each cuts them by the login's rights: the
 * blacklist needs the client's data, the counts his visit history too. They
 * come with the day, not when a visit is opened, so nothing in the sheet
 * moves under a finger. Who changes the blacklist: blacklist.ts.
 *
 * The counts («Номер 1»): «Не пришёл: 1», «Отменял: 2», «Переносил: 1»,
 * «Поздно: 1». Over the whole salon, not one barber's column, and only what
 * the client did himself from his link: a visit the salon cancelled or
 * moved, even at his call, is not counted.
 *
 * The cancels and moves are the change log's own rows (audit, the actor
 * «client»); `late` in a row's `after` was written when it happened
 * (src/lib/late.ts), so a new limit later does not change old ones. What was
 * cancelled in Altegio is not here: the count starts with this app.
 */
import type { Querier } from "./db";

/** The mark as a screen shows it: «Не пришёл два раза» · «Добавил: Слава, 3 февр.» */
export type Blacklisted = { reason: string; by: string; at: number };

/** The columns a reader of `clients c` takes (065), and what they come to. */
export const BLACKLIST_COLS = "c.blacklisted_at, c.blacklisted_by_name, c.blacklist_reason";
export type BlacklistRow = { blacklisted_at: Date | string | null; blacklisted_by_name: string; blacklist_reason: string };
export const blacklistOf = (r: BlacklistRow): Blacklisted | null =>
  r.blacklisted_at == null ? null : { reason: r.blacklist_reason, by: r.blacklisted_by_name, at: new Date(r.blacklisted_at).getTime() };

export type ClientCounts = { noShows: number; cancelled: number; moved: number; late: number };

/**
 * How many visits these clients have had, by client id, the cancelled ones
 * left out: with one barber, or in the whole salon. The «8 визитов» of a
 * visit's page; it comes with the day too, so opening a visit asks for
 * nothing (Dim, 29.12.2026: the page must not lag).
 */
export async function clientVisits(q: Querier, businessId: string, clientIds: readonly string[], staffId: string | null = null): Promise<Map<string, number>> {
  const ids = [...new Set(clientIds)];
  if (!ids.length) return new Map();
  const rows = await q<{ client_id: string; visits: number }>(
    `select client_id, count(*)::int as visits from appointments
      where business_id = $1 and client_id = any($2::uuid[]) and status <> 'cancelled' and ($3::uuid is null or staff_id = $3::uuid)
      group by client_id`,
    [businessId, ids, staffId],
  );
  return new Map(rows.map((r) => [r.client_id, r.visits]));
}

/** The counts of these clients, by client id; a client with nothing to count is not in it. */
export async function clientCounts(q: Querier, businessId: string, clientIds: readonly string[]): Promise<Map<string, ClientCounts>> {
  const ids = [...new Set(clientIds)];
  if (!ids.length) return new Map();
  const rows = await q<{ client_id: string; no_shows: number; cancelled: number; moved: number; late: number }>(
    `select a.client_id,
            (count(distinct a.id) filter (where a.status = 'no_show'))::int as no_shows,
            (count(au.id) filter (where au.action = 'cancel'))::int as cancelled,
            (count(au.id) filter (where au.action = 'move'))::int as moved,
            (count(au.id) filter (where au.after->>'late' = 'true'))::int as late
       from appointments a
       left join audit au on au.entity = 'appointment' and au.entity_id = a.id and au.actor = 'client' and au.action in ('cancel', 'move')
      where a.business_id = $1 and a.client_id = any($2::uuid[]) and (a.status = 'no_show' or au.id is not null)
      group by a.client_id`,
    [businessId, ids],
  );
  return new Map(rows.map((r) => [r.client_id, { noShows: r.no_shows, cancelled: r.cancelled, moved: r.moved, late: r.late }]));
}
