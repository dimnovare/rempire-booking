/**
 * A business's link (booking.rempire.ee/<slug>) and a barber's page name: the
 * rules both sides need. Nothing here reaches the database, so the browser
 * can use it too («Добавить бизнес» fills the link from the name as it is
 * typed; the server still checks it is free).
 */

const TRANSLIT: Record<string, string> = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "i", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ы: "y", э: "e", ю: "yu", я: "ya", õ: "o", ä: "a", ö: "o", ü: "u", š: "s", ž: "z" };

/** "Jevgeni Hair" → "jevgeni-hair"; Cyrillic is transliterated. */
export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .split("")
      .map((c) => TRANSLIT[c] ?? c)
      .join("")
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "x"
  );
}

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
  "manifest", "sw", "favicon", "icon", "apple-icon", "og", "cron", "webhooks", "visit", "q", "barber", "new", "test", "demo", "window", "booking-window",
]);

export const isReservedSlug = (s: string): boolean => RESERVED_SLUGS.has(String(s).toLowerCase());

/** The link a name starts from: «Massage Studio» → massage-studio; a name under three letters gets «-studio». */
export function slugBase(name: string): string {
  let s = slugify(name).slice(0, 36).replace(/-+$/g, "");
  if (s.length < 3) s = `${s || "studio"}-studio`.replace(/^-/, "");
  return s;
}

/**
 * The link a name gives before anyone asks the server: the base, or its
 * «-2» when the base is reserved (test, admin, …). Whether it is free only
 * the server knows (src/lib/admin/new-business.ts, suggestSlug), which goes
 * on the same way: base, base-2, base-3…
 */
export function slugFromName(name: string): string {
  const s = slugBase(name);
  return isReservedSlug(s) ? `${s}-2` : s;
}
