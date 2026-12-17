/**
 * /api/webhooks/whatsapp: Meta's WhatsApp Cloud API webhook, subscribed to
 * the field «messages» (docs/whatsapp.md; src/lib/whatsapp.ts).
 *
 * GET is Meta's check when the URL is saved: hub.mode «subscribe» and
 * hub.verify_token equal to WHATSAPP_VERIFY_TOKEN answer hub.challenge as
 * it came; anything else 403. Without WHATSAPP_VERIFY_TOKEN set: 503.
 *
 * POST carries the statuses of our messages. X-Hub-Signature-256 must be
 * the HMAC-SHA256 of the raw body keyed with WHATSAPP_APP_SECRET, else 401
 * (without the secret set: 503). Each status (sent, delivered, read,
 * failed) is kept on the message it is about, a reminder in the outbox or
 * a booking code, only when it is later than the one kept, so a status
 * that comes twice or out of order changes nothing; a wamid we do not know
 * is passed over. A «failed» one sends its SMS right after the answer
 * (whatever this misses, the code step's next question or the next cron
 * run sends). A signed request is always answered 200 at once, also when
 * nothing in it is ours or storing it failed (logged; the waits send the
 * SMS anyway): Meta retries and in the end disables a webhook that fails.
 * Messages clients write to the salon's number (value.messages) are not
 * read yet: passed over, never an error.
 */
import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { codeFallback } from "@/lib/booking-code";
import { dbConfigured, query } from "@/lib/db";
import { whatsappFallbackNow } from "@/lib/outbox";
import { recordStatuses, statusEvents, verifySignature } from "@/lib/whatsapp";

const NO_STORE = { "Cache-Control": "no-store" };

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export async function GET(request: Request) {
  const token = process.env.WHATSAPP_VERIFY_TOKEN?.trim();
  if (!token) return new Response("not configured", { status: 503, headers: NO_STORE });
  const u = new URL(request.url);
  const challenge = u.searchParams.get("hub.challenge") ?? "";
  if (u.searchParams.get("hub.mode") !== "subscribe" || !same(u.searchParams.get("hub.verify_token") ?? "", token) || !challenge || challenge.length > 200) {
    return new Response("forbidden", { status: 403, headers: NO_STORE });
  }
  return new Response(challenge, { status: 200, headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" } });
}

export async function POST(request: Request) {
  const secret = process.env.WHATSAPP_APP_SECRET?.trim();
  if (!secret) return Response.json({ error: "not_configured" }, { status: 503, headers: NO_STORE });
  const raw = Buffer.from(await request.arrayBuffer());
  if (!verifySignature(secret, raw, request.headers.get("x-hub-signature-256"))) return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  let payload: unknown;
  try {
    payload = JSON.parse(raw.toString("utf8"));
  } catch {
    // signed by Meta, so answered 200 all the same: nothing in it for us
    return Response.json({ ok: true, used: 0 }, { headers: NO_STORE });
  }
  const events = statusEvents(payload);
  if (!events.length || !dbConfigured()) return Response.json({ ok: true, used: 0 }, { headers: NO_STORE });
  let due: Awaited<ReturnType<typeof recordStatuses>>;
  try {
    due = await recordStatuses(query, events);
  } catch (err) {
    console.error("[whatsapp] webhook statuses not stored:", err instanceof Error ? err.message : err);
    return Response.json({ ok: true, used: 0 }, { headers: NO_STORE });
  }
  if (due.notifications.length || due.codes.length) soon(() => sendFallbacks(due));
  return Response.json({ ok: true, used: events.length }, { headers: NO_STORE });
}

/** The SMS of every message Meta just said «failed» about. */
async function sendFallbacks(due: { notifications: string[]; codes: string[] }) {
  for (const id of due.codes) await codeFallback(query, id, "failed").catch((e) => console.error("[whatsapp] code SMS after failed:", e instanceof Error ? e.message : e));
  if (due.notifications.length) await whatsappFallbackNow(query, due.notifications).catch((e) => console.error("[whatsapp] reminder SMS after failed:", e instanceof Error ? e.message : e));
}

/** After the answer; outside a request (tests) at once. */
function soon(fn: () => Promise<void>) {
  try {
    after(fn);
  } catch {
    void fn();
  }
}
