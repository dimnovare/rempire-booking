/**
 * /{locale}/window?b=<barber>: the booking inside a window that a website
 * opens over its own page (public/booking-window.js, docs/booking-window.md).
 * The same flow; the barber was chosen on the website, so it starts at the
 * services.
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { BookingPage } from "../booking-page";

export const instant = false;

// the booking page is the one to be found
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function Page({ params, searchParams }: PageProps<"/[biz]/[locale]/window">) {
  const { biz, locale } = await params;
  if (!isLocale(locale)) notFound();
  return <BookingPage biz={biz} locale={locale} searchParams={searchParams} win />;
}
