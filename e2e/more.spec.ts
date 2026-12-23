import path from "node:path";
import { OUT } from "./env";
import { A, asBarber, asOwner, B, expect, expectNoSideScroll, hydrated, loginByCode, nextWorkday, phoneOf, setSwitch, sheet, smallTargets, test, toast } from "./helpers";
import { ru as ruCopy } from "../src/app/b/copy.ru";
import { et } from "../src/app/b/copy.et";

/** B5 and B1 around the edges: «Ещё», the push panel without keys, the language, logging out; Renat's view. */
test.describe("«Ещё»", () => {
  test.use(asBarber);

  test("his login, push off without the server's keys, his own six kinds", async ({ page, barber }) => {
    await page.goto("/b/more");
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1, name: B.more.title })).toBeVisible();
    await expect(page.getByText(barber.email)).toBeVisible();
    const push = page.getByRole("region", { name: B.push.title });
    // the e2e server has no VAPID keys: the button is grey and does nothing
    await expect(push.getByText(B.push.notConfigured)).toBeVisible();
    await expect(push.getByRole("button", { name: B.push.enable })).toBeDisabled();
    await expect(push.getByRole("button", { name: B.push.enable })).not.toHaveClass(/adm-btn-lime/);
    const kinds = push.getByRole("switch");
    // «Праздник через месяц» since round 20 (holiday_ahead)
    await expect(kinds).toHaveCount(6);
    // round 22 (board 17): without the keys the kinds stay listed with what is chosen, greyed and not to be
    // changed, and a line says why (a kind's choice is kept by the server: tests/push.test.ts, setNotify)
    for (const k of await kinds.all()) await expect(k).toBeDisabled();
    await expect(push.getByRole("switch", { name: B.push.kinds.day_plan })).toBeChecked();
    await expect(push.getByText(B.push.kindsOff)).toBeVisible();
    await expect(push.getByRole("group", { name: B.push.kindsTitle })).toHaveAccessibleDescription(B.push.kindsOff);
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
  });

  test("«Мои расчёты» from here: his share said as his, in green (round 22, board 17)", async ({ page }) => {
    await page.goto("/b/more");
    await hydrated(page);
    await page.getByRole("link", { name: B.money.title }).click();
    await page.waitForURL((u) => u.pathname === "/b/money");
    const line = page.locator(".bx-dl dt.is-ok");
    await expect(line).toHaveText(new RegExp(`^${B.money.commission("PCT").replace("PCT", "[\\d,. /]+%")}$`));
    await expect(page.locator(".bx-dl dd.is-ok")).toBeVisible();
    // the rows add up to the total: what the clients paid went to REMPIRE's terminal and is under the sum (23.12.2026)
    const cents = (t: string) => Number(t.replace(/[^\d,−-]/g, "").replace("−", "-").replace(",", ""));
    const rows = (await page.locator(".bx-dl dd").allInnerTexts()).map(cents);
    expect(rows).toHaveLength(4);
    expect(rows[0] + rows[1] + rows[2]).toBe(rows[3]);
    await expect(page.locator(".bx-owe-more > div").first()).toContainText(B.money.client(0).split(" · ")[0]);
  });

  test("Eesti, then Русский again: the whole app follows his login", async ({ page }) => {
    await page.goto("/b/more");
    await hydrated(page);
    const lang = page.getByRole("group", { name: ruCopy.more.language });
    await lang.getByRole("button", { name: "Eesti" }).click();
    await expect(page.getByRole("heading", { level: 1, name: et.more.title })).toBeVisible();
    await page.getByRole("link", { name: et.nav.day, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: et.day.today })).toBeVisible();
    await page.goto("/b/more");
    await hydrated(page);
    await page.getByRole("group", { name: et.more.language }).getByRole("button", { name: "Русский" }).click();
    await expect(page.getByRole("heading", { level: 1, name: ruCopy.more.title })).toBeVisible();
  });
});

test.describe("logging out", () => {
  test("«Выйти» ends this phone's session", async ({ page }) => {
    await loginByCode(page, "slava@example.test");
    await page.goto("/b/more");
    await hydrated(page);
    await page.getByRole("button", { name: B.more.logout }).click();
    await page.waitForURL((u) => u.pathname === "/b/login");
    await page.goto("/b");
    await page.waitForURL((u) => u.pathname === "/b/login");
  });
});

test.describe("Renat on /b", () => {
  test.use(asOwner);

  test("picks a barber and sees his day as he does", async ({ page, barber }) => {
    await page.goto("/b/pick");
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1, name: B.pick.title })).toBeVisible();
    await expectNoSideScroll(page);
    // grouped by today (26.11): «Сегодня работают · N», «Сегодня выходной · N»; the demo's today may be anyone's day off
    const groups = await page.locator(".bx-pick .bx-gh").all();
    expect(groups.length).toBeGreaterThan(0);
    for (const g of groups) {
      const n = await g.locator("xpath=following-sibling::ul[1]/li").count();
      expect([B.pick.working(n), B.pick.offToday(n)]).toContain((await g.textContent())?.trim());
    }
    await page.getByRole("button", { name: barber.name }).click();
    await page.waitForURL((u) => u.pathname === "/b");
    await expect(page.getByRole("link", { name: B.pick.viewing(barber.name) })).toBeVisible();
    await expect(page.locator(".bx-cal .cal-v").first()).toBeVisible();
    await page.goto("/b/more");
    await expect(page.getByRole("link", { name: B.more.toAdmin })).toBeVisible();
    // Renat's own kinds: five, about the salon; on from the start as he answered (18.11): online bookings, a client's move or cancel
    const kinds = page.getByRole("region", { name: B.push.title });
    await expect(kinds.getByRole("switch", { name: B.push.kinds.own_online })).toBeChecked();
    await expect(kinds.getByRole("switch", { name: B.push.kinds.own_client })).toBeChecked();
    await expect(kinds.getByRole("switch", { name: B.push.kinds.own_request })).not.toBeChecked();
  });

  test("his change as a barber applies at once, even with «С моего ОК»", async ({ page, browser, barber }, info) => {
    const owner2 = await phoneOf(browser, info, "owner");
    await setSwitch(owner2, "time", "ask");
    try {
      await page.goto("/b/pick");
      await hydrated(page);
      await page.getByRole("button", { name: barber.name }).click();
      await page.waitForURL((u) => u.pathname === "/b");
      await page.goto("/b/time");
      await hydrated(page);
      await page.getByRole("button", { name: B.time.add.block, exact: true }).click();
      const s = sheet(page);
      await s.getByLabel(B.time.day, { exact: true }).fill(nextWorkday(barber.slug, 2));
      await s.getByLabel(B.time.start, { exact: true }).fill("19:30");
      await s.getByLabel(B.time.end, { exact: true }).fill("19:45");
      await s.getByLabel(B.time.note).fill("E2E от Рената");
      // the admin is not asked: «Сохранить», not «Отправить Ренату»
      await s.getByRole("button", { name: B.time.save, exact: true }).click();
      await expect(toast(page)).toHaveText(B.time.saved);
      const all = page.getByRole("button", { name: /^Показать всё/ });
      if (await all.count()) await all.click();
      await page.getByRole("button", { name: new RegExp(`^${B.time.remove}: ${B.time.add.block}, .*19:30`) }).click();
      await page.getByRole("button", { name: B.time.removeYes }).click();
      await expect(toast(page)).toHaveText(B.time.removed);
    } finally {
      await setSwitch(owner2, "time", "now");
      await owner2.context().close();
    }
  });

  test("«Запросы» on his phone: no sideways scroll, big enough to tap", async ({ page }) => {
    await page.goto("/admin/requests");
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1, name: A.req.title })).toBeVisible();
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
  });
});

test.describe("«Найти раздел» on the owner's «Ещё» (round 22, board 18)", () => {
  test.use(asOwner);

  test("typing lists the pages with their groups, ё = е; guesses apart; nothing found offers the nearest; ✕ and «Показать все разделы» bring the tiles back", async ({ page }) => {
    const M = A.more;
    await page.goto("/admin/more");
    await hydrated(page);
    const more = page.locator(".adm-more:visible");
    const field = more.getByRole("searchbox", { name: M.find });
    await expect(field).toHaveAttribute("placeholder", M.find);
    // above who is signed in and the tiles
    expect((await field.boundingBox())!.y).toBeLessThan((await more.locator(".mo-who").boundingBox())!.y);
    expect((await field.boundingBox())!.height).toBeGreaterThanOrEqual(42);

    // the board's «счёт»: «Счета» (the tab) and the section's own pages, the typed part in bold
    await field.fill("счёт");
    const hits = more.getByRole("list", { name: M.findResults }).getByRole("listitem");
    const pages = ["desk", "receivers", "items", "commission", "reports", "settings"].map((k) => A.inv.menu[k]);
    await expect(hits.locator(".mo-hit-name")).toHaveText([A.nav.invoices, ...pages]);
    await expect(hits.locator("small:visible")).toHaveText([M.findTab, ...pages.map(() => A.nav.invoices)]);
    await expect(hits.first().locator(".mo-hit-name mark")).toHaveText("Счет");
    await expect(hits.nth(1).locator("small mark")).toHaveText("Счет");
    await expect(more.locator(".mo-find-n")).toHaveText(M.findCount(7));
    // the page under the field steps aside
    await expect(more.locator(".mo-who")).toBeHidden();
    await expect(more.locator(".mo-tiles:visible")).toHaveCount(0);
    await expect(more.getByRole("button", { name: M.logout })).toBeHidden();
    // ё = е, any case
    await field.fill("СЧЕТ");
    await expect(hits).toHaveCount(7);
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
    await page.screenshot({ path: path.join(OUT, "screens", `${test.info().project.name}-more-find.png`) });
    // ✕ brings the tiles back, with the folds as they were
    await more.getByRole("button", { name: M.findClear }).click();
    await expect(field).toHaveValue("");
    await expect(more.locator(".mo-who")).toBeVisible();
    await expect(more.getByRole("list", { name: M.findResults })).toHaveCount(0);

    /* ---- forgiving (Dim's review of board 18): the guesses under «Возможно, вы искали», with what led to each ---- */
    const guesses = more.getByRole("list", { name: M.findMaybe }).getByRole("listitem");
    const shotOf = (name: string) => page.screenshot({ path: path.join(OUT, "screens", `${test.info().project.name}-more-find-${name}.png`) });
    // a slip: «счот» is «Счета»
    await field.fill("счот");
    await expect(more.getByRole("heading", { name: M.findMaybe })).toBeVisible();
    await expect(more.getByRole("list", { name: M.findResults })).toHaveCount(0);
    await expect(guesses.first().locator(".mo-hit-name")).toHaveText(A.nav.invoices);
    await shotOf("typo");
    // the other keyboard: «cxtn» is «счет», said once above the guesses; each row its group alone, the part in bold
    await field.fill("cxtn");
    await expect(more.locator(".mo-layout")).toHaveText(M.findLayout("счет"));
    await expect(guesses.first().locator(".mo-hit-name")).toHaveText(A.nav.invoices);
    await expect(guesses.first().locator(".mo-hit-name mark")).toHaveText("Счет");
    await expect(guesses.locator(".mo-why")).toHaveCount(0);
    await expect(guesses.nth(1).locator("small:visible")).toHaveText(A.nav.invoices);
    await shotOf("layout");
    // people's own words: «деньги» leads to «Счета», the word in grey; no other keyboard said
    await field.fill("деньги");
    await expect(guesses.first().locator(".mo-hit-name")).toHaveText(A.nav.invoices);
    await expect(more.locator(".mo-layout")).toHaveCount(0);
    await expect(guesses.first().locator(".mo-why:visible")).toContainText("«деньги»");
    // the other languages: «Settings» finds «Настройки» and the settings' pages
    await field.fill("settings");
    await expect(guesses.first().locator(".mo-hit-name")).toHaveText(A.inv.menu.settings);
    await expect(guesses.first().locator(".mo-why:visible")).toContainText("Settings");
    await field.fill("деньги");
    await expectNoSideScroll(page);
    await shotOf("word");

    // nothing at all: it says so, and offers the nearest pages, not as guesses; «Показать все разделы» brings the tiles back
    await field.fill("zzz");
    await expect(more.getByText(M.findNone("zzz"))).toBeVisible();
    await expect(more.getByText(M.findHow)).toBeVisible();
    await expect(more.getByRole("heading", { name: M.findMaybe })).toHaveCount(0);
    await expect(more.getByRole("heading", { name: M.findNear })).toBeVisible();
    const near = more.getByRole("list", { name: M.findNear }).getByRole("listitem");
    await expect(near).toHaveCount(4);
    await expect(near.locator(".mo-hit-name")).toHaveText([A.nav.calendar, A.nav.clients, A.nav.analytics, A.nav.invoices]);
    await shotOf("none");
    await more.getByRole("button", { name: M.findAll }).click();
    await expect(field).toHaveValue("");
    await expect(more.locator(".mo-tiles").first()).toBeVisible();
    // two letters guess nothing: no answer is just that
    await field.fill("zz");
    await expect(more.getByText(M.findNone("zz"))).toBeVisible();
    await expect(guesses).toHaveCount(0);
    await more.getByRole("button", { name: M.findAll }).click();

    // a wide screen has no bottom bar: a tab's row says no «вкладка внизу» there, «Основные показатели» says «Отчёты»
    const phone = page.viewportSize()!;
    await page.setViewportSize({ width: 1280, height: 900 });
    await field.fill("счёт");
    await expect(hits.first().locator(".mo-hit-name")).toHaveText(A.nav.invoices);
    await expect(hits.first().locator("small:visible")).toHaveCount(0);
    await expect(hits.nth(1).locator("small:visible")).toHaveText(A.nav.invoices);
    await field.fill("показат");
    await expect(hits.first().locator("small:visible")).toHaveText(A.nav.reports);
    await expect(more.getByText(M.findTab, { exact: false })).toBeHidden();
    await page.setViewportSize(phone);
    await expect(hits.first().locator("small:visible")).toHaveText(M.findTabOf(A.nav.reports));
    await more.getByRole("button", { name: M.findClear }).click();

    // a row that opens over the page: «Язык»
    await field.fill("язык");
    await hits.first().click();
    const lang = page.getByRole("dialog", { name: M.language });
    await expect(lang.getByRole("button", { name: "Русский" })).toHaveAttribute("aria-pressed", "true");
    await lang.getByRole("button", { name: A.close, exact: true }).click();
    await expect(lang).toHaveCount(0);
    // a page opens as its tile does; a name found as it is typed brings no guesses with it
    await field.fill("получат");
    await expect(hits).toHaveCount(1);
    await expect(guesses).toHaveCount(0);
    await hits.first().click();
    await page.waitForURL(/\/admin\/invoices\/receivers$/);
  });
});
