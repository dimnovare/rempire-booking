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
 *   - A start day may be in the past only back to the 1st of the current
 *     month (salon time), and never inside what an issued invoice of his
 *     already billed (setCommission). Then his client sales from that day
 *     are counted again, and an open draft follows (followSaleShares).
 */
import type { Business } from "../availability";
import { withTx, type Querier } from "../db";
import { bpText, commissionFor, isBasis } from "../money";
import { addDays, isLocalDate, localParts, startOfDay, todayIn } from "../tz";
import { followSaleShares, type ShareChange } from "./invoices";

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

type Fail<C extends string> = { ok: false; code: C };

export type SetCommissionResult = { ok: true; recounted: number } | Fail<"invalid" | "too_early" | "invoiced">;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** the furthest ahead a start day may be: more is a typo */
const AHEAD_DAYS = 366;

/**
 * «Сохранить» on a barber's sheet (owner only; the action checks): his %
 * (bp, 0–5000) from a salon day on, in one transaction.
 *
 *   invalid    not a % of the salon's bounds, not a day, not a working
 *              barber of this salon, or more than a year ahead;
 *   too_early  before the 1st of the current month: the months before are
 *              being invoiced or are, and stay as they were;
 *   invoiced   an issued (or paid) invoice of his bills a month that the day
 *              reaches into, or one of the sales it would count again:
 *              nothing changes. A credit note frees its month again.
 *
 * Otherwise the row is written (the same day again replaces its %), then his
 * client sales from that day on (and each one's minus row, which mirrors it)
 * are counted again with the % of their own day and the basis they were made
 * with; a sale for himself stays 0. An open draft that bills one follows
 * (followSaleShares). `recounted`: the sales whose share changed. Audit:
 * «staff» / «commission», the % that day before and after.
 */
export async function setCommission(business: Business, staffId: string, bp: number, validFrom: string, actor: string, now = Date.now()): Promise<SetCommissionResult> {
  if (!UUID.test(String(staffId)) || !Number.isInteger(bp) || bp < 0 || bp > 5000 || !isLocalDate(validFrom)) return { ok: false, code: "invalid" };
  const tz = business.timezone;
  const today = todayIn(tz, now);
  if (validFrom < `${today.slice(0, 8)}01`) return { ok: false, code: "too_early" };
  if (validFrom > addDays(today, AHEAD_DAYS)) return { ok: false, code: "invalid" };
  const start = new Date(startOfDay(validFrom, tz));
  return withTx(async (tx) => {
    // one change at a time per barber, and no sale of his is written meanwhile (recordSale waits on this lock)
    const [st] = await tx("select 1 from staff where id = $1 and business_id = $2 and active for update", [staffId, business.id]);
    if (!st) return { ok: false as const, code: "invalid" as const };

    // an issued invoice of his whose month reaches the day, or that bills a sale this would count again
    const [month] = await tx(
      `select 1 from invoices where business_id = $1 and staff_id = $2 and kind = 'invoice' and not free and status in ('issued', 'paid') and period_to >= $3::date limit 1`,
      [business.id, staffId, validFrom],
    );
    const [billed] = month
      ? [month]
      : await tx(
          `select 1 from product_sales p
             join invoice_lines l on l.sale_id = p.id and not l.dropped
             join invoices i on i.id = l.invoice_id and i.status in ('issued', 'paid')
            where p.business_id = $1 and p.staff_id = $2 and p.mode = 'client' and p.created_at >= $3
              and (p.reverses_id is null or (select o.created_at from product_sales o where o.id = p.reverses_id) >= $3)
            limit 1`,
          [business.id, staffId, start],
        );
    if (billed) return { ok: false as const, code: "invoiced" as const };

    const was = await rateOn(tx, business, staffId, validFrom);
    await tx(
      `insert into staff_commission (business_id, staff_id, bp, valid_from, created_by) values ($1, $2, $3, $4::date, $5)
       on conflict (staff_id, valid_from) do update set bp = excluded.bp, created_by = excluded.created_by, created_at = now()`,
      [business.id, staffId, bp, validFrom, UUID.test(actor) ? actor : null],
    );

    // his client sales from that day, each with the % of its own day
    const rates = await ownRates(tx, business.id, staffId);
    const sales = await tx<{ id: string; qty: number; unit_cents: number; list_cents: number; vat_bp: number; commission_bp: number; commission_basis: string | null; commission_cents: number; created_at: Date }>(
      `select id, qty, unit_cents, list_cents, vat_bp, commission_bp, commission_basis, commission_cents, created_at from product_sales
        where business_id = $1 and staff_id = $2 and mode = 'client' and status = 'done' and reverses_id is null and created_at >= $3
        order by created_at
        for update`,
      [business.id, staffId, start],
    );
    const changes: ShareChange[] = [];
    let recounted = 0;
    for (const s of sales) {
      const rate = rateAmong(rates, localParts(new Date(s.created_at).getTime(), tz).date, business.settings.commission_bp);
      const basis = isBasis(s.commission_basis) ? s.commission_basis : business.settings.commission_basis;
      const cents = commissionFor({ qty: s.qty, unitCents: s.unit_cents, listCents: s.list_cents, vatBp: s.vat_bp, basis, bp: rate });
      if (rate === s.commission_bp && cents === s.commission_cents) continue;
      await tx("update product_sales set commission_bp = $2, commission_basis = $3, commission_cents = $4 where id = $1", [s.id, rate, basis, cents]);
      changes.push({ saleId: s.id, before: s.commission_cents, after: cents, bpBefore: s.commission_bp, bpAfter: rate });
      recounted++;
      // its minus row is the exact mirror of it
      const minus = await tx<{ id: string; commission_cents: number }>("select id, commission_cents from product_sales where reverses_id = $1 for update", [s.id]);
      for (const m of minus) {
        await tx("update product_sales set commission_bp = $2, commission_basis = $3, commission_cents = $4 where id = $1", [m.id, rate, basis, -cents]);
        changes.push({ saleId: m.id, before: m.commission_cents, after: -cents, bpBefore: s.commission_bp, bpAfter: rate });
      }
    }
    await followSaleShares(tx, changes, actor, { staffId, validFrom });
    await tx(`insert into audit (actor, entity, entity_id, action, before, after) values ($1, 'staff', $2, 'commission', $3::jsonb, $4::jsonb)`, [
      actor,
      staffId,
      JSON.stringify({ bp: was, percent: bpText(was) }),
      JSON.stringify({ bp, percent: bpText(bp), validFrom, recounted }),
    ]);
    return { ok: true as const, recounted };
  });
}
