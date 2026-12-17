/**
 * The sender of every letter (Dim, decision page round 19, 12.12.2026):
 * «REMPIRE <address>», not the bare address. EMAIL_FROM stays the address;
 * the name in front is the salon's, «REMPIRE» when nobody names one.
 * No letter leaves: the console transport, and a fake `fetch` in place of
 * the provider. Fake addresses and a fake key only.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanHeaders, DEFAULT_FROM_NAME, fromHeader, sendEmail, sentToConsole } from "@/lib/email";

const ADDR = "noreply@example.test";
const CONSOLE = { NODE_ENV: "test", VITEST: "true", EMAIL_FROM: ADDR };
// a made-up key: the provider is a fake fetch below
const RESEND = { NODE_ENV: "production", VITEST: "true", EMAIL_FROM: ADDR, RESEND_API_KEY: "test-key-not-real" };

afterEach(() => {
  vi.unstubAllGlobals();
  sentToConsole.length = 0;
});

describe("the From header", () => {
  it("the bare address gets the name in front: «REMPIRE» unless the caller names the salon", () => {
    expect(DEFAULT_FROM_NAME).toBe("REMPIRE");
    expect(fromHeader(ADDR)).toBe("REMPIRE <noreply@example.test>");
    expect(fromHeader(ADDR, null)).toBe("REMPIRE <noreply@example.test>");
    expect(fromHeader(ADDR, "   ")).toBe("REMPIRE <noreply@example.test>");
    expect(fromHeader(`  ${ADDR} `, "  Barber   Shop ")).toBe("Barber Shop <noreply@example.test>");
    expect(fromHeader(ADDR, "Tom & Sons")).toBe("Tom & Sons <noreply@example.test>");
  });

  it("a name that is not plain words goes as a quoted string, its quotes and backslashes escaped", () => {
    expect(fromHeader(ADDR, "Salon, Ltd.")).toBe('"Salon, Ltd." <noreply@example.test>');
    expect(fromHeader(ADDR, 'Tom "The Blade" Co')).toBe('"Tom \\"The Blade\\" Co" <noreply@example.test>');
    expect(fromHeader(ADDR, "Back\\slash")).toBe('"Back\\\\slash" <noreply@example.test>');
    // letters outside ASCII stay as they are, inside the quotes
    expect(fromHeader(ADDR, "Барбершоп Õun")).toBe('"Барбершоп Õun" <noreply@example.test>');
    expect(fromHeader(ADDR, "a <b>")).toBe('"a <b>" <noreply@example.test>');
  });

  it("no line break ever reaches the header, and a long name is cut", () => {
    const forged = fromHeader(ADDR, "Evil\r\nBcc: victim@example.test");
    expect(forged).toBe('"Evil Bcc: victim@example.test" <noreply@example.test>');
    expect(forged).not.toMatch(/[\r\n]/);
    expect(fromHeader(ADDR, "tab\there\u0000")).toBe("tab here <noreply@example.test>");
    const long = fromHeader(ADDR, "x".repeat(200));
    expect(long).toBe(`${"x".repeat(80)} <noreply@example.test>`);
  });

  it("an EMAIL_FROM that already carries a name goes as it is written; none stays none", () => {
    expect(fromHeader("Salon <noreply@example.test>", "Other")).toBe("Salon <noreply@example.test>");
    expect(fromHeader("<noreply@example.test>")).toBe("<noreply@example.test>");
    expect(fromHeader(undefined, "REMPIRE")).toBe("");
    expect(fromHeader("", "REMPIRE")).toBe("");
  });
});

describe("sendEmail's sender", () => {
  it("the console transport records it: «REMPIRE» by default, the salon's name when handed over", async () => {
    await sendEmail("client@example.test", "s", "t", CONSOLE);
    await sendEmail("client@example.test", "s", "t", CONSOLE, { fromName: "Salon, Ltd." });
    await sendEmail("client@example.test", "s", "t", CONSOLE, { fromName: null });
    expect(sentToConsole.map((l) => l.from)).toEqual(["REMPIRE <noreply@example.test>", '"Salon, Ltd." <noreply@example.test>', "REMPIRE <noreply@example.test>"]);
  });

  it("the provider is given the name and the address, never the bare address", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
      calls.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
      return new Response(JSON.stringify({ id: "fake-id" }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    expect(await sendEmail("client@example.test", "Subject", { text: "t", html: "<p>t</p>" }, RESEND)).toEqual({ provider: "resend", ref: "fake-id" });
    await sendEmail("client@example.test", "Subject", "t", RESEND, { fromName: "Барбершоп Õun" });
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    expect(calls[0].body).toMatchObject({ from: "REMPIRE <noreply@example.test>", to: ["client@example.test"], subject: "Subject" });
    expect(calls[1].body.from).toBe('"Барбершоп Õun" <noreply@example.test>');
  });
});

describe("extra headers (staging's X-Original-To, src/lib/test-run.ts)", () => {
  it("go to the provider as X- names on one line; anything else is dropped, and none means no field at all", async () => {
    expect(cleanHeaders({ "X-Original-To": " anna@example.test ", "X-Evil": "a\r\nBcc: victim@example.test", Bcc: "victim@example.test", "X-Empty": " " })).toEqual({
      "X-Original-To": "anna@example.test",
      "X-Evil": "a Bcc: victim@example.test",
    });
    expect(cleanHeaders(undefined)).toEqual({});
    const calls: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      calls.push(JSON.parse(init.body) as Record<string, unknown>);
      return new Response(JSON.stringify({ id: "fake-id" }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await sendEmail("inbox@example.test", "Subject", { text: "t", headers: { "X-Original-To": "anna@example.test" } }, RESEND);
    await sendEmail("inbox@example.test", "Subject", { text: "t" }, RESEND);
    expect(calls[0].headers).toEqual({ "X-Original-To": "anna@example.test" });
    expect(calls[1]).not.toHaveProperty("headers");
    // the console keeps them for the tests, the letter's words never carry them
    await sendEmail("inbox@example.test", "Subject", { text: "t", headers: { "X-Original-To": "anna@example.test" } }, CONSOLE);
    expect(sentToConsole.at(-1)).toMatchObject({ to: "inbox@example.test", subject: "Subject", text: "t", headers: { "X-Original-To": "anna@example.test" } });
  });
});
