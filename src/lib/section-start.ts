/**
 * Where the staff app goes after a switch to another business
 * (docs/multi-business.md, M2): the same section's start page, since the
 * ids in the address (a visit, a client, a barber) are the other
 * business's. The address is cut at its first id; what is left is the
 * section's page. Only /admin and /b addresses; anything else is /admin.
 * No imports: the switch (a client component) uses it too.
 */
const ID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+|[A-Za-z0-9_-]{20,})$/i;

export function sectionStart(path: string): string {
  const clean = String(path ?? "").split(/[?#]/)[0];
  const parts = clean.split("/").filter(Boolean);
  if (parts[0] !== "admin" && parts[0] !== "b") return "/admin";
  const keep: string[] = [];
  for (const p of parts) {
    if (ID.test(p)) break;
    keep.push(p);
  }
  return `/${keep.join("/")}`;
}

/** A staff app address to go to after a switch: /admin or /b and under them only. */
export function isStaffPath(to: string): boolean {
  return /^\/(admin|b)(\/[^/\\]|$|\?)/.test(String(to ?? "")) && !String(to).startsWith("//");
}
