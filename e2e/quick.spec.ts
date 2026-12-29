import type { Page } from "@playwright/test";
import { asBarber, B, expect, hydrated, nextWorkday, sheet, test, toast } from "./helpers";

/**
 * A visit answers a tap at once (Dim, 29.12.2026: the calmer page was right,
 * but «seems to lag a bit and does not feel very fluid»): a status shows
 * before the server has it, opening his own visit asks the server for
 * nothing, a colleague's page stands there while the rest is on its way,
 * and a sheet that goes down is out of the way of the next tap.
 *
 * What the page asks of the server is held back here, as on a slow phone.
 */
async function slow(page: Page) {
  let hold = false;
  let fail = false;
  let asked = 0;
  let free: (() => void)[] = [];
  await page.route("**/b**", async (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    // the year's holidays, which the day asks for by itself, are not about a visit
    if (!/^\[\d{4}\]$/.test(r.request().postData() ?? "")) asked++;
    if (hold) await new Promise<void>((go) => free.push(go));
    return fail ? r.abort() : r.continue();
  });
  return {
    asked: () => asked,
    hold: () => void (hold = true),
    go: ({ failing = false } = {}) => {
      hold = false;
      fail = failing;
      for (const f of free) f();
      free = [];
    },
    well: () => void (fail = false),
  };
}

const chip = (page: Page, name: string) => sheet(page).getByRole("group", { name: B.vs.status }).getByRole("button", { name, exact: true });
const lit = (page: Page, name: string) => expect(chip(page, name)).toHaveAttribute("aria-pressed", "true", { timeout: 1000 });
const inHead = (page: Page, name: string) => sheet(page).getByRole("button", { name, exact: true });

test.describe("a visit answers at once", () => {
  // without the app's own worker, or Safari's requests go past `slow`
  test.use({ ...asBarber, serviceWorkers: "block" });

  test("his own: no waiting to open, a status shows before it is written, the last one counts, a lost one goes back", async ({ page, barber }) => {
    const net = await slow(page);
    await page.goto(`/b?d=${nextWorkday(barber.slug)}`);
    await hydrated(page);
    const card = page.locator(".bx-cal .cal-v", { hasText: "Demo client" }).first();
    const before = net.asked();
    net.hold();
    await card.click();
    await expect(sheet(page).locator(".vs-counts")).toContainText(/\d/);
    expect(net.asked()).toBe(before);

    // «Пришёл»: lime, and nothing to move or cancel any more, though the server has not answered
    await chip(page, B.vs.chips.arrived).click();
    await lit(page, B.vs.chips.arrived);
    await expect(inHead(page, B.vs.move)).toHaveCount(0);
    await expect(toast(page)).toHaveCount(0);
    // changed his mind twice: only the last one is written after it
    await chip(page, B.vs.chips.no_show).click();
    await chip(page, B.vs.chips.confirmed).click();
    await lit(page, B.vs.chips.confirmed);
    await expect(inHead(page, B.vs.move)).toBeVisible();
    net.go();
    await expect(toast(page)).toHaveText(B.vs.chips.confirmed);
    await lit(page, B.vs.chips.confirmed);
    expect(net.asked()).toBe(before + 2);

    // no connection: it goes back to what is written, and says so
    net.go({ failing: true });
    await chip(page, B.vs.chips.arrived).click();
    await expect(toast(page)).toHaveText(B.vs.error);
    await lit(page, B.vs.chips.confirmed);
    net.well();
    await page.reload();
    await hydrated(page);
    await card.click();
    await lit(page, B.vs.chips.confirmed);
    await chip(page, B.vs.chips.booked).click();
    await expect(toast(page)).toHaveText(B.vs.chips.booked);
  });

  test("a colleague's: its page is there while the rest is on its way, and what was pressed meanwhile opens", async ({ page, barber }) => {
    const net = await slow(page);
    await page.goto(`/b?d=${nextWorkday(barber.slug)}`);
    await hydrated(page);
    await page.getByRole("button", { name: B.salon.all, exact: true }).click();
    const other = page.locator(".bx-cal.is-salon .cal-v.is-other", { hasText: "Demo client" }).first();
    await expect(other).toBeVisible();
    net.hold();
    await other.click();
    const s = sheet(page);
    // what his block says: who, when, which service, where it stands; no price made up meanwhile
    await expect(s.locator(".vs-visit, .vs-head, .vs-top").first()).toBeVisible();
    await expect(s).toContainText("Demo client");
    await expect(s.locator(".vs-line")).not.toHaveCount(0);
    await expect(s.locator(".vs-total b")).not.toContainText("€");
    await expect(s).not.toContainText("0 €");
    await s.getByRole("button", { name: B.vs.edit, exact: true }).click();
    await expect(sheet(page)).toHaveCount(1);
    net.go();
    // the window he asked for, and the page under it whole
    await expect(page.locator(".vs-sheet.ev")).toBeVisible();
    await expect(page.locator(".vs-visit .vs-total b")).toContainText("€");
  });

  test("a sheet that goes down is out of the way: the next tap is the day's, and nothing of it stays", async ({ page, barber }) => {
    await page.goto(`/b?d=${nextWorkday(barber.slug)}`);
    await hydrated(page);
    const card = page.locator(".bx-cal .cal-v", { hasText: "Demo client" }).first();
    await card.click();
    await expect(sheet(page)).toBeVisible();
    // all of it in one go, in the page itself: the movement is over in a fifth of a second
    const seen = await page.evaluate(async (close) => {
      const visit = [...document.querySelectorAll<HTMLElement>(".bx-cal .cal-v")].find((v) => v.textContent?.includes("Demo client"))!;
      document.querySelector<HTMLElement>(`[role=dialog] [aria-label="${close}"]`)!.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const b = visit.getBoundingClientRect();
      const left = document.querySelector(".is-leaving");
      const out = {
        going: !!left,
        hidden: left?.getAttribute("aria-hidden"),
        dialogs: document.querySelectorAll("[role=dialog]").length,
        tap: visit.contains(document.elementFromPoint(b.left + b.width / 2, b.top + Math.min(20, b.height / 2))),
        scrolls: getComputedStyle(document.body).overflow !== "hidden",
      };
      visit.click();
      return out;
    }, B.vs.close);
    expect(seen).toEqual({ going: true, hidden: "true", dialogs: 0, tap: true, scrolls: true });
    // opened again while the first one was still going
    await expect(sheet(page)).toHaveCount(1);
    await expect(page.locator(".is-leaving")).toHaveCount(0);
    await expect(sheet(page)).toBeVisible();
    await inHead(page, B.vs.close).click();
    await expect(page.locator(".vs-sheet, .is-leaving")).toHaveCount(0);
  });
});
