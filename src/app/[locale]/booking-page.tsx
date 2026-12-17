/**
 * The booking page as /{locale}, /{locale}/about and /{locale}/barber/{slug}
 * render it: the same flow, read fresh for each request; /about opens with
 * the salon's page on top, /barber/{slug} with that barber's
 * (booking-flow.tsx). Server code only.
 */
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { LogoMark } from "@/components/brand";
import { currentBusiness } from "@/lib/business";
import { loadCatalog } from "@/lib/catalog";
import { clientPushOffered } from "@/lib/client-push";
import { dbConfigured, dbKind, query } from "@/lib/db";
import { COPY, LOCALES, type Locale } from "@/lib/i18n";
import { pushPublicKey } from "@/lib/push";
import { whatsappKinds } from "@/lib/whatsapp";
import { BookingFlow } from "./booking-flow";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export function BookingPage({ locale, searchParams, about = false }: { locale: Locale; searchParams: SearchParams; about?: boolean }) {
  return (
    <Suspense fallback={<Shell locale={locale} text={COPY[locale].loading} />}>
      <Booking locale={locale} searchParams={searchParams} about={about} profile={null} />
    </Suspense>
  );
}

/** The mark, the languages and one line: while loading, or before there is a database. */
function Shell({ locale, text }: { locale: Locale; text: string }) {
  return (
    <main className="app">
      <header className="hd plain">
        <span className="hd-gap" />
        <LogoMark />
        <span className="hd-co">
          <b>REMPIRE</b>
        </span>
        <nav className="langs" aria-label="Language">
          {LOCALES.map((l) => (
            <a key={l} className="rbtn" href={`/${l}`} aria-current={l === locale ? "true" : undefined}>
              {l.toUpperCase()}
            </a>
          ))}
        </nav>
      </header>
      <p className="wait" role="status">
        {text}
      </p>
    </main>
  );
}

/**
 * The flow itself. `profile`: the slug of the barber whose own page is open
 * on top (barber/[slug]/page.tsx, which renders this inside its own
 * Suspense: the slug is known only at request time).
 */
export async function Booking({ locale, searchParams, about, profile }: { locale: Locale; searchParams: SearchParams; about: boolean; profile: string | null }) {
  // every request reads today's barbers and prices
  await connection();
  if (!dbConfigured()) return <Shell locale={locale} text={COPY[locale].noDb} />;
  const business = await currentBusiness();
  if (!business) return <Shell locale={locale} text={COPY[locale].noDb} />;
  const [catalog, sp] = await Promise.all([loadCatalog(query, business.id), searchParams]);
  // a barber who is no longer booked online (an old link): the booking start
  if (profile !== null && !catalog.staff.some((s) => s.slug === profile)) redirect(`/${locale}`);
  return (
    <BookingFlow
      locale={locale}
      catalog={catalog}
      tz={business.timezone}
      horizonDays={business.settings.horizon_days}
      cutoffHours={Math.round(business.settings.cancel_cutoff_min / 60)}
      reminderMin={business.settings.reminder_min}
      demo={dbKind() === "pglite"}
      pushKey={clientPushOffered(business.settings) ? pushPublicKey() : ""}
      // WhatsApp first for reminders on this deployment: the details' reminder line says so (a yes or no, never the env)
      waReminder={whatsappKinds().includes("reminder")}
      // ?b=<slug>: a «book now» button under one barber's photo opens with him picked
      initialBarber={typeof sp.b === "string" ? sp.b : null}
      moving={null}
      about={about}
      profile={profile}
    />
  );
}
