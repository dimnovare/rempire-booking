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
import { listCommission, rateOn, setCommission } from "@/lib/billing/commission";
import { buildDraft, invoiceById, invoiceLines, issueInvoice, updateDraftLine } from "@/lib/billing/invoices";
import { receiverForStaff } from "@/lib/billing/parties";
import { monthStatement } from "@/lib/billing/statement";
import { closeDb, query } from "@/lib/db";
import { newRef, recordSale, reverseSale } from "@/lib/sales";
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

describe("setting a % and the recount (C2)", () => {
  // the middle of March 2027: the 1st of this month is the earliest start day
  const NOW = at("2027-03-15", "12:00");
  const sales = async () =>
    query<{ id: string; staff_id: string; mode: string; qty: number; commission_bp: number; commission_cents: number; reverses_id: string | null }>(
      "select id, staff_id, mode, qty, commission_bp, commission_cents, reverses_id from product_sales order by created_at, qty desc",
    );
  const audits = () => query<{ entity: string; entity_id: string; action: string; before: unknown; after: unknown }>("select entity, entity_id, action, before, after from audit where action = 'commission' order by id");
  const draftOf = async (staff: string, month: string) => {
    const recv = (await receiverForStaff(query, demo.staff[staff]))!;
    const d = await buildDraft(biz, recv.id, month, owner);
    if (!d.ok || !d.id) throw new Error("no draft");
    return d.id;
  };

  it("refuses a start day before the 1st of this month, and what is not a %, a day or a barber of ours", async () => {
    expect(await setCommission(biz, demo.staff.valentin, 2000, "2027-02-28", owner, NOW)).toEqual({ ok: false, code: "too_early" });
    expect(await setCommission(biz, demo.staff.valentin, 5001, "2027-03-01", owner, NOW)).toEqual({ ok: false, code: "invalid" });
    expect(await setCommission(biz, demo.staff.valentin, -1, "2027-03-01", owner, NOW)).toEqual({ ok: false, code: "invalid" });
    expect(await setCommission(biz, demo.staff.valentin, 17.5, "2027-03-01", owner, NOW)).toEqual({ ok: false, code: "invalid" });
    expect(await setCommission(biz, demo.staff.valentin, 2000, "2027-02-30", owner, NOW)).toEqual({ ok: false, code: "invalid" });
    expect(await setCommission(biz, demo.staff.valentin, 2000, "01.03.2027", owner, NOW)).toEqual({ ok: false, code: "invalid" });
    // more than a year ahead is a typo
    expect(await setCommission(biz, demo.staff.valentin, 2000, "2028-04-01", owner, NOW)).toEqual({ ok: false, code: "invalid" });
    expect(await setCommission(biz, "not-an-id", 2000, "2027-03-01", owner, NOW)).toEqual({ ok: false, code: "invalid" });
    expect(await setCommission(biz, "00000000-0000-4000-8000-000000000000", 2000, "2027-03-01", owner, NOW)).toEqual({ ok: false, code: "invalid" });
    expect(await query("select 1 from staff_commission")).toEqual([]);
    expect(await audits()).toEqual([]);
    // the edges: the 1st of this month and 0 % are fine
    expect(await setCommission(biz, demo.staff.valentin, 0, "2027-03-01", owner, NOW)).toEqual({ ok: true, recounted: 0 });
    expect(await setCommission(biz, demo.staff.slava, 5000, "2028-03-15", owner, NOW)).toEqual({ ok: true, recounted: 0 });
  });

  it("refuses to reach into a month already on an issued invoice of that barber, and changes nothing (Review Focus 3)", async () => {
    await sell("valentin", at("2027-03-02", "12:00"), "client", 2);
    // Renat invoiced March early («Собрать черновики» for this month, then «Выставить»)
    const inv = await draftOf("valentin", "2027-03");
    expect(await issueInvoice(biz, inv, owner, at("2027-03-10", "10:00"))).toMatchObject({ ok: true });
    const before = { sales: await sales(), lines: await invoiceLines(query, inv), invoice: await invoiceById(query, biz.id, inv) };
    expect(await setCommission(biz, demo.staff.valentin, 2000, "2027-03-01", owner, NOW)).toEqual({ ok: false, code: "invoiced" });
    // inside the invoice's period even after its last sale
    expect(await setCommission(biz, demo.staff.valentin, 2000, "2027-03-14", owner, NOW)).toEqual({ ok: false, code: "invoiced" });
    expect({ sales: await sales(), lines: await invoiceLines(query, inv), invoice: await invoiceById(query, biz.id, inv) }).toEqual(before);
    expect(await query("select 1 from staff_commission")).toEqual([]);
    expect(await audits()).toEqual([]);
    // after the invoice's period it is fine, and so is another barber this month
    expect(await setCommission(biz, demo.staff.valentin, 2000, "2027-04-01", owner, NOW)).toEqual({ ok: true, recounted: 0 });
    expect(await setCommission(biz, demo.staff.slava, 2000, "2027-03-01", owner, NOW)).toEqual({ ok: true, recounted: 0 });
  });

  it("is not stopped by last month's issued invoice", async () => {
    await sell("valentin", at("2027-02-20", "12:00"));
    const feb = await draftOf("valentin", "2027-02");
    expect(await issueInvoice(biz, feb, owner, at("2027-03-01", "10:00"))).toMatchObject({ ok: true });
    await sell("valentin", at("2027-03-02", "12:00"));
    expect(await setCommission(biz, demo.staff.valentin, 2000, "2027-03-01", owner, NOW)).toEqual({ ok: true, recounted: 1 });
    const [febSale, marSale] = await sales();
    expect(febSale).toMatchObject({ commission_bp: 1700, commission_cents: 423 });
    expect(marSale).toMatchObject({ commission_bp: 2000, commission_cents: 498 });
  });

  it("from the 1st of this month: recounts that barber's client sales since then, a minus row with its sale, and an open draft's lines follow", async () => {
    const febSale = await sell("valentin", at("2027-02-27", "12:00"));
    const two = await sell("valentin", at("2027-03-02", "12:00"), "client", 2);
    const self = await sell("valentin", at("2027-03-03", "12:00"), "self");
    const wrong = await sell("valentin", at("2027-03-04", "12:00"));
    const his = await sell("slava", at("2027-03-02", "12:00"), "client", 2);
    if (!febSale.ok || !two.ok || !self.ok || !wrong.ok || !his.ok) throw new Error("not sold");
    const minus = await reverseSale(biz, wrong.sale.id, owner);
    if (!minus.ok) throw new Error("not reversed");
    // reverseSale dates its minus row by the wall clock: the day after its sale, as it would be
    await query("update product_sales set created_at = $2 where id = $1", [minus.id, new Date(at("2027-03-05", "10:00"))]);
    // March's draft, made early: it bills February's sale too (not billed yet)
    const inv = await draftOf("valentin", "2027-03");
    const slavaInv = await draftOf("slava", "2027-03");
    const slavaBefore = { lines: await invoiceLines(query, slavaInv), invoice: await invoiceById(query, biz.id, slavaInv) };

    expect(await setCommission(biz, demo.staff.valentin, 2000, "2027-03-01", owner, NOW)).toEqual({ ok: true, recounted: 2 });

    const byId = new Map((await sales()).map((r) => [r.id, r]));
    // before the start day: untouched
    expect(byId.get(febSale.sale.id)).toMatchObject({ commission_bp: 1700, commission_cents: 423 });
    // 20 % of 2 × 24,90 € and of 24,90 €; the minus row mirrors its sale
    expect(byId.get(two.sale.id)).toMatchObject({ commission_bp: 2000, commission_cents: 996 });
    expect(byId.get(wrong.sale.id)).toMatchObject({ commission_bp: 2000, commission_cents: 498 });
    expect(byId.get(minus.id)).toMatchObject({ qty: -1, commission_bp: 2000, commission_cents: -498 });
    // for himself: nothing, whatever his %
    expect(byId.get(self.sale.id)).toMatchObject({ commission_bp: 0, commission_cents: 0 });
    // another barber's sale and draft stay as they were
    expect(byId.get(his.sale.id)).toMatchObject({ commission_bp: 1700, commission_cents: 847 });
    expect({ lines: await invoiceLines(query, slavaInv), invoice: await invoiceById(query, biz.id, slavaInv) }).toEqual(slavaBefore);

    // the draft's lines follow their sales, and its totals are the lines'
    const lines = await invoiceLines(query, inv);
    const line = (saleId: string) => lines.find((l) => l.saleId === saleId)!;
    expect(line(febSale.sale.id)).toMatchObject({ qty: 1, unitCents: -423, discountCents: 0, grossCents: -423 });
    expect(line(two.sale.id)).toMatchObject({ qty: 1, unitCents: -996, discountCents: 0, grossCents: -996 });
    expect(line(wrong.sale.id)).toMatchObject({ qty: 1, unitCents: -498, grossCents: -498 });
    expect(line(minus.id)).toMatchObject({ qty: -1, unitCents: -498, grossCents: 498 });
    // and their words name the % they are counted with
    expect(line(febSale.sale.id).text).toMatch(/^Vahendustasu 17 %: /);
    expect(line(two.sale.id).text).toMatch(/^Vahendustasu 20 %: .+, 2 × 24,90 € \/ Commission$/);
    expect(line(minus.id).text).toMatch(/^Vahendustasu 20 %: .+ \(return\)$/);
    for (const l of lines) expect(l.netCents + l.vatCents).toBe(l.grossCents);
    const total = (await invoiceById(query, biz.id, inv))!;
    expect(total.grossCents).toBe(lines.reduce((n, l) => n + l.grossCents, 0));
    expect(total.netCents).toBe(lines.reduce((n, l) => n + l.netCents, 0));
    expect(total.vatCents).toBe(lines.reduce((n, l) => n + l.vatCents, 0));
    // the month's statement reads the sales as they are now
    expect(await monthStatement(query, biz, demo.staff.valentin, "2027-03")).toMatchObject({ commissionCents: 996 });

    // one audit row for the barber, old and new, and one for the draft that followed
    expect(await audits()).toEqual([
      { entity: "invoice", entity_id: inv, action: "commission", before: null, after: { lines: 3, staffId: demo.staff.valentin, validFrom: "2027-03-01" } },
      { entity: "staff", entity_id: demo.staff.valentin, action: "commission", before: { bp: 1700, percent: "17 %" }, after: { bp: 2000, percent: "20 %", validFrom: "2027-03-01", recounted: 2 } },
    ]);
  });

  it("keeps a share Renat typed into a draft line himself", async () => {
    const r = await sell("valentin", at("2027-03-02", "12:00"));
    if (!r.ok) throw new Error("not sold");
    const inv = await draftOf("valentin", "2027-03");
    const typed = (await invoiceLines(query, inv)).find((l) => l.saleId === r.sale.id)!;
    expect(await updateDraftLine(biz, typed.id, { text: typed.text, qty: 1, unitCents: -500, discountCents: 0 }, owner)).toEqual({ ok: true });
    expect(await setCommission(biz, demo.staff.valentin, 2000, "2027-03-01", owner, NOW)).toEqual({ ok: true, recounted: 1 });
    expect((await sales())[0]).toMatchObject({ commission_bp: 2000, commission_cents: 498 });
    expect((await invoiceLines(query, inv)).find((l) => l.saleId === r.sale.id)).toMatchObject({ text: typed.text, unitCents: -500, grossCents: -500 });
  });

  it("keeps the history from–to; the same day again replaces that day's %", async () => {
    expect(await setCommission(biz, demo.staff.valentin, 1700, "2027-01-04", owner, at("2027-01-04", "09:00"))).toEqual({ ok: true, recounted: 0 });
    // set ahead in February, for March
    expect(await setCommission(biz, demo.staff.valentin, 2000, "2027-03-01", owner, at("2027-02-20", "09:00"))).toEqual({ ok: true, recounted: 0 });
    const row = async () => (await listCommission(query, biz, NOW)).find((r) => r.staffId === demo.staff.valentin);
    expect(await row()).toMatchObject({
      bp: 2000,
      validFrom: "2027-03-01",
      history: [
        { bp: 2000, from: "2027-03-01", to: null },
        { bp: 1700, from: "2027-01-04", to: "2027-02-28" },
      ],
    });
    // a typo on the same day: one row, the new %
    await sell("valentin", at("2027-03-02", "12:00"));
    expect(await setCommission(biz, demo.staff.valentin, 2100, "2027-03-01", owner, NOW)).toEqual({ ok: true, recounted: 1 });
    expect((await row())?.history).toEqual([
      { bp: 2100, from: "2027-03-01", to: null },
      { bp: 1700, from: "2027-01-04", to: "2027-02-28" },
    ]);
    expect((await sales())[0]).toMatchObject({ commission_bp: 2100, commission_cents: 523 });
    expect((await audits()).at(-1)).toMatchObject({ before: { bp: 2000, percent: "20 %" }, after: { bp: 2100, percent: "21 %", validFrom: "2027-03-01", recounted: 1 } });
  });

  it("recounts only up to a % already set for a later day", async () => {
    expect(await setCommission(biz, demo.staff.valentin, 2500, "2027-03-10", owner, at("2027-03-01", "09:00"))).toEqual({ ok: true, recounted: 0 });
    await sell("valentin", at("2027-03-05", "12:00"));
    await sell("valentin", at("2027-03-12", "12:00"));
    expect((await sales()).map((r) => r.commission_bp)).toEqual([1700, 2500]);
    expect(await setCommission(biz, demo.staff.valentin, 2000, "2027-03-01", owner, NOW)).toEqual({ ok: true, recounted: 1 });
    expect((await sales()).map((r) => [r.commission_bp, r.commission_cents])).toEqual([
      [2000, 498],
      [2500, 623],
    ]);
  });
});
