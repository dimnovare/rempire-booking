/**
 * Web Push for clients (docs/apps.md, docs/client-app.md): the reminder
 * before a visit as a notification on the client's own phone, and what the
 * salon did to his visit: moved it, cancelled it, or wrote him in.
 *
 * A phone may hear of a visit in one of two ways (the view
 * client_visit_phones, 068):
 *
 *   by the visit's link   he turned notifications on after a booking, on the
 *                         confirmation or the visit page, and the visit's own
 *                         link says which visit this phone is for
 *                         (src/app/api/visit/[token]/push). It is tied to
 *                         that one visit, never to the client (013): anyone
 *                         can book with someone else's phone number, and that
 *                         must not hand him the messages about that person's
 *                         other visits. A phone that is on already is added
 *                         to a new booking by the booking page itself, with
 *                         no extra tap;
 *   by a sign-in          the browser signed in with a code sent to the
 *                         number («Мои записи», src/lib/client-session.ts):
 *                         every visit of that number, those the salon wrote
 *                         in too.
 *
 * Each phone has three switches of its own (client_phones; PUSH_GROUP says
 * which message answers to which). The messages are outbox rows (channel
 * 'push'), sent by src/lib/outbox.ts with the staff's pushes. Whether a kind
 * goes at all is the salon's «Уведомления» (src/lib/admin/notifications.ts).
 * The keys are the staff app's own (src/lib/push.ts).
 */
import { pushTells, readNotify, sends, type PushTells } from "./admin/notifications";
import type { Business } from "./availability";
import { CHANGE_LETTER_DELAY_MS } from "./booking";
import { visitClientTakes } from "./client-notify";
import { withTx, type Querier } from "./db";
import { pushConfigured, pushToPhones, type PushSendResult, type PushSubscriptionInput } from "./push";
import type { ClientVisitKind, PushText } from "./push-kinds";
import { isReminderChannel } from "./settings";

type Env = Record<string, string | undefined>;

/* ---------- the phone's three switches ---------- */

/** «Мои записи», «Поздравления и приглашения», «Новости и предложения». */
export const PUSH_GROUPS = ["visits", "greetings", "news"] as const;
export type PushGroup = (typeof PUSH_GROUPS)[number];
export type PhoneSwitches = Record<PushGroup, boolean>;

const COLUMN: Record<PushGroup, string> = { visits: "visits_on", greetings: "greetings_on", news: "news_on" };

/** The switch a client's message answers to, by its outbox kind. */
export const PUSH_GROUP: Readonly<Record<string, PushGroup>> = {
  client_reminder: "visits",
  confirmation: "visits",
  moved: "visits",
  cancelled: "visits",
  manual: "visits",
  birthday: "greetings",
  no_show: "greetings",
  review_request: "greetings",
  mass: "news",
};

/** As SQL: may some phone hear of this visit, by this switch? `visit` is a column of ours, never a value. */
export const phoneOnSql = (visit: string, group: PushGroup) => `exists (select 1 from client_visit_phones p where p.appointment_id = ${visit} and p.${COLUMN[group]})`;

/* ---------- what the salon sends ---------- */

/**
 * What a client's notifications tell him in this business now; null when
 * they tell nothing (no keys on this server, or every one of them is off on
 * «Уведомления»): then no page offers them.
 */
export async function clientPushTells(q: Querier, businessId: string, env: Env = process.env): Promise<PushTells | null> {
  if (!pushConfigured(env)) return null;
  const [b] = await q<{ settings: unknown }>("select settings from businesses where id = $1", [businessId]);
  if (!b) return null;
  const t = pushTells(readNotify(b.settings));
  return t.reminder || t.moved || t.cancelled || t.created ? t : null;
}

/** Are clients offered notifications here? */
export const clientPushOffered = async (q: Querier, businessId: string, env: Env = process.env): Promise<boolean> => (await clientPushTells(q, businessId, env)) !== null;

/** Renat's switch: the reminder by SMS, by a notification, or both. Kept in the audit like his other switches. */
export async function setClientReminder(business: Pick<Business, "id">, actor: string, value: string): Promise<boolean> {
  if (!isReminderChannel(value)) return false;
  return withTx(async (tx) => {
    const r = await tx<{ id: string }>("update businesses set settings = settings || jsonb_build_object('client_reminder', $2::text) where id = $1 returning id", [business.id, value]);
    if (!r.length) return false;
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'business', $2, 'settings', $3::jsonb)`, [actor, business.id, JSON.stringify({ client_reminder: value })]);
    return true;
  });
}

/**
 * This browser is on in this business (client_phones), its switches as they
 * were. `sessionId`: the sign-in it has; undefined leaves the one it had
 * (null takes it away).
 */
export async function saveClientPhone(q: Querier, businessId: string, s: PushSubscriptionInput, sessionId?: string | null): Promise<void> {
  await q(
    `insert into client_phones (endpoint, business_id, p256dh, auth, label, session_id) values ($1, $2, $3, $4, $5, $6)
     on conflict (endpoint, business_id) do update
        set p256dh = excluded.p256dh, auth = excluded.auth,
            label = case when excluded.label = '' then client_phones.label else excluded.label end,
            session_id = case when $7::boolean then excluded.session_id else client_phones.session_id end,
            retired_at = null, retired_reason = null`,
    [s.endpoint, businessId, s.p256dh, s.auth, s.label, sessionId ?? null, sessionId !== undefined],
  );
}

/**
 * This phone hears of this visit, by its link. The same browser may be on
 * for several visits, a row each; turned on again for the same visit, it is
 * the same row, brought back if it was off.
 */
export async function saveClientSubscription(q: Querier, businessId: string, appointmentId: string, s: PushSubscriptionInput, sessionId?: string | null): Promise<void> {
  await saveClientPhone(q, businessId, s, sessionId);
  await q(
    `insert into client_push_subscriptions (endpoint, appointment_id, business_id, p256dh, auth, label) values ($1, $2, $3, $4, $5, $6)
     on conflict (endpoint, appointment_id) do update
        set p256dh = excluded.p256dh, auth = excluded.auth,
            label = case when excluded.label = '' then client_push_subscriptions.label else excluded.label end,
            retired_at = null, retired_reason = null`,
    [s.endpoint, appointmentId, businessId, s.p256dh, s.auth, s.label],
  );
}

/** The client turned it off on this phone, for this visit. False when it was not on. */
export async function removeClientSubscription(q: Querier, appointmentId: string, endpoint: string): Promise<boolean> {
  const rows = await q<{ endpoint: string }>(
    "update client_push_subscriptions set retired_at = now(), retired_reason = 'user' where endpoint = $1 and appointment_id = $2 and retired_at is null returning endpoint",
    [String(endpoint).slice(0, 2000), appointmentId],
  );
  return rows.length > 0;
}

/** The three switches of this browser in this business; null when it is not on. Its push address is the browser's own secret: whoever has it is that browser. */
export async function phoneSwitches(q: Querier, businessId: string, endpoint: string): Promise<PhoneSwitches | null> {
  const [p] = await q<{ visits_on: boolean; greetings_on: boolean; news_on: boolean }>(
    "select visits_on, greetings_on, news_on from client_phones where endpoint = $1 and business_id = $2 and retired_at is null",
    [String(endpoint).slice(0, 2000), businessId],
  );
  return p ? { visits: p.visits_on, greetings: p.greetings_on, news: p.news_on } : null;
}

/** Turn one of them on or off. False when this browser is not on here. */
export async function setPhoneSwitch(q: Querier, businessId: string, endpoint: string, group: PushGroup, on: boolean): Promise<boolean> {
  const rows = await q<{ endpoint: string }>(
    `update client_phones set ${COLUMN[group]} = $3 where endpoint = $1 and business_id = $2 and retired_at is null returning endpoint`,
    [String(endpoint).slice(0, 2000), businessId, on],
  );
  return rows.length > 0;
}

/* ---------- a change of the salon's ---------- */

/**
 * Tell the client's phones that the salon wrote him in («confirmation»),
 * moved his visit or cancelled it. Call it in the change's own transaction,
 * with the visit row locked, and never for what he did himself. Nothing is
 * queued when the salon has it off on «Уведомления», when he takes no such
 * message (his card), or when no phone may hear of this visit.
 *
 * Built from the visit as it is when it goes (src/lib/outbox.ts). A move
 * waits as its letter does, so a few quick ones send one notification,
 * which says the time he knew first; a cancel takes a waiting one back.
 */
export async function queueClientPush(
  tx: Querier,
  businessId: string,
  appointmentId: string,
  kind: ClientVisitKind,
  from: { startsAt: Date; staffId: string } | null = null,
  now = Date.now(),
): Promise<boolean> {
  if (kind === "cancelled") {
    const untold = await tx<{ kind: string }>(
      "update notifications set status = 'cancelled', locked_until = null where appointment_id = $1 and channel = 'push' and kind in ('confirmation', 'moved') and status = 'queued' returning kind",
      [appointmentId],
    );
    // written in and cancelled before he heard of it: nothing to tell
    if (untold.some((r) => r.kind === "confirmation")) return false;
  }
  const [v] = await tx<{ settings: unknown; locale: string; phone: boolean }>(
    `select b.settings, ${CLIENT_LOCALE} as locale, ${phoneOnSql("a.id", "visits")} as phone
       from appointments a join businesses b on b.id = a.business_id join clients c on c.id = a.client_id
      where a.id = $1 and a.business_id = $2`,
    [appointmentId, businessId],
  );
  if (!v?.phone || !sends(readNotify(v.settings), kind, "push")) return false;
  if (!(await visitClientTakes(tx, appointmentId, "push", kind))) return false;
  if (kind === "moved") {
    const [waiting] = await tx<{ id: string }>(
      "select id from notifications where appointment_id = $1 and channel = 'push' and kind in ('confirmation', 'moved') and status = 'queued' limit 1",
      [appointmentId],
    );
    if (waiting) return false;
  }
  const [staff] = from ? await tx<{ display_name: string }>("select display_name from staff where id = $1", [from.staffId]) : [];
  const payload = from ? { fromStart: from.startsAt.toISOString(), fromStaffId: from.staffId, fromStaff: staff?.display_name ?? "" } : {};
  await tx(
    `insert into notifications (business_id, appointment_id, channel, kind, recipient, locale, payload, send_at, created_at)
     values ($1, $2::uuid, 'push', $3, $2::uuid::text, $4, $5::jsonb, $6, $7)`,
    [businessId, appointmentId, kind, v.locale, JSON.stringify(payload), new Date(now + (kind === "moved" ? CHANGE_LETTER_DELAY_MS : 0)), new Date(now)],
  );
  return true;
}

/**
 * The language of a notification about the visit `a` of the client `c`: the
 * one he booked in; for a visit the salon wrote in, his card's (the last one
 * he used here).
 */
export const CLIENT_LOCALE = "case when a.source = 'online' then a.locale else c.locale end";

/* ---------- sending ---------- */

/**
 * Send one message to every live phone that may hear of this visit and has
 * the message's switch on, each once. Throws when nothing could be sent but
 * something may still work later (the outbox retries); a visit with no such
 * phone sends nothing and does not throw. A phone the push service disowns
 * is off everywhere.
 */
export async function sendPushToClient(q: Querier, appointmentId: string, msg: PushText, group: PushGroup, env: Env = process.env): Promise<PushSendResult> {
  if (!pushConfigured(env)) throw new Error("push is not configured");
  const subs = await q<{ endpoint: string; p256dh: string; auth: string }>(
    `select endpoint, p256dh, auth from (
       select distinct on (endpoint) endpoint, p256dh, auth, created_at from client_visit_phones where appointment_id = $1 and ${COLUMN[group]} order by endpoint
     ) x order by created_at, endpoint`,
    [appointmentId],
  );
  if (!subs.length) return { devices: 0, sent: 0, failed: 0, gone: 0 };
  const outcomes = await pushToPhones(subs, msg, env);
  const ok = subs.filter((_, i) => outcomes[i] === "sent").map((s) => s.endpoint);
  const gone = subs.filter((_, i) => outcomes[i] === "gone").map((s) => s.endpoint);
  if (ok.length) {
    await q("update client_phones set last_ok_at = now() where endpoint = any($1::text[]) and business_id = (select business_id from appointments where id = $2)", [ok, appointmentId]);
    await q("update client_push_subscriptions set last_ok_at = now() where endpoint = any($1::text[]) and appointment_id = $2", [ok, appointmentId]);
  }
  if (gone.length) {
    await q("update client_phones set retired_at = now(), retired_reason = 'gone' where endpoint = any($1::text[]) and retired_at is null", [gone]);
    await q("update client_push_subscriptions set retired_at = now(), retired_reason = 'gone' where endpoint = any($1::text[]) and retired_at is null", [gone]);
  }
  const res = { devices: subs.length, sent: ok.length, failed: subs.length - ok.length - gone.length, gone: gone.length };
  if (!res.sent && res.failed) throw new Error(`push failed on ${res.failed} phone(s)`);
  return res;
}
