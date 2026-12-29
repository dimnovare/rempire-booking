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
import { brandOf, initialOf, rebrand, type Brand } from "@/lib/brand";
import { defaultSlug } from "@/lib/default-slug";
import { isBookable, linkBase, requestBusiness } from "@/lib/business";
import { loadCatalog } from "@/lib/catalog";
import { clientPushTells } from "@/lib/client-push";
import { dbConfigured, dbKind, query } from "@/lib/db";
import { COPY, LOCALES, type Locale } from "@/lib/i18n";
import { keptVisit } from "@/lib/kept-visit";
import { pushPublicKey } from "@/lib/push";
import { whatsappKinds } from "@/lib/whatsapp";
import { BookingFlow } from "./booking-flow";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export function BookingPage({ biz, locale, searchParams, about = false }: { biz: string; locale: Locale; searchParams: SearchParams; about?: boolean }) {
  return (
    <Suspense fallback={<Shell biz={biz} locale={locale} text={COPY[locale].loading} />}>
      <Booking biz={biz} locale={locale} searchParams={searchParams} about={about} profile={null} />
    </Suspense>
  );
}

/**
 * The mark, the languages and one line: while loading, before there is a
 * database, and for a business still being set up («Запись скоро
 * откроется», docs/multi-business.md review focus 5). REMPIRE's mark and
 * name for REMPIRE; another business's own name and letter, never REMPIRE's.
 */
function Shell({ biz, locale, text, brand = null }: { biz: string; locale: Locale; text: string; brand?: Brand | null }) {
  const other = biz !== defaultSlug();
  const name = brand?.name ?? (other ? "" : "REMPIRE");
  const base = other ? `/${biz}` : "";
  return (
    <main className="app">
      <header className="hd plain">
        <span className="hd-gap" />
        {other ? <LogoMark src={brand?.logoUrl ?? ""} alt={name} initial={name ? initialOf(name) : "•"} /> : <LogoMark />}
        <span className="hd-co">
          <b>{name}</b>
        </span>
        <nav className="langs" aria-label="Language">
          {LOCALES.map((l) => (
            <a key={l} className="rbtn" href={`${base}/${l}`} aria-current={l === locale ? "true" : undefined}>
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
export async function Booking({ biz, locale, searchParams, about, profile }: { biz: string; locale: Locale; searchParams: SearchParams; about: boolean; profile: string | null }) {
  // every request reads today's barbers and prices
  await connection();
  if (!dbConfigured()) return <Shell biz={biz} locale={locale} text={COPY[locale].noDb} />;
  const business = await requestBusiness(biz);
  if (!business) return <Shell biz={biz} locale={locale} text={COPY[locale].noDb} />;
  const [catalog, sp] = await Promise.all([loadCatalog(query, business.id), searchParams]);
  const brand = brandOf(business, catalog.location.logo || null);
  // a business still being set up: the soon page, never an error and never a booking
  if (!isBookable(business)) return <Shell biz={biz} locale={locale} brand={{ ...brand, name: catalog.location.name.trim() || business.name }} text={rebrand(COPY[locale], brand).soon} />;
  const base = linkBase(business);
  // a barber who is no longer booked online (an old link): the booking start
  if (profile !== null && !catalog.staff.some((s) => s.slug === profile)) redirect(`${base}/${locale}`);
  const [tells, kept] = await Promise.all([clientPushTells(query, business.id), keptVisit(query, business, locale)]);
  return (
    <BookingFlow
      brand={brand}
      base={base}
      locale={locale}
      catalog={catalog}
      tz={business.timezone}
      horizonDays={business.settings.horizon_days}
      cutoffHours={Math.round(business.settings.cancel_cutoff_min / 60)}
      lateMin={business.settings.late_change_min}
      reminderMin={business.settings.reminder_min}
      demo={dbKind() === "pglite"}
      pushKey={tells ? pushPublicKey() : ""}
      pushTells={tells}
      kept={kept}
      // WhatsApp first for reminders on this deployment: the details' reminder line says so (a yes or no, never the env)
      waReminder={whatsappKinds().includes("reminder")}
      // ?b=<slug>: a «book now» button under one barber's photo opens with him picked
      initialBarber={typeof sp.b === "string" ? sp.b : null}
      // ?s=<service ids>: with ?b=, a visit repeated («Повторить», a cancelled visit's notification): straight to the times
      initialServices={typeof sp.s === "string" ? sp.s.split(",").slice(0, 10) : []}
      moving={null}
      about={about}
      profile={profile}
    />
  );
}
