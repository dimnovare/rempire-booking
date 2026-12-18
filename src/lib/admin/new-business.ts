/**
 * «Добавить бизнес» (docs/multi-business.md, M5) and «Работает также в»
 * (M6): a second business under the same logins, in six short steps, each
 * saved on «Дальше» (businesses.setup_step, 061), so leaving at step 3 and
 * coming back resumes at step 3.
 *
 *   1. name, kind, languages, link (createDraftBusiness);
 *   2. address, phone, e-mail, logo, the company on invoices (saveWhere);
 *   3. opening hours: «Как в REMPIRE» or Mon–Sat 10–20 (saveHours);
 *   4. services: «Как в REMPIRE» or a ready list for the kind (saveServices);
 *   5. people: a new one by name and e-mail, or «Уже работает у вас»
 *      (addNewPerson, addPersonFrom);
 *   6. check, then «Открыть запись» (openBusiness): draft → open.
 *
 * Dim's rules (24.11.2026): only owners see every business, so every owner
 * of the business the wizard starts from becomes an owner of the new one;
 * a membership is only ever made by an owner (the actions check it,
 * ownsBusiness). Copies take names, times, prices and settings, never ids,
 * staff or clients.
 *
 * No Next.js here: the wizard's actions call these.
 */
import { backfillRights } from "../auth/rights-store";
import { BUSINESS_KINDS, type BusinessKind } from "../availability";
import { isReservedSlug, SLUG_RE } from "../business";
import { withTx, type Querier } from "../db";
import { LOCALES, type Locale } from "../i18n";
import { STAFF_WORDS } from "../brand";
import { isEmail, normalizeEmail } from "../auth/login";
import { cleanEmail, cleanPhone } from "./location-form";
import { slugify } from "./staff";

export const SETUP_STEPS = 6;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (s: unknown): s is string => typeof s === "string" && UUID_RE.test(s);

type L3 = Record<Locale, string>;
export type Fail = { ok: false; field: string };

/** Mon–Sun as 1–7, each day's spans "HH:MM"; an empty list is a day off. */
export type Week = Record<number, [string, string][]>;
/** Step 3's other choice: Mon–Sat 10–20, Sunday off. */
export const DEFAULT_WEEK: Week = { 1: [["10:00", "20:00"]], 2: [["10:00", "20:00"]], 3: [["10:00", "20:00"]], 4: [["10:00", "20:00"]], 5: [["10:00", "20:00"]], 6: [["10:00", "20:00"]], 7: [] };

export type ServiceDraft = { name: L3; durationMin: number; priceCents: number };

/** Is this login an owner of that business (an active membership)? Every action of the wizard asks it first. */
export async function ownsBusiness(q: Querier, userId: string, businessId: string): Promise<boolean> {
  if (!isId(userId) || !isId(businessId)) return false;
  const [r] = await q<{ ok: boolean }>(
    `select true as ok from memberships m join users u on u.id = m.user_id
      where m.user_id = $1 and m.business_id = $2 and m.role = 'owner' and m.active and m.removed_at is null and u.active and u.deleted_at is null`,
    [userId, businessId],
  );
  return !!r;
}

/* ---------- the link ---------- */

/** What is wrong with a link as typed: null when it may be used (taken or not is asked of the database). */
export function slugProblem(slug: string): "format" | "reserved" | null {
  if (!SLUG_RE.test(slug)) return "format";
  if (isReservedSlug(slug)) return "reserved";
  return null;
}

const slugBase = (name: string) => {
  let s = slugify(name).slice(0, 36).replace(/-+$/g, "");
  if (s.length < 3) s = `${s || "studio"}-studio`.replace(/^-/, "");
  return s;
};

/** The next free link for a name that is not reserved: «Massage Studio» → massage-studio, massage-studio-2… */
export async function suggestSlug(q: Querier, name: string, exceptId?: string | null): Promise<string> {
  const base = slugBase(name);
  const taken = new Set((await q<{ slug: string }>("select slug from businesses where slug like $1 || '%' and ($2::uuid is null or id <> $2::uuid)", [base, exceptId ?? null])).map((r) => r.slug));
  for (let i = 1; i < 1000; i++) {
    const s = i === 1 ? base : `${base}-${i}`;
    if (!slugProblem(s) && !taken.has(s)) return s;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/* ---------- step 1 ---------- */

export type DraftInput = { name: string; kind: string; slug: string; locales: string[] };

/**
 * A new business, draft: its name, kind, link and languages, its one
 * location, the settings of the business the owner starts from, and every
 * owner of that one as its owner. In one transaction.
 */
export async function createDraftBusiness(q: Querier, ownerId: string, fromId: string, input: DraftInput): Promise<{ ok: true; id: string; slug: string } | Fail> {
  const name = String(input.name ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (name.length < 2) return { ok: false, field: "name" };
  const kind = String(input.kind ?? "") as BusinessKind;
  if (!BUSINESS_KINDS.includes(kind)) return { ok: false, field: "kind" };
  const slug = String(input.slug ?? "").trim().toLowerCase();
  const bad = slugProblem(slug);
  if (bad) return { ok: false, field: `slug:${bad}` };
  const locales = LOCALES.filter((l) => (input.locales ?? []).includes(l));
  if (!locales.length) return { ok: false, field: "locales" };
  if (!(await ownsBusiness(q, ownerId, fromId))) return { ok: false, field: "forbidden" };
  return withTxOn(q, async (tx) => {
    const [from] = await tx<{ timezone: string; settings: Record<string, unknown> }>("select timezone, settings from businesses where id = $1", [fromId]);
    if (!from) return { ok: false as const, field: "from" };
    const [taken] = await tx<{ id: string }>("select id from businesses where slug = $1", [slug]);
    if (taken) return { ok: false as const, field: "slug:taken" };
    const settings = { ...copiedSettings(from.settings), locales, setup_from: fromId };
    const [b] = await tx<{ id: string }>(
      `insert into businesses (slug, name, timezone, default_locale, settings, kind, status, setup_step, created_by, shop_sales)
       values ($1, $2, $3, $4, $5::jsonb, $6, 'draft', 1, $7, false) returning id`,
      [slug, name, from.timezone, locales[0], JSON.stringify(settings), kind, ownerId],
    );
    await tx("insert into locations (business_id, slug, name, timezone) values ($1, 'main', $2, $3)", [b.id, name, from.timezone]);
    // every owner of the business it starts from is an owner of this one (Dim's rule: owners see every business)
    await tx(
      `insert into memberships (user_id, business_id, role)
       select m.user_id, $2, 'owner' from memberships m join users u on u.id = m.user_id
        where m.business_id = $1 and m.role = 'owner' and m.active and m.removed_at is null and u.active and u.deleted_at is null
       on conflict (user_id, business_id) do nothing`,
      [fromId, b.id],
    );
    await tx(
      "insert into memberships (user_id, business_id, role) values ($1, $2, 'owner') on conflict (user_id, business_id) do update set role = 'owner', removed_at = null, active = true",
      [ownerId, b.id],
    );
    await backfillRights(tx, b.id);
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'business', $2, 'create', $3::jsonb)`, [ownerId, b.id, JSON.stringify({ name, slug, kind })]);
    return { ok: true as const, id: b.id, slug };
  });
}

/** Step 1 again, on a draft: the name, kind and languages; the link only while it is a draft (an open link stays fixed). */
export async function saveNameStep(q: Querier, id: string, input: DraftInput): Promise<{ ok: true; slug: string } | Fail> {
  const name = String(input.name ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (name.length < 2) return { ok: false, field: "name" };
  const kind = String(input.kind ?? "") as BusinessKind;
  if (!BUSINESS_KINDS.includes(kind)) return { ok: false, field: "kind" };
  const locales = LOCALES.filter((l) => (input.locales ?? []).includes(l));
  if (!locales.length) return { ok: false, field: "locales" };
  const [b] = await q<{ slug: string; status: string }>("select slug, status from businesses where id = $1", [id]);
  if (!b) return { ok: false, field: "id" };
  let slug = b.slug;
  const asked = String(input.slug ?? "").trim().toLowerCase();
  if (b.status === "draft" && asked && asked !== b.slug) {
    const bad = slugProblem(asked);
    if (bad) return { ok: false, field: `slug:${bad}` };
    const [taken] = await q<{ id: string }>("select id from businesses where slug = $1 and id <> $2", [asked, id]);
    if (taken) return { ok: false, field: "slug:taken" };
    slug = asked;
  }
  await q(
    `update businesses set name = $2, kind = $3, slug = $4, default_locale = $5, settings = settings || jsonb_build_object('locales', $6::jsonb),
            setup_step = greatest(setup_step, 1) where id = $1`,
    [id, name, kind, slug, locales[0], JSON.stringify(locales)],
  );
  await q("update locations set name = $2 where business_id = $1 and slug = 'main'", [id, name]);
  return { ok: true, slug };
}

/** The settings a new business starts with: the source's, without the demo's own keys. */
function copiedSettings(s: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s ?? {})) if (!/^demo/.test(k) && k !== "setup_from" && k !== "locales" && k !== "week") out[k] = v;
  return out;
}

/** copySettings: the source's settings onto the target (names, times, switches), never its ids. */
export async function copySettings(q: Querier, fromId: string, toId: string): Promise<void> {
  const [from] = await q<{ settings: Record<string, unknown> }>("select settings from businesses where id = $1", [fromId]);
  if (!from) return;
  await q("update businesses set settings = settings || $2::jsonb where id = $1", [toId, JSON.stringify(copiedSettings(from.settings))]);
}

/* ---------- step 2 ---------- */

export type WhereInput = { address: string; phone: string; email: string; logo?: string; company: "same" | "own"; legalName?: string; regCode?: string };

/**
 * Address, phone, e-mail of its one location; the company on invoices: «Как у REMPIRE» or its own.
 * The logo is uploaded on its own (actions.ts, uploadDraftLogoAction, as «Бренд» does): left as it is
 * when the input names none, set (or cleared with "") when it does.
 */
export async function saveWhere(q: Querier, id: string, input: WhereInput): Promise<{ ok: true } | Fail> {
  const address = String(input.address ?? "").trim().replace(/\s+/g, " ").slice(0, 200);
  if (address.length < 3) return { ok: false, field: "address" };
  const phone = input.phone ? cleanPhone(input.phone) : "";
  if (phone === null) return { ok: false, field: "phone" };
  const email = input.email ? cleanEmail(input.email) : "";
  if (email === null) return { ok: false, field: "email" };
  const logo = input.logo === undefined ? null : String(input.logo ?? "").trim();
  if (logo && (logo.length > 300 || !/^(\/|https:\/\/)[^\s"'<>]+$/.test(logo))) return { ok: false, field: "logo" };
  const company = input.company === "own" ? "own" : "same";
  const legalName = String(input.legalName ?? "").trim().slice(0, 160);
  const regCode = String(input.regCode ?? "").trim().slice(0, 20);
  if (company === "own" && !legalName) return { ok: false, field: "legalName" };
  return withTxOn(q, async (tx) => {
    const [b] = await tx<{ settings: Record<string, unknown> }>("select settings from businesses where id = $1 for update", [id]);
    if (!b) return { ok: false as const, field: "id" };
    await tx(
      `update locations set address = $2, phone = $3, phones = $4::jsonb, email = $5, logo = coalesce($6, logo) where business_id = $1 and slug = 'main'`,
      [id, address, phone, JSON.stringify(phone ? [{ number: phone, label: "" }] : []), email, logo],
    );
    const from = typeof b.settings?.setup_from === "string" ? (b.settings.setup_from as string) : null;
    if (company === "same" && from) {
      await tx("update businesses set issuer_from = $2 where id = $1", [id, from]);
    } else {
      await tx("update businesses set issuer_from = null where id = $1", [id]);
      const [own] = await tx<{ id: string }>("select id from invoice_issuers where business_id = $1 and is_default order by id limit 1", [id]);
      if (own) await tx("update invoice_issuers set legal_name = $2, reg_code = $3, address = $4, email = $5, phone = $6 where id = $1", [own.id, legalName, regCode, address, email, phone]);
      else
        await tx("insert into invoice_issuers (business_id, legal_name, reg_code, address, email, phone, is_default) values ($1, $2, $3, $4, $5, $6, true)", [id, legalName, regCode, address, email, phone]);
    }
    await tx("update businesses set setup_step = greatest(setup_step, 2) where id = $1", [id]);
    return { ok: true as const };
  });
}

/* ---------- step 3 ---------- */

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A week as sent: seven days of spans "HH:MM"–"HH:MM", each ending after it starts. Null when anything is wrong. */
export function cleanWeek(raw: unknown): Week | null {
  if (!raw || typeof raw !== "object") return null;
  const out: Week = {};
  for (let d = 1; d <= 7; d++) {
    const spans = (raw as Record<string, unknown>)[d] ?? [];
    if (!Array.isArray(spans) || spans.length > 3) return null;
    const clean: [string, string][] = [];
    for (const s of spans) {
      if (!Array.isArray(s) || s.length !== 2 || !HHMM.test(String(s[0])) || !HHMM.test(String(s[1])) || String(s[1]) <= String(s[0])) return null;
      clean.push([String(s[0]), String(s[1])]);
    }
    out[d] = clean;
  }
  return out;
}

/** The week a business is open: the earliest start and the latest end of its barbers' weekly hours, per day. */
export async function weekOf(q: Querier, businessId: string): Promise<Week> {
  const rows = await q<{ weekday: number; a: string; b: string }>(
    `select h.weekday, to_char(min(h.starts), 'HH24:MI') as a, to_char(max(h.ends), 'HH24:MI') as b
       from staff_hours h join staff s on s.id = h.staff_id
      where s.business_id = $1 and s.active and h.valid_from is null and h.valid_to is null
      group by h.weekday`,
    [businessId],
  );
  const week: Week = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] };
  for (const r of rows) week[r.weekday] = [[r.a, r.b]];
  return rows.length ? week : DEFAULT_WEEK;
}

const DAY_SHORT: Record<Locale, string[]> = {
  ru: ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"],
  et: ["E", "T", "K", "N", "R", "L", "P"],
  en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
};

/** The week as the booking page's one line: «Пн–Сб 10:00–20:00, Вс выходной». */
export function weekLine(week: Week, locale: Locale): string {
  const off = { ru: "выходной", et: "suletud", en: "closed" }[locale];
  const key = (d: number) => (week[d]?.length ? week[d].map(([a, b]) => `${a}–${b}`).join(", ") : off);
  const parts: string[] = [];
  let start = 1;
  for (let d = 2; d <= 8; d++) {
    if (d === 8 || key(d) !== key(start)) {
      const names = DAY_SHORT[locale];
      parts.push(`${start === d - 1 ? names[start - 1] : `${names[start - 1]}–${names[d - 2]}`} ${key(start)}`);
      start = d;
    }
  }
  return parts.join(", ");
}

/** Its opening hours: kept as the week its new people start with, and as the line on its booking page. */
export async function saveHours(q: Querier, id: string, raw: unknown): Promise<{ ok: true } | Fail> {
  const week = cleanWeek(raw);
  if (!week) return { ok: false, field: "week" };
  if (!Object.values(week).some((s) => s.length)) return { ok: false, field: "week" };
  const line = Object.fromEntries(LOCALES.map((l) => [l, weekLine(week, l)]));
  await q("update businesses set settings = settings || jsonb_build_object('week', $2::jsonb), setup_step = greatest(setup_step, 3) where id = $1", [id, JSON.stringify(week)]);
  await q("update locations set schedule = $2::jsonb where business_id = $1 and slug = 'main'", [id, JSON.stringify(line)]);
  return { ok: true };
}

/* ---------- step 4 ---------- */

const svc = (ru: string, et: string, en: string, durationMin: number, euros: number): ServiceDraft => ({ name: { ru, et, en }, durationMin, priceCents: euros * 100 });

const TEMPLATES: Record<BusinessKind, ServiceDraft[]> = {
  barber: [svc("Мужская стрижка", "Meeste juukselõikus", "Men's haircut", 45, 30), svc("Стрижка бороды", "Habemelõikus", "Beard trim", 30, 20), svc("Стрижка и борода", "Juukselõikus ja habe", "Haircut and beard", 75, 45)],
  tattoo: [svc("Консультация", "Konsultatsioon", "Consultation", 30, 0), svc("Небольшая татуировка", "Väike tätoveering", "Small tattoo", 60, 80), svc("Сеанс 3 часа", "Seanss 3 tundi", "3-hour session", 180, 240)],
  beauty: [svc("Маникюр", "Maniküür", "Manicure", 60, 30), svc("Педикюр", "Pediküür", "Pedicure", 75, 40), svc("Оформление бровей", "Kulmude kujundamine", "Brow shaping", 30, 20)],
  other: [svc("Консультация", "Konsultatsioon", "Consultation", 30, 20), svc("Услуга, 1 час", "Teenus, 1 tund", "Service, 1 hour", 60, 40)],
};

/** The ready service list for a kind (step 4's second choice), names in every language. */
export function serviceTemplates(kind: BusinessKind): ServiceDraft[] {
  return (TEMPLATES[kind] ?? TEMPLATES.other).map((s) => ({ ...s, name: { ...s.name } }));
}

/** The source's active services as drafts: names, times, prices; never their ids. */
export async function servicesOf(q: Querier, businessId: string): Promise<ServiceDraft[]> {
  const rows = await q<{ name: Partial<L3>; duration_min: number; price_cents: number }>("select name, duration_min, price_cents from services where business_id = $1 and active order by sort, slug", [businessId]);
  return rows.map((r) => ({ name: fill3(r.name), durationMin: r.duration_min, priceCents: r.price_cents }));
}

const fill3 = (n: Partial<L3> | null | undefined): L3 => {
  const any = n?.ru || n?.en || n?.et || "";
  return { ru: n?.ru || any, et: n?.et || any, en: n?.en || any };
};

/** copyServices: every active service of the source, with its category, onto the target: names, times, prices, never ids. */
export async function copyServices(q: Querier, fromId: string, toId: string): Promise<number> {
  return withTxOn(q, async (tx) => {
    const cats = await tx<{ id: string; name: unknown; sort: number }>("select id, name, sort from service_categories where business_id = $1", [fromId]);
    const map = new Map<string, string>();
    for (const c of cats) {
      const [n] = await tx<{ id: string }>("insert into service_categories (business_id, name, sort) values ($1, $2::jsonb, $3) returning id", [toId, JSON.stringify(c.name), c.sort]);
      map.set(c.id, n.id);
    }
    const rows = await tx<{ slug: string; name: unknown; description: unknown; duration_min: number; price_cents: number; price_max_cents: number | null; buffer_after_min: number; online: boolean; sort: number; category_id: string | null }>(
      "select slug, name, description, duration_min, price_cents, price_max_cents, buffer_after_min, online, sort, category_id from services where business_id = $1 and active",
      [fromId],
    );
    for (const r of rows) {
      await tx(
        `insert into services (business_id, slug, name, description, duration_min, price_cents, price_max_cents, buffer_after_min, online, sort, category_id)
         values ($1, $2, $3::jsonb, $4::jsonb, $5, $6, $7, $8, $9, $10, $11) on conflict (business_id, slug) do nothing`,
        [toId, r.slug, JSON.stringify(r.name), JSON.stringify(r.description), r.duration_min, r.price_cents, r.price_max_cents, r.buffer_after_min, r.online, r.sort, r.category_id ? (map.get(r.category_id) ?? null) : null],
      );
    }
    return rows.length;
  });
}

/** Clean drafts as sent: a name, 5–720 minutes, a price 0–100 000 €. Null when anything is wrong. */
export function cleanDrafts(raw: unknown): ServiceDraft[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 60) return null;
  const out: ServiceDraft[] = [];
  for (const r of raw) {
    const o = (r ?? {}) as Record<string, unknown>;
    const n = (o.name ?? {}) as Record<string, unknown>;
    const name = fill3({ ru: String(n.ru ?? "").trim().slice(0, 80), et: String(n.et ?? "").trim().slice(0, 80), en: String(n.en ?? "").trim().slice(0, 80) });
    const d = Number(o.durationMin);
    const p = Number(o.priceCents);
    if (!name.ru || !Number.isInteger(d) || d < 5 || d > 720 || !Number.isInteger(p) || p < 0 || p > 10_000_000) return null;
    out.push({ name, durationMin: d, priceCents: p });
  }
  return out;
}

/**
 * Step 4: the draft's services become these. While it is a draft and no
 * visit names them, the old ones go; every person of the business does
 * every new service (step 5 may untick some).
 */
export async function saveServices(q: Querier, id: string, drafts: ServiceDraft[]): Promise<{ ok: true } | Fail> {
  return withTxOn(q, async (tx) => {
    const [b] = await tx<{ status: string }>("select status from businesses where id = $1 for update", [id]);
    if (!b) return { ok: false as const, field: "id" };
    if (b.status !== "draft") return { ok: false as const, field: "open" };
    const old = await tx<{ id: string }>("select id from services where business_id = $1", [id]);
    for (const s of old) {
      const used = await tx<{ n: number }>("select count(*)::int as n from appointment_services where service_id = $1", [s.id]);
      if (Number(used[0]?.n ?? 0) > 0) continue;
      await tx("delete from staff_services where service_id = $1", [s.id]);
      await tx("delete from services where id = $1", [s.id]);
    }
    const slugs = new Set((await tx<{ slug: string }>("select slug from services where business_id = $1", [id])).map((r) => r.slug));
    let sort = 0;
    for (const d of drafts) {
      const base = slugify(d.name.en || d.name.ru);
      let slug = base;
      for (let i = 2; slugs.has(slug); i++) slug = `${base}-${i}`;
      slugs.add(slug);
      const [row] = await tx<{ id: string }>(
        "insert into services (business_id, slug, name, duration_min, price_cents, sort) values ($1, $2, $3::jsonb, $4, $5, $6) returning id",
        [id, slug, JSON.stringify(d.name), d.durationMin, d.priceCents, sort++],
      );
      await tx("insert into staff_services (staff_id, service_id) select s.id, $2 from staff s where s.business_id = $1 and s.active on conflict do nothing", [id, row.id]);
    }
    await tx("update businesses set setup_step = greatest(setup_step, 4) where id = $1", [id]);
    return { ok: true as const };
  });
}

/* ---------- step 5 and «Работает также в» ---------- */

async function weekFor(tx: Querier, businessId: string): Promise<Week> {
  const [b] = await tx<{ week: unknown }>("select settings -> 'week' as week from businesses where id = $1", [businessId]);
  return cleanWeek(b?.week) ?? DEFAULT_WEEK;
}

/** A new staff row in a business: its staff word, its week, every service. */
async function insertStaff(tx: Querier, businessId: string, input: { name: string; bio?: unknown; photoUrl?: string | null; personId?: string | null }): Promise<string> {
  const [b] = await tx<{ kind: BusinessKind }>("select kind from businesses where id = $1", [businessId]);
  const [loc] = await tx<{ id: string }>("select id from locations where business_id = $1 and active order by sort, name limit 1", [businessId]);
  const word = STAFF_WORDS[b?.kind ?? "barber"];
  const base = slugify(input.name);
  const taken = new Set((await tx<{ slug: string }>("select slug from staff where business_id = $1 and slug like $2 || '%'", [businessId, base])).map((r) => r.slug));
  let slug = base;
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
  const [max] = await tx<{ n: number }>("select coalesce(max(sort), -1)::int + 1 as n from staff where business_id = $1", [businessId]);
  const [row] = await tx<{ id: string }>(
    `insert into staff (business_id, location_id, slug, display_name, role, bio, photo_url, bookable, active, sort, person_id)
     values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, true, true, $8, $9) returning id`,
    [businessId, loc.id, slug, input.name, JSON.stringify({ ru: word.ru.one, et: word.et.one, en: word.en.one }), JSON.stringify(input.bio ?? {}), input.photoUrl ?? null, max.n, input.personId ?? null],
  );
  const week = await weekFor(tx, businessId);
  for (let d = 1; d <= 7; d++) for (const [a, z] of week[d] ?? []) await tx("insert into staff_hours (staff_id, weekday, starts, ends) values ($1, $2, $3, $4)", [row.id, d, a, z]);
  await tx("insert into staff_services (staff_id, service_id) select $1, s.id from services s where s.business_id = $2 and s.active on conflict do nothing", [row.id, businessId]);
  return row.id;
}

/**
 * A login's place in a business as a person who works there: a new
 * membership with the role «staff», or, for an owner or admin who is
 * already a member (Renat cuts too), his barber row there.
 */
async function joinAsStaff(tx: Querier, userId: string, businessId: string, staffId: string): Promise<void> {
  await tx(
    `insert into memberships (user_id, business_id, role, staff_id) values ($1, $2, 'staff', $3)
     on conflict (user_id, business_id) do update set
       staff_id = coalesce(memberships.staff_id, excluded.staff_id),
       removed_at = null, active = true`,
    [userId, businessId, staffId],
  );
  await tx("update users set active = true where id = $1 and deleted_at is null", [userId]);
  await backfillRights(tx, businessId);
}

/** Step 5's «Добавить человека»: a name and an e-mail; the e-mail is his login (an existing one joins, else a new one). */
export async function addNewPerson(q: Querier, businessId: string, input: { name: string; email?: string }, actor: string): Promise<{ ok: true; staffId: string } | Fail> {
  const name = String(input.name ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (name.length < 2) return { ok: false, field: "name" };
  const email = input.email ? normalizeEmail(input.email) : "";
  if (email && !isEmail(email)) return { ok: false, field: "email" };
  return withTxOn(q, async (tx) => {
    const staffId = await insertStaff(tx, businessId, { name });
    if (email) {
      const [u] = await tx<{ id: string; deleted_at: Date | null }>("select id, deleted_at from users where email = $1", [email]);
      if (u?.deleted_at) return { ok: false as const, field: "email_taken" };
      let userId = u?.id;
      if (!userId) {
        const [row] = await tx<{ id: string }>("insert into users (business_id, email, name, role, staff_id) values ($1, $2, $3, 'staff', $4) returning id", [businessId, email, name, staffId]);
        userId = row.id;
      }
      await joinAsStaff(tx, userId, businessId, staffId);
    }
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'staff', $2, 'create', $3::jsonb)`, [actor, staffId, JSON.stringify({ name, ...(email ? { email } : {}) })]);
    return { ok: true as const, staffId };
  });
}

/** A person who works in one of the owner's other businesses, for «Уже работает у вас». */
export type OtherPerson = { staffId: string; name: string; photoUrl: string | null; businessId: string; businessName: string };

/** People of the owner's other businesses who do not work in this one yet. */
export async function peopleElsewhere(q: Querier, ownerId: string, businessId: string): Promise<OtherPerson[]> {
  const rows = await q<{ id: string; display_name: string; photo_url: string | null; business_id: string; name: string }>(
    `select s.id, s.display_name, s.photo_url, s.business_id, b.name
       from staff s join businesses b on b.id = s.business_id
       join memberships m on m.business_id = s.business_id and m.user_id = $1 and m.role = 'owner' and m.active and m.removed_at is null
      where s.business_id <> $2 and s.active
        and not exists (select 1 from staff t where t.business_id = $2 and t.person_id is not null and t.person_id = coalesce(s.person_id, s.id))
      order by b.name, s.sort, s.display_name`,
    [ownerId, businessId],
  );
  return rows.map((r) => ({ staffId: r.id, name: r.display_name, photoUrl: r.photo_url, businessId: r.business_id, businessName: r.name }));
}

/**
 * «Уже работает у вас» and the barber card's «Работает также в» (M6): the
 * same person in another business of the owner. His row there gets his
 * name, photo and bio, that business's staff word, week and services; his
 * rows share person_id, so slots leave out his time booked in either. Each
 * login linked to him gets a membership there: a barber's as «staff» with
 * that business's rights for the role, an owner's or admin's keeps its
 * role and gains the row. Only an owner of both businesses may (the action
 * asks ownsBusiness for each).
 */
export async function addPersonFrom(q: Querier, toId: string, staffId: string, actor: string): Promise<{ ok: true; staffId: string } | Fail> {
  if (!isId(staffId) || !isId(toId)) return { ok: false, field: "staff" };
  return withTxOn(q, async (tx) => {
    const [s] = await tx<{ id: string; business_id: string; display_name: string; bio: unknown; photo_url: string | null; person_id: string | null }>(
      "select id, business_id, display_name, bio, photo_url, person_id from staff where id = $1 and active for update",
      [staffId],
    );
    if (!s || s.business_id === toId) return { ok: false as const, field: "staff" };
    if (!(await ownsBusiness(tx, actor, s.business_id)) || !(await ownsBusiness(tx, actor, toId))) return { ok: false as const, field: "forbidden" };
    const person = s.person_id ?? s.id;
    if (!s.person_id) await tx("update staff set person_id = $1 where id = $1", [s.id]);
    const [already] = await tx<{ id: string }>("select id from staff where business_id = $1 and person_id = $2", [toId, person]);
    if (already) {
      await tx("update staff set active = true, bookable = true where id = $1", [already.id]);
      await linkLogins(tx, s.business_id, s.id, toId, already.id);
      return { ok: true as const, staffId: already.id };
    }
    const row = await insertStaff(tx, toId, { name: s.display_name, bio: s.bio, photoUrl: s.photo_url, personId: person });
    // his photo's bytes, when the app keeps them (staff_photo): the same picture there
    await tx("insert into staff_photo (staff_id, mime, bytes) select $2, mime, bytes from staff_photo where staff_id = $1 on conflict (staff_id) do nothing", [s.id, row]).catch(() => []);
    await linkLogins(tx, s.business_id, s.id, toId, row);
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'staff', $2, 'create', $3::jsonb)`, [actor, row, JSON.stringify({ name: s.display_name, from: s.business_id })]);
    return { ok: true as const, staffId: row };
  });
}

/** Every login of his row in one business joins the other with his row there. */
async function linkLogins(tx: Querier, fromId: string, fromStaff: string, toId: string, toStaff: string) {
  const logins = await tx<{ user_id: string }>("select user_id from memberships where business_id = $1 and staff_id = $2 and active and removed_at is null", [fromId, fromStaff]);
  for (const l of logins) await joinAsStaff(tx, l.user_id, toId, toStaff);
}

/** «Работает также в» → remove: his membership there ends and his row there stops taking visits. His past visits stay. */
export async function removePersonFrom(q: Querier, businessId: string, staffId: string, actor: string): Promise<{ ok: true } | Fail> {
  if (!isId(staffId)) return { ok: false, field: "staff" };
  return withTxOn(q, async (tx) => {
    const [s] = await tx<{ id: string }>("select id from staff where id = $1 and business_id = $2 and person_id is not null for update", [staffId, businessId]);
    if (!s) return { ok: false as const, field: "staff" };
    await tx("update staff set active = false, bookable = false where id = $1", [s.id]);
    // a barber's own membership there ends; an owner's or admin's stays, without the row
    await tx("update memberships set removed_at = now(), active = false where business_id = $1 and staff_id = $2 and role = 'staff' and removed_at is null", [businessId, s.id]);
    await tx("update memberships set staff_id = null where business_id = $1 and staff_id = $2 and role <> 'staff'", [businessId, s.id]);
    await tx(
      `update users u set active = exists (select 1 from memberships m where m.user_id = u.id and m.active and m.removed_at is null)
        where u.id in (select user_id from memberships where business_id = $1 and staff_id = $2)`,
      [businessId, s.id],
    );
    await tx(`insert into audit (actor, entity, entity_id, action) values ($1, 'staff', $2, 'off')`, [actor, s.id]);
    return { ok: true as const };
  });
}

/** Where else a person works: his other rows, with their businesses (the barber card's «Работает также в»). */
export async function placesOfPerson(q: Querier, staffId: string): Promise<{ staffId: string; businessId: string; businessName: string; active: boolean }[]> {
  if (!isId(staffId)) return [];
  return (
    await q<{ id: string; business_id: string; name: string; active: boolean }>(
      `select t.id, t.business_id, b.name, t.active from staff s
         join staff t on t.person_id = s.person_id and t.id <> s.id
         join businesses b on b.id = t.business_id
        where s.id = $1 and s.person_id is not null
        order by b.name`,
      [staffId],
    )
  ).map((r) => ({ staffId: r.id, businessId: r.business_id, businessName: r.name, active: r.active }));
}

/* ---------- step 6 ---------- */

/** «Открыть запись»: draft → open, once it has a service clients may book and a person with hours who does it. */
export async function openBusiness(q: Querier, id: string, actor?: string): Promise<{ ok: true } | Fail> {
  const [svcs] = await q<{ n: number }>("select count(*)::int as n from services where business_id = $1 and active and online", [id]);
  if (!Number(svcs?.n)) return { ok: false, field: "services" };
  const [people] = await q<{ n: number }>(
    `select count(*)::int as n from staff s
      where s.business_id = $1 and s.active and s.bookable
        and exists (select 1 from staff_hours h where h.staff_id = s.id)
        and exists (select 1 from staff_services ss join services v on v.id = ss.service_id where ss.staff_id = s.id and ss.active and v.active and v.online)`,
    [id],
  );
  if (!Number(people?.n)) return { ok: false, field: "staff" };
  const hit = await q<{ id: string }>("update businesses set status = 'open', setup_step = 6 where id = $1 returning id", [id]);
  if (!hit.length) return { ok: false, field: "id" };
  if (actor) await q(`insert into audit (actor, entity, entity_id, action) values ($1, 'business', $2, 'open')`, [actor, id]);
  return { ok: true };
}

/* ---------- what the wizard shows ---------- */

export type DraftState = {
  id: string;
  slug: string;
  name: string;
  kind: BusinessKind;
  status: "draft" | "open";
  step: number;
  locales: Locale[];
  where: { address: string; phone: string; email: string; logo: string };
  /** «Как у REMPIRE»: the source's company; own: its own company's name and code */
  company: { same: boolean; legalName: string; regCode: string };
  week: Week | null;
  services: { id: string; name: L3; durationMin: number; priceCents: number }[];
  people: { staffId: string; name: string; email: string | null; elsewhere: string | null }[];
  /** the business the wizard started from: «Как в REMPIRE» copies its */
  from: { id: string; name: string } | null;
};

export async function draftState(q: Querier, id: string): Promise<DraftState | null> {
  if (!isId(id)) return null;
  const [b] = await q<{ id: string; slug: string; name: string; kind: BusinessKind; status: "draft" | "open"; setup_step: number; settings: Record<string, unknown>; issuer_from: string | null }>(
    "select id, slug, name, kind, status, setup_step, settings, issuer_from from businesses where id = $1",
    [id],
  );
  if (!b) return null;
  const fromId = typeof b.settings?.setup_from === "string" ? (b.settings.setup_from as string) : null;
  const [[loc], [issuer], services, people, from] = await Promise.all([
    q<{ address: string; phone: string; email: string; logo: string }>("select address, phone, email, logo from locations where business_id = $1 and slug = 'main'", [id]),
    q<{ legal_name: string; reg_code: string }>("select legal_name, reg_code from invoice_issuers where business_id = $1 and is_default order by id limit 1", [id]),
    q<{ id: string; name: Partial<L3>; duration_min: number; price_cents: number }>("select id, name, duration_min, price_cents from services where business_id = $1 and active order by sort, slug", [id]),
    q<{ id: string; display_name: string; email: string | null; other: string | null }>(
      `select s.id, s.display_name,
              (select u.email from memberships m join users u on u.id = m.user_id where m.business_id = s.business_id and m.staff_id = s.id and m.removed_at is null limit 1) as email,
              (select b2.name from staff t join businesses b2 on b2.id = t.business_id where s.person_id is not null and t.person_id = s.person_id and t.id <> s.id order by b2.name limit 1) as other
         from staff s where s.business_id = $1 and s.active order by s.sort, s.display_name`,
      [id],
    ),
    fromId ? q<{ id: string; name: string }>("select id, name from businesses where id = $1", [fromId]) : Promise.resolve([]),
  ]);
  const locales = Array.isArray(b.settings?.locales) ? LOCALES.filter((l) => (b.settings.locales as string[]).includes(l)) : [...LOCALES];
  return {
    id: b.id,
    slug: b.slug,
    name: b.name,
    kind: b.kind,
    status: b.status,
    step: b.setup_step,
    locales: locales.length ? locales : [...LOCALES],
    where: { address: loc?.address ?? "", phone: loc?.phone ?? "", email: loc?.email ?? "", logo: loc?.logo ?? "" },
    company: { same: !!b.issuer_from || !issuer, legalName: issuer?.legal_name ?? "", regCode: issuer?.reg_code ?? "" },
    week: cleanWeek(b.settings?.week),
    services: services.map((s) => ({ id: s.id, name: fill3(s.name), durationMin: s.duration_min, priceCents: s.price_cents })),
    people: people.map((p) => ({ staffId: p.id, name: p.display_name, email: p.email, elsewhere: p.other })),
    from: from[0] ?? null,
  };
}

/** The drafts this login may finish: the businesses it owns that are still drafts, newest first. */
export async function myDrafts(q: Querier, userId: string): Promise<{ id: string; name: string; step: number }[]> {
  if (!isId(userId)) return [];
  return (
    await q<{ id: string; name: string; setup_step: number }>(
      `select b.id, b.name, b.setup_step from businesses b join memberships m on m.business_id = b.id
        where m.user_id = $1 and m.role = 'owner' and m.active and m.removed_at is null and b.status = 'draft'
        order by b.created_at desc`,
      [userId],
    )
  ).map((r) => ({ id: r.id, name: r.name, step: r.setup_step }));
}

/* ---------- helpers ---------- */

/**
 * Run in a transaction of its own, unless `q` is already one (a caller's
 * tx, or a test's querier): the steps call each other.
 */
async function withTxOn<T>(q: Querier, fn: (tx: Querier) => Promise<T>): Promise<T> {
  if ((q as { inTx?: boolean }).inTx) return fn(q);
  return withTx(async (tx) => {
    (tx as { inTx?: boolean }).inTx = true;
    return fn(tx);
  });
}
