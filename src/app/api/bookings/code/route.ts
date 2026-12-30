/**
 * POST /api/bookings/code   (Idempotency-Key: the «Book»'s own)
 * { phone, sms? }
 *
 * The code step's question while its code went by WhatsApp
 * (src/lib/booking-code.ts codeStatus; docs/whatsapp.md): where the live
 * code of this number and this «Book» stands. The first question past the
 * wait (WHATSAPP_WAIT_CODE_SEC, 60 s) without «delivered», or after Meta
 * said «failed», sends the same code by SMS; `sms: true` («Не пришло?
 * Отправить SMS») sends it now. Once, however many ask.
 *
 * 200 { via: "whatsapp", status, sms }   status: accepted, sent, delivered, read or failed; sms: its SMS went
 * 200 { via: "sms", sms: true }          the code went by SMS alone
 * 404 { error: "none" }                  no live code for them (used, replaced, dead, or its ten minutes over)
 * 400 { error: "invalid", field }
 *
 * Never the code, the client's name or anything from his card.
 */
import { codeStatus } from "@/lib/booking-code";
import { requestBusiness } from "@/lib/business";
import { dbConfigured, query } from "@/lib/db";
import { codeSite, requestUrlOf } from "@/lib/hosts";
import { normalizePhone } from "@/lib/phone";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY = 1_000;

export async function POST(request: Request) {
  if (!dbConfigured()) return Response.json({ error: "unavailable" }, { status: 503, headers: NO_STORE });
  const raw = await request.text();
  if (raw.length > MAX_BODY) return Response.json({ error: "too_large" }, { status: 413, headers: NO_STORE });
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    body = parsed as Record<string, unknown>;
  } catch {
    return Response.json({ error: "invalid", field: "body" }, { status: 400, headers: NO_STORE });
  }
  const key = request.headers.get("idempotency-key") ?? "";
  if (key.length < 16 || key.length > 200) return Response.json({ error: "invalid", field: "key" }, { status: 400, headers: NO_STORE });
  const phone = normalizePhone(String(body.phone ?? ""));
  if (!phone) return Response.json({ error: "invalid", field: "phone" }, { status: 400, headers: NO_STORE });
  const business = await requestBusiness(new URL(request.url).searchParams.get("biz"));
  if (!business) return Response.json({ error: "unavailable" }, { status: 503, headers: NO_STORE });
  const s = await codeStatus(query, business, { phone, key }, { asked: body.sms === true, site: codeSite(business.slug, requestUrlOf(request)) });
  if (!s) return Response.json({ error: "none" }, { status: 404, headers: NO_STORE });
  return Response.json(s, { headers: NO_STORE });
}
