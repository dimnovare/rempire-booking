/**
 * POST /api/visit/<token>/keep: this browser keeps the visit's link in a
 * cookie until the visit is over (docs/client-app.md). The visit page asks
 * it on an iPhone, before «Add to Home Screen»: iOS copies the site's
 * cookies into the app and nothing else, so the app opens with this visit
 * («Ваш визит» on the booking page). A booking keeps it by itself
 * (POST /api/bookings).
 *
 * 200 { ok: true } | 404 not_found | 409 over
 */
import { cookies } from "next/headers";
import { businessOfVisitToken } from "@/lib/business";
import { answer } from "@/lib/client-request";
import { asVisit, ownRequest } from "@/lib/client-session";
import { dbConfigured, query } from "@/lib/db";
import { findVisit } from "@/lib/visits";

export async function POST(request: Request, ctx: RouteContext<"/api/visit/[token]/keep">) {
  if (!ownRequest(request)) return answer({ error: "forbidden" }, 403);
  const { token } = await ctx.params;
  const business = dbConfigured() ? await businessOfVisitToken(token) : null;
  const v = business ? await findVisit(query, business.id, token) : null;
  if (!business || !v) return answer({ error: "not_found" }, 404);
  const ends = Date.parse(v.endsAt);
  if (!["booked", "pending"].includes(v.status) || ends <= Date.now()) return answer({ error: "over" }, 409);
  (await cookies()).set(...asVisit(business.slug, token, ends));
  return answer({ ok: true });
}
