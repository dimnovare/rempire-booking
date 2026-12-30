import type { Browser, Page } from "@playwright/test";
import { COPY } from "../src/lib/i18n";
import { demoId, expect, hydrated, logMark, passBookingCode, postBooking, tallinnDate, test } from "./helpers";

/**
 * A page left open and looked at again (docs/client-app.md, «A page left
 * open»; stay-fresh.tsx). An app on the home screen stays open for days: a
 * visit the salon cancelled meanwhile must not go on standing there. Each
 * visit here is cancelled somewhere else (its link, in another browser),
 * and the page hears that it is on the screen again.
 *
 * Without a network the page stays as it was; the steps of a booking being
 * made are never touched.
 */
const c = COPY.ru;
const SERVICE = demoId("service", "clip");
const STAFF = demoId("staff", "milena");

/** A visit booked by this browser, by the page's own request: its link. */
async function bookFar(page: Page, phone: string, from: number): Promise<string> {
  const res = await page.request.get(`/api/slots?services=${SERVICE}&staff=${STAFF}&from=${tallinnDate(from)}&days=14`);
  const { days } = (await res.json()) as { days: { s: [number, string, number][] }[] };
  const [at, , extraCents] = days.flatMap((d) => d.s)[0];
  const booked = await postBooking(page.request, `come-back-${phone.replace(/\D/g, "")}-${Date.now()}`, {
    serviceIds: [SERVICE],
    staffId: STAFF,
    startsAt: new Date(at).toISOString(),
    extraCents,
    name: "Come Back Client",
    phone,
    email: "",
    comment: "",
    locale: "ru",
  });
  expect(booked.status()).toBe(201);
  return new URL(((await booked.json()) as { manageUrl: string }).manageUrl, "https://x").pathname;
}

/** The visit cancelled by its link in another browser. */
async function cancelElsewhere(browser: Browser, link: string): Promise<void> {
  const other = await browser.newContext();
  const page = await other.newPage();
  await page.goto(link);
  await hydrated(page);
  await page.getByRole("button", { name: c.cancel }).click();
  await page.getByRole("button", { name: c.cancelYes }).click();
  await expect(page.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);
  await other.close();
}

/** The app is on the screen again (a browser under test never goes to the background by itself). */
const comeBack = (page: Page) => page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));

/** new to the salon (+372 5555 09xx are the demo's own clients): only then does the booking's code sign him in */
const phoneFor = (project: string, n: number) => `+372 5555 04${project === "iphone" ? 6 : 5}${n}`;

test("the visit's page: cancelled meanwhile, it says so; without a network it stays", async ({ page, browser, context }, info) => {
  const link = await bookFar(page, phoneFor(info.project.name, 0), 36);
  await page.goto(link);
  await hydrated(page);
  await expect(page.getByRole("button", { name: c.cancel })).toBeVisible();
  await cancelElsewhere(browser, link);

  // no network: both tries fail, and the visit he can read stays
  await context.setOffline(true);
  await comeBack(page);
  await page.waitForTimeout(4500);
  await expect(page.locator(".vb .vb-when")).toBeVisible();
  await expect(page.getByRole("button", { name: c.cancel })).toBeVisible();
  await context.setOffline(false);

  await comeBack(page);
  await expect(page.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);
  await expect(page.getByRole("button", { name: c.cancel })).toHaveCount(0);
  // what he saved in his calendar only he can delete
  await expect(page.getByText(c.calOff)).toBeVisible();
});

test("a visit cancelled a moment ago does not flash on the start; one this device alone remembers comes back", async ({ page, browser, context }, info) => {
  const link = await bookFar(page, phoneFor(info.project.name, 3), 44);
  const remember = () =>
    page.evaluate((url) => localStorage.setItem("rempire-booking:visit", JSON.stringify({ url, start: Date.now() + 864e5, end: Date.now() + 9e7, staffId: "x", services: [] })), link);
  await page.goto("/ru/privacy");
  await remember();
  // its cookie gone: the device's memory is all there is; the card comes as the visit stands, not as remembered
  const jar = await context.cookies();
  await context.clearCookies();
  await page.goto("/ru");
  await expect(page.locator(".next")).toHaveAttribute("href", link);
  await expect(page.locator(".next")).toContainText("Milena");

  await context.addCookies(jar);
  await cancelElsewhere(browser, link);
  await remember();
  await page.addInitScript(() => {
    new MutationObserver(() => document.querySelector(".next") && ((window as unknown as { flashed: boolean }).flashed = true)).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/ru");
  await hydrated(page);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("rempire-booking:visit"))).toBeNull();
  expect(await page.evaluate(() => (window as unknown as { flashed?: boolean }).flashed ?? false)).toBe(false);
});

test("the goodbye after «Добавить в календарь» waits for him to come back from the calendar, and offers it again", async ({ page }, info) => {
  const phone = phoneFor(info.project.name, 4);
  await page.goto(`/ru?b=milena&s=${SERVICE}`);
  await hydrated(page);
  await page.locator(".slots .slot").first().click();
  await page.getByRole("button", { name: new RegExp(`^${c.cont}`) }).click();
  await page.locator("#f-name").fill("Come Back Client");
  await page.locator("#f-phone").fill(phone);
  await page.locator("#f-consent").click();
  const from = logMark();
  await page.getByRole("button", { name: c.book, exact: true }).click();
  await passBookingCode(page, phone, from, c);
  await expect(page.getByRole("heading", { level: 1, name: c.booked })).toBeVisible();

  // the calendar app comes over the page: neither it nor the file is opened here
  await page.evaluate(() => {
    document.addEventListener("click", (e) => (e.target as Element).closest?.("a") && e.preventDefault());
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (window as unknown as { away?: boolean }).away ? "hidden" : "visible" });
  });
  const away = (on: boolean) => page.evaluate((v) => ((window as unknown as { away: boolean }).away = v, void document.dispatchEvent(new Event("visibilitychange"))), on);
  const add = page.getByRole("link", { name: c.addCal });
  const href = await add.getAttribute("href");
  await add.click();
  await away(true);
  const bye = page.getByRole("heading", { level: 1, name: c.byeTitle("Come") });
  await expect(bye).toBeVisible();
  // longer than the goodbye lasts
  await page.waitForTimeout(8000);
  await expect(bye).toBeVisible();
  await away(false);
  await page.waitForTimeout(3000);
  await expect(bye).toBeVisible();
  await expect(page.getByRole("link", { name: c.calAgain[1] })).toHaveAttribute("href", href!);
  // then the start by itself, with the visit on it
  await expect(page.locator(".next")).toBeVisible({ timeout: 8000 });
});

test("the client's pages come whole: no empty frame first", async ({ page }, info) => {
  const link = await bookFar(page, phoneFor(info.project.name, 5), 45);
  for (const path of ["/ru", "/ru/about", "/ru/barber/milena", "/ru/me", "/ru/me/notifications", link, `${link}/move`]) {
    const res = await page.request.get(path);
    expect(res.status(), path).toBe(200);
    // React's marks of a part that comes later
    expect(await res.text(), path).not.toMatch(/id="[BS]:0"/);
  }
});

test("«Ваш визит» on the first screen and «Мои записи» go with a visit cancelled meanwhile", async ({ page, browser }, info) => {
  const phone = phoneFor(info.project.name, 1);
  const second = await bookFar(page, phone, 41);
  const first = await bookFar(page, phone, 40);
  // the card by the visit's own link: the one booked last
  await page.goto("/ru");
  await hydrated(page);
  await expect(page.locator(".next")).toHaveAttribute("href", first);
  await cancelElsewhere(browser, first);
  await comeBack(page);
  await expect(page.locator(".next")).toHaveCount(0);

  // the card of a client signed in: no visit of this browser's own is ahead any more, one of his number is
  await page.goto("/ru");
  await hydrated(page);
  await expect(page.locator(".next")).toHaveAttribute("href", /^\/ru\/me\/visit\/[0-9a-f-]{36}$/);
  const list = await page.context().newPage();
  await list.goto("/ru/me");
  await hydrated(list);
  await expect(list.getByRole("button", { name: c.me.cancel, exact: true })).toHaveCount(1);
  await cancelElsewhere(browser, second);
  await comeBack(page);
  await expect(page.locator(".next")).toHaveCount(0);
  await comeBack(list);
  await expect(list.getByText(c.me.none)).toBeVisible();
});

test("a booking being made stays as it is; «Вы записаны» gives way to the visit's page once it is cancelled", async ({ page, browser }, info) => {
  const phone = phoneFor(info.project.name, 2);
  await page.goto(`/ru?b=milena&s=${SERVICE}`);
  await hydrated(page);
  await page.locator(".slots .slot").first().click();
  await page.getByRole("button", { name: new RegExp(`^${c.cont}`) }).click();
  await page.locator("#f-name").fill("Come Back Client");
  await page.locator("#f-phone").fill(phone);
  await page.locator("#f-consent").click();
  await comeBack(page);
  await page.waitForTimeout(1200);
  await expect(page.locator("#f-name")).toHaveValue("Come Back Client");
  await expect(page.locator("#f-consent")).toHaveAttribute("aria-checked", "true");

  const from = logMark();
  await page.getByRole("button", { name: c.book, exact: true }).click();
  await passBookingCode(page, phone, from, c);
  const booked = page.getByRole("heading", { level: 1, name: c.booked });
  await expect(booked).toBeVisible();
  // as it was: the confirmation stays
  await comeBack(page);
  await page.waitForTimeout(1200);
  await expect(booked).toBeVisible();

  const link = await page.evaluate(() => JSON.parse(localStorage.getItem("rempire-booking:visit") ?? "null").url as string);
  await cancelElsewhere(browser, link);
  await comeBack(page);
  await page.waitForURL((u) => u.pathname === link);
  await expect(page.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);
});
