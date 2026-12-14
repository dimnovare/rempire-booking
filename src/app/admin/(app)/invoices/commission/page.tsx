/**
 * /admin/invoices/commission «Процент с продаж» (round 20, design board 5;
 * docs/superpowers/specs/2026-12-14-round20-design.md § 5): every working
 * barber with his % on the products he sells to a client, since when, and
 * a sheet to change it from a day on (src/lib/billing/commission.ts). The
 * salon's % for new barbers stays editable on top (saveMoneyAction, the
 * same switch as «Настройки»). The owner's alone, as the salon's % is.
 */
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requireInvoices } from "@/lib/auth/current";
import { listCommission } from "@/lib/billing/commission";
import { dbConfigured, query } from "@/lib/db";
import { todayIn } from "@/lib/tz";
import { Title, Wait } from "../../../lang";
import { getA } from "../../../lang-server";
import { CommissionView } from "./commission-view";

export default function CommissionPage() {
  return (
    <main className="iv-page">
      <Suspense fallback={<Wait />}>
        <Loaded />
      </Suspense>
    </main>
  );
}

async function Loaded() {
  const A = await getA();
  if (!dbConfigured()) return <p className="adm-wait">{A.noDb}</p>;
  // «Счета и компании», and the owner's own page (as requireOwner sends anyone else back)
  const { user, business } = await requireInvoices();
  if (user.role !== "owner") redirect("/admin");
  const rows = await listCommission(query, business);
  const s = business.settings;
  return (
    <>
      <Title text={A.comm.title} />
      <CommissionView rows={rows} today={todayIn(business.timezone)} money={{ commission_bp: s.commission_bp, commission_basis: s.commission_basis, billing_day: s.billing_day }} />
    </>
  );
}
