/**
 * Who cancelled a visit (Dim, decision page round 19, 12.12.2026): the
 * barber's push and his bell row say it («Клиент отменил запись», or
 * «Отменил: <имя> (администратор)»), and so does the cancelled visit's
 * history in the admin's window. Fake people and fake push keys only; no
 * push leaves (the rows are read, never sent).
 *
 * The admin's cancel and the push read the real clock, so the visits here
 * are on a day found ahead of it, not on a fixed date.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { adminCancelVisit, adminCreateVisit } from "@/lib/admin/visits";
import { visitExtras } from "@/lib/admin/visit-window";
import { legacyHolder } from "@/lib/auth/rights-store";
import { bellFeed } from "@/lib/bell";
import { book, type BookingInput } from "@/lib/booking";
import { cancelledByText, isCancelledBy } from "@/lib/cancelled-by";
import { closeDb, query } from "@/lib/db";
import { saveSubscription } from "@/lib/push";
import { pushText, type VisitPayload } from "@/lib/push-kinds";
import { zonedToUtc } from "@/lib/tz";
import { cancelByClient } from "@/lib/visits";
import { freshDemo, type Demo } from "./helpers";

const TZ = "Europe/Tallinn";
// test values only: pushConfigured() needs both, nothing is ever sent
const KEYS = { VAPID_PUBLIC_KEY: "test-public-key", VAPID_PRIVATE_KEY: "test-private-key" };

let demo: Demo;
let ids: { owner: string; desk: string; nameless: string; valentin: string; jevgeni: string };

async function login(email: string, name: string, role: string, staff: string | null, locale = "ru"): Promise<string> {
  const [u] = await query<{ id: string }>("insert into users (business_id, email, name, role, staff_id, locale) values ($1, $2, $3, $4, $5, $6) returning id", [
    demo.business.id,
    email,
    name,
    role,
    staff ? demo.staff[staff] : null,
    locale,
  ]);
  await saveSubscription(query, u.id, { endpoint: `https://push.example.test/${email}`, p256dh: "p256", auth: "auth", label: "test" });
  return u.id;
}

beforeEach(async () => {
  demo = await freshDemo();
  Object.assign(process.env, KEYS);
  ids = {
    owner: await login("owner-cb@example.test", "Тест Владелец", "owner", null),
    desk: await login("desk-cb@example.test", "Тест Админ", "admin", null),
    // a front-desk login nobody gave a name to
    nameless: await login("frontdesk-cb@example.test", "", "admin", null),
    valentin: await login("valentin-cb@example.test", "", "staff", "valentin", "et"),
    jevgeni: await login("jevgeni-cb@example.test", "Тест Барбер", "staff", "jevgeni"),
  };
});
afterEach(() => {
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
});
afterAll(closeDb);

/** The date `ahead` days after today, in Tallinn. */
const dayAhead = (ahead: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(Date.now() + ahead * 86_400_000));

let n = 0;
/** A visit the front desk made for `staff`, a week or more ahead. */
async function deskVisit(staff: string, time = "14:00"): Promise<string> {
  const r = await adminCreateVisit(
    demo.business,
    {
      staffId: demo.staff[staff],
      start: zonedToUtc(dayAhead(8), time, TZ),
      serviceIds: [demo.services.clip],
      name: "Test Client",
      phone: `+372 5555 0${800 + ++n}`,
      idempotencyKey: `cancelled-by-${n}-${Math.random()}`,
      force: true,
    },
    ids.owner,
  );
  if (!r.ok) throw new Error(`visit not made: ${JSON.stringify(r)}`);
  return r.id;
}

/** An online booking with `staff` on the first day ahead that has the time free; its change link's token. */
async function onlineVisit(staff: string): Promise<{ id: string; token: string }> {
  for (let ahead = 7; ahead < 28; ahead++) {
    const input: BookingInput = {
      serviceIds: [demo.services.clip],
      staffId: demo.staff[staff],
      startsAt: new Date(zonedToUtc(dayAhead(ahead), "12:00", TZ)).toISOString(),
      name: "Test Client",
      phone: `+372 5555 0${800 + ++n}`,
      email: null,
      comment: "",
      locale: "ru",
      smsReminder: false,
      idempotencyKey: `cancelled-by-online-${n}-${Math.random()}`,
    };
    const r = await book(query, demo.business, input, { source: "online" });
    if (r.ok && r.manageToken) return { id: r.visit.id, token: r.manageToken };
  }
  throw new Error("no free day found for the online booking");
}

type Row = { user_id: string; kind: string; payload: VisitPayload };
const pushRows = (kind: string) => query<Row>("select user_id, kind, payload from notifications where channel = 'push' and kind = $1 order by created_at", [kind]);
const bellRows = (kind: string) => query<Row>("select user_id, kind, payload from bell where kind = $1 order by id", [kind]);

describe("who cancelled, in words", () => {
  it("the client; a login by its name and its role, in three languages", () => {
    expect(cancelledByText("client", "ru")).toBe("Клиент отменил запись");
    expect(cancelledByText("client", "et")).toBe("Klient tühistas broneeringu");
    expect(cancelledByText("client", "en")).toBe("Cancelled by the client");

    const desk = { name: "Тест Админ", role: "admin" };
    expect(cancelledByText(desk, "ru")).toBe("Отменил: Тест Админ (администратор)");
    expect(cancelledByText(desk, "et")).toBe("Tühistas: Тест Админ (administraator)");
    expect(cancelledByText(desk, "en")).toBe("Cancelled by Тест Админ (administrator)");
    expect(cancelledByText({ name: "Тест Владелец", role: "owner" }, "ru")).toBe("Отменил: Тест Владелец (владелец)");
    expect(cancelledByText({ name: "Тест Владелец", role: "owner" }, "et")).toBe("Tühistas: Тест Владелец (omanik)");
    expect(cancelledByText({ name: "Тест Владелец", role: "owner" }, "en")).toBe("Cancelled by Тест Владелец (owner)");
    expect(cancelledByText({ name: "Тест Барбер", role: "staff" }, "ru")).toBe("Отменил: Тест Барбер (барбер)");
    expect(cancelledByText({ name: "Тест Барбер", role: "staff" }, "et")).toBe("Tühistas: Тест Барбер (barber)");
    expect(cancelledByText({ name: "Тест Барбер", role: "staff" }, "en")).toBe("Cancelled by Тест Барбер (barber)");
  });

  it("a role with no word has no brackets; a long name is one short line; nobody named is no words", () => {
    expect(cancelledByText({ name: "Тест Админ", role: "robot" }, "ru")).toBe("Отменил: Тест Админ");
    expect(cancelledByText({ name: "Тест Админ", role: "constructor" }, "en")).toBe("Cancelled by Тест Админ");
    expect(cancelledByText({ name: `  Тест\n  ${"я".repeat(60)}`, role: "admin" }, "ru")).toBe(`Отменил: Тест ${"я".repeat(35)} (администратор)`);
    for (const none of [undefined, null, "", "salon", { name: "", role: "admin" }, { name: "   ", role: "admin" }, { name: "x" }, { role: "admin" }, 7]) {
      expect(isCancelledBy(none)).toBe(false);
      expect(cancelledByText(none, "ru")).toBe("");
    }
    expect(isCancelledBy("client")).toBe(true);
    expect(isCancelledBy({ name: "x", role: "" })).toBe(true);
  });
});

describe("the barber's notice of a cancelled visit", () => {
  const payload: VisitPayload = { visitId: "v1", startsAt: "2027-03-02T12:30:00.000Z", tz: TZ, client: "Test Client", services: [{ ru: "Стрижка", et: "Lõikus", en: "Haircut" }], staff: "Barber" };

  it("by the client: the owner's words for it, as the title", () => {
    expect(pushText("visit_cancelled", { ...payload, by: "client" }, "ru")).toMatchObject({ title: "Клиент отменил запись", body: "вт 02.03, 14:30 · Test Client · Стрижка", url: "/b?d=2027-03-02" });
    expect(pushText("visit_cancelled", { ...payload, by: "client" }, "et")?.title).toBe("Klient tühistas");
    expect(pushText("visit_cancelled", { ...payload, by: "client" }, "en")?.title).toBe("A client cancelled");
    // the owner's own notice of the same cancel is as it was
    expect(pushText("own_client", { ...payload, action: "cancelled", by: "client" }, "ru")).toMatchObject({ title: "Клиент отменил запись", body: "Barber · вт 02.03, 14:30 · Test Client · Стрижка" });
  });

  it("by a login of the admin or the app: who, with the role, before the visit's line", () => {
    const by = { name: "Тест Админ", role: "admin" };
    expect(pushText("visit_cancelled", { ...payload, by }, "ru")).toMatchObject({ title: "Запись отменена", body: "Отменил: Тест Админ (администратор) · вт 02.03, 14:30 · Test Client · Стрижка" });
    expect(pushText("visit_cancelled", { ...payload, by }, "et")).toMatchObject({ title: "Broneering on tühistatud", body: expect.stringMatching(/^Tühistas: Тест Админ \(administraator\) · /) });
    expect(pushText("visit_cancelled", { ...payload, by }, "en")).toMatchObject({ title: "Visit cancelled", body: expect.stringMatching(/^Cancelled by Тест Админ \(administrator\) · Tue 02\.03, 14:30/) });
    expect(pushText("visit_cancelled", { ...payload, by: { name: "Тест Владелец", role: "owner" } }, "ru")?.body).toMatch(/^Отменил: Тест Владелец \(владелец\) · /);
  });

  it("nobody named (a row from before, a cancel by the system): the plain notice of before", () => {
    expect(pushText("visit_cancelled", payload, "ru")).toMatchObject({ title: "Запись отменена", body: "вт 02.03, 14:30 · Test Client · Стрижка" });
    expect(pushText("visit_cancelled", { ...payload, by: { name: "", role: "admin" } }, "ru")?.body).toBe("вт 02.03, 14:30 · Test Client · Стрижка");
  });
});

describe("a cancel carries who cancelled to the barber's push and bell", () => {
  it("the client, by his own link", async () => {
    const v = await onlineVisit("valentin");
    expect(await cancelByClient(demo.business, v.token)).toBe("cancelled");

    const [push] = await pushRows("visit_cancelled");
    expect(push.user_id).toBe(ids.valentin);
    expect(push.payload.by).toBe("client");
    expect(pushText("visit_cancelled", push.payload, "ru")?.title).toBe("Клиент отменил запись");
    // the bell row is the same notice, in the reader's language
    const [bell] = await bellRows("visit_cancelled");
    expect(bell).toMatchObject({ user_id: ids.valentin, payload: { by: "client" } });
    const [item] = (await bellFeed(query, ids.valentin, demo.business.id, "et")).filter((i) => i.icon === "cancelled");
    expect(item.title).toBe("Klient tühistas");
    // the salon's own notice: as before
    const [own] = await pushRows("own_client");
    expect(pushText("own_client", own.payload, "ru")?.title).toBe("Клиент отменил запись");
  });

  it("the front desk: the login's name and role, as they were then; the one who cancelled hears nothing", async () => {
    const id = await deskVisit("valentin");
    expect(await adminCancelVisit(demo.business, id, ids.desk)).toBe("cancelled");

    const rows = await pushRows("visit_cancelled");
    expect(rows.map((r) => r.user_id)).toEqual([ids.valentin]);
    expect(rows[0].payload.by).toEqual({ name: "Тест Админ", role: "admin" });
    expect(pushText("visit_cancelled", rows[0].payload, "ru")).toMatchObject({ title: "Запись отменена", body: expect.stringMatching(/^Отменил: Тест Админ \(администратор\) · /) });
    const [item] = (await bellFeed(query, ids.valentin, demo.business.id, "et")).filter((i) => i.icon === "cancelled");
    expect(item).toMatchObject({ title: "Broneering on tühistatud", body: expect.stringMatching(/^Tühistas: Тест Админ \(administraator\) · /) });
    expect(item.body).not.toMatch(/\+372|5555/);

    // renamed afterwards: the notice keeps what it said
    await query("update users set name = 'Другое Имя' where id = $1", [ids.desk]);
    expect((await bellFeed(query, ids.valentin, demo.business.id, "ru")).find((i) => i.icon === "cancelled")?.body).toMatch(/^Отменил: Тест Админ \(администратор\) · /);
  });

  it("the owner, and a login with no name: its barber's name, else the start of its address", async () => {
    const a = await deskVisit("valentin", "10:00");
    const b = await deskVisit("valentin", "12:00");
    const c = await deskVisit("jevgeni", "14:00");
    await adminCancelVisit(demo.business, a, ids.owner);
    await adminCancelVisit(demo.business, b, ids.nameless);
    // Valentin's login has no name of its own: his barber's name stands in
    await adminCancelVisit(demo.business, c, ids.valentin);

    const by = Object.fromEntries((await pushRows("visit_cancelled")).map((r) => [r.payload.visitId, r.payload.by]));
    expect(by[a]).toEqual({ name: "Тест Владелец", role: "owner" });
    expect(by[b]).toEqual({ name: "frontdesk-cb", role: "admin" });
    const [staff] = await query<{ display_name: string }>("select display_name from staff where id = $1", [demo.staff.valentin]);
    expect(by[c]).toEqual({ name: staff.display_name.slice(0, 40), role: "staff" });
    expect(pushText("visit_cancelled", (await pushRows("visit_cancelled")).find((r) => r.payload.visitId === c)!.payload, "en")?.body).toMatch(new RegExp(`^Cancelled by ${staff.display_name} \\(barber\\) · `));
  });

  it("a cancel by no login of the salon (a script, the system) names nobody", async () => {
    const id = await deskVisit("valentin");
    expect(await adminCancelVisit(demo.business, id, "test")).toBe("cancelled");
    const [row] = await pushRows("visit_cancelled");
    expect(row.payload.by).toBeUndefined();
    expect(pushText("visit_cancelled", row.payload, "ru")?.title).toBe("Запись отменена");
    expect(pushText("visit_cancelled", row.payload, "ru")?.body).not.toContain("Отменил");
  });
});

describe("the cancelled visit's history in the admin", () => {
  it("its «cancel» row names who, with the login's role; the client has none", async () => {
    const who = legacyHolder("owner", ids.owner);
    const byDesk = await deskVisit("valentin");
    await adminCancelVisit(demo.business, byDesk, ids.desk);
    const desk = (await visitExtras(query, demo.business, who, byDesk))!.log.find((r) => r.action === "cancel")!;
    expect(desk).toMatchObject({ by: { kind: "user", name: "Тест Админ" }, role: "admin" });
    // what the window draws beside «Отменён»
    expect(cancelledByText({ name: desk.by.name, role: desk.role ?? "" }, "ru")).toBe("Отменил: Тест Админ (администратор)");

    const online = await onlineVisit("jevgeni");
    await cancelByClient(demo.business, online.token);
    const client = (await visitExtras(query, demo.business, who, online.id))!.log.find((r) => r.action === "cancel")!;
    expect(client).toMatchObject({ by: { kind: "client" }, role: null });
  });
});
