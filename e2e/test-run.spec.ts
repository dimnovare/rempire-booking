import type { Page } from "@playwright/test";
import { A, asBarber, asOwner, B, expect, expectNoSideScroll, hydrated, sheet, smallTargets, test } from "./helpers";

/**
 * Staging looks like production (Dim, 17.12.2026; docs/test-run.md). The e2e
 * server is staging-like: no ALLOW_INDEXING, so the test run is on (the mail
 * guard, test numbers, TEST- invoices). Yet no screen has the «Тестовая
 * версия» line any more: not the booking pages, not the logins, not the
 * admin or the barber app, and the top bar sits at the very top. The
 * testers' «Сообщить о проблеме» is still one tap away, in quiet places:
 *
 *   - the admin on a computer: the thin row at the foot of the sidebar, in
 *     both of its modes;
 *   - the admin on a phone: the last row of «Ещё», over «Выйти»;
 *   - the barber app: a button on its «Ещё».
 *
 * A report sent is kept: Renat reads it at /admin/reports.
 */
const LINE = /Тестовая версия|Testversioon|Test version/;

/** No test line: not the old element, not its words in any language; the page's first bar at the very top. */
async function noTestLine(page: Page, bar?: string) {
  await expect(page.locator(".test-banner")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(LINE);
  if (bar) expect(Math.round((await page.locator(`${bar}:visible`).first().boundingBox())!.y)).toBe(0);
}

test.describe("the test run looks like production", () => {
  test("the booking pages and both logins: no test line", async ({ page }) => {
    await page.context().clearCookies();
    for (const url of ["/ru", "/et", "/en", "/admin/login", "/b/login"]) {
      await page.goto(url);
      await hydrated(page);
      await noTestLine(page);
    }
  });

  test.describe("the admin on a phone", () => {
    test.use(asOwner);

    test("no test line over the bars; «Сообщить о проблеме» is the last row of «Ещё», and a report is kept", async ({ page }, info) => {
      await page.goto("/admin");
      await hydrated(page);
      await noTestLine(page, ".cal-bar");
      await page.goto("/admin/more");
      await hydrated(page);
      await noTestLine(page, ".adm-top");
      const more = page.locator(".adm-more:visible");
      // the last row, in a list of its own, right over «Выйти на этом телефоне»
      const row = more.getByRole("button", { name: A.test.report });
      await expect(more.locator(".mo-row").last()).toHaveText(A.test.report);
      const out = more.getByRole("button", { name: A.more.logout });
      expect((await row.boundingBox())!.y).toBeLessThan((await out.boundingBox())!.y);
      await expectNoSideScroll(page);
      expect(await smallTargets(page)).toEqual([]);

      await row.click();
      const report = page.getByRole("dialog", { name: A.test.report });
      const text = `e2e test-run report (${info.project.name})`;
      await report.getByRole("textbox").fill(text);
      await report.getByRole("button", { name: A.test.send }).click();
      await expect(report.getByRole("status")).toHaveText(A.test.sent);
      // Renat's way to what came in: from the sheet to /admin/reports
      await report.getByRole("link", { name: new RegExp(`^${A.test.all} \\(\\d+\\)$`) }).click();
      await page.waitForURL(/\/admin\/reports$/);
      await expect(page.getByText(text)).toBeVisible();
    });
  });

  test.describe("the admin on a computer", () => {
    test.use({ ...asOwner, viewport: { width: 1440, height: 900 } });
    test.beforeEach(({}, info) => {
      test.skip(info.project.name !== "android", "one wide run is enough");
    });

    test("no test line; the sidebar's thin foot opens the report sheet from any page", async ({ page }) => {
      for (const url of ["/admin", "/admin/clients"]) {
        await page.goto(url);
        await hydrated(page);
        await noTestLine(page, ".sb");
        const sb = page.locator(".sb");
        await sb.locator(".sb-foot").getByRole("button", { name: A.test.report }).click();
        const report = page.getByRole("dialog", { name: A.test.report });
        await expect(report.getByRole("textbox")).toBeVisible();
        await report.getByRole("button", { name: A.close }).click();
        await expect(report).toHaveCount(0);
      }
    });
  });

  test.describe("the barber app", () => {
    test.use(asBarber);

    test("no test line over his day; «Сообщить о проблеме» is on «Ещё»", async ({ page }) => {
      await page.goto("/b");
      await hydrated(page);
      await noTestLine(page, ".adm-top");
      await page.goto("/b/more");
      await hydrated(page);
      await noTestLine(page, ".adm-top");
      await page.getByRole("button", { name: B.test.report }).click();
      await expect(sheet(page).getByRole("textbox")).toBeVisible();
      await sheet(page).getByRole("textbox").fill("e2e: the scanner does not see the code");
      await sheet(page).getByRole("button", { name: B.test.send }).click();
      await expect(sheet(page).getByRole("status")).toHaveText(B.test.sent);
      await sheet(page).getByRole("button", { name: B.close }).click();
      await expect(sheet(page)).toHaveCount(0);
    });
  });
});
