/**
 * WhatsApp first, SMS as the fallback (src/lib/whatsapp.ts, docs/whatsapp.md):
 * Meta's request and its answers against a mocked fetch (nothing leaves the
 * machine), the webhook's signature and statuses, the order statuses are
 * kept in, and the one SMS after a WhatsApp that failed or did not arrive,
 * for the reminder (src/lib/outbox.ts) and the booking code
 * (src/lib/booking-code.ts). Test values only: no real token, secret or
 * number (+372 5555 0xxx).
 */
import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as codeRoute } from "@/app/api/bookings/code/route";
import { POST as bookRoute } from "@/app/api/bookings/route";
import { GET as hookGet, POST as hookPost } from "@/app/api/webhooks/whatsapp/route";
import { loadAvailability } from "@/lib/availability";
import { checkPhone, codeFallback, codeSms, codeStatus, type CheckOptions, type CodeRequest } from "@/lib/booking-code";
import { codeSite } from "@/lib/hosts";
import { closeDb, query } from "@/lib/db";
import { enqueue, runOutbox } from "@/lib/outbox";
import { sentSms, SmsRejected, type sendSms } from "@/lib/sms";
import { zonedToUtc } from "@/lib/tz";
import {
  fallbackReason,
  graphVersion,
  openCode,
  recordStatuses,
  sealCode,
  sendWhatsApp,
  sentWhatsApp,
  statusEvents,
  verifySignature,
  waDelivered,
  waLater,
  whatsappKinds,
  whatsappPayload,
  whatsappRoute,
  whatsappWaitSec,
  WhatsAppFailed,
} from "@/lib/whatsapp";
import { freshDemo, type Demo } from "./helpers";

// the webhook's SMS after «failed» runs after the answer: collected here and awaited
const later: Promise<unknown>[] = [];
vi.mock("next/server", () => ({ connection: async () => {}, after: (fn: () => unknown) => later.push(Promise.resolve().then(fn)) }));
const settle = async () => {
  while (later.length) await later.shift();
};

// test values only
const SECRET = "test-app-secret-not-real";
const CORE = { WHATSAPP_TOKEN: "test-token-not-real", WHATSAPP_PHONE_NUMBER_ID: "100000000000001", WHATSAPP_APP_SECRET: SECRET, WHATSAPP_VERIFY_TOKEN: "test-verify-token" };
const TEMPLATES = { WHATSAPP_TEMPLATE_CODE: "test_code", WHATSAPP_TEMPLATE_REMINDER: "test_reminder" };
const MESSAGGIO = { MESSAGGIO_LOGIN: "test-login-not-real", MESSAGGIO_SENDER: "TESTSENDER" };
/** production after the move: Meta and Messaggio both (fetch mocked) */
const LIVE = { NODE_ENV: "production", VITEST: "true", ALLOW_INDEXING: "yes", ...MESSAGGIO, ...CORE, ...TEMPLATES };
/** a local run: both printed */
const LOCAL = { NODE_ENV: "test", VITEST: "true", SMS_TRANSPORT: "console", ...CORE, ...TEMPLATES };
const TO = "+37255550601";

type Call = { url: string; init: RequestInit };
const calls: Call[] = [];
const reply = (status: number, body?: unknown) => new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const metaOk = (id = "wamid.TEST-0001") => reply(200, { messaging_product: "whatsapp", contacts: [{ input: "37255550601", wa_id: "37255550601" }], messages: [{ id }] });
const messaggioOk = () => reply(200, { messages: [{ message_id: "msg-test" }] });
function mockFetch(answer: (call: Call) => Response | Promise<Response>) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const call = { url: String(url), init: init ?? {} };
    calls.push(call);
    return answer(call);
  });
}
const toMeta = () => calls.filter((c) => c.url.startsWith("https://graph.facebook.com/"));
const toMessaggio = () => calls.filter((c) => c.url.startsWith("https://msg.messaggio.com/"));
const sign = (body: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const statusPayload = (statuses: unknown[], more: Record<string, unknown> = {}) => ({
  object: "whatsapp_business_account",
  entry: [{ id: "0", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "100000000000001" }, statuses, ...more } }] }],
});

beforeEach(() => {
  calls.length = 0;
  sentSms.length = 0;
  sentWhatsApp.length = 0;
  later.length = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterAll(closeDb);

describe("Meta's signature (X-Hub-Signature-256)", () => {
  const body = JSON.stringify(statusPayload([{ id: "wamid.A", status: "delivered", timestamp: "1700000000" }]));
  it("the HMAC-SHA256 of the raw body, in hex, keyed with the app secret", () => {
    expect(verifySignature(SECRET, body, sign(body))).toBe(true);
    expect(verifySignature(SECRET, Buffer.from(body), sign(body))).toBe(true);
    expect(verifySignature(SECRET, body, sign(body).toUpperCase().replace("SHA256=", "sha256="))).toBe(true);
  });
  it("bad, missing, malformed or of another length: false", () => {
    expect(verifySignature(SECRET, body, sign(body, "another-secret"))).toBe(false);
    expect(verifySignature(SECRET, body + " ", sign(body))).toBe(false);
    expect(verifySignature(SECRET, body, null)).toBe(false);
    expect(verifySignature(SECRET, body, undefined)).toBe(false);
    expect(verifySignature(SECRET, body, "")).toBe(false);
    expect(verifySignature(SECRET, body, sign(body).slice("sha256=".length))).toBe(false);
    expect(verifySignature(SECRET, body, sign(body).slice(0, -2))).toBe(false);
    expect(verifySignature(SECRET, body, sign(body) + "00")).toBe(false);
    expect(verifySignature(SECRET, body, "sha1=" + "0".repeat(40))).toBe(false);
    expect(verifySignature("", body, sign(body, ""))).toBe(false);
  });
});

describe("the template message", () => {
  it("the code: Meta's authentication template, the code in its body and on its copy-code button", () => {
    expect(whatsappPayload("+37255550601", "test_code", { kind: "code", locale: "et", params: ["0042"], code: "0042" })).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "37255550601",
      type: "template",
      template: {
        name: "test_code",
        language: { code: "et" },
        components: [
          { type: "body", parameters: [{ type: "text", text: "0042" }] },
          { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "0042" }] },
        ],
      },
    });
  });
  it("the reminder: date, time and master in order, no button; spaces and lines inside one made plain", () => {
    const p = whatsappPayload("+37255550601", "test_reminder", { kind: "reminder", locale: "ru-RU", params: ["17.11", "12:00", "Renat\n  Test"] });
    expect(p?.template).toEqual({
      name: "test_reminder",
      language: { code: "ru" },
      components: [{ type: "body", parameters: [{ type: "text", text: "17.11" }, { type: "text", text: "12:00" }, { type: "text", text: "Renat Test" }] }],
    });
  });
  it("a language we keep no template in is en; nothing Meta would refuse is built", () => {
    expect(whatsappPayload(TO, "t", { kind: "reminder", locale: "fi", params: ["a"] })?.template.language.code).toBe("en");
    expect(whatsappPayload(TO, "t", { kind: "reminder", locale: "ru", params: ["17.11", "12:00", " "] })).toBeNull();
    expect(whatsappPayload(TO, "t", { kind: "reminder", locale: "ru", params: [] })).toBeNull();
    expect(whatsappPayload("not a number", "t", { kind: "reminder", locale: "ru", params: ["a"] })).toBeNull();
    expect(whatsappPayload(TO, " ", { kind: "reminder", locale: "ru", params: ["a"] })).toBeNull();
    expect(whatsappPayload(TO, "t", { kind: "code", locale: "ru", params: ["1234"] })).toBeNull();
    expect(whatsappPayload(TO, "t", { kind: "code", locale: "ru", params: ["1234"], code: "1".repeat(16) })).toBeNull();
  });
});

describe("when WhatsApp goes", () => {
  it("off until all four and the kind's template are filled; the rest is the SMS alone", () => {
    expect(whatsappRoute("code", TO, { NODE_ENV: "production", ALLOW_INDEXING: "yes" })).toBeNull();
    expect(whatsappKinds({})).toEqual([]);
    expect(whatsappRoute("code", TO, { ...LIVE, WHATSAPP_VERIFY_TOKEN: "" })).toBeNull();
    expect(whatsappKinds({ ...LIVE, WHATSAPP_TOKEN: " " })).toEqual([]);
    expect(whatsappRoute("reminder", TO, { ...LIVE, WHATSAPP_TEMPLATE_REMINDER: "" })).toBeNull();
    expect(whatsappRoute("code", TO, { ...LIVE, WHATSAPP_TEMPLATE_REMINDER: "" })).toBe("meta");
    expect(whatsappKinds({ ...LIVE, WHATSAPP_TEMPLATE_REMINDER: "" })).toEqual(["code"]);
    expect(whatsappKinds(LIVE)).toEqual(["code", "reminder"]);
    // the old Messaggio cascade's names do nothing
    expect(whatsappKinds({ MESSAGGIO_WA_FROM: "x", MESSAGGIO_WA_TEMPLATE_CODE: "y" })).toEqual([]);
  });
  it("staging: the testers' own numbers (SMS_TEST_TO) only, as the SMS", () => {
    const staging = { ...LIVE, ALLOW_INDEXING: "" };
    expect(whatsappRoute("code", TO, staging)).toBeNull();
    expect(whatsappRoute("code", TO, { ...staging, SMS_TEST_TO: "+372 5555 0601" })).toBe("meta");
    expect(whatsappRoute("code", "+37255550602", { ...staging, SMS_TEST_TO: "+372 5555 0601" })).toBeNull();
  });
  it("printed with SMS_TRANSPORT=console, never on a deployed site; the e2e stand-in only off one", () => {
    expect(whatsappRoute("code", TO, LOCAL)).toBe("console");
    expect(whatsappRoute("code", TO, { ...LOCAL, VERCEL_ENV: "preview" })).toBeNull();
    const e2e = { NODE_ENV: "production", E2E_SERVER: "yes", SMS_TRANSPORT: "console", WHATSAPP_APP_SECRET: SECRET, ...TEMPLATES, WHATSAPP_CONSOLE_TO: "+37255550601" };
    expect(whatsappRoute("code", TO, e2e)).toBe("console");
    expect(whatsappRoute("code", "+37255550602", e2e)).toBeNull();
    expect(whatsappRoute("code", TO, { ...e2e, E2E_SERVER: "" })).toBeNull();
    expect(whatsappRoute("code", TO, { ...e2e, WHATSAPP_APP_SECRET: "" })).toBeNull();
    expect(whatsappKinds(e2e)).toEqual([]);
  });
  it("the waits and the Graph version from env, within bounds; else the defaults", () => {
    expect(whatsappWaitSec("code", {})).toBe(60);
    expect(whatsappWaitSec("reminder", {})).toBe(600);
    expect(whatsappWaitSec("code", { WHATSAPP_WAIT_CODE_SEC: "15" })).toBe(15);
    expect(whatsappWaitSec("code", { WHATSAPP_WAIT_CODE_SEC: "1" })).toBe(5);
    expect(whatsappWaitSec("reminder", { WHATSAPP_WAIT_REMINDER_SEC: "999999" })).toBe(86_400);
    expect(whatsappWaitSec("reminder", { WHATSAPP_WAIT_REMINDER_SEC: "ten" })).toBe(600);
    expect(graphVersion({})).toBe("v24.0");
    expect(graphVersion({ WHATSAPP_GRAPH_VERSION: "v26.0" })).toBe("v26.0");
    expect(graphVersion({ WHATSAPP_GRAPH_VERSION: "latest" })).toBe("v24.0");
  });
});

describe("Meta's send API", () => {
  const MSG = { kind: "reminder" as const, locale: "et", params: ["17.11", "12:00", "Renat"] };
  it("posts the template to /<version>/<phone number id>/messages with the token, and keeps the wamid", async () => {
    mockFetch(() => metaOk("wamid.HBgM-test"));
    expect(await sendWhatsApp(TO, MSG, LIVE)).toEqual({ provider: "meta", wamid: "wamid.HBgM-test" });
    const [c] = calls;
    expect(c.url).toBe("https://graph.facebook.com/v24.0/100000000000001/messages");
    expect(c.init.method).toBe("POST");
    expect(c.init.headers).toMatchObject({ Authorization: "Bearer test-token-not-real", "Content-Type": "application/json" });
    expect(c.init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(c.init.body))).toEqual(whatsappPayload(TO, "test_reminder", MSG));
  });
  it("an error, no answer, or no message id: WhatsAppFailed, with Meta's code, never the token or the number", async () => {
    mockFetch(() => reply(400, { error: { message: "(#131026) Message undeliverable to 37255550601", type: "OAuthException", code: 131026, fbtrace_id: "x" } }));
    const e = await sendWhatsApp(TO, MSG, LIVE).catch((x) => x);
    expect(e).toBeInstanceOf(WhatsAppFailed);
    expect(e.message).toBe("Meta answered 400 (131026)");
    expect(e.code).toBe(131026);
    vi.restoreAllMocks();
    mockFetch(() => reply(500, "oops"));
    await expect(sendWhatsApp(TO, MSG, LIVE)).rejects.toThrow("Meta answered 500");
    vi.restoreAllMocks();
    mockFetch(() => reply(200, { messages: [] }));
    await expect(sendWhatsApp(TO, MSG, LIVE)).rejects.toThrow("Meta gave no message id");
    vi.restoreAllMocks();
    mockFetch(() => Promise.reject(new TypeError("fetch failed")));
    await expect(sendWhatsApp(TO, MSG, LIVE)).rejects.toThrow("Meta could not be reached");
    vi.restoreAllMocks();
    mockFetch(() => Promise.reject(new DOMException("timed out", "TimeoutError")));
    await expect(sendWhatsApp(TO, MSG, LIVE)).rejects.toThrow("Meta did not answer in 10 s");
    for (const c of calls) expect(String(c.url)).not.toContain("test-token");
  });
  it("not set up for it: refused before any request", async () => {
    mockFetch(() => metaOk());
    await expect(sendWhatsApp(TO, MSG, { ...LIVE, WHATSAPP_TEMPLATE_REMINDER: "" })).rejects.toThrow(WhatsAppFailed);
    await expect(sendWhatsApp(TO, { ...MSG, params: [] }, LIVE)).rejects.toThrow("not a message WhatsApp takes");
    expect(calls).toHaveLength(0);
  });
  it("console: printed with a wamid of its own, no request", async () => {
    mockFetch(() => metaOk());
    const r = await sendWhatsApp(TO, { kind: "code", locale: "ru", params: ["1234"], code: "1234" }, LOCAL);
    expect(r.provider).toBe("console");
    expect(r.wamid).toMatch(/^wamid\.console-/);
    expect(sentWhatsApp).toEqual([{ to: TO, template: "test_code", language: "ru", params: ["1234"], wamid: r.wamid }]);
    expect(calls).toHaveLength(0);
  });
});

describe("the webhook's statuses", () => {
  it("reads entry[].changes[].value.statuses[]; incoming messages and anything malformed are passed over", () => {
    const p = statusPayload(
      [
        { id: "wamid.A", status: "delivered", timestamp: "1763373600", recipient_id: "37255550601" },
        { id: "wamid.B", status: "failed", timestamp: "1763373601", errors: [{ code: 131026, title: "Message undeliverable", error_data: { details: "x" } }] },
        { id: "wamid.C", status: "failed" },
        { id: "wamid.D", status: "played", timestamp: "1" },
        { status: "read" },
        "nonsense",
      ],
      { messages: [{ from: "37255550601", id: "wamid.IN", type: "text", text: { body: "Hello" } }] },
    );
    expect(statusEvents(p)).toEqual([
      { wamid: "wamid.A", status: "delivered", at: 1763373600_000, error: null },
      { wamid: "wamid.B", status: "failed", at: 1763373601_000, error: "131026 Message undeliverable" },
      { wamid: "wamid.C", status: "failed", at: null, error: "failed" },
    ]);
    for (const junk of [null, 1, "x", [], {}, { entry: "x" }, { entry: [{ changes: [{ value: null }] }] }]) expect(statusEvents(junk)).toEqual([]);
  });
  it("only a later status replaces the one kept: accepted < sent < failed < delivered < read; delivered means delivered or read", () => {
    expect(waLater(null, "sent")).toBe(true);
    expect(waLater("accepted", "sent")).toBe(true);
    expect(waLater("sent", "delivered")).toBe(true);
    expect(waLater("delivered", "sent")).toBe(false);
    expect(waLater("delivered", "delivered")).toBe(false);
    expect(waLater("read", "delivered")).toBe(false);
    expect(waLater("delivered", "failed")).toBe(false);
    expect(waLater("sent", "failed")).toBe(true);
    expect([waDelivered("sent"), waDelivered("delivered"), waDelivered("read"), waDelivered(null)]).toEqual([false, true, true, false]);
  });
  it("is its SMS due, and why", () => {
    const wa = { via: "whatsapp", waStatus: "accepted", waitUntil: 1000, smsFallback: null };
    expect(fallbackReason(wa, 999)).toBeNull();
    expect(fallbackReason(wa, 1000)).toBe("timeout");
    expect(fallbackReason({ ...wa, waStatus: "sent" }, 1000)).toBe("timeout");
    expect(fallbackReason({ ...wa, waStatus: "delivered" }, 5000)).toBeNull();
    expect(fallbackReason({ ...wa, waStatus: "read" }, 5000, false)).toBeNull();
    expect(fallbackReason({ ...wa, waStatus: "failed" }, 0)).toBe("failed");
    expect(fallbackReason(wa, 0, true)).toBe("asked");
    expect(fallbackReason({ ...wa, waStatus: "delivered" }, 0, true)).toBe("asked");
    expect(fallbackReason({ ...wa, smsFallback: "asked" }, 5000, true)).toBeNull();
    expect(fallbackReason({ ...wa, via: null }, 5000, true)).toBeNull();
  });
});

describe("the sealed code", () => {
  const ID = "00000000-0000-4000-8000-000000000001";
  it("opens with the same secret on the same row only; neither the number nor the code shows", () => {
    const box = sealCode(TO, "0042", ID, LOCAL)!;
    expect(box).toMatch(/^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(box).not.toContain("0042");
    expect(box).not.toContain("55550601");
    expect(openCode(box, ID, LOCAL)).toEqual({ phone: TO, code: "0042" });
    expect(openCode(box, "00000000-0000-4000-8000-000000000002", LOCAL)).toBeNull();
    expect(openCode(box, ID, { ...LOCAL, WHATSAPP_APP_SECRET: "another" })).toBeNull();
    expect(openCode(box.slice(0, -2) + (box.endsWith("AA") ? "BB" : "AA"), ID, LOCAL)).toBeNull();
    expect(openCode(null, ID, LOCAL)).toBeNull();
    expect(sealCode(TO, "0042", ID, { ...LOCAL, WHATSAPP_APP_SECRET: "" })).toBeNull();
  });
});

describe("in the database", () => {
  let demo: Demo;
  beforeEach(async () => {
    demo = await freshDemo();
  });

  // Monday 16.11.2026, 10:00 in Tallinn; the visit Tuesday 12:00
  const MON_10 = Date.parse("2026-11-16T08:00:00Z");
  const SEC = 1000;
  const reminder = (to = TO, startsAt = "2026-11-17T10:00:00.000Z") =>
    enqueue(query, {
      businessId: demo.business.id,
      channel: "sms",
      kind: "reminder",
      recipient: to,
      locale: "et",
      payload: { startsAt, staff: "Renat", business: "REMPIRE", tz: "Europe/Tallinn" },
      sendAt: MON_10,
    });
  type Row = { status: string; provider: string | null; via: string | null; wa_id: string | null; wa_status: string | null; wa_error: string | null; sms_fallback: string | null };
  const row = async (id: string) =>
    (await query<Row>("select status, provider, via, wa_id, wa_status, wa_error, sms_fallback from notifications where id = $1", [id]))[0];
  const byUrl = (wamid = "wamid.TEST-0001") => mockFetch((c) => (c.url.startsWith("https://graph.facebook.com/") ? metaOk(wamid) : messaggioOk()));

  describe("the reminder", () => {
    it("goes WhatsApp first; delivered in time, no SMS ever", async () => {
      byUrl("wamid.R1");
      const id = await reminder();
      expect((await runOutbox(query, MON_10, LIVE)).sent).toBe(1);
      expect(toMeta()).toHaveLength(1);
      expect(toMessaggio()).toHaveLength(0);
      const body = JSON.parse(String(toMeta()[0].init.body));
      expect(body.template).toEqual({
        name: "test_reminder",
        language: { code: "et" },
        components: [{ type: "body", parameters: [{ type: "text", text: "17.11" }, { type: "text", text: "12:00" }, { type: "text", text: "Renat" }] }],
      });
      expect(await row(id)).toEqual({ status: "sent", provider: "meta", via: "whatsapp", wa_id: "wamid.R1", wa_status: "accepted", wa_error: null, sms_fallback: null });
      await recordStatuses(query, [{ wamid: "wamid.R1", status: "delivered", at: MON_10 + 5 * SEC, error: null }]);
      expect((await runOutbox(query, MON_10 + 3600 * SEC, LIVE)).sent).toBe(0);
      expect(toMessaggio()).toHaveLength(0);
      expect((await row(id)).wa_status).toBe("delivered");
    });

    it("Meta refuses it: the SMS at once, in the same run, once", async () => {
      mockFetch((c) => (c.url.startsWith("https://graph.facebook.com/") ? reply(400, { error: { code: 131026, message: "undeliverable" } }) : messaggioOk()));
      const id = await reminder();
      expect((await runOutbox(query, MON_10, LIVE)).sent).toBe(1);
      expect(toMeta()).toHaveLength(1);
      expect(toMessaggio()).toHaveLength(1);
      expect(JSON.parse(String(toMessaggio()[0].init.body)).sms.content[0].text).toMatch(/17\.11.*12:00.*Renat/);
      expect(await row(id)).toMatchObject({ status: "sent", provider: "messaggio", via: "whatsapp", wa_status: "failed", wa_error: "Meta answered 400 (131026)", sms_fallback: "failed" });
      expect((await runOutbox(query, MON_10 + 3600 * SEC, LIVE)).sent).toBe(0);
      expect(toMessaggio()).toHaveLength(1);
      expect(toMeta()).toHaveLength(1);
    });

    it("not delivered within its ten minutes («sent» is not enough): the SMS then, once", async () => {
      byUrl("wamid.R2");
      const id = await reminder();
      await runOutbox(query, MON_10, LIVE);
      await recordStatuses(query, [{ wamid: "wamid.R2", status: "sent", at: MON_10 + SEC, error: null }]);
      expect((await runOutbox(query, MON_10 + 599 * SEC, LIVE)).sent).toBe(0);
      expect(toMessaggio()).toHaveLength(0);
      expect((await runOutbox(query, MON_10 + 600 * SEC, LIVE)).sent).toBe(1);
      expect(toMessaggio()).toHaveLength(1);
      expect(await row(id)).toMatchObject({ status: "sent", provider: "messaggio", via: "whatsapp", wa_status: "sent", sms_fallback: "timeout" });
      expect((await runOutbox(query, MON_10 + 1200 * SEC, LIVE)).sent).toBe(0);
      // delivered after all, late: kept, and nothing more goes
      await recordStatuses(query, [{ wamid: "wamid.R2", status: "delivered", at: MON_10 + 1300 * SEC, error: null }]);
      expect((await runOutbox(query, MON_10 + 1400 * SEC, LIVE)).sent).toBe(0);
      expect(toMessaggio()).toHaveLength(1);
      expect(toMeta()).toHaveLength(1);
      expect((await row(id)).wa_status).toBe("delivered");
    });

    it("the SMS after it fails at the provider: retried as an SMS, never a second WhatsApp", async () => {
      let down = true;
      mockFetch((c) => (c.url.startsWith("https://graph.facebook.com/") ? metaOk("wamid.R3") : down ? reply(500) : messaggioOk()));
      const id = await reminder();
      await runOutbox(query, MON_10, LIVE);
      expect((await runOutbox(query, MON_10 + 600 * SEC, LIVE)).retry).toBe(1);
      expect((await row(id)).status).toBe("queued");
      down = false;
      expect((await runOutbox(query, MON_10 + 3600 * SEC, LIVE)).sent).toBe(1);
      expect(toMeta()).toHaveLength(1);
      expect(await row(id)).toMatchObject({ status: "sent", provider: "messaggio", sms_fallback: "timeout" });
    });

    it("the webhook's «failed» (131026): its SMS right after the answer; the same status again, or late ones, send nothing more", async () => {
      byUrl("wamid.R4");
      // the webhook runs on the clock of now: a visit still ahead of it
      const id = await reminder(TO, new Date(Date.now() + 2 * 86_400_000).toISOString());
      await runOutbox(query, MON_10, LIVE);
      vi.stubEnv("MESSAGGIO_LOGIN", MESSAGGIO.MESSAGGIO_LOGIN);
      vi.stubEnv("MESSAGGIO_SENDER", MESSAGGIO.MESSAGGIO_SENDER);
      vi.stubEnv("WHATSAPP_APP_SECRET", SECRET);
      vi.stubEnv("ALLOW_INDEXING", "yes");
      const failed = JSON.stringify(statusPayload([{ id: "wamid.R4", status: "failed", timestamp: "1763280005", errors: [{ code: 131026, title: "Message undeliverable" }] }]));
      for (let i = 0; i < 2; i++) {
        const res = await hookPost(new Request("http://x/api/webhooks/whatsapp", { method: "POST", headers: { "x-hub-signature-256": sign(failed) }, body: failed }));
        expect(res.status).toBe(200);
        await settle();
      }
      expect(toMessaggio()).toHaveLength(1);
      expect(await row(id)).toMatchObject({ status: "sent", provider: "messaggio", wa_status: "failed", wa_error: "131026 Message undeliverable", sms_fallback: "failed" });
      expect((await runOutbox(query, Date.now() + 3600 * SEC, LIVE)).sent).toBe(0);
      expect(toMessaggio()).toHaveLength(1);
    });

    it("the birthday and a message by hand stay SMS only; staging: a number outside SMS_TEST_TO gets no WhatsApp", async () => {
      byUrl();
      await query(`insert into clients (business_id, name, phone_e164, locale, birth_day, birth_month) values ($1, 'Fake Birthday', '+37255550611', 'et', 20, 11)`, [demo.business.id]);
      expect((await runOutbox(query, Date.parse("2026-11-20T08:00:00Z"), LIVE)).sent).toBe(1);
      await enqueue(query, { businessId: demo.business.id, channel: "sms", kind: "manual", recipient: TO, payload: { text: "Test message" }, sendAt: Date.now() - 1000 });
      expect((await runOutbox(query, Date.now(), LIVE)).sent).toBe(1);
      expect(toMeta()).toHaveLength(0);
      expect(toMessaggio()).toHaveLength(2);

      calls.length = 0;
      const id = await reminder("+37255550612");
      expect((await runOutbox(query, MON_10, { ...LIVE, ALLOW_INDEXING: "" })).sent).toBe(1);
      expect(calls).toHaveLength(0);
      expect(await row(id)).toMatchObject({ provider: "console", via: null });
    });
  });

  describe("recordStatuses", () => {
    it("keeps the latest by order, whatever order they come in; a repeat or an unknown wamid changes nothing", async () => {
      byUrl("wamid.S1");
      const id = await reminder();
      await runOutbox(query, MON_10, LIVE);
      const at = async () => (await query<{ wa_status_at: Date }>("select wa_status_at from notifications where id = $1", [id]))[0].wa_status_at;
      await recordStatuses(query, [{ wamid: "wamid.S1", status: "read", at: MON_10 + 9 * SEC, error: null }]);
      const readAt = await at();
      const due = await recordStatuses(query, [
        { wamid: "wamid.S1", status: "delivered", at: MON_10 + 8 * SEC, error: null },
        { wamid: "wamid.S1", status: "sent", at: MON_10 + 7 * SEC, error: null },
        { wamid: "wamid.S1", status: "read", at: MON_10 + 10 * SEC, error: null },
        { wamid: "wamid.S1", status: "failed", at: MON_10 + 11 * SEC, error: "131026 x" },
        { wamid: "wamid.OTHER", status: "failed", at: MON_10, error: "131026 x" },
      ]);
      expect(due).toEqual({ notifications: [], codes: [] });
      expect((await row(id)).wa_status).toBe("read");
      expect(await at()).toEqual(readAt);
    });
  });

  describe("the booking code", () => {
    const NOW = zonedToUtc("2026-11-17", "08:00", "Europe/Tallinn");
    let n = 0;
    const req = (phone: string, key = `booking-code-wa-${++n}-key`): CodeRequest => ({
      phone,
      serviceIds: [demo.services.clip],
      staffId: demo.staff.renat,
      start: zonedToUtc("2026-11-18", "12:00", "Europe/Tallinn"),
      key,
    });
    const check = (r: CodeRequest, o: Partial<CheckOptions> = {}) => checkPhone(query, demo.business, r, { ip: "203.0.113.9", env: LOCAL, now: NOW, ...o });
    const waCode = (to: string) => [...sentWhatsApp].reverse().find((m) => m.to === to)!;
    const smsTo = (to: string) => sentSms.filter((m) => m.to === to);
    const status = (r: CodeRequest, now: number, o: { asked?: boolean; send?: typeof sendSms } = {}) => codeStatus(query, demo.business, r, { env: LOCAL, now, ...o });
    const codeRow = async () =>
      (await query<{ via: string | null; wa_status: string | null; sms_fallback: string | null; code_box: string | null; dead_at: Date | null }>(
        "select via, wa_status, sms_fallback, code_box, dead_at from booking_codes where kind = 'code' order by created_at desc limit 1",
      ))[0];

    it("goes by WhatsApp, the code on its button; no SMS while it is on its way; the code books", async () => {
      const r = req("+37255550621");
      expect(await check(r, { locale: "ru" })).toEqual({ go: false, answer: { kind: "sent", to: "+37255550621", resendIn: 60, via: "whatsapp" } });
      const m = waCode("+37255550621");
      expect(m).toMatchObject({ template: "test_code", language: "ru" });
      expect(m.params[0]).toMatch(/^\d{4}$/);
      expect(smsTo("+37255550621")).toHaveLength(0);
      const row = await codeRow();
      expect(row).toMatchObject({ via: "whatsapp", wa_status: "accepted", sms_fallback: null });
      expect(row.code_box).not.toContain(m.params[0]);
      // the same «Book» again within the minute: still that code, still WhatsApp, nothing new sent
      expect(await check(r, { now: NOW + 10 * SEC })).toMatchObject({ answer: { kind: "sent", via: "whatsapp" } });
      expect(sentWhatsApp).toHaveLength(1);
      expect(await status(r, NOW + 30 * SEC)).toEqual({ via: "whatsapp", status: "accepted", sms: false });
      expect(await check(r, { code: m.params[0], now: NOW + 40 * SEC })).toMatchObject({ go: true, unconfirmed: false });
    });

    it("delivered in time: no SMS, however long the step waits", async () => {
      const r = req("+37255550622");
      await check(r);
      await recordStatuses(query, [{ wamid: waCode("+37255550622").wamid, status: "delivered", at: NOW + 3 * SEC, error: null }]);
      expect(await status(r, NOW + 5 * 60 * SEC)).toEqual({ via: "whatsapp", status: "delivered", sms: false });
      expect(smsTo("+37255550622")).toHaveLength(0);
    });

    it("not delivered by the wait: the first ask past it sends the same code by SMS, once", async () => {
      const r = req("+37255550623");
      await check(r);
      const code = waCode("+37255550623").params[0];
      expect(await status(r, NOW + 59 * SEC)).toEqual({ via: "whatsapp", status: "accepted", sms: false });
      expect(smsTo("+37255550623")).toHaveLength(0);
      expect(await status(r, NOW + 60 * SEC)).toEqual({ via: "whatsapp", status: "accepted", sms: true });
      // its last line names the client address from the settings: nobody is on a page when the minute runs out by itself
      expect(smsTo("+37255550623")).toEqual([{ to: "+37255550623", text: codeSms(demo.business.name, code, codeSite("rempire", null, LOCAL)) }]);
      expect(await status(r, NOW + 65 * SEC)).toMatchObject({ sms: true });
      expect(await status(r, NOW + 70 * SEC, { asked: true })).toMatchObject({ sms: true });
      expect(smsTo("+37255550623")).toHaveLength(1);
      expect(await codeRow()).toMatchObject({ sms_fallback: "timeout", code_box: null });
      // either one books
      expect(await check(r, { code, now: NOW + 80 * SEC })).toMatchObject({ go: true });
    });

    it("«Не пришло? Отправить SMS»: now, before the wait, and once however many ask at once", async () => {
      const r = req("+37255550624");
      await check(r);
      const asks = await Promise.all(Array.from({ length: 6 }, (_, i) => status(r, NOW + (21 + i) * SEC, { asked: i % 2 === 0 })));
      for (const a of asks) expect(a).toMatchObject({ via: "whatsapp" });
      expect(smsTo("+37255550624")).toHaveLength(1);
      expect(await status(r, NOW + 90 * SEC)).toMatchObject({ sms: true });
      expect(smsTo("+37255550624")).toHaveLength(1);
      expect(await codeRow()).toMatchObject({ sms_fallback: "asked" });
    });

    it("Meta refuses the send: the SMS at once, and the answer says SMS", async () => {
      const r = req("+37255550625");
      const whatsapp = async () => {
        throw new WhatsAppFailed("Meta answered 400 (131026)", 131026);
      };
      expect(await check(r, { whatsapp })).toEqual({ go: false, answer: { kind: "sent", to: "+37255550625", resendIn: 60 } });
      expect(smsTo("+37255550625")).toHaveLength(1);
      expect(await codeRow()).toMatchObject({ via: "whatsapp", wa_status: "failed", sms_fallback: "failed", code_box: null });
      expect(await status(r, NOW + 5 * SEC, { asked: true })).toEqual({ via: "whatsapp", status: "failed", sms: true });
      expect(smsTo("+37255550625")).toHaveLength(1);
    });

    it("the webhook's «failed»: the SMS at once, once", async () => {
      const r = req("+37255550626");
      await check(r);
      const due = await recordStatuses(query, [{ wamid: waCode("+37255550626").wamid, status: "failed", at: NOW + 2 * SEC, error: "131026 Message undeliverable" }]);
      expect(due.codes).toHaveLength(1);
      expect(await codeFallback(query, due.codes[0], "failed", { env: LOCAL, now: NOW + 2 * SEC })).toBe(true);
      expect(await codeFallback(query, due.codes[0], "failed", { env: LOCAL, now: NOW + 3 * SEC })).toBe(false);
      expect(await status(r, NOW + 4 * SEC, { asked: true })).toEqual({ via: "whatsapp", status: "failed", sms: true });
      expect(smsTo("+37255550626")).toHaveLength(1);
    });

    it("«Send again» after a WhatsApp that did not arrive: the new code by SMS alone", async () => {
      const r = req("+37255550627");
      await check(r);
      expect(await check(r, { now: NOW + 61 * SEC })).toEqual({ go: false, answer: { kind: "sent", to: "+37255550627", resendIn: 60 } });
      expect(sentWhatsApp).toHaveLength(1);
      expect(smsTo("+37255550627")).toHaveLength(1);
      expect(await status(r, NOW + 62 * SEC)).toEqual({ via: "sms", sms: true });
      // delivered, then «Send again»: WhatsApp again
      const r2 = req("+37255550628");
      await check(r2);
      await recordStatuses(query, [{ wamid: waCode("+37255550628").wamid, status: "read", at: NOW + 2 * SEC, error: null }]);
      expect(await check(r2, { now: NOW + 61 * SEC })).toMatchObject({ answer: { via: "whatsapp" } });
      expect(sentWhatsApp).toHaveLength(3);
    });

    it("the SMS fails for every number: the claim is given back and the next ask sends; refused for this number: the code dies", async () => {
      const r = req("+37255550629");
      await check(r);
      const broken: typeof sendSms = async () => {
        throw new Error("provider down");
      };
      expect(await status(r, NOW + 21 * SEC, { asked: true, send: broken })).toEqual({ via: "whatsapp", status: "accepted", sms: false });
      expect(await status(r, NOW + 30 * SEC, { asked: true })).toMatchObject({ sms: true });
      expect(smsTo("+37255550629")).toHaveLength(1);

      const r2 = req("+37255550630");
      await check(r2, { now: NOW + SEC });
      const refuse: typeof sendSms = async () => {
        throw new SmsRejected("refused");
      };
      expect(await status(r2, NOW + 21 * SEC, { asked: true, send: refuse })).toBeNull();
      expect(await codeRow()).toMatchObject({ code_box: null, sms_fallback: "asked" });
      expect((await codeRow()).dead_at).not.toBeNull();
    });

    it("by SMS alone without WhatsApp set up: the step's question says so and sends nothing", async () => {
      const r = req("+37255550631");
      expect(await check(r, { env: { NODE_ENV: "test", VITEST: "true" } })).toEqual({ go: false, answer: { kind: "sent", to: "+37255550631", resendIn: 60 } });
      expect(await status(r, NOW + 90 * SEC, { asked: true })).toEqual({ via: "sms", sms: true });
      expect(smsTo("+37255550631")).toHaveLength(1);
      expect(await status(req("+37255550631", "booking-code-wa-other-key"), NOW)).toBeNull();
    });
  });

  describe("the routes", () => {
    const stub = (env: Record<string, string>) => {
      for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    };

    it("GET answers Meta's check with the challenge, only with the right verify token", async () => {
      const get = (q: string) => hookGet(new Request(`http://x/api/webhooks/whatsapp?${q}`));
      stub({ WHATSAPP_VERIFY_TOKEN: "" });
      expect((await get("hub.mode=subscribe&hub.verify_token=x&hub.challenge=1")).status).toBe(503);
      stub({ WHATSAPP_VERIFY_TOKEN: "test-verify-token" });
      const ok = await get("hub.mode=subscribe&hub.verify_token=test-verify-token&hub.challenge=1158201444");
      expect(ok.status).toBe(200);
      expect(await ok.text()).toBe("1158201444");
      expect((await get("hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1")).status).toBe(403);
      expect((await get("hub.mode=unsubscribe&hub.verify_token=test-verify-token&hub.challenge=1")).status).toBe(403);
      expect((await get("hub.mode=subscribe&hub.verify_token=test-verify-token")).status).toBe(403);
    });

    it("POST: 401 unsigned or wrongly signed, 503 without the secret; signed: 200, stored, incoming messages passed over", async () => {
      const post = (body: string, sig: string | null) =>
        hookPost(new Request("http://x/api/webhooks/whatsapp", { method: "POST", headers: sig ? { "x-hub-signature-256": sig } : {}, body }));
      stub({ WHATSAPP_APP_SECRET: "" });
      expect((await post("{}", sign("{}"))).status).toBe(503);
      stub({ WHATSAPP_APP_SECRET: SECRET });
      byUrl("wamid.W1");
      const id = await reminder();
      await runOutbox(query, MON_10, LIVE);
      const body = JSON.stringify(statusPayload([{ id: "wamid.W1", status: "delivered", timestamp: "1763280010" }]));
      expect((await post(body, null)).status).toBe(401);
      expect((await post(body, sign(body, "another-secret"))).status).toBe(401);
      expect((await post(body, "sha256=abc")).status).toBe(401);
      expect((await row(id)).wa_status).toBe("accepted");
      const ok = await post(body, sign(body));
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ ok: true, used: 1 });
      expect((await row(id)).wa_status).toBe("delivered");
      const incoming = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { messages: [{ from: "37255550601", id: "wamid.IN", type: "text", text: { body: "Hi" } }] } }] }] });
      expect(await (await post(incoming, sign(incoming))).json()).toEqual({ ok: true, used: 0 });
      expect((await post("not json", sign("not json"))).status).toBe(200);
      expect(toMessaggio()).toHaveLength(0);
    });

    it("the booking route answers 202 with via «whatsapp»; the code route tells where it stands and sends the SMS when asked", async () => {
      stub({ SMS_TRANSPORT: "console", ...CORE, ...TEMPLATES });
      const days = await loadAvailability(query, { business: demo.business, serviceIds: [demo.services.clip], staffId: demo.staff.renat, from: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10), days: 21 });
      const start = days.days.flatMap((d) => d.slots)[0].start;
      const key = `booking-code-route-wa-${Math.random()}`;
      const book = await bookRoute(
        new Request("http://x/api/bookings", {
          method: "POST",
          headers: { "idempotency-key": key },
          body: JSON.stringify({ serviceIds: [demo.services.clip], staffId: demo.staff.renat, startsAt: new Date(start).toISOString(), name: "Test Client", phone: "+372 5555 0641", locale: "et" }),
        }),
      );
      expect(book.status).toBe(202);
      expect(await book.json()).toEqual({ code: "sent", to: "+37255550641", resendIn: 60, via: "whatsapp" });
      expect(waCodeOf("+37255550641").language).toBe("et");

      const ask = (body: Record<string, unknown>, k: string | null = key) =>
        codeRoute(new Request("http://x/api/bookings/code", { method: "POST", headers: k ? { "idempotency-key": k } : {}, body: JSON.stringify(body) }));
      expect((await ask({ phone: "+372 5555 0641" }, null)).status).toBe(400);
      expect(await (await ask({ phone: "nonsense" })).json()).toEqual({ error: "invalid", field: "phone" });
      expect((await ask({ phone: "+372 5555 0642" })).status).toBe(404);
      expect(await (await ask({ phone: "+372 5555 0641" })).json()).toEqual({ via: "whatsapp", status: "accepted", sms: false });
      expect(sentSms).toHaveLength(0);
      expect(await (await ask({ phone: "+372 5555 0641", sms: true })).json()).toEqual({ via: "whatsapp", status: "accepted", sms: true });
      expect(await (await ask({ phone: "+372 5555 0641", sms: true })).json()).toMatchObject({ sms: true });
      expect(sentSms.map((m) => m.to)).toEqual(["+37255550641"]);
      const code = waCodeOf("+37255550641").params[0];
      expect(sentSms[0].text).toContain(code);
      // booked with it: the code used, its sealed copy gone, nothing left to ask about
      const done = await bookRoute(
        new Request("http://x/api/bookings", {
          method: "POST",
          headers: { "idempotency-key": key },
          body: JSON.stringify({ serviceIds: [demo.services.clip], staffId: demo.staff.renat, startsAt: new Date(start).toISOString(), name: "Test Client", phone: "+372 5555 0641", locale: "et", code }),
        }),
      );
      expect(done.status).toBe(201);
      const [used] = await query<{ code_box: string | null; used_at: Date | null }>("select code_box, used_at from booking_codes where kind = 'code'");
      expect(used.used_at).not.toBeNull();
      expect(used.code_box).toBeNull();
      expect((await ask({ phone: "+372 5555 0641" })).status).toBe(404);
    });
    const waCodeOf = (to: string) => [...sentWhatsApp].reverse().find((m) => m.to === to)!;
  });
});
