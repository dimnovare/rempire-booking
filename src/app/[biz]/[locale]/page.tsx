import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { BookingPage } from "./booking-page";

// The page waits and comes whole: no empty frame first (docs/client-app.md, «From page to page»).
export const instant = false;

export default async function Page({ params, searchParams }: PageProps<"/[biz]/[locale]">) {
  const { biz, locale } = await params;
  if (!isLocale(locale)) notFound();
  return <BookingPage biz={biz} locale={locale} searchParams={searchParams} />;
}
