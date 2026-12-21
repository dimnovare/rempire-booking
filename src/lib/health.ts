/**
 * Is the booking up? Two answers for the uptime monitor (docs/launch.md,
 * B7; docs/test-plan.md § 11):
 *
 * - `bookingHealth`: the database answers, and it is a real one. On the
 *   live site (indexing on) a throwaway in-memory database counts as down:
 *   bookings made there are lost (DB_DRIVER=auto without DATABASE_URL).
 *   The live site is also down when its messages cannot go out
 *   (`messageProblems`): a visit booked then gets no confirmation and no
 *   reminder, and a login code never arrives, while every page looks fine.
 *   Staging (indexing off) prints its messages on purpose and is never
 *   asked this.
 * - `cronHealth`: the message job (/api/cron/outbox, every 5 minutes) ran
 *   lately and finished. Booking still works without it, but reminders and
 *   pushes stop, so it has a monitor of its own.
 *
 * Neither answer carries an error message or any client's data: the
 * problems are fixed codes, never a key, a phone or an address.
 */
import { emailState, smsState } from "@/lib/channels";
import { dbConfigured, dbKind, type Querier } from "@/lib/db";
import { indexingAllowed } from "@/lib/indexing";
import { urlFrom } from "@/lib/site";

type Env = Record<string, string | undefined>;

export const HEALTH = {
  /** How long the database may take to answer `select 1`. */
  dbTimeoutMs: 3000,
  /** The cron runs every 5 minutes: three missed runs and it is late. */
  cronLateMin: 15,
  /** The outbox's window: its last 24 hours. */
  outboxWindowH: 24,
  /**
   * A channel is failing when, in that window, at least this many of its
   * messages failed for good and more failed than went out. A few failed
   * letters to mistyped addresses are a normal day; this many, outweighing
   * the sent ones, is a provider that refuses everything.
   */
  outboxFailedMin: 5,
} as const;

/**
 * Why the live site's messages cannot go out, as fixed codes:
 *   sms_off / sms_console, email_off / email_console: the channel is not
 *     «live» (src/lib/channels.ts): no provider keys, or set to print;
 *   site_url / staff_url: SITE_URL or STAFF_URL unset, or not on
 *     rempire.ee. Unset, src/lib/site.ts falls back to staging without a
 *     word, and every link in a letter or SMS would lead there;
 *   outbox_<channel>_failing: that channel's messages fail (HEALTH above).
 */
export type HealthProblem =
  | "sms_off"
  | "sms_console"
  | "email_off"
  | "email_console"
  | "site_url"
  | "staff_url"
  | `outbox_${string}_failing`;

export type BookingHealth = {
  ok: boolean;
  db: "ok" | "down" | "missing";
  store: "postgres" | "memory";
  /** The live site only (indexing on): what keeps its messages from going out; empty when nothing does. */
  problems?: HealthProblem[];
};

/** The outbox's last 24 hours, per channel: messages failed for good, and messages sent. */
export type OutboxCounts = { channel: string; failed: number; sent: number }[];

/** rempire.ee itself or one of its own subdomains (book., staff.); «notrempire.ee» is not. */
function liveAddress(raw: string | undefined): boolean {
  const host = urlFrom(raw)?.hostname.toLowerCase() ?? "";
  return host === "rempire.ee" || host.endsWith(".rempire.ee");
}

/** What keeps the live site's messages from going out, from its env and the outbox's counts. Pure, for the tests. */
export function messageProblems(env: Env, outbox: OutboxCounts): HealthProblem[] {
  const out: HealthProblem[] = [];
  const sms = smsState(env);
  if (sms !== "live") out.push(`sms_${sms}`);
  const email = emailState(env);
  if (email !== "live") out.push(`email_${email}`);
  if (!liveAddress(env.SITE_URL)) out.push("site_url");
  // asked for on its own: unset, the staff side quietly shares SITE_URL, and the live site has two addresses
  if (!liveAddress(env.STAFF_URL)) out.push("staff_url");
  for (const c of outbox) {
    if (c.failed >= HEALTH.outboxFailedMin && c.failed > c.sent) out.push(`outbox_${c.channel}_failing`);
  }
  return out;
}

/**
 * The outbox's last 24 hours per channel, in one pass over the table with
 * no join (the uptime monitor asks every few minutes). A message that
 * failed for good keeps the time of its last try in send_at (the outbox
 * moves send_at with every retry, src/lib/outbox.ts); a sent one has
 * sent_at.
 */
async function outboxCounts(q: Querier, now: number): Promise<OutboxCounts> {
  const since = new Date(now - HEALTH.outboxWindowH * 3_600_000);
  return within(
    q<{ channel: string; failed: number; sent: number }>(
      `select channel,
              count(*) filter (where status = 'failed')::int as failed,
              count(*) filter (where status = 'sent')::int as sent
         from notifications
        where (status = 'failed' and send_at > $1) or (status = 'sent' and sent_at > $1)
        group by channel
        order by channel`,
      [since],
    ),
    HEALTH.dbTimeoutMs,
  );
}

export type CronHealth = {
  ok: boolean;
  /** «not_configured»: no CRON_SECRET, so no cron is expected here. */
  state: "ok" | "late" | "failed" | "never" | "not_configured" | "db_down";
  last: string | null;
  minutesAgo: number | null;
};

function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

export async function bookingHealth(q: Querier, env: Env = process.env, now = Date.now()): Promise<BookingHealth> {
  const store = dbKind(env) === "pglite" ? "memory" : "postgres";
  const live = indexingAllowed(env);
  if (!dbConfigured(env)) return live ? { ok: false, db: "missing", store, problems: messageProblems(env, []) } : { ok: false, db: "missing", store };
  let db: BookingHealth["db"] = "ok";
  try {
    // a business must be there too: an empty database books nobody
    const rows = await within(q<{ n: number }>("select count(*)::int as n from businesses"), HEALTH.dbTimeoutMs);
    if (!rows[0] || rows[0].n < 1) db = "down";
  } catch {
    db = "down";
  }
  // staging: exactly as before, its messages print or go to testers on purpose
  if (!live) return { ok: db === "ok", db, store };
  // an outbox that cannot be read adds nothing: «db» above already speaks for the database
  const outbox = db === "ok" ? await outboxCounts(q, now).catch((): OutboxCounts => []) : [];
  const problems = messageProblems(env, outbox);
  return { ok: db === "ok" && store !== "memory" && problems.length === 0, db, store, problems };
}

export async function cronHealth(q: Querier, now = Date.now(), env: Env = process.env): Promise<CronHealth> {
  if (!env.CRON_SECRET) return { ok: false, state: "not_configured", last: null, minutesAgo: null };
  let rows: { at: Date | string; ok: boolean }[];
  try {
    rows = await within(q<{ at: Date | string; ok: boolean }>("select at, ok from heartbeats where name = 'cron'"), HEALTH.dbTimeoutMs);
  } catch {
    return { ok: false, state: "db_down", last: null, minutesAgo: null };
  }
  const row = rows[0];
  if (!row) return { ok: false, state: "never", last: null, minutesAgo: null };
  const at = new Date(row.at);
  const minutesAgo = Math.floor((now - at.getTime()) / 60_000);
  const state: CronHealth["state"] = !row.ok ? "failed" : minutesAgo > HEALTH.cronLateMin ? "late" : "ok";
  return { ok: state === "ok", state, last: at.toISOString(), minutesAgo };
}

/** The cron's own stamp, at the end of every run (src/app/api/cron/outbox/route.ts). */
export async function stampHeartbeat(q: Querier, name: string, ok: boolean, detail: Record<string, number | string | boolean> = {}, now = Date.now()): Promise<void> {
  await q(
    `insert into heartbeats (name, at, ok, detail) values ($1, $2, $3, $4::jsonb)
     on conflict (name) do update set at = excluded.at, ok = excluded.ok, detail = excluded.detail`,
    [name, new Date(now), ok, JSON.stringify(detail)],
  );
}
