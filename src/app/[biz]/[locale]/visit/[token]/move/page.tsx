/**
 * /{locale}/visit/{token}/move: the client moves his own visit to another
 * time, as REMPIRE's Altegio lets him («Разрешить клиентам переносить записи
 * онлайн», no time limit). It is the booking flow's day and time step alone:
 * the barber and the services stay as booked (docs/client-flow.md).
 *
 * The token is the key, as on the visit page. A visit that is unknown, over
 * or cancelled goes back to its page, which says what can still be done. So
 * does one that is late (src/lib/late.ts; Renat, 23.12.2026), to be asked to
 * call the salon first; «Всё равно перенести» comes back with ?asked=1.
 */
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { brandOf } from "@/lib/brand";
import { businessOfVisitToken, linkBase } from "@/lib/business";
import { loadCatalog } from "@/lib/catalog";
import { dbConfigured, dbKind, query } from "@/lib/db";
import { isLocale } from "@/lib/i18n";
import { isLate } from "@/lib/late";
import { canChange, findVisit } from "@/lib/visits";
import { BookingFlow } from "../../../booking-flow";

export const metadata = { title: "REMPIRE · Visit", referrer: "no-referrer" as const };

// The token is known only at request time, so nothing here awaits params
// outside the Suspense boundary.
export default function MovePage({ params, searchParams }: PageProps<"/[biz]/[locale]/visit/[token]/move">) {
  return (
    <Suspense
      fallback={
        <main className="app">
          <p className="wait" />
        </main>
      }
    >
      <Move params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Move({ params, searchParams }: Pick<PageProps<"/[biz]/[locale]/visit/[token]/move">, "params" | "searchParams">) {
  await connection();
  const [{ locale, token }, sp] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  // the visit's own business (docs/multi-business.md, M4)
  const business = dbConfigured() ? await businessOfVisitToken(token) : null;
  const url = `${linkBase(business)}/${locale}/visit/${encodeURIComponent(token)}`;
  if (!business) redirect(url);
  const [v, catalog] = await Promise.all([findVisit(query, business.id, token), loadCatalog(query, business.id)]);
  // his barber must still be bookable online, or there is no time to offer
  if (!v || !canChange(v, business) || !catalog.staff.some((s) => s.id === v.staffId)) redirect(url);
  // the last two hours: his page asks him to call the salon first (the letters link straight here)
  if (sp.asked !== "1" && isLate(Date.parse(v.startsAt), business.settings)) redirect(`${url}?ask=move`);
  return (
    <BookingFlow
      locale={locale}
      catalog={catalog}
      tz={business.timezone}
      horizonDays={business.settings.horizon_days}
      cutoffHours={Math.round(business.settings.cancel_cutoff_min / 60)}
      lateMin={business.settings.late_change_min}
      reminderMin={business.settings.reminder_min}
      demo={dbKind() === "pglite"}
      pushKey=""
      initialBarber={null}
      brand={brandOf(business, catalog.location.logo || null)}
      base={linkBase(business)}
      moving={{ token, staffId: v.staffId, services: v.services.map((s) => s.serviceId), start: Date.parse(v.startsAt), url }}
    />
  );
}
