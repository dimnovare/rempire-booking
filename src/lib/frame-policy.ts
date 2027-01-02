/**
 * Who may show our pages in a frame: our own pages only (next.config.ts
 * sends it on every path, with X-Frame-Options: SAMEORIGIN for old
 * browsers). Not «none»: the admin's invoice preview frames its own PDF
 * (src/app/admin/(app)/invoices/[id]/draft-view.tsx).
 */
export const FRAME_ANCESTORS = "frame-ancestors 'self'";

/**
 * The websites that may open the booking in a window over their own page
 * (docs/booking-window.md): BOOKING_WINDOW_SITES, https origins separated by
 * commas. Unset: none, and nothing changes. Only /{locale}/window may be
 * framed by them; every other page keeps the rule above.
 */
export function windowSites(env: Record<string, string | undefined> = process.env): string[] {
  return (env.BOOKING_WINDOW_SITES ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s));
}
export const windowAncestors = (sites: string[]) => [FRAME_ANCESTORS, ...sites].join(" ");

/**
 * A client's file (src/app/admin/(app)/clients/[id]/files/[fileId]/route.ts):
 * nothing in it runs or loads anything, and the framing rule as everywhere.
 * The route sends it and next.config.ts sends it again for that path, so
 * whichever of the two a host keeps, the sandbox stays.
 */
export const CLIENT_FILE_CSP = `default-src 'none'; sandbox; ${FRAME_ANCESTORS}`;
