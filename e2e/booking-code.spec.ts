import path from "node:path";
import type { Page } from "@playwright/test";
import { COPY } from "../src/lib/i18n";
import { OUT } from "./env";
import {
  A,
  asBarber,
  B,
  bookingCode,
  demoId,
  expect,
  expectNoSideScroll,
  hydrated,
  logMark,
  phoneOf,
  postBooking,
  tallinnDate,
  test,
  waitBookingCode,
  workdayFrom,
} from "./helpers";

/**
 * The SMS code for a number the salon has not seen (Renat, 12.12.2026;
 * src/lib/booking-code.ts, docs/client-flow.md): a number the salon knows
 * books as before; a new one types the code from the SMS (here: from the
 * e2e server's log, where its console transport prints every SMS). Wrong
 * code, «Изменить номер» with the form kept, «Отправить ещё раз» after its
 * countdown. And when no code can go (here: the salon's 60 codes a day used
 * up), the visit is booked all the same and the staff see «номер не
 * подтверждён».
 *
 * Fake clients only (+372 5555 05xx and 5555 1xxx), on Renat's and
 * Jevgeni's days six weeks and more ahead, where no other spec goes.
 */
const c = COPY.ru;
const shot = async (page: Page, name: string) => {
  const body = await page.screenshot({ fullPage: true, path: path.join(OUT, "screens", `${test.info().project.name}-code-${name}.png`) });
  await test.info().attach(`code-${name}`, { body, contentType: "image/png" });
};
const cont = (page: Page) => page.getByRole("button", { name: new RegExp(`^${c.cont}`) });
const details = (page: Page) => page.getByRole("heading", { level: 1, name: c.visitDetails });
const codeStep = (page: Page) => page.getByRole("heading", { level: 1, name: c.codeTitle });
const booked = (page: Page) => page.getByRole("heading", { level: 1, name: c.booked });
const wrongOf = (code: string) => String((Number(code) + 1) % 10_000).padStart(4, "0");

/** On the time step: that day in the calendar, whichever month it is in. */
async function pickDate(page: Page, date: string) {
  const label = await page.evaluate((d) => new Intl.DateTimeFormat("ru-RU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`)), date);
  const month = page.locator(".cal-month");
  await expect(month).toBeVisible();
  if ((await month.getAttribute("aria-expanded")) !== "true") await month.click();
  const day = page.locator(".cal-grid").getByRole("button", { name: label, exact: true });
  for (let i = 0; i < 3 && (await day.count()) === 0; i++) await page.getByRole("button", { name: c.nextMonth }).click();
  await expect(day).toBeEnabled();
  await day.click();
}

/** From this barber's link to the details: his first service, that day, its first free time (or the `nth`). */
async function toDetails(page: Page, slug: string, date: string, nth = 0) {
  await page.goto(`/ru?b=${slug}`);
  await hydrated(page);
  await cont(page).click();
  await page.getByRole("checkbox").first().click();
  await cont(page).click();
  await pickDate(page, date);
  await page.locator(".slots .slot:not([disabled])").nth(nth).click();
  await cont(page).click();
  await expect(details(page)).toBeVisible();
}

const FORM = { name: "Code Test Client", email: "code-test@example.test" };
async function fillForm(page: Page, phone: string, name = FORM.name) {
  await page.locator("#f-name").fill(name);
  await page.locator("#f-phone").fill(phone);
  await page.locator("#f-email").fill(FORM.email);
  await page.locator("#f-consent").click();
  await expect(page.locator("#f-consent")).toHaveAttribute("aria-checked", "true");
}

/** A day of this barber's that no other spec goes to: `weeks` weeks and some days ahead, one for each phone. */
const farDay = (slug: string, project: string, days: number) => workdayFrom(slug, tallinnDate(days + (project === "iphone" ? 2 : 0)));

test.describe("the SMS code for a new number", () => {
  test("a number the salon knows books at once, without a code", async ({ page }, info) => {
    const phone = `+372 5555 05${info.project.name === "iphone" ? "12" : "11"}`;
    const day = farDay("renat", info.project.name, 42);
    // known since its first visit, booked with its code (through the API, as the page does it)
    const staff = demoId("staff", "renat");
    const service = demoId("service", "clip");
    const res = await page.request.get(`/api/slots?services=${service}&staff=${staff}&from=${day}&days=1`);
    const slots = ((await res.json()) as { days: { d: string; s: [number, string, number][] }[] }).days[0].s;
    const last = slots[slots.length - 1];
    const first = await postBooking(page.request, `e2e-code-known-${info.project.name}-0000`, {
      serviceIds: [service],
      staffId: staff,
      startsAt: new Date(last[0]).toISOString(),
      extraCents: last[2],
      name: FORM.name,
      phone,
      locale: "ru",
      smsReminder: false,
    });
    expect([200, 201]).toContain(first.status());

    const from = logMark();
    await toDetails(page, "renat", day);
    await fillForm(page, phone);
    await page.getByRole("button", { name: c.book, exact: true }).click();
    await expect(booked(page)).toBeVisible();
    await expect(page.locator("#f-code")).toHaveCount(0);
    expect(bookingCode(phone, from)).toBeNull();
  });

  test("a new number: the code step, a wrong code, «Изменить номер» with the form kept, «Отправить ещё раз» after its countdown, then booked", async ({ page }, info) => {
    // the countdown is a real minute
    test.setTimeout(240_000);
    const phone = `+372 5555 05${info.project.name === "iphone" ? "22" : "21"}`;
    const day = farDay("renat", info.project.name, 43);
    await toDetails(page, "renat", day);
    await fillForm(page, phone);

    let from = logMark();
    await page.getByRole("button", { name: c.book, exact: true }).click();
    await expect(codeStep(page)).toBeVisible();
    // the number it went to, as people write it, and nothing from the form or a card
    await expect(page.locator(".lead")).toHaveText(c.codeSent(phone));
    await expect(page.getByText(FORM.name)).toHaveCount(0);
    await expect(page.getByText(FORM.email)).toHaveCount(0);
    const input = page.locator("#f-code");
    await expect(input).toHaveAttribute("inputmode", "numeric");
    await expect(input).toHaveAttribute("autocomplete", "one-time-code");
    await expect(input).toBeFocused();
    const first = await waitBookingCode(phone, from);

    // «Отправить ещё раз» waits its minute, counting down
    const resend = page.getByRole("button", { name: /^Отправить ещё раз/ });
    await expect(resend).toBeDisabled();
    await expect(resend).toHaveText(/^Отправить ещё раз через \d+ с$/);
    const secs = async () => Number(/(\d+) с$/.exec(await resend.innerText())?.[1] ?? NaN);
    const s0 = await secs();
    expect(s0).toBeLessThanOrEqual(60);
    await expect.poll(secs, { timeout: 5_000 }).toBeLessThan(s0);
    await expectNoSideScroll(page);
    await shot(page, "step");

    // a wrong code: one line under the field, the tries left; nothing booked
    await input.fill(wrongOf(first));
    await page.getByRole("button", { name: c.codeConfirm, exact: true }).click();
    await expect(page.locator("#f-code-line")).toHaveText(c.codeWrong(4));
    await expect(codeStep(page)).toBeVisible();
    await shot(page, "wrong");

    // «Изменить номер»: the details, everything as typed
    await page.getByRole("button", { name: c.codeChange, exact: true }).click();
    await expect(details(page)).toBeVisible();
    await expect(page.locator("#f-name")).toHaveValue(FORM.name);
    await expect(page.locator("#f-phone")).toHaveValue(phone);
    await expect(page.locator("#f-email")).toHaveValue(FORM.email);
    await expect(page.locator("#f-consent")).toHaveAttribute("aria-checked", "true");
    // the same number again within the minute: the step again, no second SMS
    from = logMark();
    await page.getByRole("button", { name: c.book, exact: true }).click();
    await expect(codeStep(page)).toBeVisible();
    expect(bookingCode(phone, from)).toBeNull();

    // the minute over: a new code replaces the old one
    await expect(resend).toBeEnabled({ timeout: 75_000 });
    await expect(resend).toHaveText(c.codeResend);
    from = logMark();
    await resend.click();
    await expect(page.locator("#f-code-line")).toHaveText(c.codeResent);
    const second = await waitBookingCode(phone, from);
    await expect(resend).toBeDisabled();
    if (second !== first) {
      await input.fill(first);
      await page.getByRole("button", { name: c.codeConfirm, exact: true }).click();
      await expect(page.locator("#f-code-line")).toHaveText(/^Код неверный/);
    }
    // pasted with words around it, the four digits stay
    await input.fill(`Code ${second}.`);
    await expect(input).toHaveValue(second);
    await page.getByRole("button", { name: c.codeConfirm, exact: true }).click();
    await expect(booked(page)).toBeVisible();
    await expect(page.locator(".sum-row").first()).toContainText("Renat");
    await shot(page, "booked");
  });
});

test.describe("no code can go: booked all the same, marked for the staff", () => {
  test.use(asBarber);

  test("the salon's codes for the day used up: the client books with no code step; the admin's card (phone and wide) and the barber's sheet say «номер не подтверждён»", async ({ page, browser, barber }, info) => {
    // the salon's 60 codes a day are used up here for the rest of this e2e run: the last test of the last phone
    test.skip(info.project.name !== "iphone", "once, at the end of the run");
    test.setTimeout(300_000);
    const day = farDay(barber.slug, info.project.name, 44);
    const staff = demoId("staff", barber.slug);
    const service = demoId("service", "clip");
    const res = await page.request.get(`/api/slots?services=${service}&staff=${staff}&from=${day}&days=1`);
    const slots = ((await res.json()) as { days: { d: string; s: [number, string, number][] }[] }).days[0].s;
    expect(slots.length).toBeGreaterThan(4);
    const slot = slots[slots.length - 1];
    // a new number each time, the same free time: a code each, nothing booked, until the salon's day is used up
    const API_CLIENT = "Code Cap Client";
    let markedPhone = "";
    for (let i = 0; i < 70 && !markedPhone; i++) {
      const p = `+372 5555 1${String(i).padStart(3, "0")}`;
      const r = await page.request.post("/api/bookings", {
        headers: { "idempotency-key": `e2e-code-cap-${i}-0000` },
        data: { serviceIds: [service], staffId: staff, startsAt: new Date(slot[0]).toISOString(), extraCents: slot[2], name: API_CLIENT, phone: p, locale: "ru", smsReminder: false },
      });
      if (r.status() === 201) markedPhone = p;
      else expect(r.status(), p).toBe(202);
    }
    expect(markedPhone).not.toBe("");

    // the booking page: «Записаться», and booked at once, no code step
    const UI_CLIENT = "Code Fallback Client";
    const uiPhone = "+372 5555 0531";
    const from = logMark();
    await toDetails(page, barber.slug, day);
    await fillForm(page, uiPhone, UI_CLIENT);
    await page.getByRole("button", { name: c.book, exact: true }).click();
    await expect(booked(page)).toBeVisible();
    await expect(page.locator("#f-code")).toHaveCount(0);
    expect(bookingCode(uiPhone, from)).toBeNull();

    // the admin on a phone: the visit's sheet, under the number
    const owner = await phoneOf(browser, info, "owner");
    try {
      await owner.goto(`/admin?d=${day}&s=${staff}`);
      await hydrated(owner);
      await owner.locator(".cal:visible .cal-v", { hasText: UI_CLIENT }).first().click();
      const s = owner.getByRole("dialog", { name: UI_CLIENT, exact: true });
      await expect(s.locator(".vs-unconf")).toHaveText(A.vs.phoneUnconfirmed);
      await shot(owner, "admin-sheet");
    } finally {
      await owner.context().close();
    }

    // the admin's wide window: beside the number
    const wide = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "ru-RU", timezoneId: "Europe/Tallinn", baseURL: info.project.use.baseURL, storageState: path.join(OUT, "auth", "owner.json") });
    try {
      const w = await wide.newPage();
      await w.goto(`/admin?d=${day}&s=${staff}`);
      await hydrated(w);
      await w.locator(".cal:visible .cal-v", { hasText: API_CLIENT }).first().click();
      const win = w.getByRole("dialog", { name: API_CLIENT, exact: true });
      await expect(win.getByRole("region", { name: A.win.cols.client }).locator(".vw-unconf")).toHaveText(A.vs.phoneUnconfirmed);
      await shot(w, "admin-wide");
    } finally {
      await wide.close();
    }

    // the barber's own app: his visit's sheet
    await page.goto(`/b?d=${day}`);
    await hydrated(page);
    await page.locator(".bx-cal .cal-v", { hasText: UI_CLIENT }).click();
    const sheet = page.getByRole("dialog", { name: UI_CLIENT, exact: true });
    await expect(sheet.locator(".vs-unconf")).toHaveText(B.vs.phoneUnconfirmed);
    await shot(page, "barber-sheet");
  });
});
