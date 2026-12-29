/**
 * The client's change-or-cancel link: /{locale}/visit/{token}. The token is
 * a secret only the client has; the database keeps its sha-256: the booking
 * screen's in appointments.manage_token_hash, each letter's or SMS's own in
 * visit_links (006). Either one opens the visit.
 */
import { randomBytes } from "node:crypto";
import type { Business } from "./availability";
import { hashToken, queueChangeLetter } from "./booking";
import { withTx, type Querier } from "./db";
import { photoOk, type L10n } from "./catalog";
import { defaultSlug } from "./default-slug";
import { isLate } from "./late";
import { pushVisitChange } from "./push";

export type VisitView = {
  id: string;
  status: string;
  startsAt: string;
  endsAt: string;
  totalCents: number;
  /** special-time extra, included in totalCents */
  extraCents: number;
  staffId: string;
  staffName: string;
  /** the barber's photo, as the booking screen shows it; null without one */
  staffPhoto?: string | null;
  /** the barber's role as the booking screen words it (staff.role); {} = «Барбер» */
  staffRole?: L10n;
  anyStaff: boolean;
  clientName: string;
  locale: string;
  reminder: boolean;
  /** the visit's own reminder lead, minutes before its start (appointments.reminder_min); null: no reminder. The reminder letter says «in 2 hours» from it */
  reminderMin?: number | null;
  services: { serviceId: string; name: L10n; durationMin: number; priceCents: number }[];
  /**
   * website: the salon's site for the letters' last line (locations.website);
   * email: the salon's e-mail for clients, '' for none (locations.email, 050);
   * instagram: the salon's Instagram as typed, '' for none (locations.instagram):
   * the letters and the visit page offer a chat there (src/lib/instagram.ts)
   */
  location: {
    name: string;
    address: string;
    phone: string;
    website?: string;
    email?: string;
    instagram?: string;
    /** the salon's own logo, '' for REMPIRE's mark; the map's pin, null for none: the visit page's foot (round 20) */
    logo?: string;
    pin?: { lat: number; lng: number } | null;
  };
};

// 16 characters (96 bits) is the SMS short link's; letters and the booking screen use 32
const TOKEN_RE = /^[A-Za-z0-9_-]{16,100}$/;

// the visit a token opens: the booking screen's link or a message's own
const BY_TOKEN = `(select id from appointments where manage_token_hash = $1
                   union all
                   select appointment_id from visit_links where token_hash = $1
                   limit 1)`;

export async function findVisit(q: Querier, businessId: string, token: string): Promise<VisitView | null> {
  if (!TOKEN_RE.test(token)) return null;
  return loadVisit(q, `a.id = ${BY_TOKEN} and a.business_id = $2`, [hashToken(token), businessId]);
}

/** The same view by id, for messages built at send time. */
export async function visitById(q: Querier, id: string): Promise<VisitView | null> {
  return loadVisit(q, "a.id = $1", [id]);
}

/**
 * A new change-or-cancel link for a visit, for one message. Only its hash
 * is stored; the token goes out in the message and nowhere else. An SMS
 * uses 12 bytes (16 characters) so the reminder stays 2 parts.
 */
export async function mintVisitLink(q: Querier, appointmentId: string, purpose: string, bytes = 24): Promise<string> {
  const token = randomBytes(bytes).toString("base64url");
  await q("insert into visit_links (token_hash, appointment_id, purpose) values ($1, $2, $3)", [hashToken(token), appointmentId, purpose]);
  return token;
}

/**
 * The booking page with this visit's barber and services chosen, to pick
 * another time: /{locale}?b=<barber>&s=<service ids> (booking-page.tsx).
 * A barber no longer offered, or a service gone, is left out there.
 */
export async function againPath(q: Querier, business: Pick<Business, "slug">, locale: string, v: Pick<VisitView, "staffId" | "services">): Promise<string> {
  const [b] = await q<{ slug: string }>("select slug from staff where id = $1", [v.staffId]);
  return againUrl(business, locale, b?.slug ?? null, v.services.map((s) => s.serviceId));
}

export function againUrl(business: Pick<Business, "slug">, locale: string, staffSlug: string | null, serviceIds: string[]): string {
  const p = new URLSearchParams();
  if (staffSlug) p.set("b", staffSlug);
  if (serviceIds.length) p.set("s", serviceIds.join(","));
  const base = business.slug === defaultSlug() ? "" : `/${business.slug}`;
  return `${base}/${locale}${p.size ? `?${p}` : ""}`;
}

async function loadVisit(q: Querier, where: string, params: unknown[]): Promise<VisitView | null> {
  const [row] = await q<{
    id: string;
    status: string;
    starts_at: Date;
    ends_at: Date;
    total_cents: number;
    extra_cents: number;
    staff_id: string;
    staff_name: string;
    staff_photo: string | null;
    any_staff: boolean;
    client_name: string;
    locale: string;
    reminder_min: number | null;
    loc_name: string;
    address: string;
    phone: string;
    website: string;
    loc_email: string | null;
    loc_instagram: string | null;
    loc_logo: string | null;
    lat: number | string | null;
    lng: number | string | null;
    staff_role: L10n | null;
  }>(
    `select a.id, a.status, a.starts_at, a.ends_at, a.total_cents, a.extra_cents, a.staff_id, s.display_name as staff_name,
            s.photo_url as staff_photo, a.any_staff, c.name as client_name, a.locale, a.reminder_min,
            l.name as loc_name, l.address, l.phone, l.website, l.email as loc_email, l.instagram as loc_instagram,
            l.logo as loc_logo, l.lat, l.lng, s.role as staff_role
       from appointments a
       join staff s on s.id = a.staff_id
       join clients c on c.id = a.client_id
       join locations l on l.id = a.location_id
      where ${where}`,
    params,
  );
  if (!row) return null;
  const services = await q<{ service_id: string; name: L10n; duration_min: number; price_cents: number }>(
    "select service_id, name, duration_min, price_cents from appointment_services where appointment_id = $1 order by position",
    [row.id],
  );
  return {
    id: row.id,
    status: row.status,
    startsAt: new Date(row.starts_at).toISOString(),
    endsAt: new Date(row.ends_at).toISOString(),
    totalCents: row.total_cents,
    extraCents: row.extra_cents,
    staffId: row.staff_id,
    staffName: row.staff_name,
    staffPhoto: photoOk(row.staff_photo) ? row.staff_photo : null,
    staffRole: row.staff_role ?? {},
    anyStaff: row.any_staff,
    clientName: row.client_name,
    locale: row.locale,
    reminder: row.reminder_min != null,
    reminderMin: row.reminder_min,
    services: services.map((s) => ({ serviceId: s.service_id, name: s.name, durationMin: s.duration_min, priceCents: s.price_cents })),
    location: {
      name: row.loc_name,
      address: row.address,
      phone: row.phone,
      website: row.website,
      email: row.loc_email ?? "",
      instagram: row.loc_instagram ?? "",
      logo: photoOk(row.loc_logo) ? row.loc_logo : "",
      pin: pinOf(row.lat, row.lng),
    },
  };
}

/** The map's pin from the two columns; null when either is missing or not a number. */
function pinOf(lat: number | string | null, lng: number | string | null): { lat: number; lng: number } | null {
  if (lat == null || lng == null) return null;
  const a = Number(lat);
  const b = Number(lng);
  return Number.isFinite(a) && Number.isFinite(b) ? { lat: a, lng: b } : null;
}

/** `ask`: it has become late since his page was opened, and he was not asked to call the salon yet: nothing is cancelled. */
export type CancelOutcome = "cancelled" | "already" | "too_late" | "not_found" | "ask";

/** May the client still change or cancel it online? */
export function canChange(v: Pick<VisitView, "status" | "startsAt">, business: Business, now = Date.now()): boolean {
  return (v.status === "booked" || v.status === "pending") && Date.parse(v.startsAt) - now >= business.settings.cancel_cutoff_min * 60_000;
}

/**
 * The client cancels by his link. Less than late_change_min before the visit
 * it is late (src/lib/late.ts): his page asks him to call first, and
 * `asked` says that it did; the cancel is then marked `late` in the change
 * log and in the barber's notice.
 */
export async function cancelByClient(business: Business, token: string, now = Date.now(), asked = true): Promise<CancelOutcome> {
  if (!TOKEN_RE.test(token)) return "not_found";
  return withTx(async (tx) => {
    const [row] = await tx<{ id: string; status: string; starts_at: Date; staff_id: string }>(
      `select id, status, starts_at, staff_id from appointments
        where id = ${BY_TOKEN} and business_id = $2 for update`,
      [hashToken(token), business.id],
    );
    if (!row) return "not_found";
    if (row.status === "cancelled") return "already";
    if (!canChange({ status: row.status, startsAt: new Date(row.starts_at).toISOString() }, business, now)) return "too_late";
    const late = isLate(new Date(row.starts_at).getTime(), business.settings, now);
    if (late && !asked) return "ask";
    await tx(
      "update appointments set status = 'cancelled', cancelled_at = now(), cancelled_by = 'client', updated_at = now() where id = $1",
      [row.id],
    );
    await tx(
      `insert into audit (actor, entity, entity_id, action, before, after)
       values ('client', 'appointment', $1, 'cancel', $2::jsonb, $3::jsonb)`,
      [row.id, JSON.stringify({ status: row.status }), JSON.stringify(late ? { status: "cancelled", late } : { status: "cancelled" })],
    );
    // the «cancelled» letter, as when the salon cancels (Dim, round 15,
    // 24.11.2026: a record in his inbox); only at the address the
    // confirmation went to, and not when he switched these letters off
    await queueChangeLetter(tx, business.id, row.id, "cancelled", null, now);
    // Phase B: the barber, and Renat if he wants it, hear of it by push
    // (the barber's notice says who cancelled: the client)
    await pushVisitChange(tx, {
      businessId: business.id,
      appointmentId: row.id,
      staffIds: [row.staff_id],
      kind: "visit_cancelled",
      owners: { kind: "own_client", action: "cancelled" },
      actor: null,
      extra: late ? { by: "client", late } : { by: "client" },
      now,
    });
    return "cancelled";
  });
}
