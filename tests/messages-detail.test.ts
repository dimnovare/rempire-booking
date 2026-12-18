/**
 * «Сообщения», one message opened from the log (round 23, board 2;
 * src/lib/admin/message-detail.ts): its text built again from the payload
 * by the outbox's own builders (an SMS with the link it had, a letter's
 * subject and visit, a notification's banner), a login code's never; the
 * provider, its number, the parts and tries; the provider's error word for
 * word; the phone masked without the phones' right, in the error too; and
 * the log's own cut: another barber's message or an unknown id is none.
 * Fake people only.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { messageBody, messageDetail, type BodyInput, type MessageDetail } from "@/lib/admin/message-detail";
import { maskPhone, type Holder } from "@/lib/auth/rights";
import { legacyHolder } from "@/lib/auth/rights-store";
import { closeDb, query } from "@/lib/db";
import { freshDemo, type Demo } from "./helpers";

afterAll(closeDb);

const ORIGIN = "https://book.test";
const PHONE = "+37255500123";
const EMAIL = "anna@example.test";
const CODE = "482915";
const STARS = "*".repeat(16);
let demo: Demo;
let anna: string;
let login: string;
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
  [{ id: login }] = await query<{ id: string }>("insert into users (business_id, email, name, role, staff_id) values ($1, 'desk-detail@example.test', 'Логин Тест', 'admin', null) returning id", [
    demo.business.id,
  ]);
  valVisit = await visitOf(demo.staff.valentin, "2026-11-11T08:00:00Z");
  jevVisit = await visitOf(demo.staff.jevgeni, "2026-11-11T09:00:00Z");
});

/** A visit of Anna's with this barber and one 35 € service, straight into the tables. */
async function visitOf(staff: string, startsAt: string): Promise<string> {
  const [row] = await query<{ id: string }>(
    `insert into appointments (business_id, location_id, staff_id, client_id, starts_at, ends_at, blocked_until, source, total_cents)
     select $1, s.location_id, s.id, $2, $3::timestamptz, $3::timestamptz + interval '30 minutes', $3::timestamptz + interval '30 minutes', 'admin', 3500
       from staff s where s.id = $4 returning id`,
    [demo.business.id, anna, startsAt, staff],
  );
  await query(
    `insert into appointment_services (appointment_id, position, service_id, name, duration_min, price_cents)
     values ($1, 0, $2, '{"ru": "Мужская стрижка", "et": "Meeste lõikus", "en": "Men''s haircut"}'::jsonb, 30, 3500)`,
    [row.id, Object.values(demo.services)[0]],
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
  sentAt?: string | null;
  openedAt?: string | null;
  locale?: string;
  provider?: string | null;
  ref?: string | null;
  segments?: number | null;
  attempts?: number;
  error?: string | null;
};

/** One outbox row straight into the table, as the outbox would have left it. */
async function add(o: Add): Promise<string> {
  const at = o.at ?? "2026-11-10T10:00:00Z";
  const status = o.status ?? "sent";
  const [row] = await query<{ id: string }>(
    `insert into notifications (business_id, appointment_id, client_id, user_id, channel, kind, recipient, locale, payload, status,
                                send_at, sent_at, opened_at, created_at, provider, provider_ref, segments, attempts, last_error)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11::timestamptz, $12::timestamptz, $13::timestamptz, $11::timestamptz, $14, $15, $16, $17, $18)
     returning id`,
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
      status,
      at,
      o.sentAt === undefined ? (status === "sent" ? new Date(Date.parse(at) + 4000).toISOString() : null) : o.sentAt,
      o.openedAt ?? null,
      o.provider ?? null,
      o.ref ?? null,
      o.segments ?? null,
      o.attempts ?? (status === "queued" ? 0 : 1),
      o.error ?? null,
    ],
  );
  return row.id;
}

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
const open = (id: string, who: Holder | null = owner()) => messageDetail(query, demo.business, id, who, ORIGIN);
const reminder = (over: Record<string, unknown> = {}) => ({
  startsAt: "2026-11-11T08:00:00.000Z",
  dueAt: "2026-11-11T06:00:00.000Z",
  staff: "Valentin",
  business: "REMPIRE",
  address: "Mardi 1, Tallinn",
  tz: "Europe/Tallinn",
  ...over,
});

describe("an SMS", () => {
  it("its words built again from the payload, with a link as long as the one it had, and who carried it", async () => {
    const id = await add({ kind: "reminder", visit: valVisit, payload: reminder(), provider: "messaggio", ref: "msg-48213907", segments: 1 });
    const d = (await open(id))!;
    expect(d).toMatchObject({
      id,
      kind: "reminder",
      channel: "sms",
      status: "sent",
      provider: "messaggio",
      providerRef: "msg-48213907",
      segments: 1,
      attempts: 1,
      error: null,
      contact: PHONE,
      name: "Анна Тест",
      clientId: anna,
      toStaff: false,
      createdAt: Date.parse("2026-11-10T10:00:00Z"),
      sentAt: Date.parse("2026-11-10T10:00:04Z"),
      openedAt: null,
      from: demo.business.name,
    });
    expect(d.body).toEqual({
      form: "sms",
      text: `REMPIRE: reminder of your visit on 11.11 at 10:00 with Valentin. Mardi 1, Tallinn. Change or cancel: ${ORIGIN}/v/${STARS}`,
      linkHidden: true,
    });
    // the visit and its day on the salon's clock, for «Визит» and the journal's address
    expect(d.visit).toMatchObject({ at: Date.parse("2026-11-11T08:00:00Z"), date: "2026-11-11", staffId: demo.staff.valentin });
    // the payload never leaves the server
    expect(JSON.stringify(d)).not.toContain("dueAt");
  });

  it("in the salon's own words when it went with them; the birthday's and the review's links whole", async () => {
    const own = await add({ kind: "reminder", visit: valVisit, payload: reminder({ template: "{salon}: see you {date} {time}. {link}" }) });
    expect((await open(own))!.body).toEqual({ form: "sms", text: `REMPIRE: see you 11.11 10:00. ${ORIGIN}/v/${STARS}`, linkHidden: true });
    const birthday = await add({ kind: "birthday", payload: { date: "2026-11-10", tz: "Europe/Tallinn", business: "REMPIRE" } });
    expect((await open(birthday))!.body).toEqual({
      form: "sms",
      text: `Happy birthday from REMPIRE! Wishing you a great year ahead. Book your next visit: ${ORIGIN}/ru`,
      linkHidden: false,
    });
    const review = await add({ kind: "review_request", visit: valVisit, payload: { business: "REMPIRE" } });
    expect((await open(review))!.body).toMatchObject({ form: "sms", text: `REMPIRE: thank you for your visit! How was it? Leave a review: ${ORIGIN}/en/about#ab-reviews` });
  });

  it("written by hand: its own words, whole", async () => {
    const id = await add({ kind: "manual", payload: { text: "Ждём вас в субботу.\nДо встречи!" } });
    expect((await open(id))!.body).toEqual({ form: "sms", text: "Ждём вас в субботу.\nДо встречи!", linkHidden: false });
  });
});

describe("a letter and a notification", () => {
  it("a letter: its subject, to whom, from whom, the visit in its language and its button; opened", async () => {
    const id = await add({ kind: "confirmation", channel: "email", visit: valVisit, provider: "resend", ref: "re_abc123", openedAt: "2026-11-10T10:12:00Z" });
    const d = (await open(id))!;
    expect(d).toMatchObject({ status: "opened", openedAt: Date.parse("2026-11-10T10:12:00Z"), contact: EMAIL, provider: "resend", providerRef: "re_abc123", segments: null });
    expect(d.body).toMatchObject({ form: "letter", subject: "Вы записаны в REMPIRE: 11.11, 10:00", words: null, button: "Перенести или отменить" });
    const lines = (d.body as Extract<MessageDetail["body"], { form: "letter" }>).lines;
    expect(lines[0]).toMatch(/11\.11.*10:00/);
    expect(lines[1]).toContain("Мужская стрижка");
    expect(lines[1]).toContain("35 €");
  });

  it("a letter written by hand: the sender's subject and his words", async () => {
    const id = await add({ kind: "manual", channel: "email", payload: { text: "Ждём вас", subject: "Новости салона" } });
    expect((await open(id))!.body).toEqual({ form: "letter", subject: "Новости салона", words: "Ждём вас", lines: [], button: null });
  });

  it("a notification to a login's phone: its banner, that login's name, how many phones took it", async () => {
    const id = await add({
      kind: "visit_new",
      channel: "push",
      user: login,
      visit: valVisit,
      provider: "webpush",
      ref: "2/2",
      payload: { startsAt: "2026-11-11T08:00:00Z", visitId: valVisit, client: "Анна Тест", services: [{ ru: "Стрижка", et: "Lõikus", en: "Haircut" }] },
    });
    const d = (await open(id))!;
    expect(d).toMatchObject({ toStaff: true, name: "Логин Тест", contact: null, clientId: null, providerRef: "2/2" });
    expect(d.body.form).toBe("push");
    const b = d.body as Extract<MessageDetail["body"], { form: "push" }>;
    expect(`${b.title} ${b.text}`).toContain("Анна Тест");
  });

  it("nothing to build it from: none, not words of our own", () => {
    const base: BodyInput = { kind: "cancelled", channel: "email", locale: "ru", payload: {}, visit: null, business: demo.business, origin: ORIGIN };
    expect(messageBody(base)).toEqual({ form: "none" });
    expect(messageBody({ ...base, kind: "reminder", channel: "sms" })).toEqual({ form: "none" });
  });
});

describe("what is never shown", () => {
  it("a login code: not its text, not its code, not in the provider's error", async () => {
    const id = await add({
      kind: "login_code",
      channel: "email",
      client: null,
      to: "desk@example.test",
      status: "failed",
      attempts: 5,
      payload: { code: CODE, text: `${CODE} — код для входа`, subject: `${CODE} — код` },
      error: `Rejected: body "${CODE} — код для входа"`,
    });
    const sms = await add({ kind: "login_code", client: null, payload: { code: CODE, text: `Code ${CODE}` } });
    for (const who of [owner(), desk(), without(desk(), ["reports.messages.phones"])]) {
      const a = (await open(id, who))!;
      expect(a.body).toEqual({ form: "secret" });
      expect(a.error).toContain("••••••");
      expect((await open(sms, who))!.body).toEqual({ form: "secret" });
      expect(JSON.stringify([a, await open(sms, who)])).not.toContain(CODE);
    }
    // any payload holding a code is a secret, whatever its kind
    expect(messageBody({ kind: "manual", channel: "sms", locale: "ru", payload: { text: `Код ${CODE}`, code: CODE }, visit: null, business: demo.business, origin: ORIGIN })).toEqual({ form: "secret" });
  });

  it("the phone masked without the phones' right, in the provider's error too", async () => {
    const id = await add({ kind: "reminder", visit: valVisit, payload: reminder(), status: "failed", sentAt: null, attempts: 3, error: `Invalid number ${PHONE} (37255500123)` });
    expect((await open(id, desk()))!).toMatchObject({ contact: PHONE, error: `Invalid number ${PHONE} (37255500123)` });
    const blind = (await open(id, without(desk(), ["reports.messages.phones"])))!;
    expect(blind.contact).toBe(maskPhone(PHONE));
    expect(blind.error).toBe(`Invalid number ${maskPhone(PHONE)} (${maskPhone(PHONE)})`);
    expect(JSON.stringify(blind)).not.toContain("55500123");
    // the name stays: it is not a contact
    expect(blind.name).toBe("Анна Тест");
  });
});

describe("a failure", () => {
  it("the provider's error word for word, its tries; nothing yet of a sending", async () => {
    const id = await add({ kind: "reminder", visit: valVisit, payload: reminder(), status: "failed", sentAt: null, attempts: 3, error: "Messaggio: 400 number is not served" });
    expect((await open(id))!).toMatchObject({ status: "failed", error: "Messaggio: 400 number is not served", attempts: 3, sentAt: null, provider: null });
    // a try that failed and waits for the next one keeps its error; a message that went keeps none
    const retry = await add({ kind: "reminder", visit: valVisit, payload: reminder(), status: "queued", sentAt: null, attempts: 1, error: "timeout" });
    expect((await open(retry))!).toMatchObject({ status: "queued", error: "timeout", attempts: 1 });
    const went = await add({ kind: "reminder", visit: valVisit, payload: reminder(), error: "an old try" });
    expect((await open(went))!.error).toBeNull();
  });

  it("WhatsApp first: Meta's number for it, what Meta said, and its SMS after it", async () => {
    const id = await add({ kind: "reminder", visit: valVisit, payload: reminder(), provider: "messaggio", ref: null });
    await query(
      `update notifications set via = 'whatsapp', wa_id = 'wamid.test-1', wa_status = 'failed', wa_status_at = '2026-11-10T10:00:05Z',
              wa_error = '131026 Message undeliverable', sms_fallback = 'failed', sms_fallback_at = '2026-11-10T10:00:06Z' where id = $1`,
      [id],
    );
    expect((await open(id))!).toMatchObject({
      providerRef: "wamid.test-1",
      wa: { status: "failed", at: Date.parse("2026-11-10T10:00:05Z"), error: "131026 Message undeliverable", fallback: "failed", fallbackAt: Date.parse("2026-11-10T10:00:06Z") },
    });
  });
});

describe("the log's own cut", () => {
  it("only with the log's right; never another barber's message, an unknown id or an id that is no id", async () => {
    const val = await add({ kind: "reminder", visit: valVisit, payload: reminder() });
    const jev = await add({ kind: "reminder", visit: jevVisit, payload: reminder({ staff: "Jevgeni" }) });
    const birthday = await add({ kind: "birthday", payload: { date: "2026-11-10" } });
    expect(await open(val, owner())).not.toBeNull();
    // a barber's login has no right to the log at all, whoever's message it is
    expect(await open(val, barber())).toBeNull();
    expect(await open(val, without(owner(), ["reports.messages"]))).toBeNull();
    // a login limited to Valentin's column: his visits' messages, never Jevgeni's, never one about no visit
    const limited = deskOf([demo.staff.valentin]);
    expect((await open(val, limited))?.id).toBe(val);
    expect(await open(jev, limited)).toBeNull();
    expect(await open(birthday, limited)).toBeNull();
    expect(await open(val, deskOf([]))).toBeNull();
    // guessed ids
    expect(await open("00000000-0000-4000-8000-000000000000")).toBeNull();
    expect(await open("not-an-id")).toBeNull();
    expect(await open(`${val}' or '1'='1`)).toBeNull();
  });

  it("another business's message, and Altegio's, are none", async () => {
    const id = await add({ kind: "reminder", visit: valVisit, payload: reminder() });
    expect(await messageDetail(query, { ...demo.business, id: "00000000-0000-4000-8000-000000000001" }, id, owner(), ORIGIN)).toBeNull();
    await query("update notifications set provider = 'altegio' where id = $1", [id]);
    expect(await open(id)).toBeNull();
  });

  it("a client the login may not see: no card", async () => {
    const id = await add({ kind: "reminder", visit: valVisit, payload: reminder() });
    const d = desk();
    const noClients = { ...d, rights: { ...d.rights, values: { ...d.rights.values, "clients.show": [demo.staff.milena] } } };
    expect((await open(id, d))!.clientId).toBe(anna);
    expect((await open(id, noClients))!.clientId).toBeNull();
  });
});
