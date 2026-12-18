/**
 * Which business a request is for (docs/multi-business.md, M1 and M4).
 *
 *   - The admin and the barber app: the session's own (src/lib/auth/current.ts,
 *     sessionBusiness). Never here.
 *   - The client pages and their API: the business the address names.
 *     REMPIRE's old addresses (/ru, /v/<token>, the barber links) name none
 *     and mean the default business, BUSINESS_SLUG (default "rempire", as
 *     in the demo seed and the Altegio import). Every other business has its
 *     link under its slug: /<slug>/ru on the neutral booking domain
 *     (PLATFORM_HOST), and on any host that is not one business's own.
 *   - A visit's link (/v/<token>, the visit page, its API): the visit's own
 *     business, whatever the address.
 */
import { getBusiness, getBusinessById, type Business } from "./availability";
import { hashToken } from "./booking";
import { query, type Querier } from "./db";

import { defaultSlug } from "./default-slug";

export { defaultSlug };

/** The default business (REMPIRE). */
export async function defaultBusiness(q: Querier = query): Promise<Business | null> {
  return getBusiness(q, defaultSlug());
}

/** Kept for the code that still means «the default business» (tools, tests). */
export const currentBusiness = defaultBusiness;

/**
 * The business a client address names: its slug, or none (REMPIRE's old
 * addresses) for the default. A draft is returned too: its pages show
 * «Запись скоро откроется», its API books nothing (isBookable).
 */
export async function requestBusiness(slug?: string | null, q: Querier = query): Promise<Business | null> {
  const s = String(slug ?? "").trim().toLowerCase();
  if (!s || s === defaultSlug()) return defaultBusiness(q);
  if (!SLUG_RE.test(s) || isReservedSlug(s)) return null;
  return getBusiness(q, s);
}

/** A business clients may book: open («Открыть запись»). */
export const isBookable = (b: Pick<Business, "status"> | null | undefined): boolean => !!b && b.status !== "draft";

/** The business of a visit's link (an SMS's /v/<token>, a letter's visit page): its own, never the address's. */
export async function businessOfVisitToken(token: string, q: Querier = query): Promise<Business | null> {
  if (!/^[A-Za-z0-9_-]{16,100}$/.test(token)) return null;
  const [r] = await q<{ business_id: string }>(
    `select a.business_id from appointments a
      where a.id = (select id from appointments where manage_token_hash = $1
                    union all select appointment_id from visit_links where token_hash = $1 limit 1)`,
    [hashToken(token)],
  );
  return r ? getBusinessById(q, r.business_id) : null;
}

/**
 * The start of a client page's path for a business: "" for the default one
 * (REMPIRE's addresses stay /ru, /ru/about, …), "/<slug>" for any other.
 */
export const linkBase = (b: Pick<Business, "slug"> | null | undefined): string => (!b || b.slug === defaultSlug() ? "" : `/${b.slug}`);

/** A business's slug: lower-case Latin letters, digits and single hyphens, 3–40 long. */
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){1,38}[a-z0-9]$/;

/**
 * Paths a business may never be called: this app's own (admin, b, v, api,
 * icons, the folders in public/, …), REMPIRE's pages that work without a
 * language (/about → /ru/about), the languages, and a few a client could
 * mistake for the platform's (docs/multi-business.md, review focus 3).
 * Another business's link sits on REMPIRE's own address (<SITE_URL>/<slug>),
 * so a slug here would take a path REMPIRE uses; tests/business-routing.test.ts
 * walks src/app and public/ to keep this list whole.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  "admin", "b", "v", "api", "icons", "_next", "static", "public", "assets", "fonts", "brand", "barbers",
  "ru", "et", "en", "lv", "lt", "fi", "de", "uk",
  "login", "logout", "start", "install", "app", "apps", "staff", "team", "book", "booking", "bookings",
  "www", "mail", "help", "support", "about", "privacy", "terms", "legal", "status", "health", "robots", "sitemap",
  "manifest", "sw", "favicon", "icon", "apple-icon", "og", "cron", "webhooks", "visit", "q", "barber", "new", "test", "demo",
]);

export const isReservedSlug = (s: string): boolean => RESERVED_SLUGS.has(String(s).toLowerCase());
