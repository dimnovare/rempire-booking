import type { Page } from "@playwright/test";
import { asOwner, cutTexts, edgeTexts, expect, expectNoSideScroll, hydrated, test } from "./helpers";

/**
 * How the salon's own pages sit in their boxes, on a computer, on a tablet
 * and on a phone (Dim, 28.12.2026: «check each page in each view and on each
 * size»; what set it off was «Открыть запись» on the visit's card, whose
 * words began on the button's own line). On every page: no words at a
 * button's edge or off its middle, no words cut, nothing to scroll sideways.
 */
const PAGES = [
  "", "/more", "/account", "/analytics", "/catalogue", "/changes", "/clients", "/dashboard", "/messages", "/notifications", "/notifications/reminder", "/records", "/requests", "/reviews", "/schedule", "/services", "/staff",
  "/settings/brand", "/settings/contacts", "/settings/holidays", "/settings/online",
  "/invoices", "/invoices/commission", "/invoices/desk", "/invoices/items", "/invoices/new", "/invoices/receivers", "/invoices/reports", "/invoices/reports/receivers", "/invoices/settings",
];

const fits = async (page: Page, what: string) => {
  expect.soft(await edgeTexts(page), what).toEqual([]);
  expect.soft(await cutTexts(page), what).toEqual([]);
  await expectNoSideScroll(page);
};

for (const [width, height] of [[1440, 900], [1024, 768], [360, 740]] as const) {
  test.describe(`${width} px`, () => {
    test.use({ ...asOwner, viewport: { width, height }, isMobile: width < 700, hasTouch: width < 1100 });

    test("every page of the salon", async ({ page }, info) => {
      test.skip(info.project.name !== "android", "one browser is enough for the measures");
      test.setTimeout(180_000);
      for (const p of PAGES) {
        await page.goto(`/admin${p}`);
        await hydrated(page);
        await fits(page, `/admin${p}, ${width}px`);
      }
    });
  });
}

test.describe("a visit's card under the mouse", () => {
  test.use({ ...asOwner, viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

  test("its button has room around its words", async ({ page }, info) => {
    test.skip(info.project.name !== "android", "a computer's page: one run");
    await page.goto("/admin");
    await hydrated(page);
    await page.locator(".cal-v", { hasText: "Demo client" }).first().hover();
    const open = page.locator("[data-card] .jr-card-open");
    await expect(open).toBeVisible();
    expect(await open.evaluate((el) => [getComputedStyle(el).textAlign, el.getBoundingClientRect().height])).toEqual(["center", 36]);
    await fits(page, "the card");
  });
});
