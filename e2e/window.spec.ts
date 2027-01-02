import type { Page } from "@playwright/test";
import { COPY } from "../src/lib/i18n";
import { barberOf, expect, hydrated, logMark, passBookingCode, tallinnDate, test, workdayFrom } from "./helpers";

/**
 * The booking in a window over a website's page (docs/booking-window.md):
 * the website here is a made-up page on this very address, with the one line
 * and a «Book now» link; that only the named websites may do it is
 * tests/booking-window.test.ts. Opened by its link, closed every way there
 * is, then one visit booked to the end, cancelled in its own tab, and the
 * window closes when he is back.
 *
 * Fake clients only (+372 5555 057x), on the phone's barber's days seven
 * weeks and more ahead.
 */
const c = COPY.ru;
const SITE = "/e2e-website";

async function website(page: Page, slug: string) {
  await page.route(`**${SITE}`, (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<!doctype html><meta name="viewport" content="width=device-width"><title>A website</title><script src="/booking-window.js" async></script><p style="height:1500px">Our barbers</p><a href="/ru?b=${slug}&from=site">Book now</a><p style="height:900px"></p>`,
    }),
  );
  await page.goto(SITE);
}
const book = (page: Page) => page.getByRole("link", { name: "Book now" });
const dialog = (page: Page) => page.locator("dialog");
/** The window's own page, once it answers to clicks. */
async function inside(page: Page) {
  await expect(page.frameLocator("dialog iframe").getByRole("heading", { level: 1, name: c.chooseServices })).toBeVisible();
  const frame = page.frames().find((f) => /\/window/.test(f.url()))! as unknown as Page;
  await hydrated(frame);
  return frame;
}

test("opened from a website's link and closed: the cross, Back, Esc, pulled down; the page stays where it was", async ({ page }, info) => {
  const { slug, name } = barberOf(info);
  await website(page, slug);
  const win = page.frameLocator("dialog iframe");
  const open = async () => {
    await book(page).click();
    await inside(page);
  };
  await open();
  await expect(win.locator(".win-hd")).toContainText(name);
  // the barber was chosen on the website: no way back to the list of barbers
  await expect(win.getByRole("button", { name: c.back, exact: true })).toHaveCount(0);
  const at = await page.evaluate(() => window.scrollY);
  await win.getByRole("button", { name: c.close, exact: true }).click();
  await expect(dialog(page)).toBeHidden();
  await open();
  await page.evaluate(() => setTimeout(() => history.back()));
  await expect(dialog(page)).toBeHidden();
  await open();
  await win.locator(".win-hd").press("Escape");
  await expect(dialog(page)).toBeHidden();
  await open();
  // on a phone it slides up first
  await dialog(page).evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
  const grip = (await page.locator("dialog .grip").boundingBox())!;
  const x = grip.x + grip.width / 2;
  await page.mouse.move(x, grip.y + 20);
  await page.mouse.down();
  for (const dy of [30, 60, 100, 130]) await page.mouse.move(x, grip.y + 20 + dy);
  await page.mouse.up();
  await expect(dialog(page)).toBeHidden();
  expect(new URL(page.url()).pathname).toBe(SITE);
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - at)).toBeLessThan(3);
});

test("a visit booked in the window; the calendar is asked for by the website's page; cancelled in its own tab, the window closes", async ({ page, context }, info) => {
  const { slug } = barberOf(info);
  const phone = info.project.name === "android" ? "+37255550571" : "+37255550572";
  await website(page, slug);
  await book(page).click();
  const win = page.frameLocator("dialog iframe");
  const frame = await inside(page);
  const cont = win.getByRole("button", { name: new RegExp(`^${c.cont}`) });
  await win.getByRole("checkbox").first().click();
  await cont.click();
  const date = workdayFrom(slug, tallinnDate(50));
  const label = new Intl.DateTimeFormat("ru-RU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
  const month = win.locator(".cal-month");
  await expect(month).toBeVisible();
  if ((await month.getAttribute("aria-expanded")) !== "true") await month.click();
  const day = win.locator(".cal-grid").getByRole("button", { name: label, exact: true });
  for (let i = 0; i < 3 && (await day.count()) === 0; i++) await win.getByRole("button", { name: c.nextMonth }).click();
  await day.click();
  await win.locator(".slots .slot:not([disabled])").first().click();
  await cont.click();
  await win.locator("#f-name").fill("Window Test Client");
  await win.locator("#f-phone").fill(phone);
  await win.locator("#f-consent").click();
  const from = logMark();
  await win.getByRole("button", { name: c.book, exact: true }).click();
  await passBookingCode(frame, phone, from, c);
  await expect(win.getByRole("heading", { level: 1, name: c.booked })).toBeVisible();

  // the file, or Google Calendar: never loaded into the window itself
  await expect(win.getByRole("link", { name: c.addCal })).toHaveAttribute("target", "_top");

  const [tab] = await Promise.all([context.waitForEvent("page"), win.getByRole("link", { name: c.changeCancel }).click()]);
  await tab.getByRole("button", { name: c.cancel, exact: true }).click();
  await tab.getByRole("button", { name: c.cancelYes, exact: true }).click();
  await expect(tab.getByText(c.cancelledLead)).toBeVisible();
  await tab.close();
  await frame.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))).catch(() => {});
  await expect(dialog(page)).toBeHidden();
  expect(new URL(page.url()).pathname).toBe(SITE);
});
