import path from "node:path";
import type { Page } from "@playwright/test";
import { PRESETS } from "../src/lib/auth/rights-catalogue";
import { OUT } from "./env";
import { A, asOwner, expect, hydrated, loginByCode, test } from "./helpers";

/**
 * «Найти раздел» at the top of the sidebar from 900px (round 22, board 18;
 * src/app/admin/(app)/side-find.tsx): a computer has no «Ещё», so the search
 * is here, with Ctrl+K and «/». The same pages, ranking and guesses as a
 * phone's «Ещё» (e2e/more.spec.ts), and never a page the login cannot open.
 */
const M = A.more;
const WIDE = { width: 1440, height: 900 };
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(OUT, "screens", `${name}.png`) });
const field = (page: Page) => page.locator(".sb").getByRole("combobox", { name: M.find });
const pop = (page: Page) => page.locator(".sb .sf-pop");
const options = (page: Page) => pop(page).getByRole("option");
/** Focus on the page, in no field. */
const away = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

test.describe("«Найти раздел» in the sidebar", () => {
  test.use({ ...asOwner, viewport: WIDE });

  test("Ctrl+K and «/» come to the field; «счот» finds «Счета», Enter opens it; the arrows move, Esc closes and clears", async ({ page }, info) => {
    test.skip(info.project.name !== "android", "one wide run is enough");
    await page.goto("/admin/clients");
    await hydrated(page);
    const input = field(page);
    // at the top of the sidebar, under its head, with the shortcut inside
    await expect(input).toHaveAttribute("placeholder", M.find);
    await expect(input).toHaveAttribute("aria-keyshortcuts", "Control+K Meta+K /");
    await expect(page.locator(".sb .sf-kbd")).toHaveText("Ctrl K");
    const [head, box] = [(await page.locator(".sb-head").boundingBox())!, (await page.locator(".sb .sf").boundingBox())!];
    expect(Math.round(box.y - (head.y + head.height))).toBe(0);
    // a 36px field, the text inside it (the admin's 48px fields are a phone's)
    const [wrap, text] = [(await page.locator(".sb .sf-field").boundingBox())!, (await input.boundingBox())!];
    expect(Math.round(wrap.height)).toBe(36);
    expect(text.y).toBeGreaterThanOrEqual(wrap.y);
    expect(text.y + text.height).toBeLessThanOrEqual(wrap.y + wrap.height + 0.5);
    await shot(page, `${info.project.name}-side-find`);

    // Ctrl+K from the page
    await away(page);
    await page.keyboard.press("Control+k");
    await expect(input).toBeFocused();
    // «счот»: a slip, «Счета» the first guess, moved to already
    await page.keyboard.type("счот");
    await expect(input).toHaveAttribute("aria-expanded", "true");
    await expect(pop(page).getByText(M.findMaybe)).toBeVisible();
    await expect(options(page).first().locator(".sf-name")).toHaveText(A.nav.invoices);
    await expect(options(page).first()).toHaveAttribute("aria-selected", "true");
    // a tab's group is a phone's: no «вкладка внизу» on a wide screen
    await expect(pop(page).getByText(M.findTab)).toHaveCount(0);
    await shot(page, `${info.project.name}-side-find-typo`);
    // the arrows move, round the ends
    await page.keyboard.press("ArrowDown");
    await expect(options(page).nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(input).toHaveAttribute("aria-activedescendant", (await options(page).nth(1).getAttribute("id"))!);
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(options(page).last()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    // Enter opens the page moved to
    await page.keyboard.press("Enter");
    await page.waitForURL((u) => u.pathname === "/admin/invoices");

    // «/» from the page; Esc closes and clears
    await page.goto("/admin/clients");
    await hydrated(page);
    await away(page);
    await page.keyboard.press("/");
    await expect(field(page)).toBeFocused();
    await page.keyboard.type("cxtn");
    // the other keyboard, said once above the guesses
    await expect(pop(page).locator(".sf-layout")).toHaveText(M.findLayout("счет"));
    await expect(pop(page).locator(".sf-why")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(field(page)).toHaveValue("");
    await expect(pop(page)).toHaveCount(0);
    await expect(field(page)).not.toBeFocused();

    // a page's own word, in grey; a click opens it
    await field(page).fill("логотип");
    await expect(options(page).first().locator(".sf-name")).toHaveText(A.nav.brand);
    await expect(options(page).first().locator(".sf-why")).toContainText("«логотип»");
    // nothing: the nearest pages, not as guesses; «Показать все разделы» opens the sidebar's menu
    await field(page).fill("zzz");
    await expect(pop(page).getByText(M.findNone("zzz"))).toBeVisible();
    await expect(pop(page).getByText(M.findMaybe)).toHaveCount(0);
    await expect(page.getByRole("listbox", { name: M.findNear })).toBeVisible();
    await expect(options(page)).toHaveCount(4);
    await shot(page, `${info.project.name}-side-find-none`);
    await pop(page).getByRole("button", { name: M.findAll }).click();
    await expect(pop(page)).toHaveCount(0);
    await expect(page.locator(".sb.is-menu")).toBeVisible();
    // a click on a page opens it
    await field(page).fill("отзыв");
    await options(page).first().click();
    await page.waitForURL((u) => u.pathname === "/admin/reviews");
  });

  test("in «Счета»'s own sidebar too: Ctrl+K and «клиенты» open «Клиенты»; «Показать все разделы» goes back to the salon's menu", async ({ page }, info) => {
    test.skip(info.project.name !== "android", "one wide run is enough");
    await page.goto("/admin/invoices");
    await hydrated(page);
    // under the section's head, its pages under it
    const side = page.locator(".sb.iv-side");
    const [head, box] = [(await side.locator(".iv-brand").boundingBox())!, (await side.locator(".sf").boundingBox())!];
    expect(Math.round(box.y - (head.y + head.height))).toBe(0);
    await expect(side.getByRole("combobox", { name: M.find })).toBeVisible();
    await away(page);
    await page.keyboard.press("Control+k");
    await expect(field(page)).toBeFocused();
    await page.keyboard.type("клиенты");
    await expect(options(page).first().locator(".sf-name")).toHaveText(A.nav.clients);
    await expect(options(page).first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await page.waitForURL((u) => u.pathname === "/admin/clients");

    // «/» on another page of the section; nothing found: «Показать все разделы» is the salon's sidebar with every section
    await page.goto("/admin/invoices/desk");
    await hydrated(page);
    await away(page);
    await page.keyboard.press("/");
    await expect(field(page)).toBeFocused();
    await page.keyboard.type("zzz");
    await expect(options(page)).toHaveCount(4);
    await pop(page).getByRole("button", { name: M.findAll }).click();
    await page.waitForURL((u) => u.pathname === "/admin");
    await expect(page.locator(".sb.is-menu")).toBeVisible();
  });

  test("a «Ресепшн» login, with no right to «Счета», never sees it, whatever is typed", async ({ page, browser }, info) => {
    test.skip(info.project.name !== "android", "one wide run is enough");
    const email = `side-find-${info.project.name}@example.test`;
    await page.goto("/admin/account");
    await hydrated(page);
    if (!(await page.getByRole("link", { name: `${A.rights.open}: ${email}` }).count())) {
      await page.getByRole("button", { name: A.account.addUser }).click();
      const dw = page.getByRole("dialog", { name: A.account.newLogin });
      await dw.locator('input[type="email"]').fill(email);
      await dw.getByRole("radio", { name: new RegExp(`^${PRESETS.RC.ru}`) }).check();
      await dw.getByRole("button", { name: A.account.addUser }).click();
      await expect(dw).toHaveCount(0);
    }

    const { userAgent, deviceScaleFactor, isMobile, hasTouch, locale, timezoneId } = info.project.use;
    // its own address (TEST-NET, as e2e/rights.spec.ts): the code letter it asks for leaves the hourly limit per address to the others
    const extraHTTPHeaders = { "x-real-ip": "203.0.113.24" };
    const ctx = await browser.newContext({ viewport: WIDE, userAgent, deviceScaleFactor, isMobile, hasTouch, locale, timezoneId, extraHTTPHeaders, baseURL: info.project.use.baseURL });
    const desk = await ctx.newPage();
    try {
      await loginByCode(desk, email);
      await desk.goto("/admin");
      await hydrated(desk);
      await desk.keyboard.press("Control+k");
      await expect(field(desk)).toBeFocused();
      // what it may open is found
      await field(desk).fill("клиент");
      await expect(options(desk).first().locator(".sf-name")).toHaveText(A.nav.clients);
      // «Счета», its pages, its words, its other names, the other keyboard, a slip: none of it
      for (const q of ["счёт", "счета", "счот", "cxtn", "деньги", "касса", "инвойс", "invoices", "arved", "процент", "получател", "zzz"]) {
        await field(desk).fill(q);
        await expect(pop(desk), q).toBeVisible();
        await expect(options(desk).first(), q).toBeVisible();
        // as written, case and all: «Раздела «счета» нет» is not the page
        const texts = await options(desk).allInnerTexts();
        for (const t of texts) {
          expect(t, q).not.toContain(A.nav.invoices);
          expect(t, q).not.toContain(A.inv.menu.commission);
        }
      }
    } finally {
      await ctx.close();
    }
  });
});
