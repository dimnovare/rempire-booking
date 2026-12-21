/**
 * The outage watcher: a Cloudflare Worker (docs/watcher.md, Dim 21.12.2026,
 * in place of UptimeRobot). Every 5 minutes it asks three pages of the
 * booking how they are:
 *
 *   booking  BOOKING_URL/api/health        the client booking can take a visit
 *   staff    STAFF_URL/api/health          the admin and the barber app open
 *   cron     BOOKING_URL/api/health/cron   the message job ran (SMS, e-mails, reminders)
 *
 * A page counts as down after two failed runs in a row (10 minutes). Then
 * one SMS goes from REMPIRE through Messaggio, Renat's own account, to
 * every number in ALERT_TO; another when it works again. Nothing else
 * talks to the booking, so it keeps working when Vercel or Railway don't.
 *
 * Also sent: «включён» when the watched addresses or the numbers change
 * (the test that the SMS path works), and on the 1st of each month from
 * 9:00 a «still here» note with last month's outages, to the first number
 * only, so a watcher that stopped is noticed.
 *
 * Settings (the Worker's Variables and Secrets):
 *   BOOKING_URL, STAFF_URL   the two hosts, no path (default rempire.ee's)
 *   MESSAGGIO_SENDER         the sender name, REMPIRE
 *   MESSAGGIO_LOGIN          Secret, the project's login (Dim pastes it)
 *   ALERT_TO                 Secret, the numbers, split by «,» (Dim pastes them)
 *   STATE                    a KV namespace binding: one key, «state»
 * Without MESSAGGIO_LOGIN or ALERT_TO it only watches; the status page
 * (GET /) shows what it sees. The status page never sends anything.
 *
 * Messaggio's API is the one src/lib/sms.ts uses. One self-contained file:
 * the Cloudflare dashboard's editor takes it as it is.
 */

export const CHECKS = [
  { id: "booking", host: "bookingUrl", path: "/api/health", name: "сайт записи" },
  { id: "staff", host: "staffUrl", path: "/api/health", name: "приложение барберов" },
  { id: "cron", host: "bookingUrl", path: "/api/health/cron", name: "SMS и письма клиентам" },
];

/** Failed runs in a row before a page counts as down. */
const THRESHOLD = 2;
const TIMEOUT_MS = 10_000;
const MESSAGGIO_URL = "https://msg.messaggio.com/api/v1/send";
const TZ = "Europe/Tallinn";
const MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
const ON_TEXT = "REMPIRE: наблюдатель записи включён, проверка каждые 5 минут.";

/** The numbers in ALERT_TO, digits only (Messaggio takes them without «+»). */
export function recipients(raw) {
  return String(raw ?? "")
    .split(/[,;]+/)
    .map((p) => p.replace(/\D/g, ""))
    .filter(Boolean);
}

const noSlash = (u) => String(u).trim().replace(/\/+$/, "");

/** The Worker's settings, read from its env. */
export function config(env) {
  return {
    bookingUrl: noSlash(env.BOOKING_URL || "https://booking.rempire.ee"),
    staffUrl: noSlash(env.STAFF_URL || "https://staff.rempire.ee"),
    sender: String(env.MESSAGGIO_SENDER || "REMPIRE").trim(),
    login: String(env.MESSAGGIO_LOGIN || "").trim(),
    to: recipients(env.ALERT_TO),
  };
}

const armed = (c) => Boolean(c.login) && c.to.length > 0;

/** FNV-1a, so the state remembers which numbers were told without keeping them. */
function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}
const notifyKey = (c) => hash(JSON.stringify([c.bookingUrl, c.staffUrl, c.sender, c.to]));
const urlsKey = (c) => `${c.bookingUrl} ${c.staffUrl}`;

/** Tallinn's calendar and clock for a moment. */
function local(d) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return { date: `${p.day}.${p.month}`, month: `${p.year}-${p.month}`, day: Number(p.day), hour: Number(p.hour), time: `${p.hour}:${p.minute}` };
}

/** «10:05» today, «22.12 23:55» on another day. */
function when(iso, now) {
  const a = local(new Date(iso));
  return a.date === local(now).date ? a.time : `${a.date} ${a.time}`;
}

/** The SMS texts. `checks` are entries of CHECKS. */
export function smsText(kind, checks, since, until) {
  const names = checks.map((c) => c.name).join(", ");
  if (kind === "down") return `REMPIRE: не работает ${names} с ${since}.`;
  const span = since.includes(" ") || until.includes(" ") ? `${since} – ${until}` : `${since}–${until}`;
  return `REMPIRE: снова работает ${names} (сбой ${span}).`;
}

const freshChecks = () => Object.fromEntries(CHECKS.map((c) => [c.id, { ok: true, fails: 0, since: null, alerted: false }]));

/**
 * The state after one run's results (`results`: check id → page ok).
 * Pure: nothing is sent here.
 */
export function observe(prev, results, now, c) {
  const s = prev && prev.v === 1 ? structuredClone(prev) : { v: 1, urls: urlsKey(c), notified: null, checks: freshChecks(), month: null, outages: 0, prevMonth: null, prevOutages: 0, aliveFor: null, lastRun: null };
  if (s.urls !== urlsKey(c)) {
    // other hosts (staging → production): their history starts now
    s.urls = urlsKey(c);
    s.checks = freshChecks();
  }
  const month = local(now).month;
  if (s.month !== month) {
    s.prevMonth = s.month;
    s.prevOutages = s.month ? s.outages : 0;
    s.outages = 0;
    s.month = month;
  }
  for (const check of CHECKS) {
    const st = s.checks[check.id];
    st.ok = results[check.id] === true;
    if (!st.ok) {
      st.fails += 1;
      st.since ??= now.toISOString();
    } else {
      st.fails = 0;
      // a reported outage keeps its start for the «снова работает» text
      if (!st.alerted) st.since = null;
    }
  }
  s.lastRun = now.toISOString();
  return s;
}

const isDown = (st) => !st.ok && st.fails >= THRESHOLD && !st.alerted;
const isBack = (st) => st.ok && st.alerted;
const earliest = (s, checks) => checks.map((c) => s.checks[c.id].since).filter(Boolean).sort()[0];

/** The messages owed in this state: [{ key, to: "all" | "first", text }]. */
export function due(s, now, c) {
  if (!armed(c)) return [];
  const out = [];
  if (s.notified !== notifyKey(c)) out.push({ key: "on", to: "all", text: ON_TEXT });
  const down = CHECKS.filter((ch) => isDown(s.checks[ch.id]));
  if (down.length) out.push({ key: "down", to: "all", text: smsText("down", down, when(earliest(s, down), now), "") });
  const back = CHECKS.filter((ch) => isBack(s.checks[ch.id]));
  if (back.length) {
    const since = earliest(s, back) ?? now.toISOString();
    const nowLocal = local(now);
    const until = local(new Date(since)).date === nowLocal.date ? nowLocal.time : `${nowLocal.date} ${nowLocal.time}`;
    out.push({ key: "up", to: "all", text: smsText("up", back, when(since, now), until) });
  }
  const l = local(now);
  if (s.prevMonth && l.day === 1 && l.hour >= 9 && s.aliveFor !== s.month) {
    const name = MONTHS[Number(s.prevMonth.slice(5)) - 1];
    out.push({ key: "alive", to: "first", text: `REMPIRE: наблюдатель записи работает. Сбоев за ${name}: ${s.prevOutages}.` });
  }
  return out;
}

/** The state once the message `key` reached at least one number. */
export function delivered(s, key, now, c) {
  const n = structuredClone(s);
  if (key === "on") n.notified = notifyKey(c);
  if (key === "down") {
    for (const ch of CHECKS) if (isDown(n.checks[ch.id])) n.checks[ch.id].alerted = true;
    n.outages += 1;
  }
  if (key === "up") {
    for (const ch of CHECKS) {
      const st = n.checks[ch.id];
      if (isBack(st)) Object.assign(st, { alerted: false, since: null });
    }
  }
  if (key === "alive") n.aliveFor = n.month;
  return n;
}

/** One page: ok only for 200 with { ok: true }. Never throws. */
export async function probe(url, fetchFn) {
  try {
    const res = await fetchFn(url, { headers: { Accept: "application/json", "User-Agent": "rempire-watcher" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status !== 200) return false;
    const body = await res.json().catch(() => null);
    return body?.ok === true;
  } catch {
    return false;
  }
}

/** One SMS through Messaggio. True when it was accepted. Never throws. */
export async function sendSms(c, phone, text, fetchFn) {
  try {
    const res = await fetchFn(MESSAGGIO_URL, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "Messaggio-Login": c.login },
      body: JSON.stringify({ recipients: [{ phone }], channels: ["sms"], sms: { from: c.sender, content: [{ type: "text", text }] } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.log(`Messaggio answered ${res.status}`);
      return false;
    }
    const out = await res.json().catch(() => null);
    const m = Array.isArray(out?.messages) ? out.messages[0] : undefined;
    if (m?.error) {
      console.log(`Messaggio refused a number: ${m.error.title ?? ""}`);
      return false;
    }
    return true;
  } catch {
    console.log("Messaggio could not be reached");
    return false;
  }
}

/** One run: ask the pages, send what is due, keep the state. */
export async function run(env, now = new Date(), fetchFn = (u, i) => fetch(u, i)) {
  if (!env.STATE) throw new Error("The KV namespace binding STATE is missing.");
  const c = config(env);
  const prev = JSON.parse((await env.STATE.get("state")) ?? "null");
  const results = Object.fromEntries(await Promise.all(CHECKS.map(async (ch) => [ch.id, await probe(c[ch.host] + ch.path, fetchFn)])));
  let s = observe(prev, results, now, c);
  for (const m of due(s, now, c)) {
    let reached = false;
    for (const phone of m.to === "first" ? c.to.slice(0, 1) : c.to) if (await sendSms(c, phone, m.text, fetchFn)) reached = true;
    if (reached) s = delivered(s, m.key, now, c);
    console.log(`${m.key}: ${reached ? "sent" : "not sent, will try again"}`);
  }
  await env.STATE.put("state", JSON.stringify(s));
  console.log(CHECKS.map((ch) => `${ch.id}=${s.checks[ch.id].ok ? "ok" : `down×${s.checks[ch.id].fails}`}`).join(" "));
  return s;
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(run(env, new Date(controller.scheduledTime)));
  },

  /** GET /: what the watcher saw last. Sends nothing; no phone numbers. */
  async fetch(request, env) {
    if (request.method !== "GET" || new URL(request.url).pathname !== "/") return new Response("Not found", { status: 404 });
    const c = config(env);
    const s = JSON.parse((await env.STATE?.get("state")) ?? "null");
    const checks = Object.fromEntries(
      CHECKS.map((ch) => {
        const st = s?.checks?.[ch.id];
        return [ch.id, !st ? "unknown" : st.ok ? "ok" : `down since ${st.since}`];
      }),
    );
    const body = { watching: [c.bookingUrl, c.staffUrl], armed: armed(c), lastRun: s?.lastRun ?? null, checks, outagesThisMonth: s?.outages ?? 0 };
    return new Response(JSON.stringify(body, null, 2), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
  },
};
