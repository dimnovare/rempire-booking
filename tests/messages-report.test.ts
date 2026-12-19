/**
 * «Сообщения» (decision 29; src/lib/admin/message-log.ts): the outbox as a
 * log. Its rights (reports.messages, reports.messages.phones), the masked
 * contacts, the barber scope, the filters, the pages, «Содержание» from the
 * pure builders, and a login code that never shows its code. Fake people only.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { cleanMessages, defaultMessages, messageQuestion, MESSAGE_Q_MAX } from "@/lib/admin/message-filter";
import { listMessageLog, messageContent, messagesMay, type ContentInput } from "@/lib/admin/message-log";
import { maskEmail, maskPhone, type Holder } from "@/lib/auth/rights";
import { legacyHolder } from "@/lib/auth/rights-store";
import { closeDb, query } from "@/lib/db";
import { freshDemo, type Demo } from "./helpers";

afterAll(closeDb);

const PHONE = "+37255500123";
const EMAIL = "anna@example.test";
const CODE = "482915";
let demo: Demo;
let anna: string;
let login: string;
/** one demo visit of each barber */
let valVisit: string;
let jevVisit: string;

beforeEach(async () => {
  demo = await freshDemo();
  await query("delete from notifications where business_id = $1", [demo.business.id]);
  [{ id: anna }] = await query<{ id: string }>("insert into clients (business_id, name, phone_e164, email) values ($1, 'Анна Тест', $2, $3) returning id", [
    demo.business.id,
    PHONE,
    EMAIL,
  ]);
  [{ id: login }] = await query<{ id: string }>("insert into users (business_id, email, name, role, staff_id) values ($1, 'desk-msg@example.test', 'Логин Тест', 'admin', null) returning id", [demo.business.id]);
  valVisit = await visitOf(demo.staff.valentin, "2026-11-11T08:00:00Z");
  jevVisit = await visitOf(demo.staff.jevgeni, "2026-11-11T09:00:00Z");
});

/** A visit of Anna's with this barber, straight into the table. */
async function visitOf(staff: string, startsAt: string): Promise<string> {
  const [row] = await query<{ id: string }>(
    `insert into appointments (business_id, location_id, staff_id, client_id, starts_at, ends_at, blocked_until, source)
     select $1, s.location_id, s.id, $2, $3::timestamptz, $3::timestamptz + interval '30 minutes', $3::timestamptz + interval '30 minutes', 'admin'
       from staff s where s.id = $4 returning id`,
    [demo.business.id, anna, startsAt, staff],
  );
  return row.id;
}

type Add = {
  kind: string;
  channel?: "sms" | "email" | "push";
  to?: string;
  visit?: string | null;
  client?: string | null;
  user?: string | null;
  payload?: Record<string, unknown>;
  status?: string;
  at?: string;
  sendAt?: string;
  sentAt?: string | null;
  openedAt?: string | null;
  locale?: string;
  provider?: string | null;
  segments?: number | null;
};

/** One outbox row straight into the table, as the outbox would have it. */
async function add(o: Add): Promise<string> {
  const at = o.at ?? "2026-11-10T10:00:00Z";
  const [row] = await query<{ id: string }>(
    `insert into notifications (business_id, appointment_id, client_id, user_id, channel, kind, recipient, locale, payload, status,
                                send_at, sent_at, opened_at, created_at, provider, segments)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11::timestamptz, $12::timestamptz, $13::timestamptz, $14::timestamptz, $15, $16) returning id`,
    [
      demo.business.id,
      o.visit ?? null,
      o.client === undefined ? (o.user ? null : anna) : o.client,
      o.user ?? null,
      o.channel ?? "sms",
      o.kind,
      o.to ?? (o.channel === "email" ? EMAIL : o.channel === "push" ? "push" : PHONE),
      o.locale ?? "ru",
      JSON.stringify(o.payload ?? {}),
      o.status ?? "sent",
      o.sendAt ?? at,
      o.sentAt === undefined ? ((o.status ?? "sent") === "sent" ? at : null) : o.sentAt,
      o.openedAt ?? null,
      at,
      o.provider ?? null,
      o.segments ?? null,
    ],
  );
  return row.id;
}

const all = (over: Record<string, unknown> = {}) => cleanMessages({ ...defaultMessages("2026-11-20"), from: "2025-01-01", to: "2026-12-31", ...over });
const list = (over: Record<string, unknown> = {}, who: Holder | null = owner()) => listMessageLog(query, demo.business, all(over), who);

const owner = (): Holder & { id: string } => legacyHolder("owner", "owner-login");
const desk = (): Holder & { id: string } => legacyHolder("admin", "desk-login");
const barber = (): Holder & { id: string } => legacyHolder("staff", "barber-login", demo.staff.valentin);
function without(h: Holder & { id: string }, off: string[]): Holder & { id: string } {
  return { ...h, rights: { ...h.rights, on: new Set([...h.rights.on].filter((k) => !off.includes(k))) } };
}
/** the front desk limited to some barbers' columns */
function deskOf(staff: string[]): Holder & { id: string } {
  const d = desk();
  return { ...d, rights: { ...d.rights, values: { ...d.rights.values, "journal.staff": staff } } };
}

describe("the question", () => {
  it("is copied by name and checked: unknown kinds, statuses and channels are dropped", () => {
    const f = cleanMessages({ from: "2026-11-20", to: "2026-11-01", kinds: ["nope"], statuses: ["lost"], channels: ["fax"], q: "  Анна   Тест ", page: -3, size: 7, extra: 1 });
    expect(f).toEqual({ from: "2026-11-01", to: "2026-11-20", kinds: [], statuses: [], channels: [], q: "Анна Тест", page: 1, size: 25 });
    expect(cleanMessages({ kinds: ["reminder"], statuses: ["opened"], channels: ["email"], size: 100, page: 3 })).toMatchObject({
      kinds: ["reminder"],
      statuses: ["opened"],
      channels: ["email"],
      size: 100,
      page: 3,
    });
    expect(cleanMessages({ q: "x".repeat(200) }).q).toHaveLength(MESSAGE_Q_MAX);
    expect(cleanMessages(null)).toMatchObject({ from: null, to: null, kinds: [], statuses: [], channels: [], page: 1, size: 25 });
  });

  it("takes any number of values a list, each once; the unknown ones and what is not text are dropped", () => {
    const f = cleanMessages({
      kinds: ["reminder", "nope", "reminder", "birthday", 7, null, { kind: "manual" }],
      statuses: ["opened", "failed", "lost"],
      channels: ["whatsapp", "email", "fax", "whatsapp"],
    });
    expect(f).toMatchObject({ kinds: ["reminder", "birthday"], statuses: ["opened", "failed"], channels: ["whatsapp", "email"] });
    // nothing picked is everything: no list at all, an empty one, or one of unknowns only
    expect(cleanMessages({ kinds: [], statuses: "", channels: ["fax"] })).toMatchObject({ kinds: [], statuses: [], channels: [] });
    // no more than the cap is even looked at
    expect(cleanMessages({ kinds: [...Array.from({ length: 60 }, (_, i) => `x${i}`), "reminder"] }).kinds).toEqual([]);
  });

  it("an older caller's one value alone is a list of one", () => {
    expect(cleanMessages({ kinds: "reminder", statuses: "opened", channels: "whatsapp" })).toMatchObject({ kinds: ["reminder"], statuses: ["opened"], channels: ["whatsapp"] });
    expect(messageQuestion({ kinds: "reminder" as unknown as string[] }).kinds).toEqual(["reminder"]);
  });

  it("opens on the last month; the action hands on its known parts only", () => {
    expect(defaultMessages("2026-11-20")).toMatchObject({ from: "2026-10-20", to: "2026-11-20", kinds: [], statuses: [], channels: [], page: 1, size: 25 });
    expect(Object.keys(messageQuestion({ from: "2026-11-01", q: "a", ...({ payload: "x" } as object) })).sort()).toEqual(["channels", "from", "kinds", "page", "q", "size", "statuses", "to"]);
    // the lists as lists of text, whatever came
    expect(messageQuestion({ kinds: ["reminder", 5 as unknown as string], statuses: undefined, channels: null as unknown as string[] })).toMatchObject({ kinds: ["reminder"], statuses: [], channels: [] });
  });
});

describe("«Содержание»", () => {
  const base = (o: Partial<ContentInput>): ContentInput => ({ kind: "reminder", channel: "sms", locale: "ru", payload: {}, visit: null, business: { name: "REMPIRE", timezone: "Europe/Tallinn" }, ...o });
  const visit = { startsAt: "2026-11-21T08:00:00.000Z", staff: "Валентин" };

  it("an SMS: its own text, without the change link", () => {
    const sms = messageContent(base({ payload: { startsAt: "2026-11-21T08:00:00.000Z", staff: "Valentin", business: "REMPIRE" } }));
    expect(sms).toBe("REMPIRE: reminder of your visit on 21.11 at 10:00 with Valentin.");
    // the visit fills what the payload leaves out
    expect(messageContent(base({ visit }))).toContain("21.11 at 10:00");
    expect(messageContent(base({ kind: "birthday" }))).toMatch(/^Happy birthday from REMPIRE!/);
  });

  it("a letter: its subject, in its own language", () => {
    expect(messageContent(base({ kind: "confirmation", channel: "email", visit }))).toBe("Вы записаны в REMPIRE: 21.11, 10:00");
    expect(messageContent(base({ kind: "moved", channel: "email", locale: "en", visit }))).toBe("Your REMPIRE booking has moved: 21.11, 10:00");
    expect(messageContent(base({ kind: "invoice", channel: "email", locale: "et", invoice: { number: "R-2026-0007", credit: false } }))).toBe("Arve R-2026-0007 · REMPIRE");
    expect(messageContent(base({ kind: "invoice", channel: "email", locale: "et", invoice: { number: null, credit: false } }))).toBeNull();
    // a letter about a visit that is gone, with no time kept: its kind alone
    expect(messageContent(base({ kind: "cancelled", channel: "email" }))).toBeNull();
  });

  it("words written by hand, cut short", () => {
    expect(messageContent(base({ kind: "manual", payload: { text: "  Ждём   вас  " } }))).toBe("Ждём вас");
    const long = messageContent(base({ kind: "mass", channel: "email", payload: { text: "а".repeat(500) } }))!;
    expect(long).toHaveLength(200);
    expect(long.endsWith("…")).toBe(true);
  });

  it("a notification: its title and words; the plan its title and day", () => {
    const pushed = messageContent(
      base({ kind: "visit_new", channel: "push", payload: { startsAt: visit.startsAt, visitId: "v1", client: "Анна Тест", services: [{ ru: "Стрижка", et: "Lõikus", en: "Haircut" }] } }),
    );
    expect(pushed).toContain("Анна Тест");
    expect(pushed).toContain("Стрижка");
    expect(messageContent(base({ kind: "day_plan", channel: "push", payload: { date: "2026-11-21", count: 4 } }))).toMatch(/: 21\.11$/);
    expect(messageContent(base({ kind: "day_plan", channel: "push", payload: {} }))).toBeNull();
  });

  it("a login code: nothing but its kind, whatever its payload holds", () => {
    for (const channel of ["sms", "email", "push"] as const) {
      expect(messageContent(base({ kind: "login_code", channel, payload: { code: CODE, text: `${CODE} — код для входа` } }))).toBeNull();
    }
  });
});

describe("the log", () => {
  it("newest first, each status with its own time, its carrier and parts", async () => {
    const sent = await add({ kind: "reminder", visit: valVisit, at: "2026-11-10T10:00:00Z", provider: "messaggio", segments: 2, payload: { startsAt: "2026-11-11T08:00:00Z" } });
    const opened = await add({ kind: "confirmation", channel: "email", visit: valVisit, at: "2026-11-11T10:00:00Z", openedAt: "2026-11-11T12:00:00Z", provider: "resend" });
    const queued = await add({ kind: "reminder", visit: valVisit, status: "queued", at: "2026-11-12T10:00:00Z", sendAt: "2026-11-12T16:00:00Z" });
    const failed = await add({ kind: "birthday", status: "failed", at: "2026-11-13T10:00:00Z", payload: { date: "2026-11-13" } });
    const r = await list();
    expect(r.total).toBe(4);
    expect(r.rows.map((m) => m.id)).toEqual([failed, queued, opened, sent]);
    const by = new Map(r.rows.map((m) => [m.id, m]));
    expect(by.get(sent)).toMatchObject({ status: "sent", statusAt: Date.parse("2026-11-10T10:00:00Z"), provider: "messaggio", segments: 2, contact: PHONE, name: "Анна Тест", clientId: anna, toStaff: false });
    expect(by.get(sent)!.content).toMatch(/^REMPIRE: reminder of your visit on 11.11 at 10:00/);
    expect(by.get(opened)).toMatchObject({ status: "opened", statusAt: Date.parse("2026-11-11T12:00:00Z"), contact: EMAIL, staffName: expect.any(String) });
    expect(by.get(queued)).toMatchObject({ status: "queued", statusAt: Date.parse("2026-11-12T16:00:00Z"), provider: null });
    expect(by.get(failed)).toMatchObject({ status: "failed", statusAt: null, visitAt: null });
    // the payload never leaves the server
    for (const m of r.rows) expect(m).not.toHaveProperty("payload");
  });

  it("a notification to a login's phone: that login's name, no contact", async () => {
    const id = await add({ kind: "visit_new", channel: "push", user: login, visit: valVisit, provider: "webpush", payload: { startsAt: "2026-11-11T08:00:00Z", visitId: valVisit, client: "Анна Тест" } });
    const [m] = (await list()).rows;
    expect(m).toMatchObject({ id, toStaff: true, name: "Логин Тест", contact: null, clientId: null, channel: "push" });
    expect(m.content).toContain("Анна Тест");
  });
});

describe("the rights", () => {
  it("«Просматривать детализацию сообщений» opens it; a barber's login has none", async () => {
    await add({ kind: "reminder", visit: valVisit });
    expect((await list({}, owner())).total).toBe(1);
    expect((await list({}, desk())).total).toBe(1);
    expect(await list({}, barber())).toMatchObject({ total: 0, rows: [] });
    expect(await list({}, without(owner(), ["reports.messages"]))).toMatchObject({ total: 0, rows: [] });
    expect(messagesMay(barber())).toEqual({ open: false, phones: false });
    expect(messagesMay(desk())).toEqual({ open: true, phones: true });
    // the phones' right means nothing without the log's
    expect(messagesMay(without(owner(), ["reports.messages"])).phones).toBe(false);
  });

  it("phones and e-mails whole only with «Показывать номера телефонов в сообщениях»", async () => {
    await add({ kind: "reminder", visit: valVisit, at: "2026-11-10T10:00:00Z" });
    await add({ kind: "confirmation", channel: "email", visit: valVisit, at: "2026-11-10T09:00:00Z" });
    const whole = await list({}, desk());
    expect(whole.rows.map((m) => m.contact)).toEqual([PHONE, EMAIL]);
    const masked = await list({}, without(desk(), ["reports.messages.phones"]));
    expect(masked.rows.map((m) => m.contact)).toEqual([maskPhone(PHONE), maskEmail(EMAIL)]);
    const json = JSON.stringify(masked);
    expect(json).not.toContain(PHONE);
    expect(json).not.toContain(EMAIL);
    // the name stays: it is not a contact
    expect(masked.rows[0].name).toBe("Анна Тест");
  });

  it("a search by phone or e-mail finds only with the phones' right; by name always", async () => {
    await add({ kind: "reminder", visit: valVisit });
    await add({ kind: "confirmation", channel: "email", visit: valVisit });
    expect((await list({ q: "55500123" }, desk())).total).toBe(2);
    expect((await list({ q: "+372 5550 0123" }, desk())).total).toBe(2);
    expect((await list({ q: "anna@example" }, desk())).total).toBe(1);
    const blind = without(desk(), ["reports.messages.phones"]);
    expect((await list({ q: "55500123" }, blind)).total).toBe(0);
    expect((await list({ q: "anna@example" }, blind)).total).toBe(0);
    expect((await list({ q: "Анна" }, blind)).total).toBe(2);
    // a like pattern is text, not a wildcard
    expect((await list({ q: "%" }, desk())).total).toBe(0);
  });

  it("a login limited to some barbers gets their visits' messages only, none about no visit", async () => {
    const val = await add({ kind: "reminder", visit: valVisit, at: "2026-11-10T10:00:00Z" });
    await add({ kind: "reminder", visit: jevVisit, at: "2026-11-10T11:00:00Z" });
    await add({ kind: "birthday", at: "2026-11-10T12:00:00Z", payload: { date: "2026-11-10" } });
    await add({ kind: "login_code", channel: "email", client: null, to: "desk@example.test", at: "2026-11-10T13:00:00Z", payload: { code: CODE } });
    expect((await list({}, desk())).total).toBe(4);
    expect((await list({}, deskOf([demo.staff.valentin]))).rows.map((m) => m.id)).toEqual([val]);
    expect((await list({}, deskOf([demo.staff.valentin, demo.staff.jevgeni]))).total).toBe(2);
    expect((await list({}, deskOf([]))).total).toBe(0);
  });

  it("a client the login may not see: no card link", async () => {
    await add({ kind: "reminder", visit: valVisit });
    const d = desk();
    const noClients = { ...d, rights: { ...d.rights, values: { ...d.rights.values, "clients.show": [demo.staff.milena] } } };
    expect((await list({}, d)).rows[0].clientId).toBe(anna);
    expect((await list({}, noClients)).rows[0].clientId).toBeNull();
  });
});

describe("the filters and the pages", () => {
  it("by type, channel and status; «sent» takes the opened ones too", async () => {
    await add({ kind: "reminder", visit: valVisit, at: "2026-11-10T10:00:00Z" });
    await add({ kind: "confirmation", channel: "email", visit: valVisit, at: "2026-11-10T11:00:00Z", openedAt: "2026-11-10T12:00:00Z" });
    await add({ kind: "confirmation", channel: "email", visit: jevVisit, at: "2026-11-10T12:00:00Z" });
    await add({ kind: "manual", status: "failed", at: "2026-11-10T13:00:00Z", payload: { text: "Ждём вас" } });
    await add({ kind: "visit_new", channel: "push", user: login, status: "skipped", at: "2026-11-10T14:00:00Z" });
    expect((await list({ kinds: ["confirmation"] })).total).toBe(2);
    expect((await list({ channels: ["sms"] })).total).toBe(2);
    expect((await list({ channels: ["push"] })).total).toBe(1);
    expect((await list({ statuses: ["opened"] })).rows.map((m) => m.status)).toEqual(["opened"]);
    expect((await list({ statuses: ["sent"] })).total).toBe(3);
    expect((await list({ statuses: ["failed"] })).rows.map((m) => m.content)).toEqual(["Ждём вас"]);
    expect((await list({ statuses: ["skipped"], channels: ["push"] })).total).toBe(1);
    expect((await list({ kinds: ["reminder"], channels: ["email"] })).total).toBe(0);
  });

  it("several values of one filter: a message that is any of them; two filters: both (Dim 19.12.2026)", async () => {
    const reminder = await add({ kind: "reminder", visit: valVisit, at: "2026-11-10T10:00:00Z" });
    const opened = await add({ kind: "confirmation", channel: "email", visit: valVisit, at: "2026-11-10T11:00:00Z", openedAt: "2026-11-10T12:00:00Z" });
    const letter = await add({ kind: "confirmation", channel: "email", visit: jevVisit, at: "2026-11-10T12:00:00Z" });
    const manual = await add({ kind: "manual", status: "failed", at: "2026-11-10T13:00:00Z", payload: { text: "Ждём вас" } });
    const push = await add({ kind: "visit_new", channel: "push", user: login, status: "skipped", at: "2026-11-10T14:00:00Z" });
    const ids = async (over: Record<string, unknown>) => (await list(over)).rows.map((m) => m.id);
    // nothing picked: everything
    expect((await list({ kinds: [], statuses: [], channels: [] })).total).toBe(5);
    // two types: either one
    expect(await ids({ kinds: ["reminder", "manual"] })).toEqual([manual, reminder]);
    // a whole group («Вручную и рассылки»: manual, mass) is its types, one of them never sent here
    expect(await ids({ kinds: ["manual", "mass"] })).toEqual([manual]);
    // two statuses; «opened» with another is either: a letter opened, or a message of that status
    expect(await ids({ statuses: ["failed", "skipped"] })).toEqual([push, manual]);
    expect(await ids({ statuses: ["opened", "failed"] })).toEqual([manual, opened]);
    // «sent» takes the opened ones anyway; with «opened» nothing is counted twice
    expect((await list({ statuses: ["sent", "opened"] })).total).toBe(3);
    // two channels: either
    expect(await ids({ channels: ["sms", "push"] })).toEqual([push, manual, reminder]);
    // two filters still both: a confirmation that was opened, never the one that was not
    expect(await ids({ kinds: ["confirmation", "reminder"], statuses: ["opened"] })).toEqual([opened]);
    expect(await ids({ kinds: ["confirmation"], channels: ["email", "push"] })).toEqual([letter, opened]);
    // an unknown value is no value: the others alone; only unknowns, everything
    expect(await ids({ kinds: ["manual", "nope"] })).toEqual([manual]);
    expect((await list({ kinds: ["nope"], statuses: ["lost"], channels: ["fax"] })).total).toBe(5);
    // an older caller's one value alone
    expect(await ids({ kinds: "manual" })).toEqual([manual]);
  });

  it("WhatsApp first (round 21, through Meta): the row's real channel and status, its SMS and why, a chip of its own, every chip counted", async () => {
    const wa = await add({ kind: "reminder", visit: valVisit, at: "2026-11-10T10:00:00Z", provider: "meta" });
    await query(`update notifications set via = 'whatsapp', wa_id = 'wamid.test-1', wa_status = 'read', wa_status_at = '2026-11-10T10:01:00Z' where id = $1`, [wa]);
    const both = await add({ kind: "reminder", visit: jevVisit, at: "2026-11-10T10:30:00Z", provider: "messaggio" });
    await query(
      `update notifications set via = 'whatsapp', wa_id = 'wamid.test-2', wa_status = 'failed', wa_status_at = '2026-11-10T10:30:05Z',
              wa_error = '131026 Message undeliverable', sms_fallback = 'failed', sms_fallback_at = '2026-11-10T10:30:06Z' where id = $1`,
      [both],
    );
    const sms = await add({ kind: "reminder", visit: jevVisit, at: "2026-11-10T11:00:00Z", provider: "messaggio" });
    await add({ kind: "confirmation", channel: "email", visit: valVisit, at: "2026-11-10T12:00:00Z" });
    const r = await list();
    expect(r.rows.find((m) => m.id === wa)?.wa).toEqual({ status: "read", at: Date.parse("2026-11-10T10:01:00Z"), error: null, fallback: null, fallbackAt: null });
    expect(r.rows.find((m) => m.id === both)?.wa).toEqual({
      status: "failed",
      at: Date.parse("2026-11-10T10:30:05Z"),
      error: "131026 Message undeliverable",
      fallback: "failed",
      fallbackAt: Date.parse("2026-11-10T10:30:06Z"),
    });
    expect(r.rows.find((m) => m.id === sms)?.wa).toBeNull();
    // a WhatsApp-first message is an SMS row too: «SMS» counts it, «WhatsApp» counts it alone
    expect(r.counts).toEqual({ all: 4, sms: 3, whatsapp: 2, email: 1, push: 0 });
    const only = await list({ channels: ["whatsapp"] });
    expect(only.rows.map((m) => m.id).sort()).toEqual([wa, both].sort());
    expect(only.total).toBe(2);
    // the chips count the question as asked but its channel
    expect(only.counts).toEqual(r.counts);
    expect((await list({ kinds: ["confirmation"] })).counts).toEqual({ all: 1, sms: 0, whatsapp: 0, email: 1, push: 0 });
    expect((await list({ kinds: ["birthday"] })).counts).toEqual({ all: 0, sms: 0, whatsapp: 0, email: 0, push: 0 });
    expect(cleanMessages({ channels: ["whatsapp"] }).channels).toEqual(["whatsapp"]);
    // two chips overlap: «SMS» and «WhatsApp» are the SMS rows, each once, not 3 + 2
    const smsAndWa = await list({ channels: ["sms", "whatsapp"] });
    expect(smsAndWa.total).toBe(3);
    expect(smsAndWa.rows.map((m) => m.id).sort()).toEqual([wa, both, sms].sort());
    expect(smsAndWa.counts).toEqual(r.counts);
    // chips that do not overlap: either one, as many as both
    const waAndEmail = await list({ channels: ["whatsapp", "email"] });
    expect(waAndEmail.total).toBe(3);
    expect(waAndEmail.rows.map((m) => m.id)).not.toContain(sms);
    // every chip at once is every message
    expect((await list({ channels: ["sms", "whatsapp", "email", "push"] })).total).toBe(4);
    // the pages are counted from the list's own total
    expect(await list({ channels: ["sms", "whatsapp"], size: 25, page: 9 })).toMatchObject({ total: 3, page: 1, pages: 1 });
  });

  it("by the salon's days, not UTC's", async () => {
    // 00:30 on 10.11 in Tallinn is still 9.11 in UTC
    const late = await add({ kind: "reminder", visit: valVisit, at: "2026-11-09T22:30:00Z" });
    await add({ kind: "reminder", visit: valVisit, at: "2026-11-11T10:00:00Z" });
    expect((await list({ from: "2026-11-10", to: "2026-11-10" })).rows.map((m) => m.id)).toEqual([late]);
    expect((await list({ from: "2026-11-01", to: "2026-11-09" })).total).toBe(0);
    expect((await list({ from: "2026-11-10", to: "2026-11-11" })).total).toBe(2);
  });

  it("pages of the size asked; a page past the end is the last one", async () => {
    for (let i = 0; i < 30; i++) await add({ kind: "manual", at: new Date(Date.parse("2026-11-10T08:00:00Z") + i * 60_000).toISOString(), payload: { text: `№${i}` } });
    const one = await list({ size: 25 });
    expect(one).toMatchObject({ total: 30, page: 1, pages: 2 });
    expect(one.rows).toHaveLength(25);
    expect(one.rows[0].content).toBe("№29");
    const two = await list({ size: 25, page: 2 });
    expect(two.rows.map((m) => m.content)).toEqual(["№4", "№3", "№2", "№1", "№0"]);
    expect(await list({ size: 25, page: 99 })).toMatchObject({ page: 2, pages: 2 });
    expect((await list({ size: 50 })).rows).toHaveLength(30);
    expect(await list({ kinds: ["birthday"] })).toMatchObject({ total: 0, pages: 0, rows: [] });
  });
});

describe("a login code", () => {
  it("never shows its code: not in the content, not anywhere in the answer", async () => {
    await add({ kind: "login_code", channel: "email", client: null, to: "desk@example.test", payload: { code: CODE, text: `${CODE} — код для входа`, subject: `${CODE} — код` } });
    await add({ kind: "login_code", channel: "sms", client: null, to: PHONE, payload: { code: CODE, text: `Code ${CODE}` } });
    for (const who of [owner(), desk(), without(desk(), ["reports.messages.phones"])]) {
      const r = await list({}, who);
      expect(r.total).toBe(2);
      expect(r.rows.every((m) => m.kind === "login_code" && m.content === null)).toBe(true);
      expect(JSON.stringify(r)).not.toContain(CODE);
    }
    // nor found by it
    expect((await list({ q: CODE })).total).toBe(0);
  });
});
