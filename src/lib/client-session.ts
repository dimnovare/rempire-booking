/**
 * A client signed in on his own phone: «Мои записи» (Dim, 29.12.2026;
 * docs/client-app.md; migration 068). He types his number, gets a code by
 * SMS (src/lib/booking-code.ts, signInCode), and this browser remembers it.
 * A booking confirmed by such a code signs him in as well (src/app/api/
 * bookings/route.ts), when nobody is signed in there yet.
 *
 * The cookie holds a random token, the database its sha-256. The session
 * holds the NUMBER the code went to, never a client: whose visits it opens
 * is asked each time, by the card that has the number then
 * (src/lib/my-visits.ts). Anyone can book with somebody else's number, so
 * nothing but a code sent to it opens a number's visits.
 *
 * `__Host-` in production: HTTPS only, this host only, path "/", as the
 * staff's cookie (src/lib/auth/cookie.ts). HttpOnly, so no script reads it.
 * One cookie a business: REMPIRE's has no name behind it.
 *
 * iPhone: «Add to Home Screen» copies the site's cookies into the app and
 * nothing else it keeps, so a client signed in in Safari is signed in there
 * too; and the visit cookie below brings the visit just booked along.
 */
import { randomBytes } from "node:crypto";
import type { Business } from "./availability";
import { hashToken } from "./booking";
import type { Querier } from "./db";
import { defaultSlug } from "./default-slug";

const PREFIX = process.env.NODE_ENV === "production" ? "__Host-" : "";
const suffix = (slug: string) => (slug === defaultSlug() ? "" : `_${slug}`);

/** The sign-in's cookie, and the last visit's (its link's token), of one business. */
export const sessionCookie = (slug: string) => `${PREFIX}rb_me${suffix(slug)}`;
export const visitCookie = (slug: string) => `${PREFIX}rb_visit${suffix(slug)}`;

/** Browsers cap a cookie at 400 days; every use within them starts the time again (once a day). */
export const SESSION_DAYS = 400;
const DAY = 86_400_000;

type CookieOptions = { httpOnly: true; secure: boolean; sameSite: "lax"; path: "/"; maxAge: number };
const options = (seconds: number): CookieOptions => ({ httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: Math.max(0, Math.round(seconds)) });

/** What a cookie store is given: `store.set(...asSession(slug, token))`. */
export const asSession = (slug: string, token: string) => [sessionCookie(slug), token, options((SESSION_DAYS * DAY) / 1000)] as const;
/** The visit just booked, until it is over: the booking page's «Ваш визит» where this browser remembers nothing itself. */
export const asVisit = (slug: string, token: string, endsAt: number, now = Date.now()) => [visitCookie(slug), token, options((endsAt - now) / 1000)] as const;
/** Gone at once: the same options, or a browser keeps a `__Host-` cookie. */
export const asGone = (name: string) => [name, "", options(0)] as const;

export type ClientSession = { id: string; phone: string };

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** Sign this number in. The token goes into the cookie and is nowhere else. Sessions whose time is over are cleared here. */
export async function startClientSession(tx: Querier, businessId: string, phone: string, now = Date.now()): Promise<{ id: string; token: string }> {
  await tx("delete from client_sessions where expires_at < $1", [new Date(now)]);
  const token = randomBytes(32).toString("base64url");
  const [row] = await tx<{ id: string }>(
    "insert into client_sessions (business_id, token_hash, phone_e164, created_at, seen_at, expires_at) values ($1, $2, $3, $4, $4, $5) returning id",
    [businessId, hashToken(token), phone, new Date(now), new Date(now + SESSION_DAYS * DAY)],
  );
  return { id: row.id, token };
}

/** Who is signed in in this business with this cookie's token; null for nobody. */
export async function clientSession(q: Querier, businessId: string, token: string | null | undefined, now = Date.now()): Promise<ClientSession | null> {
  if (!token || !TOKEN_RE.test(token)) return null;
  const [s] = await q<{ id: string; phone_e164: string; seen_at: Date }>(
    "select id, phone_e164, seen_at from client_sessions where token_hash = $1 and business_id = $2 and expires_at > $3",
    [hashToken(token), businessId, new Date(now)],
  );
  if (!s) return null;
  if (now - new Date(s.seen_at).getTime() > DAY) await q("update client_sessions set seen_at = $2, expires_at = $3 where id = $1", [s.id, new Date(now), new Date(now + SESSION_DAYS * DAY)]);
  return { id: s.id, phone: s.phone_e164 };
}

/**
 * «Выйти»: the session is gone, and so is what it brought here. This phone
 * no longer hears of any visit of that number, those it was turned on for
 * by their links too. With no other visit left it is off altogether, its
 * switches forgotten: whoever turns it on next starts with his own.
 */
export async function endClientSession(tx: Querier, business: Pick<Business, "id">, session: ClientSession): Promise<void> {
  await tx(
    `update client_push_subscriptions s set retired_at = now(), retired_reason = 'user'
       from client_phones p, appointments a, clients k
      where p.session_id = $2 and s.endpoint = p.endpoint and s.business_id = $1 and s.retired_at is null
        and a.id = s.appointment_id and k.business_id = $1 and k.phone_e164 = $3 and a.client_id in (k.id, k.merged_into)`,
    [business.id, session.id, session.phone],
  );
  await tx(
    `delete from client_phones p where p.session_id = $2 and p.business_id = $1
        and not exists (select 1 from client_push_subscriptions s where s.endpoint = p.endpoint and s.business_id = p.business_id and s.retired_at is null)`,
    [business.id, session.id],
  );
  await tx("delete from client_sessions where id = $1 and business_id = $2", [session.id, business.id]);
}

/**
 * A request our own page made. The cookies are SameSite=Lax, which still
 * lets another site under the same domain (rempire.ee) send them; the
 * browser says where a request comes from, and one that says «elsewhere» is
 * refused. No such header (an old browser): the cookies' own rule stands.
 */
export function ownRequest(request: Pick<Request, "headers">): boolean {
  const from = request.headers.get("sec-fetch-site");
  return !from || from === "same-origin" || from === "none";
}
