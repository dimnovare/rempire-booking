import type { Page } from "@playwright/test";
import { asOwner, cutTexts, edgeTexts, expect, expectNoSideScroll, halfLines, hydrated, test } from "./helpers";

/**
 * How the salon's own pages sit in their boxes, on a computer, on a tablet
 * and on a phone (Dim, 28.12.2026: «check each page in each view and on each
 * size»; what set it off was «Открыть запись» on the visit's card, whose
 * words began on the button's own line). On every page: no words at a
 * button's edge or off its middle, no words cut, no sliver of a line, nothing
 * to scroll sideways.
 */
const PAGES = [
  "", "/more", "/account", "/analytics", "/catalogue", "/changes", "/clients", "/dashboard", "/messages", "/notifications", "/notifications/reminder", "/records", "/requests", "/reviews", "/schedule", "/services", "/staff",
  "/settings/brand", "/settings/contacts", "/settings/holidays", "/settings/online",
  "/invoices", "/invoices/commission", "/invoices/desk", "/invoices/items", "/invoices/new", "/invoices/receivers", "/invoices/reports", "/invoices/reports/receivers", "/invoices/settings",
];

const fits = async (page: Page, what: string) => {
  expect.soft(await edgeTexts(page), what).toEqual([]);
  expect.soft(await cutTexts(page), what).toEqual([]);
  expect.soft(await halfLines(page), what).toEqual([]);
  await expectNoSideScroll(page);
};

for (const [width, height] of [[1920, 1080], [1440, 900], [1024, 768], [360, 740]] as const) {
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

  test("a 45-minute visit says who and what, a longer one the phone too, and no line is cut", async ({ page }, info) => {
    test.skip(info.project.name !== "android", "a computer's page: one run");
    await page.goto("/admin");
    await hydrated(page);
    const seen = await page.locator(".cal-v:visible", { hasText: "Demo client" }).evaluateAll((els) =>
      els.map((el) => {
        const shown = (c: string) => (el.querySelector(c)?.getBoundingClientRect().height ?? 0) > 5;
        return { height: el.getBoundingClientRect().height, name: shown("b"), what: shown(".s"), phone: el.querySelector(".p") ? shown(".p") : null };
      }),
    );
    expect(seen.some((v) => v.height === 44)).toBe(true);
    for (const v of seen) expect(v).toEqual({ height: v.height, name: true, what: v.height >= 40, phone: v.phone === null ? null : v.height >= 51 });
  });
});

test.describe("on a phone", () => {
  test.use({ ...asOwner, viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });

  test("the hour the clock's tag lies on is hidden; a long surname keeps its line whole", async ({ page }, info) => {
    test.skip(info.project.name !== "android", "one browser is enough for the measures");
    await page.goto("/admin");
    await hydrated(page);
    // five past the second hour shown, whatever the clock says now and wherever the day begins (the demo's can begin at 0:30)
    const seen = await page.locator(".cal-gutter:visible").first().evaluate((el) => {
      const ticks = [...el.querySelectorAll<HTMLElement>(".cal-tick")].slice(0, 3);
      (el as HTMLElement).style.setProperty("--now", String(Number(ticks[1].style.getPropertyValue("--t")) + 5));
      return ticks.map((x) => getComputedStyle(x).opacity);
    });
    expect(seen).toEqual(["1", "0", "1"]);

    await page.goto("/admin/clients");
    await hydrated(page);
    await page.goto((await page.locator('a[href*="/admin/clients/"]', { hasText: "Demo client" }).filter({ visible: true }).first().getAttribute("href"))!);
    await hydrated(page);
    const title = page.locator(".cc-title:visible");
    await title.waitFor();
    const lines = () => title.evaluate((el) => {
      const [h, b] = [el.querySelector("h1")!.getBoundingClientRect(), el.querySelector("button")!.getBoundingClientRect()];
      return { under: b.top >= h.bottom, height: Math.round(h.height), over: el.scrollWidth - el.clientWidth };
    });
    expect((await lines()).under).toBe(false);
    await title.locator("h1").evaluate((el) => (el.textContent = "Aleksandr-Maksimilian Konstantinovitš"));
    const long = await lines();
    expect(long.under).toBe(true);
    expect(long.over).toBeLessThanOrEqual(0);
  });
});
