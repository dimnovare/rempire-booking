import type { Page } from "@playwright/test";
import { asBarber, B, expect, expectNoSideScroll, hydrated, phoneOf, sheet, smallTargets, tallinnDate, test, workdayFrom } from "./helpers";
import { MARK_WORDS } from "../src/lib/client-marks-text";

/**
 * The salon's blacklist (Renat, 23.12.2026): a barber adds a client with a
 * reason from his card; his day, the visit and Renat's phone show it; Renat
 * takes him off. Each phone has a client and a day of its own, and cancels
 * the visit again.
 */
const W = MARK_WORDS.ru;
const REASON = "Не пришёл два раза, не предупредил";

test.describe("the blacklist", () => {
  test.use(asBarber);

  test("a barber adds a client; the day, the visit and the owner's phone say so; the owner takes him off", async ({ page, browser, barber }, info) => {
    const iphone = info.project.name === "iphone";
    const date = workdayFrom(barber.slug, tallinnDate(iphone ? 41 : 38));
    const who = `Marks ${info.project.name}`;
    const tile = (p: Page) => p.locator(".cal-v:visible", { hasText: who });

    await page.goto(`/b?d=${date}`);
    await hydrated(page);
    await page.getByRole("button", { name: B.book.new }).click();
    const s = page.getByRole("dialog", { name: B.book.new });
    await s.getByRole("group", { name: B.book.services }).getByRole("button").first().click();
    await s.getByRole("group", { name: B.book.time }).getByRole("button").first().click();
    await s.getByLabel(B.book.name, { exact: true }).fill(who);
    await s.locator('input[type="tel"]').fill(iphone ? "+372 5555 0498" : "+372 5555 0497");
    await s.getByRole("button", { name: B.book.book, exact: true }).click();
    await expect(tile(page)).toBeVisible();
    await expect(tile(page).locator(".cm-tag")).toHaveCount(0);

    // his card: the reason is asked, and a card without one cannot be sent
    await tile(page).click();
    await page.locator(".vs-card").click();
    await page.getByRole("button", { name: W.add }).click();
    await expect(page.getByRole("button", { name: W.go, exact: true })).toBeDisabled();
    await page.getByLabel(W.reason).fill(REASON);
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
    await page.getByRole("button", { name: W.go, exact: true }).click();
    await expect(sheet(page).locator(".cm-band")).toContainText(REASON);
    await expect(page.getByRole("button", { name: W.remove })).toBeVisible();

    // his day and the visit
    await page.goto(`/b?d=${date}`);
    await hydrated(page);
    await expect(tile(page).locator(".cm-tag")).toBeVisible();
    await tile(page).click();
    await expect(page.locator(".cm-band:visible")).toContainText(REASON);

    const owner = await phoneOf(browser, info, "owner");
    try {
      await owner.goto(`/admin?d=${date}`);
      await hydrated(owner);
      await tile(owner).click();
      await expect(owner.locator(".cm-band")).toContainText(REASON);
      await owner.locator(".vs-card").click();
      await owner.waitForURL(/\/admin\/clients\//);
      await hydrated(owner);
      await owner.getByRole("button", { name: W.remove }).click();
      await owner.getByRole("button", { name: W.removeYes }).click();
      await expect(owner.getByRole("button", { name: W.add })).toBeVisible();
      await expect(owner.locator(".cm-band:visible")).toHaveCount(0);
      // back in the journal nothing of it is left either
      await owner.goBack();
      await expect(tile(owner)).toBeVisible();
      await expect(tile(owner).locator(".cm-tag")).toHaveCount(0);
      await expect(owner.locator(".cm-band:visible")).toHaveCount(0);
    } finally {
      await owner.context().close();
    }

    // and the visit cancelled, so his day is as the other specs expect it
    await page.goto(`/b?d=${date}`);
    await hydrated(page);
    await expect(tile(page).locator(".cm-tag")).toHaveCount(0);
    await tile(page).click();
    await page.getByRole("button", { name: B.vs.cancelVisit }).click();
    const ask = page.getByRole("dialog", { name: B.book.cancelTitle });
    await ask.getByRole("button", { name: B.book.reasons[2] }).click();
    await ask.getByRole("button", { name: B.book.cancelGo }).click();
    await expect(tile(page)).toHaveCount(0);
  });
});
