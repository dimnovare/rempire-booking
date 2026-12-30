/**
 * POST /api/bookings   (Idempotency-Key: <uuid>)
 * { serviceIds, staffId|null, preferStaffId?, startsAt, extraCents?, name, phone, email?, comment?, locale, reminderMin?, smsReminder?, code? }
 * extraCents: the special-time extra the client was shown; a different one is slot_taken.
 * It is money, as /api/slots gave it: a percent window is already worked out
 * for these services and that barber, here and in the alternatives.
 * preferStaffId: with «anyone» (staffId null), the barber the page showed; tried first.
 * reminderMin: how long before the visit to remind, in minutes, one of the
 * leads the page offers (src/lib/reminder-leads.ts), or null for no
 * reminder; a whole number off the list is the salon's own lead now; no
 * number, zero or less is 422, field «reminderMin». Not sent: smsReminder
 * as before (anything but false is the salon's own lead, false none).
 * code: the 4 digits sent by SMS to a number the salon has not seen
 * (src/lib/booking-code.ts), with the same body and Idempotency-Key as the
 * «Book» that asked for it. Without it, such a number gets a code (202).
 *
 * 201 { visit, manageUrl }    booked (or the same tap again: manageUrl null). Cookies (docs/client-app.md): the
 *     visit's link, until it is over; and, when a code confirmed the number and nobody is signed in in this
 *     browser, the sign-in to «Мои записи» with it
 * 202 { code: "sent", to, resendIn, via? }  a code went to «to» (E.164); «Send again» in resendIn seconds;
 *     via «whatsapp»: by WhatsApp first (src/lib/whatsapp.ts), whose state POST /api/bookings/code tells
 * 409 { error: "slot_taken", alternatives: [[startMs, staffId, extraCents], …] }
 * 422 { error: "invalid", field }
 * 422 { error: "code_wrong", left }   not the code; tries left
 * 422 { error: "code_expired" }       no live code for this «Book»: send a new one (counts against the address)
 * 422 { error: "phone_unreachable", field: "phone" }  the SMS provider refused this number: check it, or call the salon
 * 422 { error: "phone_country", field: "phone" }      a new number of a country codes do not go to: call the salon
 * 429 { error: "too_many" }  many bookings from this address (src/lib/booking-limit.ts)
 * 429 { error: "code_tries" }  five wrong tries: that code is dead (call the salon)
 * 429 { error: "code_limit" }  too many codes for this number or address in the hour or the day (call the salon)
 * 429 { error: "code_cap" }    the salon's codes for the day are used up (call the salon; the owner is mailed)
 *
 * With an e-mail, the booking queued its confirmation; it goes out right
 * after this response (the cron retries it if that fails).
 */
import { cookies } from "next/headers";
import { after } from "next/server";
import { requestAddress } from "@/lib/address-hash";
import { loadAvailability } from "@/lib/availability";
import { book, type BookingInput } from "@/lib/booking";
import { checkPhone, type CodeAnswer } from "@/lib/booking-code";
import { releaseBooking, reserveBooking } from "@/lib/booking-limit";
import { isBookable, linkBase, requestBusiness } from "@/lib/business";
import { signedIn } from "@/lib/client-request";
import { asSession, asVisit, startClientSession } from "@/lib/client-session";
import { dbConfigured, query } from "@/lib/db";
import { codeSite, requestUrlOf } from "@/lib/hosts";
import { isLocale } from "@/lib/i18n";
import { sendForVisit } from "@/lib/outbox";
import { normalizePhone } from "@/lib/phone";
import { localParts } from "@/lib/tz";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY = 8_000;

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
  const business = await requestBusiness(new URL(request.url).searchParams.get("biz"));
  if (!business) return Response.json({ error: "unavailable" }, { status: 503, headers: NO_STORE });
  // a business still being set up («Добавить бизнес») takes no bookings until «Открыть запись»
  if (!isBookable(business)) return Response.json({ error: "unavailable" }, { status: 503, headers: NO_STORE });

  // Copied field by field: nothing else from the body reaches the booking.
  const locale = isLocale(body.locale) ? body.locale : "ru";
  const input: BookingInput = {
    serviceIds: Array.isArray(body.serviceIds) ? body.serviceIds.map(String) : [],
    staffId: body.staffId == null || body.staffId === "any" ? null : String(body.staffId),
    preferStaffId: body.preferStaffId == null ? null : String(body.preferStaffId),
    startsAt: String(body.startsAt ?? ""),
    extraCents: typeof body.extraCents === "number" ? body.extraCents : body.extraCents == null ? null : NaN,
    name: String(body.name ?? ""),
    phone: String(body.phone ?? ""),
    email: body.email == null ? null : String(body.email),
    comment: body.comment == null ? null : String(body.comment),
    locale,
    smsReminder: body.smsReminder !== false,
    // the lead the client picked, null for none; a page that does not send it keeps the switch above
    reminderMin: body.reminderMin === undefined ? undefined : body.reminderMin === null ? null : typeof body.reminderMin === "number" ? body.reminderMin : NaN,
    idempotencyKey: request.headers.get("idempotency-key") || "",
  };
  // the place in the limit is taken first, so requests sent at once are counted one by one
  const ip = requestAddress(request);
  const code = typeof body.code === "string" ? body.code.slice(0, 20) : null;
  const held = await reserveBooking(business, "book", ip, { idempotencyKey: input.idempotencyKey });
  if (!held.ok) return Response.json({ error: "too_many" }, { status: 429, headers: NO_STORE });
  const giveBack = () => releaseBooking(held.id).catch((err) => console.error("booking limit release failed:", err instanceof Error ? err.message : err));
  let r: Awaited<ReturnType<typeof book>>;
  try {
    // a number the salon has not seen is asked for a code (src/lib/booking-code.ts), once the time is known to be free
    r = await book(query, business, input, {
      source: "online",
      phoneCheck: (x) => checkPhone(query, business, { phone: x.phone, serviceIds: x.serviceIds, staffId: x.staffId, start: x.start, key: x.idempotencyKey }, { code, ip, locale, site: codeSite(business.slug, requestUrlOf(request)) }),
    });
  } catch (err) {
    await giveBack();
    throw err;
  }
  // only a visit booked now stays counted
  if (!r.ok || r.replay) await giveBack();

  if (r.ok) {
    // the confirmation letter and the barber's push (Phase B), right after the response
    if (!r.replay) {
      const id = r.visit.id;
      after(async () => {
        try {
          await sendForVisit(query, id);
        } catch (err) {
          // the row stays queued for the cron; never log the address
          console.error("send after booking failed:", err instanceof Error ? err.message : err);
        }
      });
    }
    if (r.manageToken) {
      // what this browser keeps of it never costs him the booking
      try {
        const jar = await cookies();
        jar.set(...asVisit(business.slug, r.manageToken, Date.parse(r.visit.endsAt)));
        const phone = normalizePhone(input.phone);
        if (r.proved && phone && !(await signedIn(business))) jar.set(...asSession(business.slug, (await startClientSession(query, business.id, phone)).token));
      } catch (err) {
        console.error("cookies after booking failed:", err instanceof Error ? err.message : err);
      }
    }
    return Response.json(
      { visit: r.visit, replay: r.replay, manageUrl: r.manageToken ? `${linkBase(business)}/${locale}/visit/${r.manageToken}` : null },
      { status: r.replay ? 200 : 201, headers: NO_STORE },
    );
  }
  if (r.code === "slot_taken") {
    // the three nearest free times that day, same barber choice
    const start = Date.parse(input.startsAt);
    const date = localParts(start, business.timezone).date;
    const look = await loadAvailability(query, { business, serviceIds: input.serviceIds, staffId: input.staffId, from: date, days: 1 });
    const alternatives = (look.days[0]?.slots ?? [])
      .sort((a, b) => Math.abs(a.start - start) - Math.abs(b.start - start))
      .slice(0, 3)
      .sort((a, b) => a.start - b.start)
      .map((s) => [s.start, s.staffIds[0], s.extraCents]);
    return Response.json({ error: "slot_taken", alternatives }, { status: 409, headers: NO_STORE });
  }
  if (r.code === "phone_code") return codeAnswer(r.answer);
  return Response.json({ error: r.code, field: r.field }, { status: r.code === "not_offered" ? 409 : 422, headers: NO_STORE });
}

/** The phone check's answer instead of a booking: never the client's name or anything from his card. */
function codeAnswer(a: CodeAnswer): Response {
  switch (a.kind) {
    case "sent":
      return Response.json({ code: "sent", to: a.to, resendIn: a.resendIn, ...(a.via ? { via: a.via } : {}) }, { status: 202, headers: NO_STORE });
    case "wrong":
      return Response.json({ error: "code_wrong", left: a.left }, { status: 422, headers: NO_STORE });
    case "expired":
      return Response.json({ error: "code_expired" }, { status: 422, headers: NO_STORE });
    case "tries":
      return Response.json({ error: "code_tries" }, { status: 429, headers: NO_STORE });
    case "limit":
      return Response.json({ error: "code_limit" }, { status: 429, headers: NO_STORE });
    case "cap":
      return Response.json({ error: "code_cap" }, { status: 429, headers: NO_STORE });
    case "rejected":
      return Response.json({ error: "phone_unreachable", field: "phone" }, { status: 422, headers: NO_STORE });
    case "country":
      return Response.json({ error: "phone_country", field: "phone" }, { status: 422, headers: NO_STORE });
  }
}
