import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { GET, PUT } from "@/app/api/qa/[token]/route";
import { closeDb, query, withTx } from "@/lib/db";
import { DEMO_TOKEN, findForm, hashToken, loadAnswers, loadLog, saveAnswer, tokenAccepted } from "@/lib/owner-qa";
import { cleanValue, DECIDED, FIELDS, INTRO, isDone, LATER, QUESTIONS, TITLE } from "@/lib/owner-qa-content";
import { DEMO_QA, OWNER_QA, seedOwnerQa } from "../tools/seed-demo.mjs";
import { freshDemo } from "./helpers";

// made up, and as long as a real one may be at the least (22 characters)
const TOKEN = "test-token-for-renat-1";
let formId: string;

const db = { query: async (sql: string, p?: unknown[]) => ({ rows: await query(sql, p) }) };

beforeEach(async () => {
  await freshDemo();
  await seedOwnerQa(db, [{ label: "test", tokenHash: hashToken(TOKEN) }]);
  formId = (await findForm(query, TOKEN))!.id;
});
afterAll(closeDb);

const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
const put = (token: string, body: unknown) =>
  PUT(new Request(`http://x/api/qa/${token}`, { method: "PUT", body: JSON.stringify(body) }), ctx(token));

describe("the questions", () => {
  it("set 5 (21.12): Renat's tasks before the move, each with a date, each field a key the table accepts", () => {
    for (const key of FIELDS.keys()) expect(key).toMatch(/^[a-z_]{1,30}\.[a-z_]{1,30}$/);
    expect(QUESTIONS.map((q) => q.id)).toEqual([
      "jan_shifts", "wa_number", "gmaps", "wa_setup", "panel_check", "sat_text", "sun_text", "social", "renewals",
    ]);
    for (const q of QUESTIONS) expect(q.due, q.id).toBeTruthy();
    expect(TITLE).toBe("Перед переездом записи");
    expect(INTRO).toMatch(/со 2 на 3 января/);
    // set 4's questions are off the page; their answers stay in the table under their old ids
    for (const gone of ["subs.altegio", "payer.side", "alert.want", "privacy.health", "decided.more"]) expect(FIELDS.has(gone)).toBe(false);
    expect(FIELDS.has("decided.remark")).toBe(true);
    // never a login or a password: the WhatsApp values go to Dim in person
    for (const q of QUESTIONS) for (const f of q.fields) expect(f.label).not.toMatch(/пароль|логин|токен|секрет/i);
    expect(QUESTIONS.find((q) => q.id === "wa_setup")?.lead).toMatch(/лично/);
    // the down alert is ours now (docs/watcher.md): decided, not asked
    expect(DECIDED.join(" ")).toMatch(/SMS от REMPIRE/);
    // the Sunday text carries every barber's own link
    const sun = QUESTIONS.find((q) => q.id === "sun_text")?.copy ?? "";
    for (const slug of ["renat", "valentin", "milena", "jevgeni", "slava"]) expect(sun).toContain(`https://booking.rempire.ee/?b=${slug}`);
    expect(LATER.join(" ")).toMatch(/QR/);
  });

  it("a task is done on its «done» field's first option; a question on its first answer", () => {
    const q = (id: string) => QUESTIONS.find((x) => x.id === id)!;
    expect(isDone(q("jan_shifts"), {})).toBe(false);
    expect(isDone(q("jan_shifts"), { "jan_shifts.done": "Не успеваем — напишу Диме" })).toBe(false);
    expect(isDone(q("jan_shifts"), { "jan_shifts.done": "Сделано" })).toBe(true);
    expect(isDone(q("panel_check"), { "panel_check.seen": ["Цены"], "panel_check.done": "Нашёл ошибки — написал ниже" })).toBe(false);
    expect(isDone(q("panel_check"), { "panel_check.done": "Всё верно" })).toBe(true);
    expect(isDone(q("wa_number"), { "wa_number.path": "Обсудим с Димой" })).toBe(false);
    expect(isDone(q("wa_number"), { "wa_number.app": "Стоит WhatsApp" })).toBe(true);
  });

  it("take only what the page offers", () => {
    expect(cleanValue("nope.x", "a")).toBeNull();
    expect(cleanValue("jan_shifts.done", "Сделано")).toBe("Сделано");
    expect(cleanValue("jan_shifts.done", "")).toBe("");
    expect(cleanValue("jan_shifts.done", "something else")).toBeNull();
    expect(cleanValue("jan_shifts.done", ["Сделано"])).toBeNull();
    // many: the page's order, no repeats, nothing it never offered
    expect(cleanValue("panel_check.seen", ["Смены на январь", "Цены", "Смены на январь"])).toEqual(["Цены", "Смены на январь"]);
    expect(cleanValue("panel_check.seen", ["Всё"])).toBeNull();
    expect(cleanValue("panel_check.note", "x".repeat(5000))).toHaveLength(5000);
    expect(cleanValue("panel_check.note", "x".repeat(5001))).toBeNull();
  });
});

describe("the link", () => {
  it("opens only with its token; only the hash is stored", async () => {
    expect(await findForm(query, TOKEN)).toMatchObject({ label: "test" });
    expect(await findForm(query, "test-token-for-renaT-1")).toBeNull();
    expect(await findForm(query, "bad token!")).toBeNull();
    const stored = await query<{ token_hash: string }>("select token_hash from qa_forms");
    expect(stored.map((r) => r.token_hash)).not.toContain(TOKEN);
  });

  it("a token shorter than 22 characters is never looked up, even with its form in the database", async () => {
    const short = "x".repeat(21);
    await seedOwnerQa(db, [{ label: "short", tokenHash: hashToken(short) }]);
    expect(await findForm(query, short)).toBeNull();
    expect(tokenAccepted(short)).toBe(false);
    expect(tokenAccepted("x".repeat(22))).toBe(true);
    expect(tokenAccepted("x".repeat(101))).toBe(false);
  });

  it("the demo form's «demo» opens on the in-memory database only", async () => {
    await seedOwnerQa(db, [DEMO_QA]);
    expect(await findForm(query, DEMO_TOKEN)).toMatchObject({ label: "demo" });
    expect(tokenAccepted(DEMO_TOKEN, { DB_DRIVER: "pglite" })).toBe(true);
    expect(tokenAccepted(DEMO_TOKEN, { DB_DRIVER: "auto" })).toBe(true);
    // staging's database and the live one: never
    expect(tokenAccepted(DEMO_TOKEN, { DATABASE_URL: "postgres://db.example.test/booking" })).toBe(false);
    expect(tokenAccepted(DEMO_TOKEN, { DB_DRIVER: "auto", DATABASE_URL: "postgres://db.example.test/booking" })).toBe(false);
    // only the word itself: any other short token is still too short
    expect(tokenAccepted("demo2", { DB_DRIVER: "pglite" })).toBe(false);
  });

  it("Renat's and the demo form are hashes, never tokens", () => {
    for (const f of [...OWNER_QA, DEMO_QA]) expect(f.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("a new link for a form: the seed writes the new hash over the old one, the answers stay, the old link stops", async () => {
    const next = "test-token-for-renat-2";
    await withTx((q) => saveAnswer(q, formId, "panel_check.note", "ответ"));
    expect(await seedOwnerQa(db, [{ label: "test", tokenHash: hashToken(next) }])).toBe(1);
    expect(await findForm(query, TOKEN)).toBeNull();
    expect(await findForm(query, next)).toEqual({ id: formId, label: "test" });
    expect((await loadAnswers(query, formId))["panel_check.note"].value).toBe("ответ");
    // the same hash again changes nothing
    expect(await seedOwnerQa(db, [{ label: "test", tokenHash: hashToken(next) }])).toBe(0);
  });
});

describe("saving", () => {
  it("keeps the latest value and logs every change, not repeats", async () => {
    const a = await withTx((q) => saveAnswer(q, formId, "panel_check.note", "первое"));
    const again = await withTx((q) => saveAnswer(q, formId, "panel_check.note", "первое"));
    const b = await withTx((q) => saveAnswer(q, formId, "panel_check.note", "первое и ещё"));
    expect([a.changed, again.changed, b.changed]).toEqual([true, false, true]);
    expect(again.savedAt).toBe(a.savedAt);

    const answers = await loadAnswers(query, formId);
    expect(answers["panel_check.note"].value).toBe("первое и ещё");
    const log = await loadLog(query, formId);
    expect(log.map((l) => l.value)).toEqual(["первое", "первое и ещё"]);
  });

  it("stores lists as lists", async () => {
    await withTx((q) => saveAnswer(q, formId, "panel_check.seen", ["Цены"]));
    expect((await loadAnswers(query, formId))["panel_check.seen"].value).toEqual(["Цены"]);
  });
});

describe("/api/qa/<token>", () => {
  it("PUT saves, GET reads back, ?log=1 adds the history", async () => {
    const res = await put(TOKEN, { field: "jan_shifts.done", value: "Не успеваем — напишу Диме" });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ changed: true });
    await put(TOKEN, { field: "jan_shifts.done", value: "Сделано" });

    const got = await (await GET(new Request(`http://x/api/qa/${TOKEN}`), ctx(TOKEN))).json();
    expect(got.answers["jan_shifts.done"].value).toBe("Сделано");
    expect(got.log).toBeUndefined();
    const withLog = await (await GET(new Request(`http://x/api/qa/${TOKEN}?log=1`), ctx(TOKEN))).json();
    expect(withLog.log.map((l: { value: string }) => l.value)).toEqual(["Не успеваем — напишу Диме", "Сделано"]);
  });

  it("refuses a wrong token, an unknown field, a value never offered, bad JSON", async () => {
    expect((await put("wrong-token", { field: "panel_check.note", value: "x" })).status).toBe(404);
    expect((await GET(new Request("http://x/api/qa/wrong-token"), ctx("wrong-token"))).status).toBe(404);
    expect((await put(TOKEN, { field: "admin.role", value: "x" })).status).toBe(400);
    expect((await put(TOKEN, { field: "jan_shifts.done", value: "SMS" })).status).toBe(400);
    expect((await put(TOKEN, { field: "telegram.how", value: "В приложении барбера" })).status).toBe(400);
    const bad = await PUT(new Request(`http://x/api/qa/${TOKEN}`, { method: "PUT", body: "{" }), ctx(TOKEN));
    expect(bad.status).toBe(400);
    expect(await loadAnswers(query, formId)).toEqual({});
  });
});
