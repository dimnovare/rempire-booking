/**
 * C3: a barber sells a shop product from his app (docs/phase-c.md).
 *
 * The phone mints the sale's `ref` before the first send, so a retry on a
 * bad connection is the same sale: one row here (ref is unique) and one
 * order in the shop (the shop's own idempotency key). The price is read
 * from the shop again on the server; if it is not the one the barber saw,
 * nothing is sold and the new price is shown first.
 *
 * The trip to the shop waits out the undo window (UNDO_MIN): a sale undone
 * in time never reaches the shop at all. After that the cron
 * (/api/cron/outbox) sends it, with retries and backoff, as the outbox does
 * with messages; a sale the shop refuses for good is «failed» and Renat
 * sees it in «Счета».
 *
 * A wrong sale after that is reversed by a minus row (reverseSale), never
 * deleted. The minus row is booking's own: putting the product back on the
 * shop's shelf is a «Склад» move in the shop's admin.
 *
 * Several products in one sale (Dim, 19.12.2026, boards «Several products
 * in one sale» and «Клиенту / Себе», A): each product is its own row, so
 * the 17 %, the invoices and the reports go on per product; the rows share
 * `sale_ref` (the ref the phone made) and one mode, go to the shop as one
 * order, and are undone or sent again together. A row from before 062 is a
 * sale of its own: its sale is its ref (`coalesce(sale_ref, ref)`).
 *
 * The 17 % is computed and stored here, never in the shop (kickoff §7.3).
 * Since round 20 it is the barber's own % on the salon day of the sale
 * (src/lib/billing/commission.ts, rateOn), else the salon's; the sale keeps
 * the % and the cents it was made with.
 *
 * Staging never sells into the live shop, even with SHOP_SALES on: the
 * test run (ALLOW_INDEXING not «yes») sends nothing to a shop that is not on
 * this computer (shopWritesAllowed() in src/lib/shop.ts); such sales just wait,
 * queued, untouched.
 *
 * SHOP_SALES (docs/test-run.md): only "on" sends sales to the shop. Off (the
 * staging test run, reading the live shop's products) a sale is booking's
 * own, sync_status 'test': never sent, still on the statement and the invoice
 * draft. A sale for himself with no purchase price then books 0 €, marked
 * (mode 'self', purchase_cents null); with SHOP_SALES on it is refused.
 *
 * «Продажа товара» in the admin (src/lib/admin/sale.ts) is this same sale,
 * made for the barber at the front desk: the same row, the same 17 %, the
 * same trip to the shop. It may name the client who bought (client_id, 017).
 */
import { randomBytes } from "node:crypto";
import type { Business } from "./availability";
import { rateOn } from "./billing/commission";
import { query, withTx, type Querier } from "./db";
import { commissionFor, grossOfNet } from "./money";
import { productById, sendBarberSale, ShopError, shopWritesAllowed, type ShopProduct } from "./shop";
import { localParts } from "./tz";

type Env = Record<string, string | undefined>;

/** Sales go to the shop only with SHOP_SALES=on (the move, with the full partner API). */
export function shopSales(env: Env = process.env): boolean {
  return env.SHOP_SALES === "on";
}

export const SALES = {
  /** a barber may take a sale back this long after the tap */
  undoMin: 5,
  /** most of one product in one sale */
  maxQty: 20,
  /** most products in one sale: the shop takes up to 20 lines in one order */
  maxLines: 20,
  /** sales sent to the shop per cron run */
  batch: 20,
  /** a claimed sale is free again after this, if its run died */
  lockMin: 5,
  /** tries before a sale is «failed» (2, 4 … 128 min apart: about 4 hours) */
  maxAttempts: 8,
  /** a cron run starts no new shop call after this long, so a slow shop never eats the run */
  budgetMs: 40_000,
};

/**
 * How long one «minute» of the timers above is (the undo window, the lock,
 * the backoff). Always 60 s, except in a local `next dev` that sets
 * SALES_MINUTE_MS: the shop-link test (tools/shop-link-local.mjs) runs on
 * one second, so it doesn't wait 5 minutes for each sale. Never read in
 * production.
 */
export function saleMinuteMs(env: Env = process.env): number {
  const v = Number(env.SALES_MINUTE_MS);
  return env.NODE_ENV !== "production" && Number.isInteger(v) && v >= 100 && v < 60_000 ? v : 60_000;
}

export type Sale = {
  id: string;
  ref: string;
  /** the sale this product is part of (its own ref for a sale of one product, or one from before 062) */
  saleRef: string;
  staffId: string;
  mode: "client" | "self";
  productId: string;
  variant: string;
  name: string;
  qty: number;
  unitCents: number;
  listCents: number;
  vatBp: number;
  commissionCents: number;
  totalCents: number;
  status: "done" | "undone";
  syncStatus: "queued" | "sending" | "synced" | "failed" | "none" | "test";
  /** a sale for himself booked at 0 € because the shop has no purchase price for it (test run only) */
  noPurchase: boolean;
  syncError: string | null;
  shopOrderRef: string | null;
  reversesId: string | null;
  reversedBy: string | null;
  /** the client who bought, when the front desk named one (the admin's «Продажа товара») */
  clientId: string | null;
  clientName: string | null;
  note: string;
  createdAt: string;
};

type SaleRow = {
  id: string;
  ref: string;
  sale_ref?: string | null;
  staff_id: string;
  mode: "client" | "self";
  shop_product_id: string;
  shop_variant: string;
  name: string;
  qty: number;
  unit_cents: number;
  list_cents: number;
  vat_bp: number;
  commission_cents: number;
  total_cents: number;
  status: "done" | "undone";
  sync_status: Sale["syncStatus"];
  sync_error: string | null;
  shop_order_ref: string | null;
  purchase_cents: number | null;
  reverses_id: string | null;
  reversed_by?: string | null;
  client_id?: string | null;
  client_name?: string | null;
  note: string;
  created_at: Date;
};

const saleOf = (r: SaleRow): Sale => ({
  id: r.id,
  ref: r.ref,
  saleRef: r.sale_ref ?? r.ref,
  staffId: r.staff_id,
  mode: r.mode,
  productId: r.shop_product_id,
  variant: r.shop_variant,
  name: r.name,
  qty: r.qty,
  unitCents: r.unit_cents,
  listCents: r.list_cents,
  vatBp: r.vat_bp,
  commissionCents: r.commission_cents,
  totalCents: r.total_cents,
  status: r.status,
  syncStatus: r.sync_status,
  syncError: r.sync_error,
  shopOrderRef: r.shop_order_ref,
  noPurchase: r.mode === "self" && r.purchase_cents == null,
  reversesId: r.reverses_id,
  reversedBy: r.reversed_by ?? null,
  clientId: r.client_id ?? null,
  clientName: r.client_name ?? null,
  note: r.note,
  createdAt: new Date(r.created_at).toISOString(),
});

const SALE_SQL = `select p.*, (select r.id from product_sales r where r.reverses_id = p.id) as reversed_by,
                         (select c.name from clients c where c.id = p.client_id and c.anonymised_at is null) as client_name
                    from product_sales p`;

export const isRef = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const newRef = () => `s_${randomBytes(12).toString("base64url")}`;

/** The full product line as the statement and the invoice print it. */
export function productTitle(p: Pick<ShopProduct, "brand" | "name" | "variantLabel">): string {
  return [p.brand, p.name, p.variantLabel].filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 200);
}

/**
 * What the barber pays per unit, VAT inside. With no purchase price in the
 * shop: null (he can't take it for himself yet), or 0 during the test run.
 */
export function unitPriceFor(p: ShopProduct, mode: "client" | "self", env: Env = process.env): number | null {
  if (mode === "client") return p.priceCents;
  if (p.purchaseCents != null) return grossOfNet(p.purchaseCents, p.vatBp);
  return shopSales(env) ? null : 0;
}

/**
 * The price and the barber's share, as the sale sheet shows it before the tap.
 * `bp`: the barber's own % that day (rateOn, src/lib/billing/commission.ts);
 * a sale for himself earns nothing whatever it is.
 */
export function quote(business: Business, p: ShopProduct, mode: "client" | "self", qty: number, bp: number, env: Env = process.env): { unitCents: number; totalCents: number; commissionCents: number } | null {
  const unit = unitPriceFor(p, mode, env);
  if (unit === null) return null;
  const commission = mode === "client" ? commissionFor({ qty, unitCents: unit, listCents: p.priceCents, vatBp: p.vatBp, basis: business.settings.commission_basis, bp }) : 0;
  return { unitCents: unit, totalCents: qty * unit, commissionCents: commission };
}

/** `clientId`: the client who bought, for a sale to a client made in the admin; the barber app sends none. */
export type SellInput = { ref: string; productId: string; variant: string; mode: string; qty: number; expectCents?: number | null; clientId?: string | null };

export type SellResult =
  | { ok: true; sale: Sale; replay?: boolean }
  | { ok: false; code: "invalid"; field: string }
  | { ok: false; code: "not_found" | "shop_down" | "no_purchase_price" }
  | { ok: false; code: "price_changed"; unitCents: number };

/** One product of a sale, as the phone's (or the drawer's) list has it: `expectCents` is the price it showed. */
export type SellLine = { productId: string; variant: string; qty: number; expectCents?: number | null };

/** Several products in one sale: all to the client or all for himself, one switch for the whole sale (A). */
export type SellManyInput = { ref: string; mode: string; lines: SellLine[]; clientId?: string | null };

/** `line`: which of the lines sent (counted from 0) the answer is about. */
export type SellManyResult =
  | { ok: true; sales: Sale[]; replay?: boolean }
  | { ok: false; code: "invalid"; field: string; line?: number }
  | { ok: false; code: "not_found" | "no_purchase_price"; line: number }
  | { ok: false; code: "shop_down" }
  | { ok: false; code: "price_changed"; line: number; unitCents: number };

/** The rows of one sale: its products (rows from before 062 are a sale each). */
const OF_SALE = `(p.sale_ref = $1 or (p.sale_ref is null and p.ref = $1))`;

/** A sale's n-th product's own ref: the sale's ref for the first, «ref-2», «ref-3» … for the others. */
export const lineRef = (ref: string, i: number) => (i === 0 ? ref : `${ref}-${i + 1}`);

/** Sell one product (qty of it) as this barber. Safe to send twice with the same ref. */
export async function recordSale(
  business: Business,
  staffId: string,
  actorUserId: string | null,
  input: SellInput,
  now = Date.now(),
  env: Env = process.env,
): Promise<SellResult> {
  const r = await recordSales(
    business,
    staffId,
    actorUserId,
    { ref: input.ref, mode: input.mode, clientId: input.clientId, lines: [{ productId: input.productId, variant: input.variant, qty: input.qty, expectCents: input.expectCents }] },
    now,
    env,
  );
  if (r.ok) return r.replay ? { ok: true, sale: r.sales[0], replay: true } : { ok: true, sale: r.sales[0] };
  if (r.code === "invalid") return { ok: false, code: "invalid", field: r.field };
  if (r.code === "price_changed") return { ok: false, code: "price_changed", unitCents: r.unitCents };
  return { ok: false, code: r.code };
}

/**
 * Sell several products in one sale as this barber: a row each, all or
 * none. Safe to send twice with the same ref. The same product twice is
 * one line with both counts (a barcode scanned twice is 2).
 */
export async function recordSales(
  business: Business,
  staffId: string,
  actorUserId: string | null,
  input: SellManyInput,
  now = Date.now(),
  env: Env = process.env,
): Promise<SellManyResult> {
  if (!isRef(input.ref)) return { ok: false, code: "invalid", field: "ref" };
  const mode = input.mode === "self" ? "self" : input.mode === "client" ? "client" : null;
  if (!mode) return { ok: false, code: "invalid", field: "mode" };
  const sent = Array.isArray(input.lines) ? input.lines : [];
  if (sent.length < 1 || sent.length > SALES.maxLines) return { ok: false, code: "invalid", field: "lines" };
  // `at`: the line as it was sent, for the answer
  const lines: { productId: string; variant: string; qty: number; expectCents: number | null; at: number }[] = [];
  for (const [i, l] of sent.entries()) {
    const qty = Number(l?.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > SALES.maxQty) return { ok: false, code: "invalid", field: "qty", line: i };
    const productId = String(l?.productId ?? "");
    const variant = String(l?.variant ?? "");
    const same = lines.find((x) => x.productId === productId && x.variant === variant);
    if (same) {
      same.qty += qty;
      if (same.qty > SALES.maxQty) return { ok: false, code: "invalid", field: "qty", line: i };
    } else lines.push({ productId, variant, qty, expectCents: l?.expectCents == null ? null : Number(l.expectCents), at: i });
  }
  // «ref-20» must still be a ref
  if (!isRef(lineRef(input.ref, lines.length - 1))) return { ok: false, code: "invalid", field: "ref" };
  // a named client is one of ours, and only a sale to a client has one
  const clientId = input.clientId == null || input.clientId === "" ? null : String(input.clientId);
  if (clientId !== null && (mode !== "client" || !UUID.test(clientId))) return { ok: false, code: "invalid", field: "client" };

  const seen = await query<SaleRow>(`${SALE_SQL} where ${OF_SALE} order by length(p.ref), p.ref`, [input.ref]);
  if (seen.length) {
    if (seen.some((r) => r.staff_id !== staffId)) return { ok: false, code: "invalid", field: "ref" };
    return { ok: true, sales: seen.map(saleOf), replay: true };
  }

  const got = await Promise.all(
    lines.map((l) =>
      productById(l.productId, l.variant, env).then(
        (p) => p ?? ("not_found" as const),
        (e) => (e instanceof ShopError && e.code === "unknown_product" ? ("not_found" as const) : ("shop_down" as const)),
      ),
    ),
  );
  if (got.includes("shop_down")) return { ok: false, code: "shop_down" };
  const miss = got.indexOf("not_found");
  if (miss >= 0) return { ok: false, code: "not_found", line: lines[miss].at };
  const products = got as ShopProduct[];
  for (const [i, product] of products.entries()) {
    const unit = unitPriceFor(product, mode, env);
    if (unit === null) return { ok: false, code: "no_purchase_price", line: lines[i].at };
    // the barber saw a price: if the shop's moved since, he sees the new one first
    if (lines[i].expectCents != null && lines[i].expectCents !== unit) return { ok: false, code: "price_changed", line: lines[i].at, unitCents: unit };
  }
  if (clientId !== null) {
    const [c] = await query("select 1 from clients where id = $1 and business_id = $2 and merged_into is null and anonymised_at is null", [clientId, business.id]);
    if (!c) return { ok: false, code: "invalid", field: "client" };
  }

  return withTx(async (tx) => {
    // his % on the salon day of the sale, read under the lock setCommission() takes on him: a % changed
    // from an earlier day recounts this sale, or this sale is made after the change and takes the new %
    await tx("select 1 from staff where id = $1 and business_id = $2 for share", [staffId, business.id]);
    const bp = mode === "client" ? await rateOn(tx, business, staffId, localParts(now, business.timezone).date) : 0;
    const rows: SaleRow[] = [];
    for (const [i, product] of products.entries()) {
      const qty = lines[i].qty;
      const q = quote(business, product, mode, qty, bp, env)!;
      const [row] = await tx<SaleRow>(
        `insert into product_sales (business_id, ref, staff_id, mode, shop_product_id, shop_variant, name, barcode, qty, unit_cents, list_cents,
                                    purchase_cents, vat_bp, commission_bp, commission_basis, commission_cents, total_cents, sync_after, created_by, created_at, sync_status,
                                    client_id, sale_ref)
         select $1, $2, s.id, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23
           from staff s where s.id = $3 and s.business_id = $1
         on conflict (ref) do nothing
         returning *, null::uuid as reversed_by`,
        [
          business.id,
          lineRef(input.ref, i),
          staffId,
          mode,
          product.productId,
          product.variant,
          productTitle(product),
          product.barcode,
          qty,
          q.unitCents,
          product.priceCents,
          mode === "self" ? product.purchaseCents : null,
          product.vatBp,
          bp,
          mode === "client" ? business.settings.commission_basis : null,
          q.commissionCents,
          q.totalCents,
          new Date(now + SALES.undoMin * saleMinuteMs()),
          actorUserId,
          new Date(now),
          shopSales(env) ? "queued" : "test",
          clientId,
          input.ref,
        ],
      );
      if (!row) {
        // the same ref arrived twice at once and the other one won: its first line holds the whole sale
        // (a later line can't be taken while the first one is free), so nothing of this one is written
        if (i > 0) throw new Error(`sale ${input.ref}: line ${i + 1} is taken`);
        const other = await tx<SaleRow>(`${SALE_SQL} where ${OF_SALE} order by length(p.ref), p.ref`, [input.ref]);
        if (!other.length || other.some((r) => r.staff_id !== staffId)) return { ok: false as const, code: "invalid" as const, field: "ref" };
        return { ok: true as const, sales: other.map(saleOf), replay: true };
      }
      rows.push(row);
      await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'product_sale', $2, 'sell', $3::jsonb)`, [
        actorUserId ?? "barber",
        row.id,
        JSON.stringify({ sale: input.ref, mode, productId: product.productId, variant: product.variant, qty, unitCents: q.unitCents }),
      ]);
    }
    return { ok: true as const, sales: rows.map(saleOf) };
  });
}

/** The barber takes a sale back (all its products), within the window and before it left for the shop. */
export async function undoSale(staffId: string, ref: string, actorUserId: string | null, now = Date.now()): Promise<{ ok: true } | { ok: false; code: "not_found" | "too_late" }> {
  if (!isRef(ref)) return { ok: false, code: "not_found" };
  return withTx(async (tx) => {
    const rows = await tx<{ id: string }>(
      `update product_sales p set status = 'undone', undone_at = $3, sync_status = 'none'
        where ${OF_SALE} and p.staff_id = $2 and p.status = 'done' and p.reverses_id is null
          and p.sync_status in ('queued', 'test') and p.sync_attempts = 0 and p.created_at > $4
        returning p.id`,
      [ref, staffId, new Date(now), new Date(now - SALES.undoMin * saleMinuteMs())],
    );
    if (!rows.length) {
      const [exists] = await tx(`select 1 from product_sales p where ${OF_SALE} and p.staff_id = $2`, [ref, staffId]);
      return { ok: false as const, code: exists ? ("too_late" as const) : ("not_found" as const) };
    }
    for (const row of rows) await tx(`insert into audit (actor, entity, entity_id, action) values ($1, 'product_sale', $2, 'undo')`, [actorUserId ?? "barber", row.id]);
    return { ok: true as const };
  });
}

/**
 * Renat takes back a sale after the window: a minus row with the same
 * amounts. If the sale has not reached the shop yet, it never will.
 */
export async function reverseSale(business: Business, saleId: string, actor: string, note = ""): Promise<{ ok: true; id: string } | { ok: false; code: "not_found" | "already" }> {
  return withTx(async (tx) => {
    const [orig] = await tx<SaleRow & { business_id: string }>(`select * from product_sales where id = $1 and business_id = $2 for update`, [saleId, business.id]);
    if (!orig || orig.status !== "done" || orig.reverses_id) return { ok: false as const, code: "not_found" as const };
    const [taken] = await tx("select 1 from product_sales where reverses_id = $1", [saleId]);
    if (taken) return { ok: false as const, code: "already" as const };
    if (orig.sync_status === "queued" || orig.sync_status === "failed") {
      await tx("update product_sales set sync_status = 'none', sync_error = 'reversed before it reached the shop' where id = $1", [saleId]);
    }
    const [row] = await tx<{ id: string }>(
      `insert into product_sales (business_id, ref, staff_id, mode, shop_product_id, shop_variant, name, barcode, qty, unit_cents, list_cents,
                                  purchase_cents, vat_bp, commission_bp, commission_basis, commission_cents, total_cents,
                                  reverses_id, note, sync_status, created_by, client_id)
       select business_id, $2, staff_id, mode, shop_product_id, shop_variant, name, barcode, -qty, unit_cents, list_cents,
              purchase_cents, vat_bp, commission_bp, commission_basis, -commission_cents, -total_cents,
              id, $3, case when sync_status = 'test' then 'test' else 'none' end, $4, client_id
         from product_sales where id = $1
       returning id`,
      [saleId, `r_${randomBytes(12).toString("base64url")}`, String(note ?? "").trim().slice(0, 300), /^[0-9a-f-]{36}$/i.test(actor) ? actor : null],
    );
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'product_sale', $2, 'reverse', $3::jsonb)`, [actor, saleId, JSON.stringify({ minus: row.id })]);
    return { ok: true as const, id: row.id };
  });
}

/**
 * A failed sale goes to the shop once more (Renat's «Повторить»): all its
 * products, as the shop refused them, one order. Any of its rows names it.
 */
export async function retrySale(business: Business, saleId: string, actor: string, now = Date.now()): Promise<boolean> {
  const rows = await withTx((tx) =>
    tx<{ id: string }>(
      `update product_sales p set sync_status = 'queued', sync_after = $3, sync_attempts = 0, sync_error = null
        where p.business_id = $2 and p.sync_status = 'failed' and p.status = 'done' and p.reverses_id is null
          and coalesce(p.sale_ref, p.ref) = (select coalesce(o.sale_ref, o.ref) from product_sales o where o.id = $1 and o.business_id = $2)
        returning p.id`,
      [saleId, business.id, new Date(now)],
    ),
  );
  if (rows.length) await withTx(async (tx) => {
    for (const r of rows) await tx(`insert into audit (actor, entity, entity_id, action) values ($1, 'product_sale', $2, 'retry')`, [actor, r.id]);
  });
  return rows.length > 0;
}

/** A barber's sales between two moments, newest first (undone ones too: the app shows them crossed out). */
export async function listSales(q: Querier, staffId: string, from: Date, to: Date): Promise<Sale[]> {
  const rows = await q<SaleRow>(`${SALE_SQL} where p.staff_id = $1 and p.created_at >= $2 and p.created_at < $3 order by p.created_at desc, length(p.ref), p.ref`, [staffId, from, to]);
  return rows.map(saleOf);
}

/** Every barber's sales between two moments (the admin), newest first. */
export async function listAllSales(q: Querier, businessId: string, from: Date, to: Date): Promise<(Sale & { staffName: string })[]> {
  const rows = await q<SaleRow & { staff_name: string }>(
    `select p.*, s.display_name as staff_name, (select r.id from product_sales r where r.reverses_id = p.id) as reversed_by
       from product_sales p join staff s on s.id = p.staff_id
      where p.business_id = $1 and p.created_at >= $2 and p.created_at < $3 order by p.created_at desc`,
    [businessId, from, to],
  );
  return rows.map((r) => ({ ...saleOf(r), staffName: r.staff_name }));
}

/** Sales the shop never got, for Renat's attention. */
export async function failedSales(q: Querier, businessId: string): Promise<(Sale & { staffName: string })[]> {
  const rows = await q<SaleRow & { staff_name: string }>(
    `select p.*, s.display_name as staff_name, null::uuid as reversed_by from product_sales p join staff s on s.id = p.staff_id
      where p.business_id = $1 and p.sync_status = 'failed' order by p.created_at desc, length(p.ref), p.ref limit 50`,
    [businessId],
  );
  return rows.map((r) => ({ ...saleOf(r), staffName: r.staff_name }));
}

/* ---------- to the shop ---------- */

/** `left`: claimed sales this run had no time for; they wait for the next one, their try not counted. */
export type SyncResult = { sent: number; retry: number; failed: number; left?: number };

/**
 * One run: send the sales whose undo window is over, one shop order per
 * sale with all its products. Called by the cron, after the messages.
 * Starts no new shop call once `budgetMs` (wall clock) is spent; each call
 * has its own timeout (src/lib/shop.ts).
 */
export async function syncShopSales(q: Querier, now = Date.now(), env: Env = process.env, send = sendBarberSale, budgetMs = SALES.budgetMs): Promise<SyncResult> {
  const res: SyncResult = { sent: 0, retry: 0, failed: 0 };
  // the test run reads the live shop but never sells into it, not even a sale queued before the switch went off
  if (!shopSales(env)) return res;
  // …nor with the switch on by mistake: before a row is claimed, so nothing is counted as a try
  if (!shopWritesAllowed(env)) return res;
  const stopAt = Date.now() + budgetMs;
  const due = `((sync_status = 'queued' and sync_after <= $1) or (sync_status = 'sending' and sync_locked < $1))`;
  // whole sales: the `batch` oldest, with every product of theirs that is due
  const rows = await q<SaleRow & { staff_name: string; sync_attempts: number; sync_after: Date }>(
    `update product_sales p set sync_status = 'sending', sync_locked = $2, sync_attempts = p.sync_attempts + 1
       from staff s
      where s.id = p.staff_id and p.id in (
              select id from product_sales
               where ${due}
                 and coalesce(sale_ref, ref) in (
                       select g from (select coalesce(sale_ref, ref) as g, min(sync_after) as a from product_sales where ${due} group by 1 order by a limit $3) d)
               for update skip locked)
      returning p.*, s.display_name as staff_name`,
    [new Date(now), new Date(now + SALES.lockMin * saleMinuteMs()), SALES.batch],
  );
  const sales = new Map<string, typeof rows>();
  for (const r of [...rows].sort((a, b) => +new Date(a.sync_after) - +new Date(b.sync_after) || a.ref.length - b.ref.length || (a.ref < b.ref ? -1 : 1))) {
    const key = r.sale_ref ?? r.ref;
    sales.set(key, [...(sales.get(key) ?? []), r]);
  }
  const list = [...sales.entries()];
  for (const [i, [ref, lines]] of list.entries()) {
    if (Date.now() >= stopAt) {
      const ids = list.slice(i).flatMap(([, ls]) => ls.map((x) => x.id));
      await q(`update product_sales set sync_status = 'queued', sync_locked = null, sync_attempts = greatest(sync_attempts - 1, 0) where id = any($1::uuid[])`, [ids]);
      res.left = list.length - i;
      break;
    }
    const ids = lines.map((x) => x.id);
    const first = lines[0];
    const attempts = Math.max(...lines.map((x) => x.sync_attempts));
    try {
      const out = await send(
        {
          ref,
          barber: { ref: first.staff_id, name: first.staff_name.slice(0, 80) },
          mode: first.mode,
          items: lines.map((r) => ({ productId: r.shop_product_id, variant: r.shop_variant, qty: r.qty, unitCents: r.unit_cents })),
        },
        env,
      );
      await q(`update product_sales set sync_status = 'synced', shop_order_ref = $2, synced_at = $3, sync_locked = null, sync_error = null where id = any($1::uuid[])`, [ids, out.orderNumber, new Date(now)]);
      res.sent++;
    } catch (e) {
      const error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      // the shop said no to this sale itself: trying again will not change that
      const final = (e instanceof ShopError && (e.code === "unknown_product" || e.code === "bad_request")) || attempts >= SALES.maxAttempts;
      if (final) {
        await q(`update product_sales set sync_status = 'failed', sync_locked = null, sync_error = $2 where id = any($1::uuid[])`, [ids, error]);
        res.failed++;
      } else {
        await q(`update product_sales set sync_status = 'queued', sync_locked = null, sync_after = $2, sync_error = $3 where id = any($1::uuid[])`, [ids, new Date(now + 2 ** attempts * saleMinuteMs()), error]);
        res.retry++;
      }
    }
  }
  return res;
}
