/**
 * Several businesses under one login (docs/multi-business.md, M1; kickoff
 * decision 39). A login is a person; a membership is his place in one
 * business: role, barber row there, rights, notification switches
 * (060_memberships.sql). The session remembers which business this device
 * has open (sessions.business_id); the switch changes it.
 *
 * Dim's rules (24.11.2026), kept here and in the database:
 *   - only owners see every business: an owner is a member of every
 *     business he owns, added ones included (new-business.ts);
 *   - nobody else adds himself: a membership is made by an owner only
 *     (staff two-businesses, src/lib/admin/staff-places.ts);
 *   - a barber's staff row belongs to the membership's business (the
 *     composite key on staff (id, business_id) refuses any other).
 *
 * No Next.js here: src/lib/auth/current.ts and the actions call these.
 */
import type { BusinessKind } from "../availability";
import type { Querier } from "../db";
import type { Rights } from "./rights";
import { backfillRights, rightsFromRow } from "./rights-store";
import type { Role } from "./sessions";

export type Membership = {
  businessId: string;
  slug: string;
  name: string;
  /** barber, tattoo, beauty, other: its staff word (src/lib/brand.ts) */
  kind: BusinessKind;
  role: Role;
  staffId: string | null;
  /** null only until the business's rights backfill runs (rights-store.ts) */
  rights: Rights | null;
  /** the business's logo (its location's), for the switch's list */
  logo: string | null;
  /** «Добавить бизнес» not finished: the owner's list shows «Черновик» */
  draft: boolean;
};

type Row = {
  business_id: string;
  slug: string;
  name: string;
  kind: BusinessKind;
  role: Role;
  staff_id: string | null;
  rights_preset: string | null;
  rights: string[] | null;
  rights_values: unknown;
  logo: string | null;
  status: string;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const read = (q: Querier, userId: string) =>
  q<Row>(
    `select m.business_id, b.slug, b.name, b.kind, m.role, m.staff_id, m.rights_preset, m.rights, m.rights_values, b.status,
            (select l.logo from locations l where l.business_id = b.id and l.active order by l.sort, l.name limit 1) as logo
       from memberships m join businesses b on b.id = m.business_id
      where m.user_id = $1 and m.active and m.removed_at is null
      order by m.last_used_at desc nulls last, m.created_at, b.name`,
    [userId],
  );

/**
 * The businesses a login works in, the one used last first. A membership
 * whose rights were never written gets its role's set first, as any login
 * read before the rights did (rights-store.ts, backfillRights).
 */
export async function listMemberships(q: Querier, userId: string): Promise<Membership[]> {
  if (!UUID_RE.test(String(userId))) return [];
  let rows = await read(q, userId);
  const missing = [...new Set(rows.filter((r) => !r.rights).map((r) => r.business_id))];
  if (missing.length) {
    for (const id of missing) await backfillRights(q, id);
    rows = await read(q, userId);
  }
  return rows.map((r) => ({
    businessId: r.business_id,
    slug: r.slug,
    name: r.name,
    kind: r.kind ?? "barber",
    role: r.role,
    staffId: r.staff_id,
    rights: rightsFromRow(r),
    logo: r.logo,
    draft: r.status === "draft",
  }));
}

/**
 * Open another business on this device. False (and nothing changes) when the
 * login is not a member of it: nobody reaches a business by naming it.
 * The business becomes the one used last, so the next login opens there.
 */
export async function switchBusiness(q: Querier, sessionId: string, userId: string, businessId: string, now = Date.now()): Promise<boolean> {
  if (!UUID_RE.test(String(businessId)) || !UUID_RE.test(String(sessionId))) return false;
  const hit = await q<{ business_id: string }>(
    `update memberships set last_used_at = $3
      where user_id = $1 and business_id = $2 and active and removed_at is null
      returning business_id`,
    [userId, businessId, new Date(now)],
  );
  if (!hit.length) return false;
  await q("update sessions set business_id = $3 where id = $1 and user_id = $2", [sessionId, userId, businessId]);
  return true;
}

/** The business a slug names, if this login is a member of it (a push link's ?biz=). */
export async function membershipBySlug(q: Querier, userId: string, slug: string): Promise<string | null> {
  const [r] = await q<{ business_id: string }>(
    `select m.business_id from memberships m join businesses b on b.id = m.business_id
      where m.user_id = $1 and b.slug = $2 and m.active and m.removed_at is null`,
    [userId, String(slug ?? "").toLowerCase()],
  );
  return r?.business_id ?? null;
}

/** The owners of a business (their logins), for «every owner becomes an owner of the new one». */
export async function ownersOf(q: Querier, businessId: string): Promise<string[]> {
  const rows = await q<{ user_id: string }>(
    `select m.user_id from memberships m join users u on u.id = m.user_id
      where m.business_id = $1 and m.role = 'owner' and m.active and m.removed_at is null and u.active and u.deleted_at is null`,
    [businessId],
  );
  return rows.map((r) => r.user_id);
}

/**
 * The bell rows this login has not read in each of its other businesses:
 * the switch's dots (docs/multi-business.md, M2). The open business's own
 * rows are the bell's.
 */
export async function unreadElsewhere(q: Querier, userId: string, businessId: string): Promise<Record<string, number>> {
  if (!UUID_RE.test(String(userId))) return {};
  const rows = await q<{ business_id: string; n: number }>(
    `select b.business_id, count(*)::int as n from bell b
       join memberships m on m.user_id = b.user_id and m.business_id = b.business_id and m.active and m.removed_at is null
      where b.user_id = $1 and b.business_id <> $2 and b.read_at is null
      group by b.business_id`,
    [userId, businessId],
  );
  return Object.fromEntries(rows.map((r) => [r.business_id, Number(r.n)]));
}
