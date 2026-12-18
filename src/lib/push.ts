/**
 * Web Push for the barber app (B5). Adapted from the shop's
 * (rempire-web src/lib/push.ts): the same rules, but a subscription belongs
 * to a login (push_subscriptions.user_id, 008_push.sql), and messages go
 * through the outbox (channel 'push'), so the cron and its retries are
 * shared with SMS and e-mail.
 *
 * Environment (names only; Dim puts the values into Vercel):
 *   VAPID_PUBLIC_KEY   the application server key, base64url. The phone needs
 *                      it to subscribe; the app reads it from the server.
 *   VAPID_PRIVATE_KEY  the other half. Server only.
 *   VAPID_SUBJECT      optional: a mailto: or https: address the push
 *                      services can write to. Default: the site's own origin.
 * The two keys are a PAIR from one `npx web-push generate-vapid-keys`, never
 * the shop's. New keys cut off every subscribed phone.
 *
 * With no keys nothing sends and nothing throws, and the «Включить
 * уведомления» button is never green: subscribing is refused
 * (`not_configured`), so a phone is never «on» while nothing can reach it.
 */
import type { Querier } from "./db";
import { DEFAULT_ON, isPushKind, type PushKind, type PushText, type VisitPayload } from "./push-kinds";
import { siteUrl } from "./site";

type Env = Record<string, string | undefined>;

function vapid(env: Env = process.env): { subject: string; publicKey: string; privateKey: string } | null {
  const publicKey = (env.VAPID_PUBLIC_KEY ?? "").trim();
  const privateKey = (env.VAPID_PRIVATE_KEY ?? "").trim();
  if (!publicKey || !privateKey) return null;
  return { subject: (env.VAPID_SUBJECT ?? "").trim() || siteUrl(env).origin, publicKey, privateKey };
}

/** True when this deployment can send. */
export function pushConfigured(env: Env = process.env): boolean {
  return vapid(env) !== null;
}

/** The key a phone subscribes with; "" without keys. */
export function pushPublicKey(env: Env = process.env): string {
  return vapid(env)?.publicKey ?? "";
}

/* ---------- subscriptions ---------- */

export type PushSubscriptionInput = { endpoint: string; p256dh: string; auth: string; label: string };

const MAX_ENDPOINT = 2000;
const MAX_KEY = 255;
const MAX_LABEL = 100;

/**
 * The browsers' push services. The server POSTs to whatever endpoint a login
 * saved, so only these hosts are taken: never an address of our own network
 * or anyone else's (SSRF). Chrome, Edge (Chromium), Samsung, Opera: FCM;
 * Safari and iPhone: Apple; Firefox: Mozilla; old Edge: Windows (WNS).
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^(?:[a-z0-9-]+\.)*push\.apple\.com$/, /^(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];

export function isPushEndpoint(endpoint: string): boolean {
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  return u.protocol === "https:" && !u.port && !u.username && !u.password && PUSH_HOSTS.some((re) => re.test(u.hostname));
}

/** A browser's PushSubscription (nested or flat keys) → a row, or null. A known push service only. */
export function cleanSubscription(raw: unknown, label?: unknown): PushSubscriptionInput | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const body = raw as { endpoint?: unknown; keys?: unknown; p256dh?: unknown; auth?: unknown };
  const keys = (body.keys && typeof body.keys === "object" ? body.keys : body) as { p256dh?: unknown; auth?: unknown };
  const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
  const p256dh = typeof keys.p256dh === "string" ? keys.p256dh.trim() : "";
  const auth = typeof keys.auth === "string" ? keys.auth.trim() : "";
  if (!endpoint || !p256dh || !auth) return null;
  if (endpoint.length < 20 || endpoint.length > MAX_ENDPOINT || p256dh.length > MAX_KEY || auth.length > MAX_KEY) return null;
  if (!isPushEndpoint(endpoint)) return null;
  return { endpoint, p256dh, auth, label: typeof label === "string" ? label.trim().slice(0, MAX_LABEL) : "" };
}

/**
 * Add this phone for this login, or bring it back. The same endpoint is the
 * same browser: if another login used it before (a shared tablet), it is
 * this login's now.
 */
export async function saveSubscription(q: Querier, userId: string, s: PushSubscriptionInput): Promise<void> {
  await q(
    `insert into push_subscriptions (endpoint, user_id, p256dh, auth, label) values ($1, $2, $3, $4, $5)
     on conflict (endpoint) do update
        set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
            label = case when excluded.label = '' then push_subscriptions.label else excluded.label end,
            retired_at = null, retired_reason = null`,
    [s.endpoint, userId, s.p256dh, s.auth, s.label],
  );
}

/**
 * Turn this phone off for this login: switched off in «Ещё», or logged out
 * (a phone that left the app never gets a client's name again). False when
 * it was not on.
 */
export async function removeSubscription(q: Querier, userId: string, endpoint: string, reason: "user" | "logout" = "user"): Promise<boolean> {
  const rows = await q<{ endpoint: string }>(
    "update push_subscriptions set retired_at = now(), retired_reason = $3 where endpoint = $1 and user_id = $2 and retired_at is null returning endpoint",
    [String(endpoint).slice(0, MAX_ENDPOINT), userId, reason],
  );
  return rows.length > 0;
}

export type PushDevice = { endpoint: string; label: string; createdAt: string; lastOkAt: string | null };

/** This login's live phones. */
export async function listDevices(q: Querier, userId: string): Promise<PushDevice[]> {
  const rows = await q<{ endpoint: string; label: string; created_at: Date; last_ok_at: Date | null }>(
    "select endpoint, label, created_at, last_ok_at from push_subscriptions where user_id = $1 and retired_at is null order by created_at",
    [userId],
  );
  return rows.map((r) => ({ endpoint: r.endpoint, label: r.label, createdAt: new Date(r.created_at).toISOString(), lastOkAt: r.last_ok_at ? new Date(r.last_ok_at).toISOString() : null }));
}

/* ---------- which kinds a login wants ---------- */

/** Switch one kind on or off for this login in this business (memberships.notify). */
export async function setNotify(q: Querier, businessId: string, userId: string, kind: string, on: boolean): Promise<boolean> {
  if (!isPushKind(kind)) return false;
  const rows = await q<{ id: string }>(
    "update memberships set notify = notify || jsonb_build_object($3::text, $4::boolean) where user_id = $1 and business_id = $2 and removed_at is null returning user_id as id",
    [userId, businessId, kind, !!on],
  );
  return rows.length > 0;
}

/* ---------- queueing ---------- */

export type PushAudience = { staffId: string } | "owners";

/**
 * Queue one push per login that should get it: the login(s) tied to the
 * column (a barber's, or Renat's own when he cuts too), or Renat and the
 * front desk. Only logins that are active,
 * have a live phone and want this kind; never the one who made the change.
 * In the caller's transaction, so the push exists only if the change does.
 *
 * The same event goes into the bell (046_bell.sql) of every such login,
 * with a phone or without one.
 */
export async function queuePush(q: Querier, m: PushMessage): Promise<number> {
  await ringBell(q, m);
  return (await queuePushTo(q, m)).length;
}

type PushMessage = {
  businessId: string;
  appointmentId?: string | null;
  kind: PushKind;
  to: PushAudience;
  exceptUserId?: string | null;
  /** logins already told of this change by another kind (Renat's own column) */
  exceptUserIds?: string[];
  /** only these logins (those with the right to what the push opens), when given */
  onlyUserIds?: string[];
  payload: Record<string, unknown>;
  now?: number;
};

/**
 * Who gets a message, as SQL over `member_logins u` (one row per login and business): the push's rules and the
 * bell's are these same lines, and only the push asks for a live phone.
 * $1 the business, $3 the kind, $6 the column (null: Renat and the front
 * desk), $7 the login who made the change, $8 the kind's default, $9
 * logins already told, $10 only these logins (null: any).
 */
const audience = (phone: boolean) =>
  `u.business_id = $1 and u.active
        and (case when $6::uuid is null then u.role in ('owner', 'admin') else u.staff_id = $6::uuid end)
        and u.id::text is distinct from $7
        and not (u.id = any($9::uuid[]))
        and ($10::uuid[] is null or u.id = any($10::uuid[]))
        and coalesce((u.notify ->> $3)::boolean, $8)` + (phone ? `\n        and exists (select 1 from push_subscriptions p where p.user_id = u.id and p.retired_at is null)` : "");

const audienceParams = (m: PushMessage) => [
  m.businessId,
  m.appointmentId ?? null,
  m.kind,
  JSON.stringify(m.payload),
  new Date(m.now ?? Date.now()),
  m.to === "owners" ? null : m.to.staffId,
  m.exceptUserId ?? null,
  DEFAULT_ON[m.kind],
  m.exceptUserIds ?? [],
  m.onlyUserIds ?? null,
];

/** queuePush, giving the logins it queued for. */
async function queuePushTo(q: Querier, m: PushMessage): Promise<string[]> {
  const rows = await q<{ id: string; user_id: string }>(
    `insert into notifications (business_id, appointment_id, channel, kind, recipient, user_id, locale, payload, send_at)
     select $1, $2, 'push', $3, u.id::text, u.id, u.locale, $4::jsonb, $5
       from member_logins u
      where ${audience(true)}
     returning id, user_id`,
    audienceParams(m),
  );
  return rows.map((r) => r.user_id);
}

/**
 * The same message into the bell (046_bell.sql) of every login the push
 * would reach, phone or not: one row each, in the caller's transaction.
 * The logins it went to.
 */
async function ringBell(q: Querier, m: PushMessage): Promise<string[]> {
  const rows = await q<{ user_id: string }>(
    `insert into bell (business_id, appointment_id, kind, user_id, payload, created_at)
     select $1, $2, $3, u.id, $4::jsonb, $5
       from member_logins u
      where ${audience(false)}
     returning user_id`,
    audienceParams(m),
  );
  return rows.map((r) => r.user_id);
}

const LOGIN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Who cancelled a visit, for the barber's notice (Dim, round 19): the
 * login of the admin or the barber app, by its name and its role as they
 * are now. The name is the login's own, else its barber's, else the part
 * of its e-mail before «@» (as «Записи» names who made a visit). An actor
 * that is no login of this business (the system, a test's): undefined, and
 * the notice stays plain.
 */
async function cancelledByLogin(q: Querier, businessId: string, actor: string | null | undefined): Promise<VisitPayload["by"]> {
  if (!actor || !LOGIN_ID.test(actor)) return undefined;
  const [u] = await q<{ name: string | null; email: string | null; role: string; staff: string | null }>(
    `select u.name, u.email, u.role, s.display_name as staff
       from member_logins u left join staff s on s.id = u.staff_id
      where u.id = $1 and u.business_id = $2`,
    [actor, businessId],
  );
  if (!u) return undefined;
  const name = (u.name || u.staff || (u.email ?? "").split("@")[0] || "").replace(/\s+/g, " ").trim().slice(0, 40);
  return name ? { name, role: u.role } : undefined;
}

/**
 * A change to a visit, told by push: to the barber(s) whose column it is
 * (`kind`), and to Renat and the front desk when `owners` says so. The
 * words are a snapshot of the visit now (time, client's name, services,
 * barber), never the phone. Nothing for a visit already over, and nothing
 * to the login that made the change.
 *
 * A cancel also carries who cancelled (`by`): «client» when the caller
 * says so (src/lib/visits.ts cancelByClient), else the login in `actor`.
 *
 * The bell (046_bell.sql) gets the same, by the same rules, for every
 * login with or without a phone, and also where push is not set up. The
 * number is that of the pushes queued.
 */
export async function pushVisitChange(
  q: Querier,
  o: {
    businessId: string;
    appointmentId: string;
    staffIds: string[];
    kind: "visit_new" | "visit_moved" | "visit_cancelled";
    owners?: { kind: "own_online" | "own_client" | "own_barber"; action?: "moved" | "cancelled" } | null;
    actor?: string | null;
    extra?: Partial<VisitPayload>;
    now?: number;
  },
): Promise<number> {
  const now = o.now ?? Date.now();
  const [v] = await q<{ id: string; starts_at: Date; blocked_until: Date; client: string; staff: string; tz: string; services: VisitPayload["services"] }>(
    `select a.id, a.starts_at, a.blocked_until, c.name as client, s.display_name as staff, l.timezone as tz,
            coalesce((select jsonb_agg(x.name order by x.position) from appointment_services x where x.appointment_id = a.id), '[]'::jsonb) as services
       from appointments a
       join clients c on c.id = a.client_id
       join staff s on s.id = a.staff_id
       join locations l on l.id = a.location_id
      where a.id = $1 and a.business_id = $2`,
    [o.appointmentId, o.businessId],
  );
  if (!v || new Date(v.blocked_until).getTime() <= now) return 0;
  const by = o.kind === "visit_cancelled" ? (o.extra?.by ?? (await cancelledByLogin(q, o.businessId, o.actor))) : undefined;
  const payload: VisitPayload = {
    visitId: v.id,
    startsAt: new Date(v.starts_at).toISOString(),
    tz: v.tz,
    client: v.client,
    services: v.services,
    staff: v.staff,
    ...o.extra,
    ...(by ? { by } : {}),
    ...(o.owners?.action ? { action: o.owners.action } : {}),
  };
  const columns = [...new Set(o.staffIds)].map((staffId): PushMessage => ({ businessId: o.businessId, appointmentId: v.id, kind: o.kind, to: { staffId }, exceptUserId: o.actor, payload, now }));
  const salon = (told: string[]): PushMessage | null =>
    o.owners ? { businessId: o.businessId, appointmentId: v.id, kind: o.owners.kind, to: "owners", exceptUserId: o.actor, exceptUserIds: told, payload, now } : null;

  // Renat with a column of his own hears of a visit in it once: as the barber
  const rang: string[] = [];
  for (const m of columns) rang.push(...(await ringBell(q, m)));
  const toSalon = salon(rang);
  if (toSalon) await ringBell(q, toSalon);

  if (!pushConfigured()) return 0;
  const told: string[] = [];
  for (const m of columns) told.push(...(await queuePushTo(q, m)));
  let n = told.length;
  const pushSalon = salon(told);
  if (pushSalon) n += (await queuePushTo(q, pushSalon)).length;
  return n;
}

/* ---------- sending ---------- */

/** How long one push may take; the library has no timeout of its own. */
const SEND_TIMEOUT_MS = 5_000;
/** How long the push service keeps it for a phone that is off. */
const TTL_SECONDS = 6 * 60 * 60;

type WebPush = typeof import("web-push");

/** web-push is CommonJS: its functions may sit under `default`. */
async function loadWebPush(): Promise<WebPush> {
  const mod = (await import("web-push")) as WebPush & { default?: WebPush };
  return mod.default ?? mod;
}

/** 404 and 410: this subscription will never work again. Anything else is about this try. */
const isGone = (err: unknown) => {
  const code = (err as { statusCode?: unknown })?.statusCode;
  return code === 404 || code === 410;
};

export type PushSendResult = { devices: number; sent: number; failed: number; gone: number };

export type PushTarget = { endpoint: string; p256dh: string; auth: string };
export type PushOutcome = "sent" | "gone" | "failed";

/**
 * One message to each of these phones: what its push service answered.
 * Shared by the logins' phones (below) and the clients' (client-push.ts).
 * «gone» is for good (404/410, or a row that is no push service at all);
 * «failed» may work on a later try.
 */
export async function pushToPhones(subs: PushTarget[], msg: PushText, env: Env = process.env): Promise<PushOutcome[]> {
  const details = vapid(env);
  if (!details) throw new Error("push is not configured");
  if (!subs.length) return [];
  const wp = await loadWebPush();
  const payload = JSON.stringify({ title: msg.title.slice(0, 100), body: msg.body.slice(0, 300), url: msg.url.slice(0, 500), tag: msg.tag.slice(0, 100) });
  return Promise.all(
    subs.map(async (s): Promise<PushOutcome> => {
      // a row that is not a push service is never called, only retired
      if (!isPushEndpoint(s.endpoint)) return "gone";
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          wp
            .sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { vapidDetails: details, TTL: TTL_SECONDS, urgency: "high" })
            .then(() => "sent" as const),
          new Promise<"failed">((resolve) => {
            timer = setTimeout(() => resolve("failed"), SEND_TIMEOUT_MS);
          }),
        ]);
      } catch (err) {
        if (isGone(err)) return "gone";
        console.error("[push] a phone refused the push:", (err as { statusCode?: unknown })?.statusCode ?? "error");
        return "failed";
      } finally {
        clearTimeout(timer);
      }
    }),
  );
}

/**
 * Send one message to every live phone of one login. Throws when nothing
 * could be sent but something may still work later (the outbox retries);
 * a login with no live phone sends nothing and does not throw.
 */
export async function sendPushToUser(q: Querier, userId: string, msg: PushText, env: Env = process.env): Promise<PushSendResult> {
  if (!vapid(env)) throw new Error("push is not configured");
  // a login switched off since the push was queued gets nothing
  const subs = await q<{ endpoint: string; p256dh: string; auth: string }>(
    `select p.endpoint, p.p256dh, p.auth from push_subscriptions p join users u on u.id = p.user_id
      where p.user_id = $1 and p.retired_at is null and u.active order by p.created_at`,
    [userId],
  );
  if (!subs.length) return { devices: 0, sent: 0, failed: 0, gone: 0 };
  const outcomes = await pushToPhones(subs, msg, env);
  const ok = subs.filter((_, i) => outcomes[i] === "sent").map((s) => s.endpoint);
  const gone = subs.filter((_, i) => outcomes[i] === "gone").map((s) => s.endpoint);
  if (ok.length) await q("update push_subscriptions set last_ok_at = now() where endpoint = any($1::text[])", [ok]);
  if (gone.length) await q("update push_subscriptions set retired_at = now(), retired_reason = 'gone' where endpoint = any($1::text[]) and retired_at is null", [gone]);
  const res = { devices: subs.length, sent: ok.length, failed: subs.length - ok.length - gone.length, gone: gone.length };
  if (!res.sent && res.failed) throw new Error(`push failed on ${res.failed} phone(s)`);
  return res;
}

/**
 * A login's push from one business when the login works in two or more
 * (docs/multi-business.md, M2): the title starts with the business's name,
 * and the link carries `?biz=<slug>`, so a tap opens it in that business
 * (the proxy hands such a link to /admin/switch first). A login with one
 * business gets the push as it was. A link that is not the staff app's
 * own (a client's /v/ link) is left alone.
 */
export async function placeTagged(q: Querier, userId: string, businessId: string, text: PushText): Promise<PushText> {
  if (!LOGIN_ID.test(userId)) return text;
  const rows = await q<{ business_id: string; slug: string; name: string }>(
    `select m.business_id, b.slug, b.name from memberships m join businesses b on b.id = m.business_id
      where m.user_id = $1 and m.active and m.removed_at is null`,
    [userId],
  );
  const here = rows.find((r) => r.business_id === businessId);
  if (rows.length < 2 || !here) return text;
  const staffLink = /^\/(admin|b)(\/|\?|$)/.test(text.url);
  const url = staffLink ? `${text.url}${text.url.includes("?") ? "&" : "?"}biz=${encodeURIComponent(here.slug)}` : text.url;
  return { ...text, title: `${here.name} · ${text.title}`, url };
}
