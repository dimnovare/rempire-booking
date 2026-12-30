/**
 * POST /api/me/signin?biz=   (Idempotency-Key: <uuid>)
 * { phone, code?, locale }
 *
 * «Мои записи» (docs/client-app.md): without `code`, a code goes to the
 * number by SMS, whoever it is; with it and the same key, this browser is
 * signed in (an HttpOnly cookie, src/lib/client-session.ts). The rules and
 * the limits: src/lib/booking-code.ts, signInCode.
 *
 * 202 { code: "sent", to, resendIn }
 * 200 { ok: true }                       signed in; the cookie is set
 * 422 { error: "invalid", field }        no number, no key
 * 422 { error: "code_wrong", left } | { error: "code_expired" }
 * 422 { error: "phone_unreachable" | "phone_country", field: "phone" }
 * 429 { error: "code_tries" | "code_limit" }
 * 503 { error: "unavailable" }           no code can be sent now (no SMS here, or the salon's sign-ins of the day are used up)
 *
 * No answer says whether the number is a client's.
 */
import { cookies } from "next/headers";
import { requestAddress } from "@/lib/address-hash";
import { signInCode, useSignInCode } from "@/lib/booking-code";
import { asSession, clientSession, endClientSession, sessionCookie, startClientSession } from "@/lib/client-session";
import { answer, meRequest } from "@/lib/client-request";
import { query, withTx } from "@/lib/db";
import { codeSite, requestUrlOf } from "@/lib/hosts";
import { isLocale } from "@/lib/i18n";
import { setClientLocale } from "@/lib/my-visits";
import { normalizePhone } from "@/lib/phone";

export async function POST(request: Request) {
  const r = await meRequest(request);
  if (r instanceof Response) return r;
  const { business, body } = r;
  const key = request.headers.get("idempotency-key") ?? "";
  if (key.length < 16 || key.length > 200) return answer({ error: "invalid", field: "key" }, 422);
  const phone = normalizePhone(String(body.phone ?? "").slice(0, 60));
  if (!phone) return answer({ error: "invalid", field: "phone" }, 422);
  const code = typeof body.code === "string" ? body.code.slice(0, 20) : null;
  const now = Date.now();
  const c = await signInCode(query, business, { phone, key }, { code, ip: requestAddress(request), now, site: codeSite(business.slug, requestUrlOf(request)) });
  if (!c.ok) {
    const a = c.answer;
    switch (a.kind) {
      case "sent":
        return answer({ code: "sent", to: a.to, resendIn: a.resendIn }, 202);
      case "wrong":
        return answer({ error: "code_wrong", left: a.left }, 422);
      case "expired":
        return answer({ error: "code_expired" }, 422);
      case "tries":
        return answer({ error: "code_tries" }, 429);
      case "limit":
        return answer({ error: "code_limit" }, 429);
      case "rejected":
        return answer({ error: "phone_unreachable", field: "phone" }, 422);
      case "country":
        return answer({ error: "phone_country", field: "phone" }, 422);
      case "cap":
      case "unavailable":
        return answer({ error: "unavailable" }, 503);
    }
  }
  const jar = await cookies();
  const before = await clientSession(query, business.id, jar.get(sessionCookie(business.slug))?.value, now);
  const token = await withTx(async (tx) => {
    // the code works once: a second request with it finds it used
    if (!(await useSignInCode(tx, c.codeId, now))) return null;
    if (before) await endClientSession(tx, business, before);
    if (isLocale(body.locale)) await setClientLocale(tx, business, phone, body.locale);
    return (await startClientSession(tx, business.id, phone, now)).token;
  });
  if (!token) return answer({ error: "code_expired" }, 422);
  jar.set(...asSession(business.slug, token));
  return answer({ ok: true });
}
