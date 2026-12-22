/**
 * A visit booked from the salon's own website (tracker b-tab, Dim 21.12.2026).
 *
 * The website opens the booking in a new tab, and that tab should go away
 * once the client is done. Its «Записаться» buttons add `from=site` to the
 * address (they open us with `rel="noreferrer"`, so the referrer cannot
 * tell). The page remembers the mark for the tab (sessionStorage, which a
 * tab keeps for itself) and takes it out of the address, so a copied link
 * does not carry it. Once the visit is booked and the client has been still
 * for a few seconds, the tab closes by itself where the browser allows it,
 * and otherwise goes back to the website (no button: Dim 22.12.2026).
 *
 * No React here: the booking page and the tests call the same code.
 */

/** sessionStorage key: this tab was opened from the salon's website. */
export const FROM_SITE_KEY = "rmp-from-site";

/** The address without its `from=site` mark, and whether it had one. Other marks and the path stay as they are. */
export function takeFromSite(href: string): { fromSite: boolean; rest: string } {
  const url = new URL(href);
  if (url.searchParams.get("from") !== "site") return { fromSite: false, rest: url.pathname + url.search + url.hash };
  url.searchParams.delete("from");
  return { fromSite: true, rest: url.pathname + url.search + url.hash };
}

/**
 * The salon's website («Контакты → Сайт») as an address to go back to: as
 * typed when it starts with http(s), with https:// before a bare name like
 * «rempire.ee»; null when it is empty or anything else.
 */
export function websiteUrl(website: string | null | undefined): string | null {
  const w = (website ?? "").trim();
  if (!w || /\s/.test(w)) return null;
  const typed = /^[a-z][a-z0-9+.-]*:/i.test(w) ? w : `https://${w}`;
  try {
    const url = new URL(typed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname.includes(".")) return null;
    return url.href;
  } catch {
    return null;
  }
}
