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
 * countdown. When the SMS does not go (the e2e server's console stands in
 * for the provider, e2e/server.mjs): a number it refuses, and one of a far
 * country, are not booked and get a line and the salon's phone; a provider
 * that is down books the visit all the same, and the staff see «номер не
 * подтверждён». The salon's 60 codes a day are tested in
 * tests/booking-code.test.ts only: used up here, they would refuse every
 * new number in the specs after this one.
 *
 * Fake clients only (+372 5555 05xx, +1 202 555 0123), on Renat's and the
 * phone's barber's days six weeks and more ahead, where no other spec goes.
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
    // one card; the code as four rounded boxes in the middle, drawn over that one input; «Подтвердить» in the bar
    const boxes = page.locator(".otp-box");
    await expect(boxes).toHaveCount(4);
    const card = (await page.locator(".code-card").boundingBox())!;
    const row = (await page.locator(".otp-boxes").boundingBox())!;
    expect(Math.abs(row.x + row.width / 2 - (card.x + card.width / 2))).toBeLessThanOrEqual(2);
    expect(await boxes.first().evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe("12px");
    await expect(page.locator(".pay").getByRole("button", { name: c.codeConfirm, exact: true })).toBeVisible();
    // two digits typed: two boxes filled, nothing sent; «Подтвердить» says four are needed
    await input.pressSequentially(wrongOf(first).slice(0, 2));
    await expect(boxes.nth(0)).toHaveText(wrongOf(first)[0]);
    await expect(boxes.nth(1)).toHaveText(wrongOf(first)[1]);
    await expect(boxes.nth(2)).toHaveText("");
    await shot(page, "two-digits");
    await page.getByRole("button", { name: c.codeConfirm, exact: true }).click();
    await expect(page.locator("#f-code-line")).toHaveText(c.codeEmpty);
    await input.fill("");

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

    // a wrong code, sent by its fourth digit: one line right under the boxes, centred, the tries left; nothing booked
    await input.fill(wrongOf(first));
    await expect(page.locator("#f-code-line")).toHaveText(c.codeWrong(4));
    await expect(page.locator("#f-code-line")).toHaveCSS("text-align", "center");
    await expect(codeStep(page)).toBeVisible();
    await shot(page, "wrong");
    // the boxes empty themselves for the next try, the line stays (Dim, 30.12.2026)
    await expect(input).toHaveValue("");
    await expect(input).toBeFocused();
    await expect(page.locator("#f-code-line")).toHaveText(c.codeWrong(4));
    await input.fill(wrongOf(first));
    await expect(page.locator("#f-code-line")).toHaveText(c.codeWrong(3));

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
      await expect(page.locator("#f-code-line")).toHaveText(/^Код неверный/);
    }
    // pasted with words around it, the four digits stay, and they go by themselves
    await input.fill(`Code ${second}.`);
    await expect(booked(page)).toBeVisible();
    await expect(page.locator(".sum-row").first()).toContainText("Renat");
    await shot(page, "booked");
  });
});

test.describe("the code typed in by the phone (Dim, 30.12.2026)", () => {
  test("an Android phone hands the SMS's code over: it goes in and books by itself, with the tick", async ({ page }, info) => {
    test.skip(info.project.name !== "android", "WebOTP is Android's; an iPhone's keyboard offers the code itself");
    // the phone's part (navigator.credentials, OTPCredential): the page asks, the test answers as «Allow» would
    await page.addInitScript(() => {
      const w = window as unknown as { OTPCredential: unknown; asked: number; allow: (code: string) => void };
      w.OTPCredential = class {};
      w.asked = 0;
      navigator.credentials.get = (o) =>
        new Promise((ok, no) => {
          w.asked++;
          w.allow = (code) => ok({ code } as unknown as Credential);
          o!.signal!.addEventListener("abort", () => no(new DOMException("stopped", "AbortError")));
        });
    });
    const phone = "+372 5555 0525";
    await toDetails(page, "renat", farDay("renat", info.project.name, 45));
    await fillForm(page, phone);
    // the page is waiting before the SMS can leave: the phone hands over only what comes after it asked
    let before = -1;
    await page.route("**/api/bookings*", async (route) => {
      if (before < 0) before = await page.evaluate(() => (window as unknown as { asked: number }).asked);
      await route.continue();
    });
    const from = logMark();
    await page.getByRole("button", { name: c.book, exact: true }).click();
    await expect(codeStep(page)).toBeVisible();
    expect(before).toBe(1);
    const code = await waitBookingCode(phone, from);
    await page.evaluate((x) => (window as unknown as { allow: (code: string) => void }).allow(x), code);
    // the four boxes close into the tick, then the visit
    await expect(page.locator(".otp.is-right")).toBeVisible();
    await expect(page.locator("#f-code-line")).toHaveText(c.codeRight);
    await expect(booked(page)).toBeVisible();
    await expect(page.getByRole("link", { name: c.addCal })).toHaveAttribute("href", /^intent:\/\/calendar\.google\.com\//);
  });
});

test.describe("when the SMS does not go", () => {
  test("a number the provider refuses, or one of a far country: no code, nothing booked, a line under the number and the salon's phone", async ({ page }, info) => {
    // the e2e server's console refuses this number as a provider refuses a junk one (e2e/server.mjs)
    const refused = `+372 5555 05${info.project.name === "iphone" ? "34" : "32"}`;
    const day = farDay("renat", info.project.name, 42);
    await toDetails(page, "renat", day, 1);
    await fillForm(page, refused);
    const from = logMark();
    await page.getByRole("button", { name: c.book, exact: true }).click();
    const line = page.locator(".field", { has: page.locator("#f-phone") }).locator(".ferr");
    await expect(line).toHaveText(c.codeNoSms);
    await expect(page.locator("#f-phone")).toBeFocused();
    const call = page.getByRole("link", { name: c.callSalon });
    await expect(call).toBeVisible();
    await expect(call).toHaveAttribute("href", /^tel:\+/);
    await expect(codeStep(page)).toHaveCount(0);
    await expect(details(page)).toBeVisible();
    expect(bookingCode(refused, from)).toBeNull();
    await shot(page, "refused");

    // a number of a country codes do not go to: the same, its own words
    await page.locator("#f-phone").fill("+1 202 555 0123");
    await expect(line).toHaveCount(0);
    await page.getByRole("button", { name: c.book, exact: true }).click();
    await expect(line).toHaveText(c.codeCountry);
    await expect(call).toBeVisible();
    await expect(details(page)).toBeVisible();
    await expectNoSideScroll(page);
  });

  test.describe("a provider that is down", () => {
    test.use(asBarber);

    test("booked with no code step; the admin's card (phone and wide) and the barber's sheet say «номер не подтверждён»", async ({ page, browser, barber }, info) => {
      test.setTimeout(180_000);
      const day = farDay(barber.slug, info.project.name, 44);
      const staff = demoId("staff", barber.slug);
      // the e2e server's console fails for this number as a provider that is down fails for every number
      const CLIENT = "Code Fallback Client";
      const phone = `+372 5555 05${info.project.name === "iphone" ? "33" : "31"}`;
      const from = logMark();
      await toDetails(page, barber.slug, day);
      await fillForm(page, phone, CLIENT);
      await page.getByRole("button", { name: c.book, exact: true }).click();
      await expect(booked(page)).toBeVisible();
      await expect(page.locator("#f-code")).toHaveCount(0);
      expect(bookingCode(phone, from)).toBeNull();

      // the admin on a phone: the visit's sheet, under the number
      const owner = await phoneOf(browser, info, "owner");
      try {
        await owner.goto(`/admin?d=${day}&s=${staff}`);
        await hydrated(owner);
        await owner.locator(".cal:visible .cal-v", { hasText: CLIENT }).first().click();
        const s = owner.getByRole("dialog", { name: CLIENT, exact: true });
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
        await w.locator(".cal:visible .cal-v", { hasText: CLIENT }).first().click();
        const win = w.getByRole("dialog", { name: CLIENT, exact: true });
        await expect(win.getByRole("region", { name: A.win.cols.client }).locator(".vw-unconf")).toHaveText(A.vs.phoneUnconfirmed);
        await shot(w, "admin-wide");
      } finally {
        await wide.close();
      }

      // the barber's own app: his visit's sheet
      await page.goto(`/b?d=${day}`);
      await hydrated(page);
      await page.locator(".bx-cal .cal-v", { hasText: CLIENT }).click();
      const sheet = page.getByRole("dialog", { name: CLIENT, exact: true });
      await expect(sheet.locator(".vs-unconf")).toHaveText(B.vs.phoneUnconfirmed);
      await shot(page, "barber-sheet");
    });
  });
});
