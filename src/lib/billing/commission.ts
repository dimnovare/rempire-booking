/**
 * Round 20, board 5 («Процент с продаж»): each barber's own % on the
 * products he sells to a client, from a day on (052_staff_commission.sql;
 * docs/superpowers/specs/2026-12-14-round20-design.md § 5).
 *
 *   - A change is a new row from its own salon day; the row before ends the
 *     day before. The same day again replaces that row's % (a typo), as the
 *     chair rent does (parties.ts, setRent).
 *   - A barber with no row in force takes the salon's settings.commission_bp
 *     (17 %), which stays the % for new barbers.
 *   - The % of a client sale is the one in force on the salon day it was
 *     made (rateOn). The sale keeps it, with its cents, in product_sales:
 *     a later change never touches it, except the recount below.
 *   - It is taken from what the salon's basis says (settings.commission_basis,
 *     «gross-list»: the shop's price with VAT, Dim 14.12.2026), as before.
 *     A product taken for himself earns nothing, whatever his %.
 */
import type { Business } from "../availability";
import type { Querier } from "../db";
import { addDays, todayIn } from "../tz";

/** One period of a barber's %: from a day, to the day before the next one (null: still in force). */
export type CommissionPeriod = { bp: number; from: string; to: string | null };

export type CommissionRow = {
  staffId: string;
  name: string;
  /** the % in force today: his own, else the salon's */
  bp: number;
  /** the day today's own % started; null when it is the salon's */
  validFrom: string | null;
  /** a % already set for a later day */
  next: { bp: number; from: string } | null;
  /** his own periods, the newest first; empty while he has always had the salon's */
  history: CommissionPeriod[];
};

type RateRow = { staff_id: string; bp: number; valid_from: string };

/** A barber's own rows, the oldest first. */
export async function ownRates(q: Querier, businessId: string, staffId: string): Promise<{ bp: number; from: string }[]> {
  const rows = await q<RateRow>(
    "select staff_id, bp, to_char(valid_from, 'YYYY-MM-DD') as valid_from from staff_commission where business_id = $1 and staff_id = $2 order by valid_from",
    [businessId, staffId],
  );
  return rows.map((r) => ({ bp: r.bp, from: r.valid_from }));
}

/** The % in force on `day` among `rows` (the oldest first), else the salon's. */
export function rateAmong(rows: readonly { bp: number; from: string }[], day: string, salonBp: number): number {
  let bp = salonBp;
  for (const r of rows) {
    if (r.from > day) break;
    bp = r.bp;
  }
  return bp;
}

/** The barber's % (bp) on a salon day: his row in force that day, else the salon's settings.commission_bp. */
export async function rateOn(q: Querier, business: Business, staffId: string, day: string): Promise<number> {
  const [r] = await q<{ bp: number }>(
    "select bp from staff_commission where business_id = $1 and staff_id = $2 and valid_from <= $3::date order by valid_from desc limit 1",
    [business.id, staffId, day],
  );
  return r ? r.bp : business.settings.commission_bp;
}

/** From–to periods of a barber's rows (the oldest first), the newest first. */
export function periodsOf(rows: readonly { bp: number; from: string }[]): CommissionPeriod[] {
  return rows.map((r, i) => ({ bp: r.bp, from: r.from, to: i + 1 < rows.length ? addDays(rows[i + 1].from, -1) : null })).reverse();
}

/** «Процент с продаж»: every working barber, in the journal's order, with his % today, since when and the history. */
export async function listCommission(q: Querier, business: Business, now = Date.now()): Promise<CommissionRow[]> {
  const today = todayIn(business.timezone, now);
  const [staff, rows] = await Promise.all([
    q<{ id: string; display_name: string }>("select id, display_name from staff where business_id = $1 and active order by sort, display_name", [business.id]),
    q<RateRow>("select staff_id, bp, to_char(valid_from, 'YYYY-MM-DD') as valid_from from staff_commission where business_id = $1 order by staff_id, valid_from", [business.id]),
  ]);
  const byStaff = new Map<string, { bp: number; from: string }[]>();
  for (const r of rows) {
    const list = byStaff.get(r.staff_id) ?? [];
    list.push({ bp: r.bp, from: r.valid_from });
    byStaff.set(r.staff_id, list);
  }
  return staff.map((s) => {
    const own = byStaff.get(s.id) ?? [];
    const cur = own.filter((r) => r.from <= today).at(-1) ?? null;
    const next = own.find((r) => r.from > today) ?? null;
    return {
      staffId: s.id,
      name: s.display_name,
      bp: cur ? cur.bp : business.settings.commission_bp,
      validFrom: cur ? cur.from : null,
      next: next ? { bp: next.bp, from: next.from } : null,
      history: periodsOf(own),
    };
  });
}

/**
 * The %s a barber's client sales between two moments were made with, in the
 * order first used; none sold: the % in force on `day`. For a month's
 * «Комиссия 17 %» line, which may span a change.
 */
export async function ratesUsed(q: Querier, business: Business, staffId: string, from: Date, to: Date, day: string): Promise<number[]> {
  const rows = await q<{ bp: number }>(
    `select commission_bp as bp from product_sales
      where business_id = $1 and staff_id = $2 and mode = 'client' and status = 'done' and reverses_id is null and created_at >= $3 and created_at < $4
      group by commission_bp order by min(created_at)`,
    [business.id, staffId, from, to],
  );
  return rows.length ? rows.map((r) => r.bp) : [await rateOn(q, business, staffId, day)];
}
