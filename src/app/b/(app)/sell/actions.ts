"use server";

/**
 * «Продать» (Phase C, C3 and C7). The product, its price and stock always
 * come from the shop (src/lib/shop.ts: the fake shop while SHOP_API_URL is
 * unset); booking keeps only what was sold, at the price of that moment.
 * Every action is the barber's own: requireStaff() decides whose column.
 *
 * Rights (src/lib/auth/rights.ts): «Проводить продажу товаров» for the
 * page and its searches, «Создание товарных транзакций» for a sale,
 * «Редактирование товарных транзакций» to take one back.
 */
import { refresh } from "next/cache";
import { requireStaff } from "@/lib/auth/current";
import { can } from "@/lib/auth/rights";
import type { Business } from "@/lib/availability";
import { rateOn } from "@/lib/billing/commission";
import { query } from "@/lib/db";
import { commissionFor } from "@/lib/money";
import { recordSales, SALES, undoSale, unitPriceFor, productTitle } from "@/lib/sales";
import { identifyPhoto, lookupBarcode, searchProducts, ShopError, type ShopProduct } from "@/lib/shop";
import { localParts, todayIn } from "@/lib/tz";
import { barberLang } from "../../lang-server";

export type SellProduct = {
  productId: string;
  variant: string;
  title: string;
  photo: string | null;
  stock: number | null;
  /** the shop price, VAT inside */
  clientCents: number;
  /** what one unit for himself costs (purchase price with VAT), or null */
  selfCents: number | null;
  /** the test run: no purchase price in the shop, so for himself it is 0 €, marked */
  selfNoPurchase: boolean;
  /** the barber's share of one unit, unrounded: the sheet rounds qty × it as the server does */
  shareCents: number;
};

export type Found = { ok: true; items: SellProduct[] } | { ok: false; code: "shop_down" | "bad_request" };

/** His own % today (round 20: each barber his own, else the salon's), for the share the sheet shows. */
const myRate = (business: Business, staffId: string) => rateOn(query, business, staffId, todayIn(business.timezone));

function view(business: Business, p: ShopProduct, bp: number): SellProduct {
  // commissionFor rounds; the unrounded share per unit lets the sheet show qty × it exactly as the server will
  const per = commissionFor({ qty: 1_000_000, unitCents: p.priceCents, listCents: p.priceCents, vatBp: p.vatBp, basis: business.settings.commission_basis, bp }) / 1_000_000;
  return {
    productId: p.productId,
    variant: p.variant,
    title: productTitle(p),
    photo: p.photo,
    stock: p.stock,
    clientCents: p.priceCents,
    selfCents: unitPriceFor(p, "self"),
    selfNoPurchase: p.purchaseCents == null,
    shareCents: per,
  };
}

const failed = (e: unknown): Found => ({ ok: false, code: e instanceof ShopError && e.code === "bad_request" ? "bad_request" : "shop_down" });

export async function searchAction(q: string): Promise<Found> {
  const { user, business, staff } = await requireStaff();
  if (!can(user, "visit.sell")) return { ok: false, code: "bad_request" };
  try {
    const bp = await myRate(business, staff.id);
    const items = await searchProducts(String(q ?? "").slice(0, 80), 12, process.env, await barberLang());
    return { ok: true, items: items.map((p) => view(business, p, bp)) };
  } catch (e) {
    return failed(e);
  }
}

export async function barcodeAction(code: string): Promise<Found> {
  const { user, business, staff } = await requireStaff();
  if (!can(user, "visit.sell")) return { ok: false, code: "bad_request" };
  const c = String(code ?? "").replace(/\s/g, "").slice(0, 64);
  if (!/^[0-9A-Za-z-]{4,64}$/.test(c)) return { ok: true, items: [] };
  try {
    const [p, bp] = await Promise.all([lookupBarcode(c), myRate(business, staff.id)]);
    return { ok: true, items: p ? [view(business, p, bp)] : [] };
  } catch (e) {
    return failed(e);
  }
}

/**
 * The photo camera is open: the shop wakes up while the barber aims. After a
 * quiet spell its first answer took two seconds more than the next
 * (staging, 27.12.2026). Its answer is not used, and a failure is nobody's news.
 */
export async function wakeShopAction(): Promise<void> {
  const { user } = await requireStaff();
  if (!can(user, "visit.sell")) return;
  await searchProducts("rempire", 1).catch(() => null);
}

/** C7: a photo or a screenshot, downscaled on the phone, matched by the shop's AI. */
export async function photoAction(dataUrl: string): Promise<Found> {
  const { user, business, staff } = await requireStaff();
  if (!can(user, "visit.sell")) return { ok: false, code: "bad_request" };
  try {
    const [items, bp] = await Promise.all([identifyPhoto(String(dataUrl ?? "")), myRate(business, staff.id)]);
    return { ok: true, items: items.slice(0, 3).map((p) => view(business, p, bp)) };
  } catch (e) {
    // in Vercel's log: the barber sees only that the shop does not answer
    console.error("[sell] photo:", e instanceof Error ? e.message : "failed");
    return failed(e);
  }
}

/** `line`: which product of the sale the answer is about (counted from 0). */
export type SellDone =
  | { ok: true; ref: string; replay: boolean }
  | { ok: false; code: "invalid" | "not_found" | "shop_down" | "no_purchase_price"; line?: number }
  | { ok: false; code: "price_changed"; unitCents: number; line?: number };

/** One product of the sale, with the price the phone showed for it. */
export type SellLineIn = { productId: string; variant: string; qty: number; expectCents: number };

/**
 * One sale: its products, all to the client or all for himself (Dim,
 * 19.12.2026, A). The phone made `ref`: the same tap sent twice is one sale.
 * A page from before sends one product without `lines`.
 */
export async function sellAction(input: { ref: string; mode: "client" | "self"; lines?: SellLineIn[] } & Partial<SellLineIn>): Promise<SellDone> {
  const { user, business, staff } = await requireStaff();
  if (!can(user, "visit.sell.create")) return { ok: false, code: "invalid" };
  const sent: Partial<SellLineIn>[] = Array.isArray(input?.lines) ? input.lines : [input ?? {}];
  const r = await recordSales(business, staff.id, user.id, {
    ref: String(input?.ref ?? ""),
    mode: input?.mode === "self" ? "self" : "client",
    // one more than may go, so too many is said, not cut
    lines: sent.slice(0, SALES.maxLines + 1).map((l) => ({
      productId: String(l?.productId ?? ""),
      variant: String(l?.variant ?? ""),
      qty: Number(l?.qty),
      expectCents: Number.isFinite(Number(l?.expectCents)) ? Number(l?.expectCents) : null,
    })),
  });
  if (r.ok) {
    refresh();
    return { ok: true, ref: r.sales[0].saleRef, replay: r.replay === true };
  }
  if (r.code === "price_changed") return { ok: false, code: "price_changed", unitCents: r.unitCents, line: r.line };
  if (r.code === "shop_down") return { ok: false, code: "shop_down" };
  return { ok: false, code: r.code, line: r.line };
}

export async function undoAction(ref: string): Promise<{ ok: true } | { ok: false; code: "not_found" | "too_late" }> {
  const { user, business, staff } = await requireStaff();
  // with the period «today», only a sale made today is taken back
  const [sale] = await query<{ created_at: Date }>("select created_at from product_sales where (sale_ref = $1 or (sale_ref is null and ref = $1)) and staff_id = $2 limit 1", [String(ref ?? ""), staff.id]);
  const made = sale ? { date: localParts(new Date(sale.created_at).getTime(), business.timezone).date, today: todayIn(business.timezone) } : {};
  if (!can(user, "visit.sell.edit", made)) return { ok: false, code: "not_found" };
  const r = await undoSale(staff.id, String(ref ?? ""), user.id);
  if (r.ok) refresh();
  return r;
}
