/**
 * Who may show our pages in a frame: our own pages only (next.config.ts
 * sends it on every path, with X-Frame-Options: SAMEORIGIN for old
 * browsers). Not «none»: the admin's invoice preview frames its own PDF
 * (src/app/admin/(app)/invoices/[id]/draft-view.tsx).
 */
export const FRAME_ANCESTORS = "frame-ancestors 'self'";

/**
 * A client's file (src/app/admin/(app)/clients/[id]/files/[fileId]/route.ts):
 * nothing in it runs or loads anything, and the framing rule as everywhere.
 * The route sends it and next.config.ts sends it again for that path, so
 * whichever of the two a host keeps, the sandbox stays.
 */
export const CLIENT_FILE_CSP = `default-src 'none'; sandbox; ${FRAME_ANCESTORS}`;
