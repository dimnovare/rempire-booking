/**
 * WhatsApp first, SMS as the fallback (Renat, 16.12.2026; docs/whatsapp.md).
 * Messaggio sells this account SMS only, so WhatsApp goes straight to Meta's
 * WhatsApp Cloud API from the salon's own number, no partner in between;
 * the SMS stays Messaggio's (src/lib/sms.ts).
 *
 * **Which messages.** Two, each through a Meta-approved template in the
 * client's language (ru, et, else en):
 *   - «code»: the booking code (src/lib/booking-code.ts), an AUTHENTICATION
 *     template; the code is its body parameter and its copy-code button's;
 *   - «reminder»: the visit reminder (src/lib/outbox.ts), a UTILITY
 *     template; its body parameters are the date, the time and the master,
 *     the reminder SMS's own values.
 * Everything else stays SMS: to Meta it is marketing, which costs more.
 *
 * **When.** Every one of WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID,
 * WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN filled, and that kind's
 * template name (WHATSAPP_TEMPLATE_CODE, WHATSAPP_TEMPLATE_REMINDER).
 * Anything missing: the SMS alone, exactly as before. On a deployed site
 * that is not production yet (the staging test run, src/lib/test-run.ts)
 * WhatsApp goes only to the numbers in SMS_TEST_TO, as the SMS does; for
 * any other number it is not tried, and the SMS is printed as always.
 * With SMS_TRANSPORT=console it is printed too (`sentWhatsApp`), never on a
 * deployed site, where a code is never printed.
 *
 * **The fallback.** The SMS goes once, never both by accident and never
 * neither:
 *   - at once when the send fails (no answer, 4xx or 5xx, no message id)
 *     or the webhook says «failed» (131026: the number has no WhatsApp);
 *   - when it is not delivered («delivered» or «read»; «sent» alone is not
 *     enough: a phone that is off shows only that) within the kind's wait,
 *     WHATSAPP_WAIT_CODE_SEC (60) or WHATSAPP_WAIT_REMINDER_SEC (600);
 *   - the code also when the client taps «Не пришло? Отправить SMS».
 * Each row keeps where it stands (057_whatsapp.sql), and one conditional
 * update claims the SMS, whoever asks first (fallbackDueSql).
 *
 * **Meta's API.** POST https://graph.facebook.com/<version>/<phone number
 * id>/messages, `Authorization: Bearer <token>`, a «template» message
 * (whatsappPayload). The answer's messages[0].id is the message's «wamid»,
 * by which the webhook's statuses find it (src/app/api/webhooks/whatsapp);
 * an error is { error: { code, message, … } }. Only the status and Meta's
 * error code are ever logged: never the token, the number or a parameter.
 *
 * **The e2e server's stand-in** (the console transport only, never on a
 * deployed site): a number in WHATSAPP_CONSOLE_TO goes WhatsApp first as
 * if the four were set, printed with its wamid; the spec then posts the
 * webhook's statuses signed with the server's test WHATSAPP_APP_SECRET.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Querier } from "./db";
import { deployed, smsTransport, standIn, testNumbers } from "./sms";
import { testRun } from "./test-run";

type Env = Record<string, string | undefined>;

/** The messages that may go by WhatsApp: Meta's authentication template and a utility one. */
export type WhatsAppKind = "code" | "reminder";
/** What Meta said last: its answer to the send («accepted»), then the webhook's statuses. */
export type WaStatus = "accepted" | "sent" | "delivered" | "read" | "failed";
/** Why the SMS went after WhatsApp: the send or Meta said failed, not delivered in time, or the client asked. */
export type SmsFallback = "failed" | "timeout" | "asked";

export const WHATSAPP = {
  /** Graph API version unless WHATSAPP_GRAPH_VERSION says another (Meta: v24.0 released 08.10.2025, supported until 18.02.2028) */
  graphVersion: "v24.0",
  /** a send this slow is given up: the SMS goes instead */
  timeoutMs: 10_000,
  /** seconds to wait for «delivered» before the SMS, unless the env says another */
  waitSec: { code: 60, reminder: 600 } as Record<WhatsAppKind, number>,
  waitMinSec: 5,
  waitMaxSec: 86_400,
};

/** The four without which nothing goes by WhatsApp. */
export const WHATSAPP_CORE = ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"] as const;

const KIND: Record<WhatsAppKind, { template: string; wait: string }> = {
  code: { template: "WHATSAPP_TEMPLATE_CODE", wait: "WHATSAPP_WAIT_CODE_SEC" },
  reminder: { template: "WHATSAPP_TEMPLATE_REMINDER", wait: "WHATSAPP_WAIT_REMINDER_SEC" },
};

const filled = (v: string | undefined) => typeof v === "string" && v.trim() !== "";

/** All four of WHATSAPP_CORE are filled. */
export function whatsappSetUp(env: Env = process.env): boolean {
  return WHATSAPP_CORE.every((k) => filled(env[k]));
}

/** A kind's approved template name, or null: that kind goes by SMS alone. */
export function whatsappTemplate(kind: WhatsAppKind, env: Env = process.env): string | null {
  const v = env[KIND[kind]?.template ?? ""];
  return filled(v) ? String(v).trim() : null;
}

/**
 * What goes WhatsApp first from this deployment, for «Каналы отправки»
 * (src/lib/admin/notification-store.ts): the kinds whose template is set,
 * once the four are; else none, and everything goes by SMS. The names of
 * the env only, never a value.
 */
export function whatsappKinds(env: Env = process.env): WhatsAppKind[] {
  if (!whatsappSetUp(env)) return [];
  return (Object.keys(KIND) as WhatsAppKind[]).filter((k) => whatsappTemplate(k, env));
}

/** The kind's wait for «delivered», in seconds: a whole number from the env (5 to 86400), else its default. */
export function whatsappWaitSec(kind: WhatsAppKind, env: Env = process.env): number {
  const raw = String(env[KIND[kind].wait] ?? "").trim();
  if (!/^\d+$/.test(raw)) return WHATSAPP.waitSec[kind];
  return Math.min(WHATSAPP.waitMaxSec, Math.max(WHATSAPP.waitMinSec, Number(raw)));
}

/** The language Meta keeps a template in: ru or et, everything else en. */
export function whatsappLanguage(locale: string): "ru" | "et" | "en" {
  const l = String(locale ?? "").trim().toLowerCase().slice(0, 2);
  return l === "ru" || l === "et" ? l : "en";
}

/**
 * How a message of this kind to this number would go by WhatsApp: «meta»,
 * «console» (printed, a local run or the e2e server), or null: not at all,
 * the SMS alone. See the top of this file.
 */
export function whatsappRoute(kind: WhatsAppKind, to: string, env: Env = process.env): "meta" | "console" | null {
  // no template, or no secret to seal a code with (the fallback SMS needs it): SMS only
  if (!whatsappTemplate(kind, env) || !filled(env.WHATSAPP_APP_SECRET)) return null;
  // the e2e server's stand-in: never on a deployed site, the console transport only
  if (smsTransport(env) === "console" && standIn(env.WHATSAPP_CONSOLE_TO, to, env)) return "console";
  if (!whatsappSetUp(env)) return null;
  // printed like the SMS; a deployed site never prints a code
  if (env.SMS_TRANSPORT === "console") return deployed(env) ? null : "console";
  // the staging test run: the testers' own numbers only, as the SMS
  if (testRun(env) && !testNumbers(env).has(to)) return null;
  return "meta";
}

/** One WhatsApp message: its kind, the client's language, the template's {{1}}, {{2}}, … in order, and the code for its button. */
export type WhatsAppMessage = { kind: WhatsAppKind; locale: string; params: string[]; code?: string };

/**
 * The body Meta's /messages takes for one template message, or null when
 * it could not be sent at all: not a phone number, a parameter with no
 * words (Meta refuses an empty one; new lines and runs of spaces inside
 * one are made plain), a code template without its code (at most 15
 * characters). The code template has the code twice: its body parameter,
 * and its copy-code button's (a «url» button at index "0", as Meta's
 * authentication templates take it).
 */
export function whatsappPayload(to: string, template: string, msg: WhatsAppMessage) {
  const digits = String(to ?? "").replace(/^\+/, "");
  if (!/^[1-9]\d{6,14}$/.test(digits) || !template.trim()) return null;
  const params = (msg.params ?? []).map((p) => String(p ?? "").replace(/\s+/g, " ").trim());
  if (!params.length || params.some((p) => !p)) return null;
  const components: Record<string, unknown>[] = [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }];
  if (msg.kind === "code") {
    const code = String(msg.code ?? "").trim();
    if (!code || code.length > 15) return null;
    components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] });
  }
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: digits,
    type: "template",
    template: { name: template.trim(), language: { code: whatsappLanguage(msg.locale) }, components },
  };
}

/** The send did not go: the SMS goes instead. `code`: Meta's error code, when it gave one. */
export class WhatsAppFailed extends Error {
  constructor(
    message: string,
    readonly code: number | null = null,
  ) {
    super(message);
  }
}

export type WhatsAppSent = { provider: "meta" | "console"; wamid: string };

/** Messages the console printed, newest last (tests read it). */
export const sentWhatsApp: { to: string; template: string; language: string; params: string[]; wamid: string }[] = [];

/** Graph API version: WHATSAPP_GRAPH_VERSION when it looks like one («v24.0»), else the default. */
export function graphVersion(env: Env = process.env): string {
  const v = String(env.WHATSAPP_GRAPH_VERSION ?? "").trim();
  return /^v\d{1,3}\.\d{1,2}$/.test(v) ? v : WHATSAPP.graphVersion;
}

type MetaAnswer = { messages?: { id?: unknown }[]; error?: { code?: unknown } };

/**
 * Send one template message by WhatsApp; its wamid. Throws WhatsAppFailed
 * when it did not go (or might not have: a send that timed out counts as
 * failed, so the SMS goes, at the risk of both arriving).
 */
export async function sendWhatsApp(to: string, msg: WhatsAppMessage, env: Env = process.env): Promise<WhatsAppSent> {
  const route = whatsappRoute(msg.kind, to, env);
  const template = whatsappTemplate(msg.kind, env);
  if (!route || !template) throw new WhatsAppFailed("WhatsApp is not set up for this message");
  const body = whatsappPayload(to, template, msg);
  if (!body) throw new WhatsAppFailed("not a message WhatsApp takes");
  if (route === "console") {
    const wamid = `wamid.console-${randomUUID()}`;
    const params = (body.template.components[0] as { parameters: { text: string }[] }).parameters.map((p) => p.text);
    sentWhatsApp.push({ to, template, language: body.template.language.code, params, wamid });
    if (sentWhatsApp.length > 50) sentWhatsApp.shift();
    if (env.VITEST !== "true") console.log(`[whatsapp:console] to=${to} template=${template}/${body.template.language.code} wamid=${wamid}\n${params.join(" | ")}`);
    return { provider: "console", wamid };
  }
  const url = `https://graph.facebook.com/${graphVersion(env)}/${encodeURIComponent(String(env.WHATSAPP_PHONE_NUMBER_ID).trim())}/messages`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${String(env.WHATSAPP_TOKEN).trim()}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(WHATSAPP.timeoutMs),
    });
  } catch (e) {
    const name = typeof e === "object" && e !== null && "name" in e ? String((e as { name: unknown }).name) : "";
    if (name === "TimeoutError" || name === "AbortError") throw new WhatsAppFailed(`Meta did not answer in ${WHATSAPP.timeoutMs / 1000} s`);
    throw new WhatsAppFailed("Meta could not be reached");
  }
  const out = (await res.json().catch(() => null)) as MetaAnswer | null;
  const code = typeof out?.error?.code === "number" ? out.error.code : null;
  // the status and Meta's code only: its words may quote the request, the code with it
  if (!res.ok) throw new WhatsAppFailed(`Meta answered ${res.status}${code ? ` (${code})` : ""}`, code);
  const id = Array.isArray(out?.messages) ? out.messages[0]?.id : undefined;
  if (typeof id === "string" && id.trim() && id.length <= 200) return { provider: "meta", wamid: id.trim() };
  throw new WhatsAppFailed("Meta gave no message id", code);
}

/* ---------- the webhook ---------- */

/**
 * Meta's signature of a webhook: X-Hub-Signature-256 is «sha256=» and the
 * HMAC-SHA256 of the raw body, in hex, keyed with the app secret. Compared
 * in constant time; missing, malformed or of another length is false.
 */
export function verifySignature(appSecret: string, raw: Buffer | string, header: string | null | undefined): boolean {
  if (!appSecret || typeof header !== "string") return false;
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!m) return false;
  const want = createHmac("sha256", appSecret).update(typeof raw === "string" ? Buffer.from(raw, "utf8") : raw).digest();
  const got = Buffer.from(m[1], "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

/** One status of one message from the webhook: its wamid, the status, Meta's time (ms) and, failed, its error. */
export type WaStatusEvent = { wamid: string; status: Exclude<WaStatus, "accepted">; at: number | null; error: string | null };

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const WEBHOOK_STATUSES = new Set(["sent", "delivered", "read", "failed"]);

/**
 * The statuses in one webhook payload: entry[].changes[].value.statuses[].
 * Anything else (incoming messages, value.messages, and statuses we do
 * not use) is passed over; nothing in it throws.
 */
export function statusEvents(payload: unknown): WaStatusEvent[] {
  const out: WaStatusEvent[] = [];
  for (const e of arr(obj(payload).entry))
    for (const ch of arr(obj(e).changes))
      for (const raw of arr(obj(obj(ch).value).statuses)) {
        const s = obj(raw);
        const wamid = typeof s.id === "string" ? s.id.trim() : "";
        const status = typeof s.status === "string" ? s.status : "";
        if (!wamid || wamid.length > 200 || !WEBHOOK_STATUSES.has(status)) continue;
        const ts = Number(s.timestamp);
        const err = obj(arr(s.errors)[0]);
        const error =
          status === "failed"
            ? [typeof err.code === "number" ? String(err.code) : "", typeof err.title === "string" ? err.title : ""].filter(Boolean).join(" ").slice(0, 160) || "failed"
            : null;
        out.push({ wamid, status: status as WaStatusEvent["status"], at: Number.isFinite(ts) && ts > 0 ? ts * 1000 : null, error });
      }
  return out;
}

/** The order statuses are kept in: only a later one replaces the one stored (a late or repeated one changes nothing). */
export const WA_ORDER: readonly WaStatus[] = ["accepted", "sent", "failed", "delivered", "read"];
export const waRank = (s: string | null | undefined): number => (s ? WA_ORDER.indexOf(s as WaStatus) + 1 : 0);
/** Would `next` replace `stored`? */
export const waLater = (stored: string | null | undefined, next: string): boolean => waRank(next) > waRank(stored);
/** Delivered: «delivered» or «read». «sent» alone is not: a phone that is off shows only that. */
export const waDelivered = (s: string | null | undefined): boolean => s === "delivered" || s === "read";
/** waRank as SQL over a column: 0 for none. */
const RANK_SQL = (col: string) => `coalesce(array_position(array['${WA_ORDER.join("','")}']::text[], ${col}), 0)`;

/**
 * Store the webhook's statuses on the messages they are about, an
 * outbox row or a booking code, each only when it is later than the one
 * stored. Unknown wamids change nothing. The ids of those that turned
 * «failed» with no SMS gone yet: their SMS is due at once.
 */
export async function recordStatuses(q: Querier, events: WaStatusEvent[], now = Date.now()): Promise<{ notifications: string[]; codes: string[] }> {
  const out = { notifications: [] as string[], codes: [] as string[] };
  for (const ev of events) {
    for (const table of ["notifications", "booking_codes"] as const) {
      const rows = await q<{ id: string; due: boolean }>(
        `update ${table} set wa_status = $2, wa_status_at = $3, wa_error = case when $2 = 'failed' then $4 else wa_error end
          where wa_id = $1 and ${RANK_SQL("wa_status")} < ${RANK_SQL("$2::text")}
          returning id, ($2 = 'failed' and sms_fallback is null) as due`,
        [ev.wamid, ev.status, new Date(ev.at ?? now), ev.error],
      );
      for (const r of rows) if (r.due) (table === "notifications" ? out.notifications : out.codes).push(r.id);
    }
  }
  return out;
}

/* ---------- the fallback ---------- */

/** Where a WhatsApp message stands, as its row keeps it. */
export type WaState = { via: string | null; waStatus: string | null; waitUntil: number | null; smsFallback: string | null };

/**
 * Is its SMS due now, and why? Null: not a WhatsApp message, its SMS went
 * already, or it is delivered or still within its wait. `asked`: the
 * client's «Не пришло?», which sends it whatever WhatsApp says.
 */
export function fallbackReason(m: WaState, now: number, asked = false): SmsFallback | null {
  if (m.via !== "whatsapp" || m.smsFallback) return null;
  if (asked) return "asked";
  if (m.waStatus === "failed") return "failed";
  if (waDelivered(m.waStatus)) return null;
  return m.waitUntil != null && now >= m.waitUntil ? "timeout" : null;
}

/**
 * fallbackReason as SQL, for the one conditional update that claims a
 * row's SMS: `asked` and `now` are the placeholders of a boolean and a
 * timestamp. The reason it sets is fallbackReasonSql.
 */
export const fallbackDueSql = (asked: string, now: string) =>
  `via = 'whatsapp' and sms_fallback is null
   and (${asked} or wa_status = 'failed' or (coalesce(wa_status, '') not in ('delivered', 'read') and wa_wait_until <= ${now}))`;
export const fallbackReasonSql = (asked: string) => `case when ${asked} then 'asked' when wa_status = 'failed' then 'failed' else 'timeout' end`;

/* ---------- the code, sealed for its fallback SMS ---------- */

const boxKey = (env: Env) => (filled(env.WHATSAPP_APP_SECRET) ? createHmac("sha256", String(env.WHATSAPP_APP_SECRET).trim()).update("rempire booking-code box v1").digest() : null);
const b64 = (b: Buffer) => b.toString("base64url");

/**
 * A booking code and its number, sealed (AES-256-GCM, the key derived
 * from WHATSAPP_APP_SECRET, bound to its row) for the SMS that may still
 * have to carry them: the database alone never shows either. Null: no
 * secret to seal with.
 */
export function sealCode(phone: string, code: string, rowId: string, env: Env = process.env): string | null {
  const key = boxKey(env);
  if (!key) return null;
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(rowId));
  const sealed = Buffer.concat([c.update(`${phone}\n${code}`, "utf8"), c.final()]);
  return `v1.${b64(iv)}.${b64(c.getAuthTag())}.${b64(sealed)}`;
}

/** sealCode undone; null when it cannot be (another secret, another row, damaged). */
export function openCode(box: string | null | undefined, rowId: string, env: Env = process.env): { phone: string; code: string } | null {
  const key = boxKey(env);
  const parts = String(box ?? "").split(".");
  if (!key || parts.length !== 4 || parts[0] !== "v1") return null;
  try {
    const d = createDecipheriv("aes-256-gcm", key, Buffer.from(parts[1], "base64url"));
    d.setAAD(Buffer.from(rowId));
    d.setAuthTag(Buffer.from(parts[2], "base64url"));
    const [phone, code] = Buffer.concat([d.update(Buffer.from(parts[3], "base64url")), d.final()]).toString("utf8").split("\n");
    return phone && code ? { phone, code } : null;
  } catch {
    return null;
  }
}
