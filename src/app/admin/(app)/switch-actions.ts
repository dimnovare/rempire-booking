"use server";

/**
 * The business switch's one action (business-switch.tsx; docs/multi-business.md,
 * M2), for the admin and the barber app alike: any login, only into a
 * business it is a member of (src/lib/auth/memberships.ts, switchBusiness).
 * It never takes the form's business (BIZ_HEADER): a tab drawn for the old
 * business may still switch.
 *
 * The cookie it leaves (BIZ_COOKIE) is not the session's business, which
 * the database keeps; it only tells this browser's other tabs, when they
 * come back to the front, that another business is open now
 * (business-guard.tsx).
 */
import { cookies } from "next/headers";
import { currentStaffUser } from "@/lib/auth/current";
import { BIZ_COOKIE, SESSION_COOKIE_MAX_AGE } from "@/lib/auth/cookie";
import { switchBusiness } from "@/lib/auth/memberships";
import { query } from "@/lib/db";

export async function switchBusinessAction(businessId: string): Promise<{ ok: boolean }> {
  const user = await currentStaffUser();
  if (!user) return { ok: false };
  const id = String(businessId ?? "");
  const ok = await switchBusiness(query, user.sessionId, user.id, id);
  if (ok) (await cookies()).set(BIZ_COOKIE, id, { path: "/", sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: SESSION_COOKIE_MAX_AGE });
  return { ok };
}
