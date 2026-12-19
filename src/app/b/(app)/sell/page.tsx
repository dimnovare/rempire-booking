/**
 * /b/sell «Продать» (Phase C, C3 and C7): scan, search or photograph a shop
 * product, to a client or for himself, see the price and his 17 % before
 * the tap, and undo within a few minutes. Today's sales are under it, each
 * with its time, and the day's count and sum (round 22, board 17).
 */
import { Suspense } from "react";
import { requireStaff } from "@/lib/auth/current";
import { can } from "@/lib/auth/rights";
import { rateOn } from "@/lib/billing/commission";
import { dbConfigured, query } from "@/lib/db";
import { bpText } from "@/lib/money";
import { listSales, SALES, type Sale } from "@/lib/sales";
import { shopMode } from "@/lib/shop";
import { addDays, startOfDay, todayIn } from "@/lib/tz";
import { Wait } from "../../lang";
import { getB } from "../../lang-server";
import { NoRights } from "../may";
import { Title } from "../title";
import { SellView } from "./sell-view";

export default function SellPage() {
  return (
    <Suspense fallback={<Wait />}>
      <Sell />
    </Suspense>
  );
}

async function Sell() {
  const B = await getB();
  if (!dbConfigured()) return <p className="adm-wait">{B.noDb}</p>;
  const { user, business, staff } = await requireStaff();
  // «Проводить продажу товаров»
  if (!can(user, "visit.sell")) return <NoRights />;
  const tz = business.timezone;
  const now = Date.now();
  const today = todayIn(tz, now);
  const sales = await listSales(query, staff.id, new Date(startOfDay(today, tz)), new Date(startOfDay(addDays(today, 1), tz)));
  return (
    <>
      <Title text={B.sell.title} />
      <SellView
        key={staff.id}
        staffId={staff.id}
        now={now}
        tz={tz}
        pct={bpText(await rateOn(query, business, staff.id, today))}
        undoMin={SALES.undoMin}
        maxQty={SALES.maxQty}
        demo={shopMode() === "fake"}
        today={todayOf(sales)}
      />
    </>
  );
}

/** Today's sales, one each with its products (rows of one sale share its ref; newest first, its products in order). */
function todayOf(sales: Sale[]) {
  const by = new Map<string, Sale[]>();
  for (const s of sales) by.set(s.saleRef, [...(by.get(s.saleRef) ?? []), s]);
  return [...by.entries()].map(([ref, rows]) => ({
    ref,
    lines: rows.map((s) => ({ name: s.name, qty: s.qty })),
    mode: rows[0].mode,
    totalCents: rows.reduce((n, s) => n + s.totalCents, 0),
    commissionCents: rows.reduce((n, s) => n + s.commissionCents, 0),
    status: rows[0].status,
    sync: rows[0].syncStatus,
    noPurchase: rows.some((s) => s.noPurchase),
    at: rows[0].createdAt,
    reversal: rows[0].reversesId !== null,
  }));
}
