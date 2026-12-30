/**
 * Which half of the app a host serves (docs/launch.md B3). At the move,
 * clients use booking.rempire.ee and staff use staff.rempire.ee: on Android one
 * address installs one app, so a phone could not hold the client booking
 * and the staff app side by side, and the staff side should never show to
 * clients or search engines.
 *
 * The split is ON only when SITE_URL and STAFF_URL are both set, both are
 * addresses, and their hosts differ (src/lib/site.ts). Then:
 *
 *   SITE_URL's host    "booking": the client pages; /admin and /b go to
 *                      STAFF_URL (308, same path and query).
 *   STAFF_URL's host   "staff": /admin and /b; the client pages go to
 *                      SITE_URL (308, same path and query), and / to the
 *                      staff app's start, /b/start (307: what it opens
 *                      depends on the login).
 *   any other host     "all": everything, exactly as before the split.
 *                      Today's staging address, localhost and Vercel's
 *                      *.vercel.app previews, so links already sent keep
 *                      working.
 *
 * Off, every host is "all". The API, Next's own files and every file with
 * an extension (manifests, icons, service workers, letter pictures) never
 * pass the proxy's matcher, so they are served on every host.
 *
 * Several businesses later (docs/multi-business.md, M4): this same function
 * learns the business too, from `business_hosts` rows (other businesses'
 * own domains) and PLATFORM_HOST. REMPIRE's own two hosts stay the ones
 * SITE_URL and STAFF_URL name.
 *
 * No Next.js here: src/proxy.ts and the route handlers call it.
 */
import { START_PATH } from "./auth/cookie";
import { PREVIEW_BOTS } from "./indexing";
import { urlFrom } from "./site";

type Env = Record<string, string | undefined>;

export type HostRole = "booking" | "staff" | "all";

/** The client address and the staff address while the split is on; null when it is off. */
export function splitHosts(env: Env = process.env): { booking: URL; staff: URL } | null {
  // both must be real addresses: a typo in either keeps one address for everything
  const booking = urlFrom(env.SITE_URL);
  const staff = urlFrom(env.STAFF_URL);
  if (!booking || !staff || booking.host.toLowerCase() === staff.host.toLowerCase()) return null;
  return { booking, staff };
}

/** What the host a request came to serves. `host` is the request's, with its port if it has one. */
export function hostRole(host: string | null | undefined, env: Env = process.env): HostRole {
  const split = splitHosts(env);
  const h = (host ?? "").trim().toLowerCase();
  if (!split || !h) return "all";
  if (h === split.booking.host.toLowerCase()) return "booking";
  if (h === split.staff.host.toLowerCase()) return "staff";
  return "all";
}

/**
 * The address a request came to, with the host from its Host header. When
 * self-hosted (`next dev`, `next start`), Next writes its own hostname
 * (localhost) into request.url and nextUrl whatever host was asked for;
 * on Vercel the two agree. The path and query are request.url's.
 */
export function requestUrlOf(request: { url: string; headers: Headers }): URL {
  const url = new URL(request.url);
  const host = request.headers.get("host")?.trim();
  if (!host) return url;
  try {
    // the name and the port both: a Host without a port has none
    const asked = new URL(`${url.protocol}//${host}`);
    url.hostname = asked.hostname;
    url.port = asked.port;
  } catch {
    /* an odd Host: the URL's own stays */
  }
  return url;
}

/** The admin and the barber app: the staff half's page paths. */
export const isStaffPath = (pathname: string) => pathname === "/admin" || pathname.startsWith("/admin/") || pathname === "/b" || pathname.startsWith("/b/");

/**
 * Where a page request goes instead, when it came to the wrong half's host;
 * null when it is served here. Only for the paths the proxy sees (pages):
 * the API and files never ask.
 */
export function hostRedirect(url: URL, env: Env = process.env): { to: URL; status: 307 | 308 } | null {
  const split = splitHosts(env);
  if (!split) return null;
  const role = hostRole(url.host, env);
  if (role === "all") return null;
  const staff = isStaffPath(url.pathname);
  if (role === "booking") return staff ? { to: new URL(url.pathname + url.search, split.staff), status: 308 } : null;
  if (staff) return null;
  // the staff address alone opens the staff app, as its installed icon does
  if (url.pathname === "/") return { to: new URL(START_PATH, split.staff), status: 307 };
  return { to: new URL(url.pathname + url.search, split.booking), status: 308 };
}

/**
 * The origin for a link of one half, built while answering a request: that
 * half's own address when the request came to one of the two split hosts,
 * else the request's own origin (today's staging address, localhost, a
 * preview), so a flow that started there also ends there.
 */
export function originFor(half: "booking" | "staff", requestUrl: URL, env: Env = process.env): string {
  const split = splitHosts(env);
  if (!split || hostRole(requestUrl.host, env) === "all") return requestUrl.origin;
  return split[half].origin;
}

/**
 * robots.txt on the staff address: nothing there is for search engines, even
 * after the move. Only the messengers may look, for a pasted link's title
 * and picture (src/lib/staff-preview.ts); every page still says noindex.
 */
export const STAFF_ROBOTS = `User-agent: *\nDisallow: /\n\n${PREVIEW_BOTS.map((b) => `User-agent: ${b}\n`).join("")}Allow: /\n`;

/* ---------- several businesses (docs/multi-business.md, M4) ---------- */

/**
 * The neutral booking domain, for later: the booking app sold to other
 * salons under a name of its own, every business at `<PLATFORM_HOST>/<slug>`
 * (round 16, «address»). Unset for now (Dim, 18.12.2026): Renat's other
 * businesses live under REMPIRE's own booking address, `<SITE_URL>/<slug>`.
 * Once set, it wins for every business but the default one.
 */
export function platformHost(env: Env = process.env): string | null {
  const raw = (env.PLATFORM_HOST ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return /^[a-z0-9.-]+(?::\d+)?$/.test(raw) && raw.includes(".") ? raw : raw.startsWith("localhost:") || raw.startsWith("127.0.0.1:") ? raw : null;
}

/** What a host serves, the neutral booking domain included. */
export type HostKind = HostRole | "platform";

export function hostKind(host: string | null | undefined, env: Env = process.env): HostKind {
  const h = (host ?? "").trim().toLowerCase();
  const p = platformHost(env);
  if (p && h === p) return "platform";
  return hostRole(host, env);
}

/** The slug of the business whose own address a host is: REMPIRE's client host (SITE_URL, while split). Null: none. */
export function ownHostSlug(host: string | null | undefined, env: Env = process.env): string | null {
  return hostKind(host, env) === "booking" ? (env.BUSINESS_SLUG || "rempire").toLowerCase() : null;
}

/**
 * The origin a business's client links are built on: the default business
 * (REMPIRE) on SITE_URL, as today. Every other on the neutral domain once
 * PLATFORM_HOST is set; until then on REMPIRE's booking address (SITE_URL),
 * or on the request's own address on a host that serves everything
 * (staging, localhost, a preview).
 */
export function bookingOriginFor(slug: string, requestUrl: URL | null, env: Env = process.env): string {
  if (slug === (env.BUSINESS_SLUG || "rempire").toLowerCase()) return requestUrl ? originFor("booking", requestUrl, env) : siteOrigin(env);
  const p = platformHost(env);
  if (p) return `${p.startsWith("localhost") || p.startsWith("127.") ? "http" : "https"}://${p}`;
  if (requestUrl && hostKind(requestUrl.host, env) === "all") return requestUrl.origin;
  return siteOrigin(env);
}

/** The name of the address a client's page is on, for a code's SMS (src/lib/booking-code.ts, codeLine): no scheme, no port. */
export const codeSite = (slug: string, requestUrl: URL | null, env: Env = process.env): string => new URL(bookingOriginFor(slug, requestUrl, env)).hostname.toLowerCase();

const siteOrigin = (env: Env) => urlFrom(env.SITE_URL)?.origin ?? (env.NODE_ENV === "development" ? "http://localhost:3400" : "https://rempire-booking.diipsolutions.eu");

/** A business's own booking link: `<origin>/<slug>` (the default business's is its origin itself). */
export function bookingLinkFor(slug: string, requestUrl: URL | null, env: Env = process.env): string {
  const origin = bookingOriginFor(slug, requestUrl, env);
  return slug === (env.BUSINESS_SLUG || "rempire").toLowerCase() ? origin : `${origin}/${slug}`;
}

const LOCALE_SEG = /^(ru|et|en)$/;
const SLUG_SEG = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){1,38}[a-z0-9]$/;

export type ClientRoute =
  | { kind: "next" }
  | { kind: "rewrite"; pathname: string }
  | { kind: "redirect"; pathname: string }
  | { kind: "home" }
  | { kind: "not-found" };

/**
 * Where a client page's path goes, by the host it came to (src/proxy.ts).
 * `lang` is the browser's language, for a path that names none.
 *
 *   REMPIRE's booking host (SITE_URL's, while split) and any other host
 *     (staging, localhost, previews): /ru/… is the default business, as
 *     now; /<slug>/<lang>/… another business; /<slug> alone gets a
 *     language; anything else gets a language in front, as today. Renat's
 *     other businesses live here until the neutral domain exists (Dim,
 *     18.12.2026). A slug never takes a first part REMPIRE uses
 *     (RESERVED_SLUGS in src/lib/business.ts).
 *   The neutral host (PLATFORM_HOST): /<slug>/… is that business, /<slug>
 *     alone gets the browser's language, a bare / is a plain page with no
 *     business on it. REMPIRE's old /ru there is nobody's.
 */
export function clientRoute(pathname: string, host: string | null | undefined, lang: string, env: Env = process.env): ClientRoute {
  const kind = hostKind(host, env);
  const def = (env.BUSINESS_SLUG || "rempire").toLowerCase();
  const parts = pathname.split("/");
  const first = parts[1] ?? "";
  const second = parts[2];
  if (kind === "platform") {
    if (pathname === "/") return { kind: "home" };
    if (!SLUG_SEG.test(first) || LOCALE_SEG.test(first)) return { kind: "not-found" };
    if (second === undefined || second === "") return { kind: "redirect", pathname: `/${first}/${lang}` };
    return LOCALE_SEG.test(second) || second === "icon" ? { kind: "next" } : { kind: "redirect", pathname: `/${first}/${lang}${pathname.slice(first.length + 1)}` };
  }
  if (LOCALE_SEG.test(first)) return { kind: "rewrite", pathname: `/${def}${pathname}` };
  // a business's pages, and its icons (src/app/[biz]/icon); REMPIRE's own slug in front is a link Next drew for an icon
  if (SLUG_SEG.test(first) && second !== undefined && (LOCALE_SEG.test(second) || second === "icon")) return { kind: "next" };
  if (SLUG_SEG.test(first) && (second === undefined || second === "") && first !== def && !RESERVED_FIRST.has(first)) return { kind: "redirect", pathname: `/${first}/${lang}` };
  return { kind: "redirect", pathname: `/${lang}${pathname === "/" ? "" : pathname}` };
}

/** First path parts that are REMPIRE's own pages under a language, never a business (/about → /ru/about). */
const RESERVED_FIRST = new Set(["about", "privacy", "barber", "visit", "q"]);

/**
 * The plain page of the neutral domain's bare address: no business on it
 * (docs/multi-business.md: «A bare / shows a plain page with no business
 * on it»). noindex like everything on staging.
 */
export const PLATFORM_HOME_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Online booking</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:#f2f2f2;color:#2b3134}main{max-width:28rem;padding:24px;text-align:center}h1{font-size:20px;margin:0 0 8px}</style></head><body><main><h1>Online booking</h1><p>Open the booking link your salon gave you.</p><p lang="ru">Откройте ссылку на запись, которую вам дал салон.</p><p lang="et">Avage salongi antud broneerimislink.</p></main></body></html>`;
