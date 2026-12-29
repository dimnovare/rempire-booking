/**
 * «Мои записи» (docs/client-app.md): the visits of the number a client
 * signed in with (src/lib/client-session.ts), those the salon wrote in too.
 *
 * Whose they are is asked each time: the card that has this number now (its
 * first phone; a card merged into another counts as that one). A second
 * phone opens nothing: it is often somebody else's, a parent's or a
 * partner's. A number no card has gives an empty list, the same as a client
 * with no visits. An anonymised card has no number, so nothing leads to it.
 */
import type { Business } from "./availability";
import { photoOk, type L10n } from "./catalog";
import type { Querier } from "./db";

export type MyVisit = {
  id: string;
  status: string;
  startsAt: string;
  endsAt: string;
  totalCents: number;
  staffId: string;
  staffName: string;
  staffSlug: string;
  staffPhoto: string | null;
  /** the salon wrote it in, not the client online */
  bySalon: boolean;
  services: { serviceId: string; name: L10n }[];
};

/** Past visits shown, the newest first. */
export const PAST_SHOWN = 20;

/** As SQL: the visit `a` belongs to the card with the number `$2` in the business `$1`. */
const HIS = "a.business_id = $1 and a.client_id in (select unnest(array[k.id, k.merged_into]) from clients k where k.business_id = $1 and k.phone_e164 = $2 and k.anonymised_at is null)";

type Row = {
  id: string;
  status: string;
  starts_at: Date;
  ends_at: Date;
  total_cents: number;
  staff_id: string;
  staff_name: string;
  staff_slug: string;
  photo_url: string | null;
  source: string;
  services: { serviceId: string; name: L10n }[] | null;
};

const COLUMNS = `a.id, a.status, a.starts_at, a.ends_at, a.total_cents, a.staff_id, s.display_name as staff_name, s.slug as staff_slug, s.photo_url, a.source,
  (select jsonb_agg(jsonb_build_object('serviceId', v.service_id, 'name', v.name) order by v.position) from appointment_services v where v.appointment_id = a.id) as services`;

const toVisit = (r: Row): MyVisit => ({
  id: r.id,
  status: r.status,
  startsAt: new Date(r.starts_at).toISOString(),
  endsAt: new Date(r.ends_at).toISOString(),
  totalCents: r.total_cents,
  staffId: r.staff_id,
  staffName: r.staff_name,
  staffSlug: r.staff_slug,
  staffPhoto: photoOk(r.photo_url) ? r.photo_url : null,
  bySalon: r.source === "admin",
  services: r.services ?? [],
});

/** His visits: still ahead (or going on), the nearest first; and the past ones he came to. Cancelled and missed ones are not shown. */
export async function visitsOf(q: Querier, business: Pick<Business, "id">, phone: string, now = Date.now()): Promise<{ ahead: MyVisit[]; past: MyVisit[] }> {
  const at = new Date(now);
  const ahead = await q<Row>(
    `select ${COLUMNS} from appointments a join staff s on s.id = a.staff_id
      where ${HIS} and a.status in ('booked', 'pending', 'arrived') and a.ends_at > $3 order by a.starts_at, a.id`,
    [business.id, phone, at],
  );
  const past = await q<Row>(
    `select ${COLUMNS} from appointments a join staff s on s.id = a.staff_id
      where ${HIS} and (a.status = 'done' or (a.status in ('booked', 'pending', 'arrived') and a.ends_at <= $3)) order by a.starts_at desc, a.id limit $4`,
    [business.id, phone, at, PAST_SHOWN],
  );
  return { ahead: ahead.map(toVisit), past: past.map(toVisit) };
}

/** Is this visit one of his? The one question before anything of his is changed from the list. */
export async function isHisVisit(q: Querier, business: Pick<Business, "id">, phone: string, visitId: string): Promise<boolean> {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(visitId)) return false;
  const rows = await q(`select 1 from appointments a where ${HIS} and a.id = $3`, [business.id, phone, visitId]);
  return rows.length > 0;
}

/** The language he uses here now: his card's, so the salon's messages about visits it writes in come in it. */
export async function setClientLocale(q: Querier, business: Pick<Business, "id">, phone: string, locale: string): Promise<void> {
  await q("update clients set locale = $3 where business_id = $1 and phone_e164 = $2 and anonymised_at is null and locale <> $3", [business.id, phone, locale]);
}
