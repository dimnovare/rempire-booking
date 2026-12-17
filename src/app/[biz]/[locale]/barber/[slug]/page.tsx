/**
 * /{locale}/barber/{slug}: a barber's own page, as the address the booking
 * page gives it when the «i» on his row opens it (booking-flow.tsx). Opened
 * by this address (a reload, a shared link), the booking start is under it;
 * a barber who is not booked online any more goes to the booking start.
 */
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { isLocale } from "@/lib/i18n";
import { Booking } from "../../booking-page";

type Props = PageProps<"/[biz]/[locale]/barber/[slug]">;

// The slug is known only at request time, so nothing here awaits params
// outside the Suspense boundary.
export default function Page({ params, searchParams }: Props) {
  return (
    <Suspense
      fallback={
        <main className="app">
          <p className="wait" />
        </main>
      }
    >
      <Barber params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Barber({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  await connection();
  const { biz, locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  return <Booking biz={biz} locale={locale} searchParams={searchParams} about={false} profile={slug} />;
}
