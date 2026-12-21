/**
 * GET /<locale>/manifest.webmanifest: the client app's web app manifest
 * (docs/apps.md). The booking site, added to the home screen: it opens on
 * the booking page in the language it was added in, where the device
 * already remembers the client's visit, name and last choice.
 *
 *   - One app whatever the language: the id is "/" in all three.
 *   - scope "/": the three languages share no narrower address. On the
 *     client address (SITE_URL, src/lib/hosts.ts) that is the whole host,
 *     and the staff app lives on its own one, so an Android phone can
 *     install both.
 *   - Its own icons (white tower on black), so it is never mistaken for
 *     the staff app (/b/manifest.webmanifest, dark tower on white).
 *
 * Another business (docs/multi-business.md, M4) has its own app:
 * /<slug>/<locale>/manifest.webmanifest, with `id` and `scope` "/<slug>/",
 * its own name and its own icons (src/app/[biz]/icon). A client with two
 * installed sees two icons. REMPIRE keeps "/" for both, so the apps
 * already installed stay as they are.
 *
 * related_applications names the app itself, in each language it can be
 * added in: Chrome on Android then tells a page whether it is installed
 * (getInstalledRelatedApps, src/app/b/use-install.ts), and the install line
 * hides where it is (Dim, 21.12.2026). prefer_related_applications stays
 * unset (false): it never stops Chrome from offering this app.
 *
 * Linked from every client page (src/app/[biz]/[locale]/layout.tsx).
 */
import { brandOf, rebrand } from "@/lib/brand";
import { defaultSlug } from "@/lib/default-slug";
import { isLocale, LOCALES, type Locale } from "@/lib/i18n";
import { publicBusiness } from "@/lib/public-business";

const NAME: Record<Locale, { name: string; description: string }> = {
  ru: { name: "REMPIRE · Онлайн-запись", description: "Запись в барбершоп REMPIRE, Mardi 1, Таллин" },
  et: { name: "REMPIRE · Broneeri aeg", description: "REMPIRE barbershopi broneerimine, Mardi 1, Tallinn" },
  en: { name: "REMPIRE · Book a visit", description: "Book a visit at REMPIRE barbershop, Mardi 1, Tallinn" },
};

const OTHER: Record<Locale, (name: string) => { name: string; description: string }> = {
  ru: (n) => ({ name: `${n} · Онлайн-запись`, description: `Онлайн-запись: ${n}` }),
  et: (n) => ({ name: `${n} · Broneeri aeg`, description: `Broneeri aeg: ${n}` }),
  en: (n) => ({ name: `${n} · Book a visit`, description: `Book a visit: ${n}` }),
};

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ biz: defaultSlug(), locale }));
}

/** The app's own manifests, one per language: what it may have been installed from. */
const selfApps = (base: string) => LOCALES.map((l) => ({ platform: "webapp", url: `${base}/${l}/manifest.webmanifest` }));

const json = (manifest: unknown) =>
  new Response(JSON.stringify(manifest), {
    headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });

export async function GET(_request: Request, ctx: RouteContext<"/[biz]/[locale]/manifest.webmanifest">) {
  const { biz, locale } = await ctx.params;
  if (!isLocale(locale)) return new Response("Not found", { status: 404 });
  if (biz !== defaultSlug()) return other(biz, locale);
  return json({
    id: "/",
    name: NAME[locale].name,
    short_name: "REMPIRE",
    description: NAME[locale].description,
    lang: locale,
    start_url: `/${locale}`,
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    // the start-up screen: all black, the icon's own black around the tower (Dim, 20.11); once the
    // page is up, its theme-color (#f2f2f2, layout.tsx) takes over the status bar
    background_color: "#000000",
    theme_color: "#000000",
    icons: [
      { src: "/icons/app-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/app-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/app-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    related_applications: selfApps(""),
  });
}

/**
 * Another business's: rendered when first asked and kept, as REMPIRE's is
 * built once. No connection() here: this route is static (generateStaticParams),
 * and a production build refuses a request-time call in it (DYNAMIC_SERVER_USAGE,
 * a 500); publicBusiness is "use cache" under the tag biz:<slug>, which
 * «Добавить бизнес» and «Настройки» drop, so a new name or logo shows.
 */
async function other(slug: string, locale: Locale): Promise<Response> {
  const b = await publicBusiness(slug);
  if (!b) return new Response("Not found", { status: 404 });
  const name = (b.locationName.trim() || b.name).slice(0, 60);
  const n = rebrand(OTHER[locale](name), brandOf(b, b.logo));
  const bg = b.brand_colour ?? "#1f1f1f";
  return json({
    id: `/${slug}/`,
    name: n.name,
    short_name: name.slice(0, 24),
    description: n.description,
    lang: locale,
    start_url: `/${slug}/${locale}`,
    scope: `/${slug}/`,
    display: "standalone",
    orientation: "portrait",
    background_color: bg,
    theme_color: bg,
    icons: [
      { src: `/${slug}/icon/192`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `/${slug}/icon/512`, sizes: "512x512", type: "image/png", purpose: "any" },
      { src: `/${slug}/icon/m512`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    related_applications: selfApps(`/${slug}`),
  });
}
