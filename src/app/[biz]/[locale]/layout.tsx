import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { hostKind } from "@/lib/hosts";
import type { CSSProperties } from "react";
import { brandOf, rebrand } from "@/lib/brand";
import { defaultSlug } from "@/lib/default-slug";
import { isLocale, LOCALES, type Locale } from "@/lib/i18n";
import { robotsMeta } from "@/lib/indexing";
import { OG_CARDS, OG_SIZE } from "@/lib/og-cards";
import { publicBusiness } from "@/lib/public-business";
import { siteUrl } from "@/lib/site";
import "../../globals.css";

// Inter, the face of the booking widget Renat's clients know (docs/brand.md,
// «Booking look»). Served from this app's own domain, Cyrillic included.
const body = Inter({ subsets: ["latin", "latin-ext", "cyrillic"], display: "swap", variable: "--font-body" });

// Title, description and the link-preview card (/api/og/<locale>) per language.
const META: Record<Locale, { title: string; description: string; og: string }> = {
  ru: { title: "REMPIRE · Онлайн-запись", description: "Барбершоп REMPIRE, Mardi 1, Таллин. Выберите барбера, услугу и время.", og: "ru_RU" },
  et: { title: "REMPIRE · Broneeri aeg", description: "REMPIRE barbershop, Mardi 1, Tallinn. Vali barber, teenus ja aeg.", og: "et_EE" },
  en: { title: "REMPIRE · Book a visit", description: "REMPIRE barbershop, Mardi 1, Tallinn. Pick a barber, a service and a time.", og: "en_GB" },
};

// Another business (docs/multi-business.md, M3–M4): its own name and address, never REMPIRE's.
const OTHER: Record<Locale, { title: string; pick: string }> = {
  ru: { title: "Онлайн-запись", pick: "Выберите барбера, услугу и время." },
  et: { title: "Broneeri aeg", pick: "Vali barber, teenus ja aeg." },
  en: { title: "Book a visit", pick: "Pick a barber, a service and a time." },
};

export async function generateMetadata({ params }: LayoutProps<"/[biz]/[locale]">): Promise<Metadata> {
  const { biz, locale: raw } = await params;
  const locale: Locale = isLocale(raw) ? raw : "ru";
  if (biz !== defaultSlug()) return otherMetadata(biz, locale);
  const m = META[locale];
  return {
    metadataBase: siteUrl(),
    title: m.title,
    description: m.description,
    robots: robotsMeta(),
    // the client app (docs/apps.md): the booking site on the home screen
    manifest: `/${locale}/manifest.webmanifest`,
    appleWebApp: { capable: true, title: "REMPIRE", statusBarStyle: "default" },
    // the tower (public/icon.svg, src/app/icons): REMPIRE's own, so another business's pages never carry it
    icons: { icon: [{ url: "/icon.svg", type: "image/svg+xml" }], apple: [{ url: `/${locale}/apple-icon`, sizes: "180x180", type: "image/png" }] },
    openGraph: {
      title: m.title,
      description: m.description,
      siteName: "REMPIRE",
      locale: m.og,
      type: "website",
      url: `/${locale}`,
      images: [{ url: `/api/og/${locale}`, ...OG_SIZE, alt: OG_CARDS[locale].alt, type: "image/png" }],
    },
    twitter: { card: "summary_large_image", images: [`/api/og/${locale}`] },
  };
}

async function otherMetadata(slug: string, locale: Locale): Promise<Metadata> {
  const b = await publicBusiness(slug);
  if (!b) return { robots: robotsMeta() };
  const name = b.locationName.trim() || b.name;
  const brand = brandOf(b, b.logo);
  const o = rebrand(OTHER[locale], brand);
  const title = `${name} · ${o.title}`;
  const description = `${name}${b.address ? `, ${b.address}` : ""}. ${o.pick}`;
  return {
    title,
    description,
    robots: robotsMeta(),
    manifest: `/${slug}/${locale}/manifest.webmanifest`,
    icons: { icon: [{ url: `/${slug}/icon/32`, sizes: "32x32", type: "image/png" }], apple: [{ url: `/${slug}/icon/180`, sizes: "180x180", type: "image/png" }] },
    appleWebApp: { capable: true, title: name, statusBarStyle: "default" },
    openGraph: { title, description, siteName: name, locale: META[locale].og, type: "website" },
  };
}

export const viewport: Viewport = {
  themeColor: "#f2f2f2",
  colorScheme: "light",
  viewportFit: "cover",
};

export async function generateStaticParams() {
  return LOCALES.map((locale) => ({ biz: defaultSlug(), locale }));
}

/** Black or white text on a colour, whichever reads. */
function onColour(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const lum = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  return lum > 150 ? "#111111" : "#ffffff";
}

export default async function RootLayout({ children, params }: LayoutProps<"/[biz]/[locale]">) {
  const { biz, locale } = await params;
  if (!isLocale(locale)) notFound();
  let style: CSSProperties | undefined;
  if (biz !== defaultSlug()) {
    const b = await publicBusiness(biz);
    // no such business: on any host but the neutral booking domain this was REMPIRE's mistyped address
    // («/no-such-page» → «/no-such-page/ru»), so it goes back to REMPIRE's own «Такой страницы нет», as before
    if (!b) {
      const h = await headers();
      if (hostKind(h.get("x-forwarded-host") ?? h.get("host")) !== "platform") redirect(`/${locale}/${biz}`);
      notFound();
    }
    // its one main colour (round 16, «look»), on the main buttons; REMPIRE's own as it is
    if (b.brand_colour) style = { "--primary": b.brand_colour, "--on-primary": onColour(b.brand_colour) } as CSSProperties;
  }
  return (
    <html lang={locale} className={body.variable} style={style}>
      <body>
        {children}
      </body>
    </html>
  );
}
