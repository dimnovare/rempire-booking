/**
 * Round 20, board 5: each barber's own % on a client sale, from a day on
 * (052_staff_commission.sql, src/lib/billing/commission.ts). A barber with
 * no row takes the salon's 17 %; a sale keeps the % it was made with; the
 * % is taken from the shop's price with VAT (the salon's basis «gross-list»,
 * Dim 14.12.2026); a product taken for himself earns nothing. Fake products
 * and people only; the clock is fixed in every test.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { getBusiness, type Business } from "@/lib/availability";
import { listCommission, rateOn } from "@/lib/billing/commission";
import { closeDb, query } from "@/lib/db";
import { newRef, recordSale } from "@/lib/sales";
import { FAKE_PRODUCTS } from "@/lib/shop";
import { zonedToUtc } from "@/lib/tz";
import { freshDemo, type Demo } from "./helpers";

const TZ = "Europe/Tallinn";
const at = (date: string, time: string) => zonedToUtc(date, time, TZ);
// the real thing: sales go to the (fake) shop
const LIVE = { NODE_ENV: "test", VITEST: "true", ALLOW_INDEXING: "yes", SHOP_SALES: "on" } as Record<string, string>;
const paste = FAKE_PRODUCTS[0]; // 24,90 €, purchase 11,50 € without VAT

let demo: Demo;
let biz: Business;
let owner: string;

beforeEach(async () => {
  demo = await freshDemo();
  biz = (await getBusiness(query, "rempire"))!;
  owner = (await query<{ id: string }>("insert into users (business_id, email, role) values ($1, 'owner@example.test', 'owner') returning id", [biz.id]))[0].id;
});
afterAll(closeDb);

/** A barber's % from a day, as the table keeps it (setCommission writes the same row). */
const rate = (staff: string, bp: number, from: string) =>
  query("insert into staff_commission (business_id, staff_id, bp, valid_from, created_by) values ($1, $2, $3, $4::date, $5)", [biz.id, demo.staff[staff], bp, from, owner]);

const sell = (staff: string, now: number, mode: "client" | "self" = "client", qty = 1) =>
  recordSale(biz, demo.staff[staff], null, { ref: newRef(), productId: paste.productId, variant: paste.variant, mode, qty }, now, LIVE);

const stored = async (id: string) =>
  (await query<{ commission_bp: number; commission_basis: string | null; commission_cents: number }>("select commission_bp, commission_basis, commission_cents from product_sales where id = $1", [id]))[0];

describe("the rate of a sale (C1)", () => {
  it("is the salon's 17 % for a barber with no row of his own", async () => {
    expect(biz.settings.commission_bp).toBe(1700);
    expect(await rateOn(query, biz, demo.staff.valentin, "2027-02-28")).toBe(1700);
    // the salon's own % moves the barbers that have none
    expect(await rateOn(query, { ...biz, settings: { ...biz.settings, commission_bp: 1500 } }, demo.staff.valentin, "2027-02-28")).toBe(1500);
  });

  it("is his own from the row's day on, and the one before until the day before", async () => {
    await rate("valentin", 2000, "2027-03-01");
    expect(await rateOn(query, biz, demo.staff.valentin, "2027-02-28")).toBe(1700);
    expect(await rateOn(query, biz, demo.staff.valentin, "2027-03-01")).toBe(2000);
    expect(await rateOn(query, biz, demo.staff.valentin, "2027-12-31")).toBe(2000);
    // another barber is not touched
    expect(await rateOn(query, biz, demo.staff.slava, "2027-03-01")).toBe(1700);
    await rate("valentin", 2500, "2027-06-01");
    expect(await rateOn(query, biz, demo.staff.valentin, "2027-05-31")).toBe(2000);
    expect(await rateOn(query, biz, demo.staff.valentin, "2027-06-01")).toBe(2500);
  });

  it("stores the barber's own % on a client sale, and its cents from the price with VAT", async () => {
    await rate("valentin", 2000, "2027-03-01");
    const mine = await sell("valentin", at("2027-03-02", "12:00"), "client", 2);
    const his = await sell("slava", at("2027-03-02", "12:00"), "client", 2);
    if (!mine.ok || !his.ok) throw new Error("not sold");
    // 20 % of 2 × 24,90 € (the shop's price, VAT inside) = 9,96 €
    expect(mine.sale.commissionCents).toBe(996);
    expect(await stored(mine.sale.id)).toEqual({ commission_bp: 2000, commission_basis: "gross-list", commission_cents: 996 });
    // the salon's 17 % for the barber without his own: 8,47 €
    expect(await stored(his.sale.id)).toEqual({ commission_bp: 1700, commission_basis: "gross-list", commission_cents: 847 });
  });

  it("takes the % of the salon's day the sale was made on, not the UTC one", async () => {
    await rate("valentin", 2000, "2027-03-01");
    // 00:30 on the 1st in Tallinn is still the 28th in UTC
    const early = await sell("valentin", at("2027-03-01", "00:30"));
    const late = await sell("valentin", at("2027-02-28", "23:30"));
    if (!early.ok || !late.ok) throw new Error("not sold");
    expect(await stored(early.sale.id)).toMatchObject({ commission_bp: 2000, commission_cents: 498 });
    expect(await stored(late.sale.id)).toMatchObject({ commission_bp: 1700, commission_cents: 423 });
  });

  it("stores 0 on a product taken for himself, whatever his %", async () => {
    await rate("valentin", 2000, "2027-03-01");
    const r = await sell("valentin", at("2027-03-02", "12:00"), "self");
    if (!r.ok) throw new Error("not sold");
    expect(r.sale).toMatchObject({ mode: "self", unitCents: 1426, commissionCents: 0 });
    expect(await stored(r.sale.id)).toEqual({ commission_bp: 0, commission_basis: null, commission_cents: 0 });
  });

  it("lists every working barber with his % now, since when, what comes next and the history", async () => {
    await rate("valentin", 1700, "2027-01-04");
    await rate("valentin", 2000, "2027-03-01");
    await rate("slava", 2500, "2027-04-01");
    const list = await listCommission(query, biz, at("2027-03-15", "12:00"));
    const working = await query<{ id: string }>("select id from staff where business_id = $1 and active", [biz.id]);
    expect(list.map((r) => r.staffId).sort()).toEqual(working.map((s) => s.id).sort());
    expect(list.find((r) => r.staffId === demo.staff.valentin)).toMatchObject({
      name: "Valentin Nachinov",
      bp: 2000,
      validFrom: "2027-03-01",
      next: null,
      history: [
        { bp: 2000, from: "2027-03-01", to: null },
        { bp: 1700, from: "2027-01-04", to: "2027-02-28" },
      ],
    });
    // a % set for later is not today's: the salon's until then
    expect(list.find((r) => r.staffId === demo.staff.slava)).toMatchObject({ bp: 1700, validFrom: null, next: { bp: 2500, from: "2027-04-01" }, history: [{ bp: 2500, from: "2027-04-01", to: null }] });
    expect(list.find((r) => r.staffId === demo.staff.milena)).toMatchObject({ bp: 1700, validFrom: null, next: null, history: [] });
  });
});
