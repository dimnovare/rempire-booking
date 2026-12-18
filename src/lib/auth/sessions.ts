/**
 * Staff sessions. The browser keeps a random token in an httpOnly cookie;
 * the database keeps only its sha-256 (sessions.token_hash). A session ends
 * after SESSION_IDLE_DAYS without use, on «Log out», or when the user is
 * switched off.
 *
 * No Next.js here: src/lib/auth/current.ts reads the cookie and calls these.
 */
import { randomBytes } from "node:crypto";
import { hashToken } from "../booking";
import type { Querier } from "../db";
import type { Rights } from "./rights";
import { listMemberships, type Membership } from "./memberships";

export type Role = "owner" | "admin" | "staff";

export type StaffUser = {
  id: string;
  /** the business this device has open (sessions.business_id): the active membership's */
  businessId: string;
  email: string;
  name: string;
  /** role, barber and rights: the active membership's (060_memberships.sql) */
  role: Role;
  staffId: string | null;
  locale: string;
  hasPassword: boolean;
  sessionId: string;
  /** what this login may do (src/lib/auth/rights.ts): ask can(user, right), never the role */
  rights: Rights;
  /** every business this login works in, the open one included, the one used last first */
  businesses: Membership[];
};

/** Days of no use before a session ends. The barber app stays logged in. */
export const SESSION_IDLE_DAYS = 90;
const DAY = 86_400_000;
const TOKEN_RE = /^[A-Za-z0-9_-]{30,100}$/;

/**
 * A new session opens the business the login used last (memberships.last_used_at).
 * `businessId`: a login page of one business's own address asks for that one,
 * if the login is a member of it.
 */
export async function createSession(q: Querier, userId: string, meta: { userAgent?: string; ip?: string; businessId?: string } = {}, now = Date.now()): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const places = await listMemberships(q, userId);
  const open = places.find((m) => m.businessId === meta.businessId) ?? places[0];
  await q(
    `insert into sessions (user_id, token_hash, created_at, last_seen_at, expires_at, user_agent, ip, business_id)
     values ($1, $2, $3, $3, $4, $5, $6, $7)`,
    [userId, hashToken(token), new Date(now), new Date(now + SESSION_IDLE_DAYS * DAY), String(meta.userAgent ?? "").slice(0, 300), String(meta.ip ?? "").slice(0, 64), open?.businessId ?? null],
  );
  await q("update users set last_login_at = $2 where id = $1", [userId, new Date(now)]);
  if (open) await q("update memberships set last_used_at = $3 where user_id = $1 and business_id = $2", [userId, open.businessId, new Date(now)]);
  return token;
}

type Row = {
  session_id: string;
  expires_at: Date;
  last_seen_at: Date;
  session_business: string | null;
  id: string;
  email: string;
  name: string;
  locale: string;
  has_password: boolean;
};

/**
 * The user behind a cookie token, or null. A used session slides forward (at most once an hour).
 *
 * The business is the session's own while the login is still a member of
 * it. When it is not any more (the owner took him out of it, or switched
 * his login off there), the session moves to the business he used last
 * among those he still has, quietly: his next tap lands there, never on an
 * error (docs/multi-business.md, review focus 4). No business left: no
 * session.
 */
export async function readSession(q: Querier, token: string | null | undefined, now = Date.now()): Promise<StaffUser | null> {
  if (!token || !TOKEN_RE.test(token)) return null;
  const [r] = await q<Row>(
    `select s.id as session_id, s.expires_at, s.last_seen_at, s.business_id as session_business,
            u.id, u.email, u.name, u.locale, (u.password_hash is not null) as has_password
       from sessions s join users u on u.id = s.user_id
      where s.token_hash = $1 and s.revoked_at is null and u.active`,
    [hashToken(token)],
  );
  if (!r || new Date(r.expires_at).getTime() <= now) return null;
  const places = await listMemberships(q, r.id);
  const open = places.find((m) => m.businessId === r.session_business) ?? places[0];
  if (!open?.rights) return null;
  if (open.businessId !== r.session_business) await q("update sessions set business_id = $2 where id = $1", [r.session_id, open.businessId]);
  if (now - new Date(r.last_seen_at).getTime() > 3_600_000) {
    await q("update sessions set last_seen_at = $2, expires_at = $3 where id = $1", [r.session_id, new Date(now), new Date(now + SESSION_IDLE_DAYS * DAY)]);
  }
  return {
    id: r.id,
    businessId: open.businessId,
    email: r.email,
    name: r.name,
    role: open.role,
    staffId: open.staffId,
    locale: r.locale,
    hasPassword: r.has_password,
    sessionId: r.session_id,
    rights: open.rights,
    businesses: places,
  };
}

export async function revokeSession(q: Querier, token: string | null | undefined): Promise<void> {
  if (!token || !TOKEN_RE.test(token)) return;
  await q("update sessions set revoked_at = now() where token_hash = $1 and revoked_at is null", [hashToken(token)]);
}

/** Every session of a user but `keepSessionId` (a password change logs the other devices out). */
export async function revokeOtherSessions(q: Querier, userId: string, keepSessionId: string | null): Promise<void> {
  await q("update sessions set revoked_at = now() where user_id = $1 and revoked_at is null and ($2::uuid is null or id <> $2::uuid)", [userId, keepSessionId]);
}

/** Who may open Renat's admin. A barber gets the barber app (Phase B). */
export const canUseAdmin = (u: Pick<StaffUser, "role"> | null): boolean => u?.role === "owner" || u?.role === "admin";
