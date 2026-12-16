/**
 * The SMS door (src/lib/sms.ts): the Messaggio transport against a mocked
 * fetch (nothing leaves the machine), how its answers map onto the
 * outbox's retries, the staging guard, the one-part rule, and WhatsApp
 * first with the SMS as its fallback (docs/whatsapp.md).
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, query } from "@/lib/db";
import { enqueue, runOutbox } from "@/lib/outbox";
import { MESSAGGIO, oneSmsPart, sendSms, sentSms, SmsDisabled, SmsRejected, smsSegments, smsTransport, whatsappLanguage, type WhatsAppFirst } from "@/lib/sms";
import { freshDemo, type Demo } from "./helpers";

// test values only: no real login, no real sender; fetch is mocked in every test that sends
const KEYS = { MESSAGGIO_LOGIN: "test-login-not-real", MESSAGGIO_SENDER: "TESTSENDER" };
// production, after the move (no staging guard)
const LIVE = { NODE_ENV: "production", VITEST: "true", ALLOW_INDEXING: "yes", ...KEYS };
// production on staging: the test run is on
const STAGING = { NODE_ENV: "production", VITEST: "true", ...KEYS };
// WhatsApp first: test names only, no real sender or template
const WA = { MESSAGGIO_WA_FROM: "TEST-WA-SENDER", MESSAGGIO_WA_TEMPLATE_CODE: "test_code_template", MESSAGGIO_WA_TEMPLATE_REMINDER: "test_reminder_template" };
const LIVE_WA = { ...LIVE, ...WA };
const TO = "+37255550301";

type Call = { url: string; init: RequestInit };
const calls: Call[] = [];
const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
function mockFetch(answer: (call: Call) => Response | Promise<Response>) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const call = { url: String(url), init: init ?? {} };
    calls.push(call);
    return answer(call);
  });
}
const accepted = (id = "ff1ca1f9-94f2-4e43-97ed-a4ca672957c1") => reply(200, { accepted_at: "2026-11-20T10-00-00Z", messages: [{ recipient: { phone: "37255550301" }, message_id: id }] });

beforeEach(() => {
  calls.length = 0;
  sentSms.length = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("which transport", () => {
  it("Messaggio with both env vars; console wins when asked; prints locally; disabled in production without them", () => {
    expect(smsTransport({ NODE_ENV: "production", ...KEYS })).toBe("messaggio");
    expect(smsTransport({ NODE_ENV: "production", ...KEYS, SMS_TRANSPORT: "console" })).toBe("console");
    expect(smsTransport({ NODE_ENV: "production", MESSAGGIO_LOGIN: "x" })).toBe("disabled");
    expect(smsTransport({ NODE_ENV: "production", MESSAGGIO_LOGIN: " ", MESSAGGIO_SENDER: "S" })).toBe("disabled");
    expect(smsTransport({ NODE_ENV: "production" })).toBe("disabled");
    expect(smsTransport({ NODE_ENV: "development" })).toBe("console");
  });

  it("disabled throws, so the outbox leaves the row queued", async () => {
    await expect(sendSms(TO, "Hi", { NODE_ENV: "production", VITEST: "true" })).rejects.toBeInstanceOf(SmsDisabled);
  });
});

describe("Messaggio's send API", () => {
  it("posts one SMS as its documentation shows, and keeps the message id", async () => {
    mockFetch(() => accepted());
    const r = await sendSms(TO, "Hello from the test", LIVE, { externalId: "row-1" });
    expect(r).toEqual({ provider: "messaggio", ref: "ff1ca1f9-94f2-4e43-97ed-a4ca672957c1", segments: 1 });
    expect(calls).toHaveLength(1);
    const [c] = calls;
    expect(c.url).toBe("https://msg.messaggio.com/api/v1/send");
    expect(c.init.method).toBe("POST");
    expect(c.init.headers).toMatchObject({ "Messaggio-Login": "test-login-not-real", "Content-Type": "application/json", Accept: "application/json" });
    expect(c.init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(c.init.body))).toEqual({
      recipients: [{ phone: "37255550301" }],
      channels: ["sms"],
      sms: { from: "TESTSENDER", content: [{ type: "text", text: "Hello from the test" }] },
      options: { external_id: "row-1" },
    });
    // nothing printed: it went to the provider
    expect(sentSms).toHaveLength(0);
  });

  it("no external id, no options", async () => {
    mockFetch(() => accepted());
    await sendSms(TO, "Hi", LIVE);
    expect(JSON.parse(String(calls[0].init.body)).options).toBeUndefined();
  });

  it("a number refused inside a 200 is final", async () => {
    mockFetch(() => reply(200, { accepted_at: "x", messages: [{ recipient: { phone: "37255550301" }, error: { title: "Invalid phone number", detail: "invalid phone number" } }] }));
    const e = await sendSms(TO, "Hi", LIVE).catch((x) => x);
    expect(e).toBeInstanceOf(SmsRejected);
    expect(e.permanent).toBe(true);
    expect(e.message).toBe("Messaggio refused the number: Invalid phone number: invalid phone number");
  });

  it("400 and 422 are final; 403, 429 and 5xx are retried; the login never shows in the error", async () => {
    for (const status of [400, 422]) {
      mockFetch(() => reply(status, { title: "Invalid contents", detail: "sms contents field is empty" }));
      const e = await sendSms(TO, "Hi", LIVE).catch((x) => x);
      expect(e).toBeInstanceOf(SmsRejected);
      expect(e.message).toBe(`Messaggio answered ${status}: Invalid contents: sms contents field is empty`);
      vi.restoreAllMocks();
    }
    for (const status of [403, 429, 500, 503]) {
      mockFetch(() => reply(status, status === 403 ? { title: "Forbidden" } : "not json"));
      const e = await sendSms(TO, "Hi", LIVE).catch((x) => x);
      expect(e).toBeInstanceOf(Error);
      expect(e).not.toBeInstanceOf(SmsRejected);
      expect(e.message).toBe(status === 403 ? "Messaggio answered 403: Forbidden" : `Messaggio answered ${status}`);
      expect(e.message).not.toContain(KEYS.MESSAGGIO_LOGIN);
      vi.restoreAllMocks();
    }
  });

  it("no answer, or none in time: retried", async () => {
    mockFetch(() => Promise.reject(new TypeError("fetch failed")));
    await expect(sendSms(TO, "Hi", LIVE)).rejects.toThrow("Messaggio could not be reached");
    vi.restoreAllMocks();
    mockFetch(() => Promise.reject(new DOMException("The operation timed out.", "TimeoutError")));
    const e = await sendSms(TO, "Hi", LIVE).catch((x) => x);
    expect(e.message).toBe(`Messaggio did not answer in ${MESSAGGIO.timeoutMs / 1000} s`);
    expect(e).not.toBeInstanceOf(SmsRejected);
  });

  it("a 200 it cannot read is taken as accepted, not sent again", async () => {
    mockFetch(() => reply(200, "<html>ok</html>"));
    expect(await sendSms(TO, "Hi", LIVE)).toEqual({ provider: "messaggio", ref: null, segments: 1 });
  });

  it("something that is not a phone number is refused before any request", async () => {
    mockFetch(() => accepted());
    await expect(sendSms("+12", "Hi", LIVE)).rejects.toBeInstanceOf(SmsRejected);
    expect(calls).toHaveLength(0);
  });
});

describe("the staging test run", () => {
  it("only SMS_TEST_TO numbers really get one; the rest is printed", async () => {
    mockFetch(() => accepted());
    expect(await sendSms(TO, "Hi", STAGING)).toEqual({ provider: "console", ref: null, segments: 1 });
    expect(calls).toHaveLength(0);
    expect(sentSms).toEqual([{ to: TO, text: "Hi" }]);
    const tester = { ...STAGING, SMS_TEST_TO: "+372 5555 0999, +372 5555 0301" };
    expect((await sendSms(TO, "Hi", tester)).provider).toBe("messaggio");
    expect(calls).toHaveLength(1);
    expect((await sendSms("+37255550302", "Hi", tester)).provider).toBe("console");
    expect(calls).toHaveLength(1);
  });
});

describe("WhatsApp first, SMS as the fallback", () => {
  const CODE: WhatsAppFirst = { template: "code", locale: "et", params: ["1234"], code: "1234" };
  const REMINDER: WhatsAppFirst = { template: "reminder", locale: "ru", params: ["17.11", "12:00", "Renat"] };
  const CODE_TEXT = "REMPIRE: your booking code is 1234. Valid for 10 minutes.";
  const REMINDER_TEXT = "REMPIRE: reminder of your visit on 17.11 at 12:00 with Renat.";
  const body = (i = 0) => JSON.parse(String(calls[i].init.body));
  /** today's request, as the bytes it was before WhatsApp */
  const smsOnly = (text: string, externalId?: string) =>
    JSON.stringify({
      recipients: [{ phone: "37255550301" }],
      channels: ["sms"],
      sms: { from: "TESTSENDER", content: [{ type: "text", text }] },
      ...(externalId ? { options: { external_id: externalId } } : {}),
    });

  it("off until set up: without the sender or the kind's template, the request is today's SMS byte for byte, no ttl", async () => {
    mockFetch(() => accepted());
    const offs = [
      LIVE,
      { ...LIVE, MESSAGGIO_WA_TEMPLATE_CODE: "test_code_template", MESSAGGIO_WA_TEMPLATE_REMINDER: "test_reminder_template" },
      { ...LIVE_WA, MESSAGGIO_WA_FROM: " " },
      { ...LIVE, MESSAGGIO_WA_FROM: "TEST-WA-SENDER", MESSAGGIO_WA_TEMPLATE_REMINDER: "test_reminder_template" },
    ];
    for (const env of offs) {
      calls.length = 0;
      const r = await sendSms(TO, CODE_TEXT, env, { secret: true, whatsapp: CODE });
      expect(r).toEqual({ provider: "messaggio", ref: "ff1ca1f9-94f2-4e43-97ed-a4ca672957c1", segments: 1 });
      expect(r.channels).toBeUndefined();
      expect(calls).toHaveLength(1);
      expect(calls[0].init.body).toBe(smsOnly(CODE_TEXT));
    }
    calls.length = 0;
    await sendSms(TO, REMINDER_TEXT, LIVE, { externalId: "row-1", whatsapp: REMINDER });
    expect(calls[0].init.body).toBe(smsOnly(REMINDER_TEXT, "row-1"));
    // set up, but not asked for: the same
    calls.length = 0;
    await sendSms(TO, REMINDER_TEXT, LIVE_WA, { externalId: "row-1" });
    expect(calls[0].init.body).toBe(smsOnly(REMINDER_TEXT, "row-1"));
  });

  it("the code: Meta's code template in the client's language with its copy-code button, the same SMS, 90 s before it", async () => {
    mockFetch(() => accepted());
    const r = await sendSms(TO, CODE_TEXT, LIVE_WA, { secret: true, whatsapp: CODE });
    expect(r).toEqual({ provider: "messaggio", ref: "ff1ca1f9-94f2-4e43-97ed-a4ca672957c1", segments: 1, channels: ["whatsapp", "sms"] });
    expect(calls).toHaveLength(1);
    expect(body()).toEqual({
      recipients: [{ phone: "37255550301" }],
      channels: ["whatsapp", "sms"],
      whatsapp: {
        from: "TEST-WA-SENDER",
        content: [
          {
            type: "template",
            template: { id: "test_code_template", language: "et", body: { parameters: [{ text: "1234" }] }, buttons: [{ type: "url", url_parameter: "1234" }] },
          },
        ],
      },
      sms: { from: "TESTSENDER", content: [{ type: "text", text: CODE_TEXT }] },
      options: { ttl: 90 },
    });
    expect(sentSms).toHaveLength(0);
  });

  it("the reminder: date, time and master in order, no button, 300 s, the row's external id along", async () => {
    mockFetch(() => accepted());
    const r = await sendSms(TO, REMINDER_TEXT, LIVE_WA, { externalId: "row-2", whatsapp: REMINDER });
    expect(r.channels).toEqual(["whatsapp", "sms"]);
    expect(body()).toEqual({
      recipients: [{ phone: "37255550301" }],
      channels: ["whatsapp", "sms"],
      whatsapp: {
        from: "TEST-WA-SENDER",
        content: [{ type: "template", template: { id: "test_reminder_template", language: "ru", body: { parameters: [{ text: "17.11" }, { text: "12:00" }, { text: "Renat" }] } } }],
      },
      sms: { from: "TESTSENDER", content: [{ type: "text", text: REMINDER_TEXT }] },
      options: { ttl: 300, external_id: "row-2" },
    });
  });

  it("the waits come from env: at least a minute, at most a day; anything else is the default", async () => {
    mockFetch(() => accepted());
    const cases: [Record<string, string>, WhatsAppFirst, number][] = [
      [{ MESSAGGIO_WA_TTL_REMINDER: "120" }, REMINDER, 120],
      [{ MESSAGGIO_WA_TTL_REMINDER: "30" }, REMINDER, 60],
      [{ MESSAGGIO_WA_TTL_REMINDER: "999999" }, REMINDER, 86_400],
      [{ MESSAGGIO_WA_TTL_REMINDER: "five minutes" }, REMINDER, 300],
      [{ MESSAGGIO_WA_TTL_REMINDER: "" }, REMINDER, 300],
      [{ MESSAGGIO_WA_TTL_CODE: " 180 " }, CODE, 180],
      // one kind's wait is not the other's
      [{ MESSAGGIO_WA_TTL_REMINDER: "600" }, CODE, 90],
    ];
    for (const [extra, wa, ttl] of cases) {
      calls.length = 0;
      await sendSms(TO, "Hi", { ...LIVE_WA, ...extra }, { whatsapp: wa });
      expect(body().options).toEqual({ ttl });
    }
  });

  it("a language Meta has no template of ours in is en", async () => {
    mockFetch(() => accepted());
    await sendSms(TO, CODE_TEXT, LIVE_WA, { whatsapp: { ...CODE, locale: "de" } });
    expect(body().whatsapp.content[0].template.language).toBe("en");
    expect(["ru", "et", "en", "EN", "et-EE", "de", "fi", ""].map(whatsappLanguage)).toEqual(["ru", "et", "en", "en", "et", "en", "en", "en"]);
  });

  it("an empty parameter (a reminder without its master) goes as SMS only: Meta refuses one; spaces and lines inside one are made plain", async () => {
    mockFetch(() => accepted());
    const r = await sendSms(TO, "Hi", LIVE_WA, { whatsapp: { ...REMINDER, params: ["17.11", "12:00", " "] } });
    expect(r.channels).toBeUndefined();
    expect(calls[0].init.body).toBe(smsOnly("Hi"));
    calls.length = 0;
    await sendSms(TO, "Hi", LIVE_WA, { whatsapp: { ...REMINDER, params: ["17.11", "12:00", "Renat\n  Jr"] } });
    expect(body().whatsapp.content[0].template.body.parameters[2]).toEqual({ text: "Renat Jr" });
  });

  it("refused as WhatsApp first (400): sent once more as SMS only, and that answer counts; an outage is not resent", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    mockFetch((c) => (JSON.parse(String(c.init.body)).channels[0] === "whatsapp" ? reply(400, { title: "Invalid template" }) : accepted("sms-only-id")));
    expect(await sendSms(TO, CODE_TEXT, LIVE_WA, { secret: true, whatsapp: CODE })).toEqual({ provider: "messaggio", ref: "sms-only-id", segments: 1 });
    expect(calls).toHaveLength(2);
    expect(calls[1].init.body).toBe(smsOnly(CODE_TEXT));
    expect(quiet).toHaveBeenCalledWith(expect.stringContaining("refused (400)"));
    expect(quiet).not.toHaveBeenCalledWith(expect.stringContaining("Invalid template"));
    vi.restoreAllMocks();

    // both refused: the SMS-only refusal is the answer, final
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockFetch(() => reply(422, { title: "Unprocessable" }));
    await expect(sendSms(TO, "Hi", LIVE_WA, { whatsapp: CODE })).rejects.toBeInstanceOf(SmsRejected);
    expect(calls).toHaveLength(4);
    vi.restoreAllMocks();

    // down: a plain error, once; the outbox retries it later, WhatsApp first again
    calls.length = 0;
    mockFetch(() => reply(500));
    const e = await sendSms(TO, "Hi", LIVE_WA, { whatsapp: REMINDER }).catch((x) => x);
    expect(e).not.toBeInstanceOf(SmsRejected);
    expect(calls).toHaveLength(1);
  });

  it("staging: a number outside SMS_TEST_TO is printed, never sent, WhatsApp included; the printed entry says WhatsApp would have gone first", async () => {
    mockFetch(() => accepted());
    const env = { ...STAGING, ...WA };
    expect(await sendSms(TO, REMINDER_TEXT, env, { whatsapp: REMINDER })).toEqual({ provider: "console", ref: null, segments: 1 });
    expect(calls).toHaveLength(0);
    expect(sentSms).toEqual([{ to: TO, text: REMINDER_TEXT, whatsapp: { template: "test_reminder_template", language: "ru", params: ["17.11", "12:00", "Renat"] } }]);
    // a tester's own number gets the real thing
    expect((await sendSms(TO, REMINDER_TEXT, { ...env, SMS_TEST_TO: "+372 5555 0301" }, { whatsapp: REMINDER })).channels).toEqual(["whatsapp", "sms"]);
    expect(calls).toHaveLength(1);
    // a local run prints as always: no Messaggio, so no WhatsApp either
    sentSms.length = 0;
    await sendSms(TO, "Hi", { SMS_TRANSPORT: "console", VITEST: "true", ...KEYS, ...WA }, { whatsapp: REMINDER });
    expect(sentSms).toEqual([{ to: TO, text: "Hi" }]);
  });
});

describe("one part", () => {
  it("takes the first text that fits one part, else the shortest", () => {
    const long = "a".repeat(161);
    expect(oneSmsPart(long, "short", "x")).toBe("short");
    expect(oneSmsPart("", "Hi")).toBe("Hi");
    expect(oneSmsPart(long, "b".repeat(170))).toBe(long);
    expect(smsSegments(oneSmsPart("Привет, это длинный русский текст, который не помещается в одну часть SMS вообще", "Plain")).segments).toBe(1);
  });
});

describe("in the outbox", () => {
  let demo: Demo;
  beforeEach(async () => {
    demo = await freshDemo();
  });
  afterAll(closeDb);

  const row = async (id: string) => (await query<{ status: string; attempts: number; provider: string | null; provider_ref: string | null; last_error: string | null }>("select status, attempts, provider, provider_ref, last_error from notifications where id = $1", [id]))[0];
  const queue = () => enqueue(query, { businessId: demo.business.id, channel: "sms", kind: "manual", recipient: TO, payload: { text: "Test message" }, sendAt: Date.now() - 1000 });

  it("a sent SMS keeps Messaggio's id and our row id goes along as external_id", async () => {
    mockFetch(() => accepted("msg-123"));
    const id = await queue();
    expect((await runOutbox(query, Date.now(), LIVE)).sent).toBe(1);
    expect(await row(id)).toMatchObject({ status: "sent", provider: "messaggio", provider_ref: "msg-123" });
    expect(JSON.parse(String(calls[0].init.body)).options).toEqual({ external_id: id });
  });

  it("a final refusal fails the row at once; a provider error is retried", async () => {
    mockFetch(() => reply(400, { title: "Invalid contents" }));
    const refused = await queue();
    expect((await runOutbox(query, Date.now(), LIVE)).failed).toBe(1);
    expect(await row(refused)).toMatchObject({ status: "failed", attempts: 1, last_error: "Messaggio answered 400: Invalid contents" });
    vi.restoreAllMocks();

    mockFetch(() => reply(500));
    const down = await queue();
    expect((await runOutbox(query, Date.now(), LIVE)).retry).toBe(1);
    expect(await row(down)).toMatchObject({ status: "queued", attempts: 1, last_error: "Messaggio answered 500" });
  });

  // Monday 16.11.2026, 10:00 in Tallinn; the visit Tuesday 12:00
  const MON_10 = Date.parse("2026-11-16T08:00:00Z");
  const sentBodies = () => calls.map((c) => JSON.parse(String(c.init.body)));

  it("the reminder goes WhatsApp first in the visit's language, with the SMS's own date, time and master; its row says so", async () => {
    mockFetch(() => accepted("msg-wa"));
    const id = await enqueue(query, {
      businessId: demo.business.id,
      channel: "sms",
      kind: "reminder",
      recipient: TO,
      locale: "et",
      payload: { startsAt: "2026-11-17T10:00:00.000Z", staff: "Renat", business: "REMPIRE", tz: "Europe/Tallinn" },
      sendAt: MON_10,
    });
    expect((await runOutbox(query, MON_10, LIVE_WA)).sent).toBe(1);
    const [b] = sentBodies();
    expect(b.channels).toEqual(["whatsapp", "sms"]);
    expect(b.whatsapp.content[0].template).toEqual({ id: "test_reminder_template", language: "et", body: { parameters: [{ text: "17.11" }, { text: "12:00" }, { text: "Renat" }] } });
    expect(b.sms.content[0].text).toBe("REMPIRE: reminder of your visit on 17.11 at 12:00 with Renat.");
    expect(b.options).toEqual({ ttl: 300, external_id: id });
    expect(await row(id)).toMatchObject({ status: "sent", provider: "messaggio", provider_ref: "msg-wa" });
    const [{ payload }] = await query<{ payload: Record<string, unknown> }>("select payload from notifications where id = $1", [id]);
    expect(payload.channels).toEqual(["whatsapp", "sms"]);

    // the same reminder without WhatsApp set up: today's SMS, and nothing new in its row
    vi.restoreAllMocks();
    calls.length = 0;
    mockFetch(() => accepted("msg-sms"));
    const plain = await enqueue(query, {
      businessId: demo.business.id,
      channel: "sms",
      kind: "reminder",
      recipient: TO,
      locale: "et",
      payload: { startsAt: "2026-11-17T10:00:00.000Z", staff: "Renat", business: "REMPIRE", tz: "Europe/Tallinn" },
      sendAt: MON_10,
    });
    expect((await runOutbox(query, MON_10, LIVE)).sent).toBe(1);
    expect(sentBodies()[0].channels).toEqual(["sms"]);
    expect(sentBodies()[0].options).toEqual({ external_id: plain });
    const [p2] = await query<{ payload: Record<string, unknown> }>("select payload from notifications where id = $1", [plain]);
    expect(p2.payload.channels).toBeUndefined();
  });

  it("with WhatsApp set up, the birthday and a message by hand stay SMS only (to Meta they are marketing)", async () => {
    mockFetch(() => accepted());
    await query(
      `insert into clients (business_id, name, phone_e164, locale, birth_day, birth_month)
       values ($1, 'Fake Birthday', '+37255550311', 'et', 20, 11)`,
      [demo.business.id],
    );
    // Friday 20.11.2026, 10:00 in Tallinn: the greeting is due
    expect((await runOutbox(query, Date.parse("2026-11-20T08:00:00Z"), LIVE_WA)).sent).toBe(1);
    const [b] = sentBodies();
    expect(b.sms.content[0].text).toMatch(/^Happy birthday from /);
    expect(b.channels).toEqual(["sms"]);
    expect(b.whatsapp).toBeUndefined();
    expect(b.options).not.toHaveProperty("ttl");

    calls.length = 0;
    await queue();
    expect((await runOutbox(query, Date.now(), LIVE_WA)).sent).toBe(1);
    expect(sentBodies()[0]).toMatchObject({ channels: ["sms"] });
    expect(sentBodies()[0].whatsapp).toBeUndefined();
  });
});
