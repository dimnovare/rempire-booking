import type { Page, TestInfo } from "@playwright/test";
import { COPY } from "../src/lib/i18n";
import {
  bookingCode,
  expect,
  hydrated,
  logMark,
  postWhatsAppStatus,
  smsCount,
  tallinnDate,
  test,
  waitBookingCode,
  waitWhatsAppCode,
  whatsappCode,
  workdayFrom,
} from "./helpers";

/**
 * The booking code WhatsApp first, the same code by SMS after it (Renat,
 * 16.12.2026; src/lib/whatsapp.ts, docs/whatsapp.md). The e2e server never
 * calls Meta: the numbers in its WHATSAPP_CONSOLE_TO go WhatsApp first,
 * printed to its log with their wamid, and Meta's webhook is played here,
 * signed with its test secret (e2e/server.mjs). Its wait for «delivered»
 * is 25 s. Four ways it goes: delivered (no SMS ever), failed (the SMS at
 * once), not delivered in time (the SMS on the step's next question), and
 * «Не пришло? Отправить SMS» (the SMS now, one however many ask). Every
 * other number is SMS only, as before WhatsApp: e2e/booking-code.spec.ts,
 * and the last test here.
 *
 * Fake clients only (+372 5555 0541–0548 in the stand-in list, 0551/0552
 * outside it), on Renat's days 51 to 56 days ahead (inside the booking horizon), where no
 * other spec goes.
 */
const c = COPY.ru;
const cont = (page: Page) => page.getByRole("button", { name: new RegExp(`^${c.cont}`) });
const details = (page: Page) => page.getByRole("heading", { level: 1, name: c.visitDetails });
const codeStep = (page: Page) => page.getByRole("heading", { level: 1, name: c.codeTitle });
const booked = (page: Page) => page.getByRole("heading", { level: 1, name: c.booked });
const lead = (page: Page) => page.locator("#bf-code .lead");
const noArrive = (page: Page) => page.getByRole("button", { name: c.codeNoArrive, exact: true });

/** This test's number: the first for the phone project, the next for the iPhone. */
const num = (info: TestInfo, n: number) => `+372 5555 05${n + (info.project.name === "iphone" ? 1 : 0)}`;
/** A day of Renat's no other spec goes to, one for each project. */
const dayFor = (info: TestInfo, days: number) => workdayFrom("renat", tallinnDate(days + (info.project.name === "iphone" ? 1 : 0)));

/** On the time step: that day in the calendar, whichever month it is in. */
async function pickDate(page: Page, date: string) {
  const label = await page.evaluate((d) => new Intl.DateTimeFormat("ru-RU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`)), date);
  const month = page.locator(".cal-month");
  await expect(month).toBeVisible();
  if ((await month.getAttribute("aria-expanded")) !== "true") await month.click();
  const day = page.locator(".cal-grid").getByRole("button", { name: label, exact: true });
  for (let i = 0; i < 6 && (await day.count()) === 0; i++) await page.getByRole("button", { name: c.nextMonth }).click();
  await expect(day).toBeEnabled();
  await day.click();
}

/**
 * From Renat's link through the details to «Записаться» with a new number:
 * the code step open, and the «Book»'s own Idempotency-Key (the step's
 * questions are asked with it).
 */
async function toCode(page: Page, phone: string, date: string, nth: number): Promise<string> {
  await page.goto("/ru?b=renat");
  await hydrated(page);
  await cont(page).click();
  await page.getByRole("checkbox").first().click();
  await cont(page).click();
  await pickDate(page, date);
  await page.locator(".slots .slot:not([disabled])").nth(nth).click();
  await cont(page).click();
  await expect(details(page)).toBeVisible();
  await page.locator("#f-name").fill("WhatsApp Test Client");
  await page.locator("#f-phone").fill(phone);
  await page.locator("#f-email").fill("whatsapp-test@example.test");
  await page.locator("#f-consent").click();
  const sent = page.waitForRequest((r) => r.method() === "POST" && new URL(r.url()).pathname === "/api/bookings");
  await page.getByRole("button", { name: c.book, exact: true }).click();
  const key = (await sent).headers()["idempotency-key"];
  expect(key).toBeTruthy();
  await expect(codeStep(page)).toBeVisible();
  return key;
}

async function confirm(page: Page, code: string) {
  await page.locator("#f-code").fill(code);
  await page.getByRole("button", { name: c.codeConfirm, exact: true }).click();
  await expect(booked(page)).toBeVisible();
}

test.describe("the booking code by WhatsApp first", () => {
  test("delivered: the step says WhatsApp, its code books, and no SMS goes, not even past the wait", async ({ page }, info) => {
    test.setTimeout(150_000);
    const phone = num(info, 41);
    const from = logMark();
    const key = await toCode(page, phone, dayFor(info, 51), 0);
    await expect(lead(page)).toHaveText(c.codeSentWa(phone));
    await expect(page.locator('label[for="f-code"]')).toHaveText(c.codeLabelWa);
    const wa = await waitWhatsAppCode(phone, from);
    expect((await postWhatsAppStatus(page.request, wa.wamid, "delivered")).status()).toBe(200);
    // past the server's wait (25 s): delivered, so the step's question sends nothing
    await page.waitForTimeout(27_000);
    const ask = await page.request.post("/api/bookings/code", { headers: { "idempotency-key": key }, data: { phone } });
    expect(await ask.json()).toEqual({ via: "whatsapp", status: "delivered", sms: false });
    expect(smsCount(phone, from)).toBe(0);
    await confirm(page, wa.code);
    expect(smsCount(phone, from)).toBe(0);
  });

  test("failed (Meta's 131026): the same code by SMS at once, and the step says both", async ({ page }, info) => {
    const phone = num(info, 43);
    const from = logMark();
    await toCode(page, phone, dayFor(info, 52), 1);
    await expect(lead(page)).toHaveText(c.codeSentWa(phone));
    const wa = await waitWhatsAppCode(phone, from);
    expect(smsCount(phone, from)).toBe(0);
    expect((await postWhatsAppStatus(page.request, wa.wamid, "failed")).status()).toBe(200);
    expect(await waitBookingCode(phone, from)).toBe(wa.code);
    // the step's next question (every 5 s) hears of it
    await expect(lead(page)).toHaveText(c.codeSentBoth(phone));
    await expect(page.locator("#f-code-line")).toHaveText(c.codeSmsSent);
    await expect(page.locator('label[for="f-code"]')).toHaveText(c.codeLabel);
    // Meta saying it again sends nothing more
    await postWhatsAppStatus(page.request, wa.wamid, "failed");
    await confirm(page, wa.code);
    expect(smsCount(phone, from)).toBe(1);
  });

  test("not delivered by the wait («sent» alone is not enough): the step's next question sends the SMS, once", async ({ page }, info) => {
    test.setTimeout(150_000);
    const phone = num(info, 45);
    const from = logMark();
    await toCode(page, phone, dayFor(info, 53), 2);
    const wa = await waitWhatsAppCode(phone, from);
    await postWhatsAppStatus(page.request, wa.wamid, "sent");
    expect(smsCount(phone, from)).toBe(0);
    await expect(lead(page)).toHaveText(c.codeSentBoth(phone), { timeout: 60_000 });
    expect(await waitBookingCode(phone, from)).toBe(wa.code);
    expect(smsCount(phone, from)).toBe(1);
    await confirm(page, wa.code);
    expect(smsCount(phone, from)).toBe(1);
  });

  test("«Не пришло? Отправить SMS»: shown after 20 s, the SMS now, and one only however the taps and the questions race", async ({ page }, info) => {
    await page.clock.install();
    const phone = num(info, 47);
    const from = logMark();
    const key = await toCode(page, phone, dayFor(info, 54), 3);
    const wa = await waitWhatsAppCode(phone, from);
    await expect(noArrive(page)).toHaveCount(0);
    await page.clock.fastForward("00:21");
    await expect(noArrive(page)).toBeVisible();
    const ask = (sms: boolean) => page.request.post("/api/bookings/code", { headers: { "idempotency-key": key }, data: { phone, ...(sms ? { sms: true } : {}) } });
    await Promise.all([noArrive(page).click(), ask(true), ask(true), ask(false), ask(true)]);
    await expect(lead(page)).toHaveText(c.codeSentBoth(phone));
    await expect(noArrive(page)).toHaveCount(0);
    expect(await waitBookingCode(phone, from)).toBe(wa.code);
    // the page's own questions go on no more; asked again, nothing more is sent
    await page.clock.fastForward("00:30");
    expect(await (await ask(true)).json()).toEqual({ via: "whatsapp", status: "accepted", sms: true });
    expect(smsCount(phone, from)).toBe(1);
    await confirm(page, wa.code);
    expect(smsCount(phone, from)).toBe(1);
  });

  test("a number outside the stand-in list: SMS only, as before WhatsApp; no «Не пришло?»", async ({ page }, info) => {
    await page.clock.install();
    const phone = num(info, 51);
    const from = logMark();
    const key = await toCode(page, phone, dayFor(info, 55), 0);
    await expect(lead(page)).toHaveText(c.codeSent(phone));
    await expect(page.locator('label[for="f-code"]')).toHaveText(c.codeLabel);
    const code = await waitBookingCode(phone, from);
    await page.clock.fastForward("00:30");
    await expect(noArrive(page)).toHaveCount(0);
    expect(await (await page.request.post("/api/bookings/code", { headers: { "idempotency-key": key }, data: { phone, sms: true } })).json()).toEqual({ via: "sms", sms: true });
    expect(whatsappCode(phone, from)).toBeNull();
    expect(bookingCode(phone, from)).toBe(code);
    expect(smsCount(phone, from)).toBe(1);
    await confirm(page, code);
  });
});
