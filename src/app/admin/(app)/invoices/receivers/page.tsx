/**
 * /admin/invoices/receivers «Получатели»: who REMPIRE invoices, usually a
 * barber's FIE or OÜ, as the invoicing tool's contacts list: a search, the
 * name, the address in three columns, how many invoices. A row opens the
 * receiver's own page. `?new=1` opens «Новый получатель» at once (the
 * desk's tile). No groups.
 *
 * Round 22 (board 16): the barber, his rent now and the invoices beside the
 * name; the address in one column; a barber with no receiver yet has
 * «+ Создать» under the table, the dialog opening with him picked.
 */
import { Suspense } from "react";
import { listStaff } from "@/lib/admin/staff";
import { requireInvoices } from "@/lib/auth/current";
import { invoiceCounts } from "@/lib/billing/events";
import { splitAddress } from "@/lib/billing/list";
import { listIssuers, listReceivers, listRents } from "@/lib/billing/parties";
import { dbConfigured, query } from "@/lib/db";
import { euroText } from "@/lib/money";
import { todayIn } from "@/lib/tz";
import { Title, Wait } from "../../../lang";
import { getA } from "../../../lang-server";
import { ReceiversList } from "./receivers-list";

export default function ReceiversPage({ searchParams }: PageProps<"/admin/invoices/receivers">) {
  return (
    <main className="iv-page">
      <Suspense fallback={<Wait />}>
        <Loaded searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Loaded({ searchParams }: { searchParams: PageProps<"/admin/invoices/receivers">["searchParams"] }) {
  const A = await getA();
  if (!dbConfigured()) return <p className="adm-wait">{A.noDb}</p>;
  const { business } = await requireInvoices();
  const sp = await searchParams;
  const [receivers, counts, staff, issuers, rents] = await Promise.all([listReceivers(query, business.id), invoiceCounts(query, business.id), listStaff(query, business.id), listIssuers(query, business.id), listRents(query, business.id)]);
  // each barber's rent in force today (the rows come newest first)
  const today = todayIn(business.timezone);
  const rentOf = new Map<string, number>();
  for (const r of rents) if (r.validFrom <= today && !rentOf.has(r.staffId)) rentOf.set(r.staffId, r.amountCents);
  // barbers with no receiver yet: the first one is offered for a new one
  const free = staff.filter((s) => s.active && !receivers.some((r) => r.active && r.staffId === s.id));
  return (
    <>
      <Title text={A.inv.receivers} />
      <ReceiversList
        rows={receivers.map((r) => {
          const rent = r.staffId ? rentOf.get(r.staffId) : undefined;
          return { id: r.id, name: r.legalName, contact: r.staffName ?? "", phone: r.phone, person: r.kind === "person", active: r.active, ...splitAddress(r.address), invoices: counts.get(r.id) ?? 0, rent: rent == null ? "" : euroText(rent) };
        })}
        staff={staff.map((s) => ({ id: s.id, name: s.name, active: s.active }))}
        issuers={issuers.filter((i) => i.active).map((i) => ({ id: i.id, name: i.legalName }))}
        defaultStaff={free[0]?.id ?? ""}
        without={free.map((s) => ({ id: s.id, name: s.name }))}
        startNew={sp.new === "1"}
      />
    </>
  );
}
