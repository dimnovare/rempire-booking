import { asOwner, expect, hydrated, squeezedIcons, strayScrollbars, test } from "./helpers";

/**
 * Every icon at its own size, and no scrollbar for a pixel (Dim 18.12): the
 * filters' funnel in «Основные показатели» was drawn 6px wide in its 32px
 * button, its padding outranking the icon button's own; the «Уведомления»
 * tabs scrolled by the 1px their underline hung out. The pages with a
 * filters' funnel or a tab row, on a phone and on a computer.
 */
const PAGES = [
  "/admin",
  "/admin/analytics",
  "/admin/schedule",
  "/admin/records",
  "/admin/messages",
  "/admin/reviews",
  "/admin/changes",
  "/admin/invoices",
  "/admin/clients",
  "/admin/dashboard",
  "/admin/notifications",
  "/admin/notifications/reminder",
  "/admin/notifications/own_client",
];

async function sweep(page: import("@playwright/test").Page) {
  const found: string[] = [];
  for (const url of PAGES) {
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    await hydrated(page);
    for (const p of await squeezedIcons(page)) found.push(`${url}: ${p}`);
    for (const p of await strayScrollbars(page)) found.push(`${url}: ${p}`);
  }
  return found;
}

test.describe("icons and scrollbars", () => {
  test.use(asOwner);

  test("on a phone: no icon squeezed, no scrollbar for a pixel", async ({ page }) => {
    expect(await sweep(page)).toEqual([]);
  });

  test.describe("on a computer", () => {
    test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });
    test("no icon squeezed, no scrollbar for a pixel", async ({ page }) => {
      expect(await sweep(page)).toEqual([]);
    });
  });
});
