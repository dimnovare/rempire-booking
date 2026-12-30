/**
 * The visit the booking page opens with («Ваш визит») where the browser's
 * own memory (localStorage) has none: an app just added to an iPhone's home
 * screen has the site's cookies and nothing else (docs/client-app.md).
 *
 *   the visit cookie   the visit booked last, or whose page he opened;
 *   the sign-in        the nearest visit of his number: its card opens
 *                      that visit's page; all of them are in «Мои записи».
 */
import { cookies } from "next/headers";
import type { Business } from "./availability";
import { linkBase } from "./business";
import { signedIn } from "./client-request";
import { visitCookie } from "./client-session";
import type { Querier } from "./db";
import { visitsOf } from "./my-visits";
import { findVisit } from "./visits";

export type KeptVisit = { id: string; url: string; start: number; end: number; staffId: string; services: string[] };

const AHEAD = ["booked", "pending", "arrived"];

export async function keptVisit(q: Querier, business: Business, locale: string, now = Date.now()): Promise<KeptVisit | null> {
  const base = `${linkBase(business)}/${locale}`;
  const token = (await cookies()).get(visitCookie(business.slug))?.value;
  const v = token ? await findVisit(q, business.id, token) : null;
  if (v && AHEAD.includes(v.status) && Date.parse(v.endsAt) > now)
    return { id: v.id, url: `${base}/visit/${token}`, start: Date.parse(v.startsAt), end: Date.parse(v.endsAt), staffId: v.staffId, services: v.services.map((s) => s.serviceId) };
  const session = await signedIn(business);
  const next = session ? (await visitsOf(q, business, session.phone, now)).ahead[0] : undefined;
  return next ? { id: next.id, url: `${base}/me/visit/${next.id}`, start: Date.parse(next.startsAt), end: Date.parse(next.endsAt), staffId: next.staffId, services: next.services.map((s) => s.serviceId) } : null;
}
