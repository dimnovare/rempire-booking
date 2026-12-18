/**
 * /admin/switch?biz=<slug>&to=<path>: a push from another business than
 * the one this device has open (docs/multi-business.md, M2, review focus
 * 2). The push's link carries ?biz= (src/lib/push.ts, placeTagged); the
 * proxy hands every staff address with ?biz= here first. The session
 * moves to that business when the login is a member of it, then the
 * browser goes on to the address, so the visit the push names is found.
 * A business the login is not in changes nothing: nobody reaches a
 * business by naming it.
 */
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { BIZ_COOKIE, SESSION_COOKIE_MAX_AGE } from "@/lib/auth/cookie";
import { currentStaffUser } from "@/lib/auth/current";
import { membershipBySlug, switchBusiness } from "@/lib/auth/memberships";
import { dbConfigured, query } from "@/lib/db";
import { requestUrlOf } from "@/lib/hosts";
import { isStaffPath } from "@/lib/section-start";

export async function GET(request: Request) {
  // the host asked for: self-hosted, request.url carries the server's own (localhost, or [::] with --hostname ::)
  const url = requestUrlOf(request);
  const asked = url.searchParams.get("to") ?? "";
  const to = isStaffPath(asked) ? asked : "/admin";
  const user = dbConfigured() ? await currentStaffUser() : null;
  if (user) {
    const id = await membershipBySlug(query, user.id, url.searchParams.get("biz") ?? "");
    if (id && id !== user.businessId && (await switchBusiness(query, user.sessionId, user.id, id))) {
      (await cookies()).set(BIZ_COOKIE, id, { path: "/", sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: SESSION_COOKIE_MAX_AGE });
    }
  }
  const res = NextResponse.redirect(new URL(to, url), 303);
  res.headers.set("Cache-Control", "no-store");
  return res;
}
