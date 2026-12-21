/**
 * The sender's address, for the limits per address (reviews, online
 * bookings, the client's own move, staff logins), and never kept in clear.
 */
import { createHmac } from "node:crypto";
import type { Querier } from "./db";

type Env = Record<string, string | undefined>;

const firstOf = (v: string | null) => (v ?? "").split(",")[0].trim();

/**
 * The sender's address from a request's headers, the one helper every
 * limit per address reads it with. Vercel's own x-vercel-forwarded-for
 * first: Vercel writes it and no client can. Then x-real-ip and the first
 * x-forwarded-for entry, which Vercel sets too, and which are all a local
 * server (`next dev`, `next start`, the e2e server) has.
 */
export function addressFrom(h: Pick<Headers, "get">): string {
  return (firstOf(h.get("x-vercel-forwarded-for")) || firstOf(h.get("x-real-ip")) || firstOf(h.get("x-forwarded-for"))).slice(0, 64);
}

/** A route's sender (addressFrom). */
export function requestAddress(request: Request): string {
  return addressFrom(request.headers);
}

/**
 * This machine itself: Next's own server puts ::1 or 127.0.0.1 into
 * x-forwarded-for for a local request (`next dev`, `next start`, the e2e
 * server). On Vercel the address is always the client's.
 */
export function isLoopback(ip: string): boolean {
  return /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+|localhost)$/i.test(ip.trim());
}

/**
 * Is this address left out of the limits per address? Only on a machine
 * of our own: no address, or this machine (a local server, the e2e run,
 * the tests). On Vercel (VERCEL=1) never: every request there comes from
 * outside, so an address that looks like this machine, or none at all, is
 * a header to distrust, not a reason to let a script through. No address
 * there is counted as one address of its own.
 */
export function limitExempt(ip: string, env: Env = process.env): boolean {
  if (env.VERCEL === "1") return false;
  return !ip.trim() || isLoopback(ip);
}

/**
 * The address, unreadable: an HMAC of it and the salon's day, keyed with
 * the database's own random key (review_salt, migration 035). The same
 * address gives one hash a day, so a day's rows can be counted, and
 * another the next day.
 */
export async function addressHash(q: Querier, ip: string, day: string): Promise<string> {
  const [row] = await q<{ salt: string }>("select salt from review_salt limit 1");
  if (!row) throw new Error("review_salt is empty: migration 035 makes it");
  return createHmac("sha256", row.salt).update(`${day}\n${ip.trim().toLowerCase()}`).digest("hex");
}
