/**
 * The business REMPIRE's old addresses mean (BUSINESS_SLUG, default
 * "rempire"). No imports: the client pages read it too.
 */
export const defaultSlug = (env: Record<string, string | undefined> = process.env) => (env.BUSINESS_SLUG || "rempire").toLowerCase();
