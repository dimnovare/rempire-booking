/**
 * «Удалить бизнес» (Dim, 18.12.2026: "we also need to be able to delete
 * businesses, so I can restart and test the whole creation path again").
 *
 * A business and everything that is only its own, in one transaction:
 * its visits, clients, invoices, sales, staff rows, services, hours,
 * location, logins that exist only for it, and its memberships. People
 * who also work elsewhere keep their login and their place there (their
 * other staff rows lose only the link to this one). A device that had it
 * open goes back to the login's own business.
 *
 * Never deleted: the default business (BUSINESS_SLUG, REMPIRE), a login's
 * own business (users.business_id of an owner), a business another one
 * takes its company from (issuer_from), and the last business there is.
 *
 * No foreign key to businesses removes anything by itself (db/migrations),
 * so the order below is the work. BUSINESS_TABLES names every table with a
 * business_id; tests/delete-business.test.ts walks the database and fails
 * when a new one is not here.
 */
import { defaultSlug } from "@/lib/default-slug";
import { withTx, type Querier } from "@/lib/db";

export const BUSINESS_TABLES = [
  "appointments", "audit", "bell", "booking_code_alerts", "booking_codes", "booking_limit", "business_hosts", "chair_rents",
  "client_comments", "client_files", "client_phones", "client_push_subscriptions", "client_sessions", "clients", "holidays", "invoice_issuers",
  "invoice_receivers", "invoices", "locations", "memberships", "notifications", "problem_reports", "product_sales",
  "reviews", "service_categories", "services", "sessions", "special_time", "staff", "staff_commission",
  "staff_requests", "users",
] as const;

export type Footprint = { name: string; status: string; visits: number; clients: number; invoices: number; staff: number; logins: number };

export type Refusal = "not_found" | "default" | "home" | "issuer" | "last" | "shared_login";

const isId = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

/** Visits, clients or invoices: the question asks for the name typed. A draft, or a business with none, only asks. */
export const needsName = (f: Pick<Footprint, "visits" | "clients" | "invoices">): boolean => f.visits + f.clients + f.invoices > 0;

/** What would go, for the question before it; null when there is no such business. */
export async function footprint(q: Querier, id: string): Promise<Footprint | null> {
  if (!isId(id)) return null;
  const [r] = await q<Footprint>(
    `select b.name, b.status,
            (select count(*)::int from appointments where business_id = b.id) as visits,
            (select count(*)::int from clients where business_id = b.id) as clients,
            (select count(*)::int from invoices where business_id = b.id) as invoices,
            (select count(*)::int from staff where business_id = b.id) as staff,
            (select count(*)::int from users where business_id = b.id) as logins
       from businesses b where b.id = $1`,
    [id],
  );
  return r ?? null;
}

/** Why this business may not be deleted by this login, or null when it may. */
export async function refusal(q: Querier, id: string, userId: string, env: Record<string, string | undefined> = process.env): Promise<Refusal | null> {
  if (!isId(id)) return "not_found";
  const [b] = await q<{ slug: string }>("select slug from businesses where id = $1", [id]);
  if (!b) return "not_found";
  if (b.slug === defaultSlug(env)) return "default";
  const [home] = await q<{ ok: boolean }>("select true as ok from users where id = $1 and business_id = $2", [userId, id]);
  if (home) return "home";
  const [issuer] = await q<{ ok: boolean }>("select true as ok from businesses where issuer_from = $1 and id <> $1 limit 1", [id]);
  if (issuer) return "issuer";
  const [{ n }] = await q<{ n: number }>("select count(*)::int as n from businesses");
  if (n <= 1) return "last";
  // a login made for this business that has since been added to another one: it must not vanish with it
  const [shared] = await q<{ ok: boolean }>(
    `select true as ok from users u join memberships m on m.user_id = u.id
      where u.business_id = $1 and m.business_id <> $1 and m.removed_at is null limit 1`,
    [id],
  );
  if (shared) return "shared_login";
  return null;
}

/**
 * Delete it. `q` may be a transaction already (a test's); otherwise one of
 * its own. The caller has checked the login is an owner of it.
 */
export async function deleteBusiness(q: Querier | null, id: string, userId: string, env: Record<string, string | undefined> = process.env): Promise<{ ok: true; name: string } | { ok: false; why: Refusal }> {
  const run = async (tx: Querier) => {
    const why = await refusal(tx, id, userId, env);
    if (why) return { ok: false as const, why };
    const [b] = await tx<{ name: string; slug: string }>("select name, slug from businesses where id = $1 for update", [id]);
    const S = "(select id from staff where business_id = $1)";
    const A = "(select id from appointments where business_id = $1)";
    const U = "(select id from users where business_id = $1)";
    const del = (sql: string) => tx(sql, [id]);

    // devices that had it open go back to their login's own business; its own logins' devices sign out
    await del(`update sessions s set business_id = u.business_id from users u where u.id = s.user_id and s.business_id = $1 and u.business_id <> $1`);
    await del(`delete from sessions where business_id = $1 or user_id in ${U}`);

    // visits and what hangs on them
    await del(`delete from appointment_services where appointment_id in ${A}`);
    await del(`delete from bell where business_id = $1 or appointment_id in ${A}`);
    await del(`delete from booking_codes where business_id = $1`);
    await del(`delete from booking_code_alerts where business_id = $1`);
    await del(`delete from booking_limit where business_id = $1`);
    await del(`delete from client_push_subscriptions where business_id = $1`);
    await del(`delete from client_phones where business_id = $1`);
    await del(`delete from client_sessions where business_id = $1`);
    await del(`delete from notifications where business_id = $1`);
    await del(`delete from reviews where business_id = $1`);
    await del(`update appointments set rebooked_from = null where rebooked_from in ${A} and business_id <> $1`);
    await del(`delete from appointments where business_id = $1`);

    // money
    await del(`delete from invoice_lines where invoice_id in (select id from invoices where business_id = $1)`);
    await del(`delete from invoices where business_id = $1`);
    await del(`delete from product_sales where business_id = $1`);
    await del(`delete from invoice_counters where issuer_id in (select id from invoice_issuers where business_id = $1)`);
    await del(`delete from invoice_receivers where business_id = $1`);
    await del(`delete from invoice_issuers where business_id = $1`);
    await del(`delete from chair_rents where business_id = $1`);
    await del(`delete from staff_commission where business_id = $1`);

    // the people's time and requests
    await del(`delete from staff_requests where business_id = $1`);
    await del(`delete from special_time where business_id = $1`);
    await del(`delete from time_off where staff_id in ${S}`);
    await del(`delete from staff_hours where staff_id in ${S}`);
    await del(`delete from staff_online_hours where staff_id in ${S}`);
    await del(`delete from staff_day_overrides where staff_id in ${S}`);
    await del(`delete from staff_services where staff_id in ${S}`);
    await del(`delete from holiday_notices where staff_id in ${S} or holiday_id in (select id from holidays where business_id = $1)`);
    await del(`delete from holidays where business_id = $1`);

    // clients
    await del(`delete from client_comments where business_id = $1`);
    await del(`delete from client_files where business_id = $1`);
    await del(`delete from clients where business_id = $1`);
    await del(`delete from problem_reports where business_id = $1 or user_id in ${U}`);

    // logins: the memberships here, then the logins that were only this business's
    await del(`delete from memberships where business_id = $1`);
    await del(`delete from users where business_id = $1`);

    // staff (another business's row that named one of these as the same person loses only the link: on delete set null);
    // a person's first row, linked to itself when his row here was made (new-business.ts, addPersonFrom), is back
    // to a row of its own when no other row names it
    const persons = (await tx<{ p: string }>("select distinct person_id as p from staff where business_id = $1 and person_id is not null", [id])).map((r) => r.p);
    await del(`delete from staff where business_id = $1`);
    if (persons.length)
      await tx(
        "update staff s set person_id = null where s.id = any($1::uuid[]) and s.person_id = s.id and not exists (select 1 from staff o where o.person_id = s.id and o.id <> s.id)",
        [persons],
      );
    await del(`delete from services where business_id = $1`);
    await del(`delete from service_categories where business_id = $1`);
    await del(`delete from locations where business_id = $1`);
    await del(`delete from business_hosts where business_id = $1`);
    // its change log goes with it (064_audit_business.sql); the deletion itself is in the deleting login's own business
    await del(`delete from audit where business_id = $1`);
    await del(`delete from businesses where id = $1`);
    await tx(
      `insert into audit (actor, entity, entity_id, action, before, business_id)
       values ($1, 'business', $2, 'delete', $3::jsonb, (select business_id from users where id::text = $1))`,
      [userId, id, JSON.stringify({ name: b.name, slug: b.slug })],
    );
    return { ok: true as const, name: b.name };
  };
  if (q && (q as { inTx?: boolean }).inTx) return run(q);
  return withTx(run);
}
