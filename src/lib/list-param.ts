/**
 * A filter of several values in an address (Dim, 19.12.2026: every filter
 * takes any number of its values): `?status=overdue,issued`, or the name
 * repeated (`?staff=a&staff=b`). Read back as the values once each, in their
 * order, empty ones dropped, at most `max`. A link that still sends one value
 * (`?status=overdue`) reads as a list of one.
 */
export function listParam(v: unknown, max = 50): string[] {
  const parts = (Array.isArray(v) ? v : [v]).flatMap((x) => (typeof x === "string" ? x.split(",") : []));
  const out: string[] = [];
  for (const p of parts) {
    const t = p.trim();
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

/** The values for an address: comma-joined, or nothing when there are none. */
export const listValue = (ids: readonly string[]): string | null => (ids.length ? ids.join(",") : null);
