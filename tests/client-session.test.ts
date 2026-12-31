/**
 * «Мои записи» (Dim, 29.12.2026; docs/client-app.md; migration 068): the
 * sign-in by a code to the number and what it opens, the visits of that
 * number and no other's, this phone's notifications and their three
 * switches, «Выйти», and the cookies a booking leaves. Fake numbers only
 * (+372 5555 0xxx).
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ cookies: {} as Record<string, string> }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.cookies[name] ? { name, value: jar.cookies[name] } : undefined),
    set: (name: string, value: string, o?: { maxAge?: number }) => {
      if (o?.maxAge === 0) delete jar.cookies[name];
      else jar.cookies[name] = value;
    },
  }),
}));
vi.mock("next/navigation", () => ({
  RedirectType: { push: "push", replace: "replace" },
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("next/server", () => ({ connection: async () => {}, after: () => {} }));

import { cancelMine } from "@/app/[biz]/[locale]/me/actions";
import { GET as moveRoute } from "@/app/[biz]/[locale]/me/move/[id]/route";
import { GET as openRoute } from "@/app/[biz]/[locale]/me/visit/[id]/route";
import { POST as bookRoute } from "@/app/api/bookings/route";
import { PATCH as phonePatch, POST as phoneState, PUT as phoneOn } from "@/app/api/me/phone/route";
import { POST as signIn } from "@/app/api/me/signin/route";
import { POST as signOut } from "@/app/api/me/signout/route";
import { POST as keep } from "@/app/api/visit/[token]/keep/route";
import { POST as visitPush } from "@/app/api/visit/[token]/push/route";
import { anonymiseClient } from "@/lib/admin/clients";
import { adminCancelVisit, adminCreateVisit } from "@/lib/admin/visits";
import { hashToken } from "@/lib/booking";
import { BOOKING_CODE, signInCode } from "@/lib/booking-code";
import { clientSession, SESSION_DAYS, sessionCookie, startClientSession, visitCookie } from "@/lib/client-session";
import { closeDb, query } from "@/lib/db";
import { keptVisit } from "@/lib/kept-visit";
import { visitsOf } from "@/lib/my-visits";
import { runOutbox, type Senders } from "@/lib/outbox";
import type { PushText } from "@/lib/push-kinds";
import { sentSms } from "@/lib/sms";
import { addDays, todayIn, zonedToUtc } from "@/lib/tz";
import { demoWorkday } from "../tools/seed-demo.mjs";
import { freshDemo, type Demo } from "./helpers";

const TZ = "Europe/Tallinn";
const DAY_MS = 86_400_000;
const NOW = Date.now();
const DAY = demoWorkday("slava", addDays(todayIn(TZ, NOW), 3));
const at = (time: string) => zonedToUtc(DAY, time, TZ);
const KEYS = { VAPID_PUBLIC_KEY: "test-public-key", VAPID_PRIVATE_KEY: "test-private-key" };
const ENV = { NODE_ENV: "test", VITEST: "true", ...KEYS };
const HIS = "+37255550611";
const OTHER = "+37255550622";
const phone = (n: number) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/test-my-visits-000${n}`, keys: { p256dh: "p256dh-test", auth: "auth-test" } });

let demo: Demo;
beforeEach(async () => {
  demo = await freshDemo();
  sentSms.length = 0;
  jar.cookies = {};
  Object.assign(process.env, KEYS);
});
afterAll(async () => {
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  await closeDb();
});

const ME = "http://x/api/me";
const post = (url: string, body: unknown, headers: Record<string, string> = {}, method = "POST") => new Request(url, { method, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const KEY = "sign-in-test-key-0001";
const askCode = (to: string, code?: string, key = KEY, headers: Record<string, string> = {}) =>
  signIn(post(`${ME}/signin`, { phone: to, locale: "ru", ...(code === undefined ? {} : { code }) }, { "Idempotency-Key": key, ...headers }));
const codeOf = () => {
  const code = /your code is (\d{4})/.exec(sentSms.at(-1)?.text ?? "")?.[1];
  if (!code) throw new Error("no code went");
  return code;
};
const wrongOf = (code: string) => String((Number(code) + 1) % 10_000).padStart(4, "0");
/** Signed in in this browser, by the code, as he does it. */
async function enter(to = HIS, key = KEY) {
  expect((await askCode(to, undefined, key)).status).toBe(202);
  expect((await askCode(to, codeOf(), key)).status).toBe(200);
}
/** The salon writes a visit in. */
async function bySalon(to: string, time: string, name = "Test Client") {
  const r = await adminCreateVisit(
    demo.business,
    { staffId: demo.staff.slava, start: at(time), serviceIds: [demo.services.clip], name, phone: to, idempotencyKey: `by-salon-${to}-${time}-0001` },
    "test",
  );
  if (!r.ok) throw new Error(`create: ${JSON.stringify(r)}`);
  return r.id;
}

describe("the sign-in", () => {
  it("sends a code to any number alike, and the code opens a session once", async () => {
    await bySalon(HIS, "12:00");
    for (const to of [HIS, OTHER]) {
      const res = await askCode(to, undefined, `key-for-${to}-0001`);
      expect(res.status).toBe(202);
      expect(await res.json()).toMatchObject({ code: "sent", to, resendIn: 60 });
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(jar.cookies).toEqual({});
    expect((await askCode(OTHER, codeOf(), `key-for-${OTHER}-0001`)).status).toBe(200);
    const token = jar.cookies[sessionCookie("rempire")];
    expect(await clientSession(query, demo.business.id, token)).toMatchObject({ phone: OTHER });
    // only its hash is kept
    expect(await query("select token_hash from client_sessions")).toEqual([{ token_hash: hashToken(token) }]);
    // the code is used up
    expect(await (await askCode(OTHER, codeOf(), `key-for-${OTHER}-0001`)).json()).toEqual({ error: "code_expired" });
  });

  it("three wrong tries kill a code; another request's key, and a booking's code, never fit", async () => {
    await askCode(HIS);
    const code = codeOf();
    expect(await (await askCode(HIS, code, "another-key-altogether-1")).json()).toEqual({ error: "code_expired" });
    expect(await (await askCode(OTHER, code)).json()).toEqual({ error: "code_expired" });
    const left = [];
    for (let i = 0; i < BOOKING_CODE.signinTries; i++) left.push(await (await askCode(HIS, wrongOf(code))).json());
    expect(left).toEqual([{ error: "code_wrong", left: 2 }, { error: "code_wrong", left: 1 }, { error: "code_tries" }]);
    expect((await askCode(HIS, code)).status).not.toBe(200);
    expect(jar.cookies).toEqual({});
    // the row is a sign-in's: the booking's own check does not see it
    expect(await query("select distinct purpose from booking_codes")).toEqual([{ purpose: "signin" }]);
  });

  it("past the salon's wrong tries of the day no code is compared, the right one neither, however many come at once", async () => {
    await askCode(HIS);
    const code = codeOf();
    await query("insert into booking_codes (business_id, phone_hash, request_key, code_hash, created_at, expires_at, dead_at, purpose, attempts) select business_id, repeat('a', 64), 'other-request-key-0001', repeat('b', 64), now(), now(), now(), 'signin', $1 from booking_codes limit 1", [BOOKING_CODE.signinWrongDay - 1]);
    // one wrong try is left in the salon: two at once, one of them is not compared
    const both = await Promise.all([askCode(HIS, wrongOf(code)), askCode(HIS, wrongOf(code))]);
    expect(both.map((r) => r.status).sort()).toEqual([422, 503]);
    expect((await askCode(HIS, code)).status).toBe(503);
    expect(jar.cookies).toEqual({});
    // and none is sent
    sentSms.length = 0;
    expect((await askCode(OTHER, undefined, "another-request-key-1")).status).toBe(503);
    expect(sentSms).toHaveLength(0);
  });

  it("no SMS here, no sign-in; a wrong number, no key, another site's request are refused", async () => {
    const c = await signInCode(query, demo.business, { phone: HIS, key: KEY }, { code: null, ip: "203.0.113.9", now: NOW, env: { NODE_ENV: "production", VERCEL: "1" } } as never);
    expect(c).toMatchObject({ ok: false, answer: { kind: "unavailable" } });
    expect((await askCode("12")).status).toBe(422);
    expect((await askCode(HIS, undefined, "short")).status).toBe(422);
    expect((await askCode(HIS, undefined, KEY, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await askCode(HIS, undefined, KEY, { "sec-fetch-site": "same-site" })).status).toBe(403);
    expect(sentSms).toHaveLength(0);
  });

  it("a session ends after its time, belongs to one business, and a used one lives on", async () => {
    const { token } = await startClientSession(query, demo.business.id, HIS, NOW);
    expect(await clientSession(query, demo.business.id, token, NOW + (SESSION_DAYS - 1) * DAY_MS)).toMatchObject({ phone: HIS });
    // that use started the time again
    expect(await clientSession(query, demo.business.id, token, NOW + (SESSION_DAYS + 10) * DAY_MS)).toMatchObject({ phone: HIS });
    expect(await clientSession(query, demo.business.id, token, NOW + 3 * SESSION_DAYS * DAY_MS)).toBeNull();
    expect(await clientSession(query, "00000000-0000-4000-8000-000000000000", token, NOW)).toBeNull();
    for (const bad of ["", "x", `${token}x`, "' or 1=1 --"]) expect(await clientSession(query, demo.business.id, bad, NOW)).toBeNull();
  });
});

describe("the visits it opens", () => {
  it("every visit of the number, those the salon wrote in marked; nobody else's", async () => {
    const mine = await bySalon(HIS, "12:00");
    await bySalon(OTHER, "14:00", "Somebody Else");
    const { ahead, past } = await visitsOf(query, demo.business, HIS, NOW);
    expect(ahead).toMatchObject([{ id: mine, bySalon: true, staffId: demo.staff.slava, status: "booked" }]);
    expect(past).toEqual([]);
    expect(await visitsOf(query, demo.business, "+37255550699", NOW)).toEqual({ ahead: [], past: [] });
    // over: a past one, with what «Повторить» needs
    const later = await visitsOf(query, demo.business, HIS, at("20:00"));
    expect(later.ahead).toEqual([]);
    expect(later.past).toMatchObject([{ id: mine, staffSlug: "slava", services: [{ serviceId: demo.services.clip }] }]);
  });

  it("a second phone opens nothing; an anonymised card nothing more", async () => {
    await bySalon(HIS, "12:00");
    await query("update clients set phone2_e164 = $1 where phone_e164 = $2", [OTHER, HIS]);
    expect((await visitsOf(query, demo.business, OTHER, NOW)).ahead).toHaveLength(0);
    await enter();
    const [k] = await query<{ id: string }>("select id from clients where phone_e164 = $1", [HIS]);
    await query("update appointments set status = 'cancelled'");
    expect((await anonymiseClient(demo.business, k.id, "test")).ok).toBe(true);
    expect(await query("select 1 from client_sessions")).toHaveLength(0);
    expect((await visitsOf(query, demo.business, HIS, NOW)).ahead).toHaveLength(0);
  });

  it("«Отменить» and «Перенести» work on his own visit and on no other", async () => {
    const mine = await bySalon(HIS, "12:00");
    const other = await bySalon(OTHER, "14:00", "Somebody Else");
    const status = async (id: string) => (await query<{ status: string }>("select status from appointments where id = $1", [id]))[0].status;
    const move = (id: string, q = "") => moveRoute(new Request(`http://x/ru/me/move/${id}${q}`), { params: Promise.resolve({ biz: "rempire", locale: "ru", id }) } as never);

    // the visit's own page, from its line in the list and from «Ваш визит»
    const open = (id: string) => openRoute(new Request(`http://x/ru/me/visit/${id}`), { params: Promise.resolve({ biz: "rempire", locale: "ru", id }) } as never);

    // nobody signed in
    await expect(cancelMine("ru", "rempire", mine, true)).rejects.toThrow(/^REDIRECT \/ru\/me$/);
    await expect(open(mine)).rejects.toThrow(/^REDIRECT \/ru\/me$/);
    await expect(move(mine)).rejects.toThrow(/^REDIRECT \/ru\/me$/);
    expect(await status(mine)).toBe("booked");

    await enter();
    await expect(cancelMine("ru", "rempire", other, true)).rejects.toThrow(/^REDIRECT \/ru\/me$/);
    await expect(cancelMine("ru", "rempire", "not-an-id", true)).rejects.toThrow(/^REDIRECT \/ru\/me$/);
    await expect(move(other)).rejects.toThrow(/^REDIRECT \/ru\/me$/);
    for (const id of [other, "not-an-id"]) await expect(open(id)).rejects.toThrow(/^REDIRECT \/ru\/me$/);
    expect(await status(other)).toBe("booked");
    expect(await query("select 1 from visit_links where purpose = 'me'").catch(() => [])).toHaveLength(0);

    await expect(open(mine)).rejects.toThrow(/^REDIRECT \/ru\/visit\/[\w-]+$/);
    await expect(move(mine)).rejects.toThrow(/^REDIRECT \/ru\/visit\/[\w-]+\/move$/);
    await expect(move(mine, "?asked=1")).rejects.toThrow(/\/move\?asked=1$/);
    await expect(cancelMine("ru", "rempire", mine, true)).rejects.toThrow(/^REDIRECT \/ru\/me$/);
    expect(await status(mine)).toBe("cancelled");
  });
});

describe("this phone's notifications", () => {
  let told: { to: string; msg: PushText }[] = [];
  const senders = (): Partial<Senders> => ({
    pushClient: async (q, id, msg) => {
      const rows = await q<{ endpoint: string }>("select distinct endpoint from client_visit_phones where appointment_id = $1 and visits_on", [id]);
      told.push(...rows.map((r) => ({ to: r.endpoint, msg })));
      return { devices: rows.length, sent: rows.length, failed: 0, gone: 0 };
    },
  });
  beforeEach(() => void (told = []));
  const put = (n: number) => phoneOn(post(`${ME}/phone`, { subscription: phone(n), label: "Android" }, {}, "PUT"));

  it("only a phone signed in is put on for the number; then a visit the salon writes in and its cancel reach it", async () => {
    expect((await put(1)).status).toBe(401);
    await enter();
    expect(await (await put(1)).json()).toEqual({ on: true, switches: { visits: true, greetings: true, news: false } });
    const mine = await bySalon(HIS, "12:00");
    await bySalon(OTHER, "14:00", "Somebody Else");
    await runOutbox(query, Date.now() + 60_000, ENV, senders() as Senders);
    expect(told.map((t) => t.msg.body)).toEqual([expect.stringMatching(/^Вы записаны: .+, 12:00, Slava Krasytel\. Записал барбер\.$/)]);
    expect(told[0].msg.url).toMatch(/^\/v\/[\w-]+$/);

    told = [];
    expect(await adminCancelVisit(demo.business, mine, "test")).toBe("cancelled");
    await runOutbox(query, Date.now() + 120_000, ENV, senders() as Senders);
    expect(told.map((t) => t.msg.body)).toEqual([expect.stringMatching(/^Запись отменена: .+, 12:00, Slava Krasytel\. Нажмите, чтобы выбрать другое время\.$/)]);
    expect(told[0].msg.url).toBe(`/ru?b=slava&s=${demo.services.clip}`);
  });

  it("the switches are the phone's own, asked by its address in the body", async () => {
    await enter();
    await put(1);
    const flip = (body: unknown) => phonePatch(post(`${ME}/phone`, body, {}, "PATCH"));
    expect(await (await flip({ endpoint: phone(1).endpoint, group: "visits", on: false })).json()).toEqual({ on: true, switches: { visits: false, greetings: true, news: false } });
    expect((await flip({ endpoint: phone(2).endpoint, group: "visits", on: false })).status).toBe(404);
    expect((await flip({ endpoint: phone(1).endpoint, group: "everything", on: false })).status).toBe(422);
    expect(await (await phoneState(post(`${ME}/phone`, { endpoint: phone(2).endpoint }))).json()).toEqual({ on: false });
    await bySalon(HIS, "12:00");
    await runOutbox(query, Date.now() + 60_000, ENV, senders() as Senders);
    expect(told).toEqual([]);
  });

  it("«Выйти»: the session, the cookies and the notifications about his visits are gone", async () => {
    const mine = await bySalon(HIS, "12:00");
    await enter();
    await put(1);
    expect(await query("select 1 from client_visit_phones where appointment_id = $1", [mine])).toHaveLength(1);
    expect((await signOut(post(`${ME}/signout`, {}, { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect((await signOut(post(`${ME}/signout`, {}))).status).toBe(200);
    expect(jar.cookies).toEqual({});
    expect(await query("select 1 from client_sessions")).toHaveLength(0);
    expect(await query("select 1 from client_visit_phones where appointment_id = $1", [mine])).toHaveLength(0);
    // the phone is off, and its page says so
    expect(await (await phoneState(post(`${ME}/phone`, { endpoint: phone(1).endpoint }))).json()).toEqual({ on: false });
    expect((await signOut(post(`${ME}/signout`, {}))).status).toBe(200);
  });

  it("a visit's link puts a phone on for that visit alone, also when somebody else is signed in there", async () => {
    const other = await bySalon(OTHER, "14:00", "Somebody Else");
    const mine = await bySalon(HIS, "12:00");
    await enter();
    const { mintVisitLink } = await import("@/lib/visits");
    const token = await mintVisitLink(query, other, "test");
    const ask = (headers: Record<string, string> = {}) => visitPush(post(`http://x/api/visit/${token}/push`, { subscription: phone(3), label: "Android" }, headers), { params: Promise.resolve({ token }) } as never);
    expect((await ask({ "sec-fetch-site": "same-site" })).status).toBe(403);
    const res = await ask({ "sec-fetch-site": "same-origin" });
    expect(res.status).toBe(200);
    expect(await query("select 1 from client_visit_phones where appointment_id = $1", [other])).toHaveLength(1);
    expect(await query("select 1 from client_visit_phones where appointment_id = $1", [mine])).toHaveLength(0);
  });
});

describe("what a booking leaves in the browser", () => {
  const body = (to: string, code?: string) => ({
    serviceIds: [demo.services.clip],
    staffId: demo.staff.slava,
    startsAt: new Date(at("16:00")).toISOString(),
    name: "Test Client",
    phone: to,
    email: "",
    comment: "",
    locale: "ru",
    ...(code ? { code } : {}),
  });
  const bookIt = (to: string, key: string, code?: string) => bookRoute(post("http://x/api/bookings", body(to, code), { "Idempotency-Key": key }));

  it("its link; and the sign-in only when a code proved the number", async () => {
    // a number the salon knows books without a code: that proves nothing
    await bySalon(HIS, "12:00");
    expect((await bookIt(HIS, "booking-key-known-0001")).status).toBe(201);
    expect(Object.keys(jar.cookies)).toEqual([visitCookie("rempire")]);
    const kept = await keptVisit(query, demo.business, "ru");
    expect(kept).toMatchObject({ start: at("16:00"), staffId: demo.staff.slava, services: [demo.services.clip] });
    expect(kept?.url).toBe(`/ru/visit/${jar.cookies[visitCookie("rempire")]}`);
  });

  it("a new number's code signs him in, and never over somebody signed in there already", async () => {
    expect((await bookIt(HIS, "booking-key-new-000001")).status).toBe(202);
    const code = /booking code is (\d{4})/.exec(sentSms.at(-1)!.text)![1];
    expect((await bookIt(HIS, "booking-key-new-000001", code)).status).toBe(201);
    const token = jar.cookies[sessionCookie("rempire")];
    expect(await clientSession(query, demo.business.id, token)).toMatchObject({ phone: HIS });
    // the visit's cookie gone: the nearest visit of the number, its card opens that visit
    delete jar.cookies[visitCookie("rempire")];
    expect(await keptVisit(query, demo.business, "et")).toMatchObject({ url: expect.stringMatching(/^\/et\/me\/visit\/[0-9a-f-]{36}$/), start: at("16:00") });
  });

  it("a booking's code guessed past the sign-in's three tries books, and signs nobody in", async () => {
    expect((await bookIt(HIS, "booking-key-new-000002")).status).toBe(202);
    const code = /booking code is (\d{4})/.exec(sentSms.at(-1)!.text)![1];
    for (let i = 0; i < BOOKING_CODE.signinTries; i++) expect((await bookIt(HIS, "booking-key-new-000002", wrongOf(code))).status).toBe(422);
    expect((await bookIt(HIS, "booking-key-new-000002", code)).status).toBe(201);
    expect(Object.keys(jar.cookies)).toEqual([visitCookie("rempire")]);
    expect(await query("select 1 from client_sessions")).toHaveLength(0);
  });

  it("the visit page keeps its link until the visit is over", async () => {
    const mine = await bySalon(HIS, "12:00");
    const { mintVisitLink } = await import("@/lib/visits");
    const token = await mintVisitLink(query, mine, "test");
    const ask = (t: string) => keep(post(`http://x/api/visit/${t}/keep`, {}), { params: Promise.resolve({ token: t }) } as never);
    expect((await ask(token)).status).toBe(200);
    expect(jar.cookies[visitCookie("rempire")]).toBe(token);
    expect((await ask("no-such-link-anywhere")).status).toBe(404);
    await query("update appointments set status = 'cancelled' where id = $1", [mine]);
    expect((await ask(token)).status).toBe(409);
    expect(await keptVisit(query, demo.business, "ru")).toBeNull();
  });
});
