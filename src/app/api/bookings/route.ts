/**
 * POST /api/bookings   (Idempotency-Key: <uuid>)
 * { serviceIds, staffId|null, startsAt, extraCents?, name, phone, email?, comment?, locale, reminderMin?, smsReminder? }
 * extraCents: the special-time extra the client was shown; a different one is slot_taken.
 * It is money, as /api/slots gave it: a percent window is already worked out
 * for these services and that barber, here and in the alternatives.
 * reminderMin: how long before the visit to remind, in minutes, one of the
 * leads the page offers (src/lib/reminder-leads.ts), or null for no
 * reminder; any other is 422, field «reminderMin». Not sent: smsReminder
 * as before (anything but false is the salon's own lead, false none).
 *
 * 201 { visit, manageUrl }    booked (or the same tap again: manageUrl null)
 * 409 { error: "slot_taken", alternatives: [[startMs, staffId, extraCents], …] }
 * 422 { error: "invalid", field }
 * 429 { error: "too_many" }  many bookings from this address (src/lib/booking-limit.ts)
 *
 * With an e-mail, the booking queued its confirmation; it goes out right
 * after this response (the cron retries it if that fails).
 */
import { after } from "next/server";
import { requestAddress } from "@/lib/address-hash";
import { loadAvailability } from "@/lib/availability";
import { book, type BookingInput } from "@/lib/booking";
import { releaseBooking, reserveBooking } from "@/lib/booking-limit";
import { currentBusiness } from "@/lib/business";
import { dbConfigured, query } from "@/lib/db";
import { isLocale } from "@/lib/i18n";
import { sendForVisit } from "@/lib/outbox";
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
  const business = await currentBusiness();
  if (!business) return Response.json({ error: "unavailable" }, { status: 503, headers: NO_STORE });

  // Copied field by field: nothing else from the body reaches the booking.
  const locale = isLocale(body.locale) ? body.locale : "ru";
  const input: BookingInput = {
    serviceIds: Array.isArray(body.serviceIds) ? body.serviceIds.map(String) : [],
    staffId: body.staffId == null || body.staffId === "any" ? null : String(body.staffId),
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
  const held = await reserveBooking(business, "book", requestAddress(request), { idempotencyKey: input.idempotencyKey });
  if (!held.ok) return Response.json({ error: "too_many" }, { status: 429, headers: NO_STORE });
  const giveBack = () => releaseBooking(held.id).catch((err) => console.error("booking limit release failed:", err instanceof Error ? err.message : err));
  let r: Awaited<ReturnType<typeof book>>;
  try {
    r = await book(query, business, input, { source: "online" });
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
    return Response.json(
      { visit: r.visit, replay: r.replay, manageUrl: r.manageToken ? `/${locale}/visit/${r.manageToken}` : null },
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
  return Response.json({ error: r.code, field: r.field }, { status: r.code === "not_offered" ? 409 : 422, headers: NO_STORE });
}
