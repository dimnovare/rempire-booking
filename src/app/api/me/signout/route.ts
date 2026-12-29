/**
 * POST /api/me/signout?biz=   {}
 *
 * «Выйти»: this browser's sign-in is gone, and with it the notifications
 * about that number's visits (src/lib/client-session.ts, endClientSession)
 * and the cookie of the last visit booked. The page forgets the rest it
 * keeps itself (me/settings.tsx). 200 { ok: true }, signed in or not.
 */
import { cookies } from "next/headers";
import { asGone, endClientSession, sessionCookie, visitCookie } from "@/lib/client-session";
import { answer, meRequest, signedIn } from "@/lib/client-request";
import { withTx } from "@/lib/db";

export async function POST(request: Request) {
  const r = await meRequest(request);
  if (r instanceof Response) return r;
  const session = await signedIn(r.business);
  if (session) await withTx((tx) => endClientSession(tx, r.business, session));
  const jar = await cookies();
  jar.set(...asGone(sessionCookie(r.business.slug)));
  jar.set(...asGone(visitCookie(r.business.slug)));
  return answer({ ok: true });
}
