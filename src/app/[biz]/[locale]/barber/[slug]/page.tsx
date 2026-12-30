/**
 * /{locale}/barber/{slug}: a barber's own page, as the address the booking
 * page gives it when the «i» on his row opens it (booking-flow.tsx). Opened
 * by this address (a reload, a shared link), the booking start is under it;
 * a barber who is not booked online any more goes to the booking start.
 */
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { isLocale } from "@/lib/i18n";
import { Booking } from "../../booking-page";

type Props = PageProps<"/[biz]/[locale]/barber/[slug]">;

// The page waits and comes whole: no empty frame first (docs/client-app.md, «From page to page»).
export const instant = false;

export default async function Page({ params, searchParams }: Props) {
  await connection();
  const { biz, locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  return <Booking biz={biz} locale={locale} searchParams={searchParams} about={false} profile={slug} />;
}
