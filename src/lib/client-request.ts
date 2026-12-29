/**
 * What the /api/me/… routes ask first of a request (docs/client-app.md):
 * that our own page made it, which business it is for (?biz=, none for
 * REMPIRE's), its JSON, and who is signed in there.
 */
import { cookies } from "next/headers";
import type { Business } from "./availability";
import { isBookable, requestBusiness } from "./business";
import { clientSession, ownRequest, sessionCookie, type ClientSession } from "./client-session";
import { dbConfigured, query } from "./db";

export const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
export const answer = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers: NO_STORE });
const MAX_BODY = 6_000;

/** The request, read; or the refusal to send back. */
export async function meRequest(request: Request): Promise<{ business: Business; body: Record<string, unknown> } | Response> {
  if (!ownRequest(request)) return answer({ error: "forbidden" }, 403);
  if (!dbConfigured()) return answer({ error: "unavailable" }, 503);
  const raw = await request.text();
  if (raw.length > MAX_BODY) return answer({ error: "too_large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw || "{}");
  } catch {
    body = null;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return answer({ error: "invalid", field: "body" }, 400);
  const business = await requestBusiness(new URL(request.url).searchParams.get("biz"));
  if (!business || !isBookable(business)) return answer({ error: "unavailable" }, 503);
  return { business, body: body as Record<string, unknown> };
}

/** Who is signed in to this business in this browser; null for nobody. For pages, routes and actions. */
export async function signedIn(business: Pick<Business, "id" | "slug">): Promise<ClientSession | null> {
  const token = (await cookies()).get(sessionCookie(business.slug))?.value;
  return token ? clientSession(query, business.id, token) : null;
}
