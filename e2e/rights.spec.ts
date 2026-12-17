import path from "node:path";
import type { Page } from "@playwright/test";
import { GROUPS, PRESETS, rightDef } from "../src/lib/auth/rights-catalogue";
import { OUT } from "./env";
import { A, asOwner, B, expect, expectNoSideScroll, hydrated, loginByCode, nextWorkday, openRights, phoneOf, rightsGroup, saveRights, sheet, smallTargets, test } from "./helpers";

/**
 * A login's access rights («Доступ» → the login; the owner, 19.11.2026:
 * «add all switches»). The owner opens a barber's rights, sees every group
 * with its counter, switches a right and saves; the barber's own app then
 * shows what the right says. A role fills in its defaults only after the
 * question; «Скопировать права» copies; a right whose function we do not
 * have cannot be switched; every save is in the history. Round 22: the
 * groups beside their rights from 900px, the groups we have nothing of
 * last, what does not work yet folded. 17.12.2026: a change saves by
 * itself; the line under the group's head says «Сохранено» (no bar, no
 * «Сохранить»).
 *
 * Whatever a test changes on a demo barber's login it puts back. What needs
 * a login of its own (a role, a copy) adds one, with this phone's name in
 * its address so the two phones do not meet.
 */
const R = A.rights;
const PHONES = rightDef("journal.phones")!.ru;
const shot = (page: Page, name: string, fullPage = false) => page.screenshot({ fullPage, path: path.join(OUT, "screens", `${name}.png`) });
const counter = (page: Page, group: keyof typeof GROUPS) => page.locator(`.rt-gitem[data-group="${group}"]:visible [data-count]`);
const sw = (block: ReturnType<Page["locator"]>, right: string) => block.locator(`[data-right="${right}"]`).getByRole("switch");
/** The line that says what became of the last change: under its group's head, or under the tools for a role or a copy. */
const line = (page: Page) => page.locator(".rt:visible .rt-state [role=status]");
/** That line for a role or a copy: under the tools on top. */
const topLine = (page: Page) => page.locator(".rt:visible > .rt-state [role=status]");
/** «Ещё N прав появятся позже» of a group, unfolded. */
async function unfold(block: ReturnType<Page["locator"]>, n: number) {
  const fold = block.getByRole("button", { name: R.moreLater(n) });
  await fold.click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
}

/** Add a front-desk login on «Доступ», for a test that changes a login's role or whole set. */
async function addLogin(page: Page, email: string): Promise<void> {
  await page.goto("/admin/account");
  await hydrated(page);
  if (await page.getByRole("link", { name: `${R.open}: ${email}` }).count()) return;
  // «Добавить вход» opens the drawer «Новый вход» with the nine roles
  await page.getByRole("button", { name: A.account.addUser }).click();
  const dw = page.getByRole("dialog", { name: A.account.newLogin });
  await dw.locator('input[type="email"]').fill(email);
  await dw.getByRole("radio", { name: new RegExp(`^${PRESETS.AD.ru}`) }).check();
  await dw.getByRole("button", { name: A.account.addUser }).click();
  await expect(dw).toHaveCount(0);
  await expect(page.getByRole("link", { name: `${R.open}: ${email}` })).toBeVisible();
}

test.describe("a login's rights", () => {
  test.use(asOwner);

  test("the owner switches «Показывать номера телефонов» off for a barber: the barber sees no phone on his day and in a visit; then on again; the history has both", async ({ page, browser, barber }, info) => {
    const his = await phoneOf(browser, info, barber.slug);
    // his next working day has the demo visits, the first of them with a phone
    const day = `/b?d=${nextWorkday(barber.slug)}`;
    const openVisit = async () => {
      await his.goto(day);
      await hydrated(his);
      // the demo's own first visit: book.spec may have put its client without a phone before it (09:00, a morning run on 24.11)
      await his.locator(".bx-cal .cal-v", { hasText: "Demo client" }).first().click();
      return sheet(his);
    };
    try {
      // before: the phone is there, and it is a link to call
      const call = (await openVisit()).locator("a.vs-call");
      await expect(call).toHaveAttribute("href", /^tel:\+\d+$/);
      const phone = ((await call.getAttribute("href")) ?? "").slice(4);

      // the owner: every group with its counter, the journal's one counted right fewer after the switch
      await openRights(page, barber.email);
      await expect(page.locator(".rt-gitem:visible")).toHaveCount(14);
      await expect(page.locator(".rt-gitem:visible [data-count]")).toHaveCount(14);
      await expect(counter(page, "visit")).toHaveText(/^\d+ из 31 прав$/);
      // the list's 38 and ours, «Счета и компании» (round 20): a barber's login has the list's two, locked
      await expect(counter(page, "finance")).toHaveText(R.count(2, 39));
      const was = Number(((await counter(page, "journal").innerText()).match(/^(\d+) из 8 прав$/) ?? [])[1]);
      expect(was).toBeGreaterThan(0);
      const journal = await rightsGroup(page, "journal");
      const phones = journal.getByRole("switch", { name: PHONES, exact: true });
      await expect(phones).toBeChecked();
      // nothing said before a change; with one: the row marked, and under the group's head «Сохраняется…»,
      // then the small green «Сохранено» (17.12.2026: it saves by itself, no bar and no «Сохранить»)
      await expect(line(page)).toHaveCount(0);
      await phones.uncheck();
      await expect(counter(page, "journal")).toHaveText(R.count(was - 1, 8));
      await expect(journal.locator('[data-right="journal.phones"] .rt-changed')).toHaveText(R.changedTag);
      const said = page.locator('.rt-group[data-group="journal"]:visible .rt-state [role=status]');
      await expect(said).toHaveText(A.auto.saving);
      await saveRights(page);
      await expect(said).toHaveText(A.saved);
      await expect(said).toHaveCSS("color", "rgb(23, 132, 90)");
      await expect(page.locator(".rt-save")).toHaveCount(0);
      await expect(journal.locator(".rt-changed")).toHaveCount(0);

      // the barber: no number to call on his day or in the visit, and the real one is not on the page at all
      const s = await openVisit();
      await expect(s.locator("a[href^='tel:']")).toHaveCount(0);
      await expect(s.locator(".vs-phone b")).toHaveText(/^\+\d{4}•+\d\d$/);
      await expect(his.locator("a[href^='tel:']")).toHaveCount(0);
      expect(await his.content()).not.toContain(phone);
      await his.goto("/b");
      await hydrated(his);
      await expect(his.locator("a[href^='tel:']")).toHaveCount(0);
      expect(await his.content()).not.toContain(phone);

      // on again: the link to call is back
      await phones.check();
      await expect(counter(page, "journal")).toHaveText(R.count(was, 8));
      await saveRights(page);
      await expect((await openVisit()).locator("a.vs-call")).toHaveAttribute("href", `tel:${phone}`);

      // the history: both saves, the newest first, each with who and what
      const rows = page.locator(".rt-hist:visible li");
      await expect(rows.nth(0).locator("[data-on]")).toHaveText(`${R.turnedOn} ${PHONES}`);
      await expect(rows.nth(1).locator("[data-off]")).toHaveText(`${R.turnedOff} ${PHONES}`);
      await expect(rows.nth(0)).toContainText("Owner (demo)");
      // and it is still there when the page is opened anew
      await openRights(page, barber.email);
      await expect(page.locator(".rt-hist:visible li").nth(1).locator("[data-off]")).toHaveText(`${R.turnedOff} ${PHONES}`);
      await expect((await rightsGroup(page, "journal")).getByRole("switch", { name: PHONES, exact: true })).toBeChecked();
    } finally {
      // whatever happened above, the barber's phones are on for the tests that follow
      await openRights(page, barber.email);
      const again = (await rightsGroup(page, "journal")).getByRole("switch", { name: PHONES, exact: true });
      if (!(await again.isChecked())) {
        await again.check();
        await saveRights(page);
      }
      await his.context().close();
    }
  });

  test("a role fills in its defaults only after the question, and is saved by itself", async ({ page }, info) => {
    const email = `rights-role-${info.project.name}@example.test`;
    await addLogin(page, email);
    await openRights(page, email);
    const role = page.locator(".rt:visible").getByLabel(R.role, { exact: true });
    await expect(role).toHaveValue("AD");
    const before = await counter(page, "clients").innerText();

    // «Отмена»: nothing is filled in
    await role.selectOption("MG");
    const ask = page.locator(".cc-ask:visible");
    await expect(ask.getByRole("heading")).toHaveText(R.roleAsk(PRESETS.MG.ru));
    await expect(ask).toContainText(R.replaceText);
    await ask.getByRole("button", { name: A.cancel, exact: true }).click();
    await expect(role).toHaveValue("AD");
    await expect(counter(page, "clients")).toHaveText(before);
    await expect(line(page)).toHaveCount(0);

    // «Заполнить»: the manager's defaults, as the list gives them
    await role.selectOption("MG");
    await page.locator(".cc-ask:visible").getByRole("button", { name: R.roleYes, exact: true }).click();
    await expect(role).toHaveValue("MG");
    await expect(counter(page, "journal")).toHaveText(R.count(8, 8));
    await expect(counter(page, "visit")).toHaveText(R.count(28, 31));
    await expect(counter(page, "clients")).toHaveText(R.count(24, 26));
    await expect(counter(page, "settings")).toHaveText(R.count(8, 10));
    await expect(counter(page, "single")).toHaveText(R.count(3, 4));
    // said under the tools, where the role was chosen
    await expect(topLine(page)).toHaveCount(1);
    await saveRights(page);
    await expect(topLine(page)).toHaveText(A.saved);
    await expect(page.locator(".rt-hist:visible li").first()).toContainText(R.roleChanged(PRESETS.AD.ru, PRESETS.MG.ru));

    // kept: the list of logins names the role, and the page opens with it
    await page.goto("/admin/account");
    await hydrated(page);
    await expect(page.locator(".ac-row", { hasText: email })).toContainText(PRESETS.MG.ru);
    await openRights(page, email);
    await expect(page.locator(".rt:visible").getByLabel(R.role, { exact: true })).toHaveValue("MG");
    await expect(counter(page, "clients")).toHaveText(R.count(24, 26));
  });

  test("«Скопировать права» copies another login's set, after the question; «Выдать все» and «Убрать все» touch only the rights that work", async ({ page }, info) => {
    const from = `rights-from-${info.project.name}@example.test`;
    const to = `rights-to-${info.project.name}@example.test`;
    await addLogin(page, from);
    await addLogin(page, to);

    // the first login: no «Перенос записи», and none of the working rights of «Сотрудники»
    await openRights(page, from);
    const journal = await rightsGroup(page, "journal");
    await sw(journal, "journal.move").uncheck();
    await expect(counter(page, "staff")).toHaveText(R.count(4, 8));
    // «Выдать все» · «Убрать все» on top of the group's rights, beside «4 работают · 4 появятся позже»
    const staff = await rightsGroup(page, "staff");
    await expect(page.locator('.rt-group[data-group="staff"]:visible .rt-phead small')).toHaveText(R.works(4, 4));
    await staff.getByRole("button", { name: R.takeAll, exact: true }).click();
    await expect(counter(page, "staff")).toHaveText(R.count(0, 8));
    // «Выдать все» gives the four that work, never the four we have no function for
    await staff.getByRole("button", { name: R.giveAll, exact: true }).click();
    await expect(counter(page, "staff")).toHaveText(R.count(4, 8));
    await staff.getByRole("button", { name: R.takeAll, exact: true }).click();
    await saveRights(page);
    const journalCount = await counter(page, "journal").innerText();

    // the second login starts as the front desk does
    await openRights(page, to);
    await expect(sw(await rightsGroup(page, "journal"), "journal.move")).toBeChecked();
    await expect(counter(page, "staff")).toHaveText(R.count(4, 8));
    const tools = page.locator(".rt:visible .rt-tools");
    await tools.getByLabel(R.copyFrom).selectOption({ label: `${from} · ${A.account.roles.admin}` });
    await tools.getByRole("button", { name: R.copy, exact: true }).click();
    const ask = page.locator(".cc-ask:visible");
    await expect(ask.getByRole("heading")).toHaveText(R.copyAsk(`${from} · ${A.account.roles.admin}`));
    await ask.getByRole("button", { name: R.copyYes, exact: true }).click();
    await expect(topLine(page)).toHaveCount(1);
    await expect(sw(await rightsGroup(page, "journal"), "journal.move")).not.toBeChecked();
    await expect(counter(page, "journal")).toHaveText(journalCount);
    await expect(counter(page, "staff")).toHaveText(R.count(0, 8));
    await saveRights(page);

    // kept
    await openRights(page, to);
    await expect(sw(await rightsGroup(page, "journal"), "journal.move")).not.toBeChecked();
    await expect(counter(page, "staff")).toHaveText(R.count(0, 8));
    await expect(page.locator(".rt-hist:visible li").first().locator("[data-off]")).toContainText(rightDef("journal.move")!.ru);
  });

  test("a right whose function we do not have is grey, says «нет в системе» and cannot be switched; the search finds rights by their words", async ({ page, barber }) => {
    await openRights(page, barber.email);
    // a whole group we have nothing of: its switch is locked, and so is every right in it
    // («Товары»; «Финансы» has «Счета и компании» since round 20)
    // they stand last, under «Пока нет в системе»: «Склад», «Лояльность», «Лицензия»
    await expect(page.locator(".rt-gitem:visible")).toHaveCount(14);
    const order = await page.locator(".rt-gitem:visible").evaluateAll((els) => els.map((el) => el.getAttribute("data-group")));
    expect(order.slice(-3)).toEqual(["goods", "loyalty", "licence"]);
    await expect(page.locator(".rt-later-h:visible")).toHaveText(R.laterGroups);
    const goods = await rightsGroup(page, "goods");
    await expect(goods.locator(".rt-gtitle .rt-lock")).toHaveText(R.locked);
    await expect(goods.getByRole("switch", { name: R.groupOn(GROUPS.goods.ru) })).toBeDisabled();
    const moves = goods.locator('[data-right="goods.moves"]');
    await expect(moves).toHaveClass(/is-locked/);
    await expect(moves.locator(".rt-lock")).toHaveText(R.locked);
    await expect(sw(goods, "goods.moves")).toBeDisabled();
    await expect(goods.locator(".rt-row .rt-sw:enabled")).toHaveCount(0);
    // one locked right among working ones: folded under «Ещё 2 права появятся позже»; a tap changes nothing, and nothing waits to be saved
    const journal = await rightsGroup(page, "journal");
    await expect(journal.locator('[data-right="journal.waitlist"]')).toHaveCount(0);
    await unfold(journal, 2);
    const wait = sw(journal, "journal.waitlist");
    await expect(wait).toBeDisabled();
    const state = await wait.isChecked();
    // in the middle of the screen first: a forced tap does not scroll, and under the bottom bar it would open «Отчёты» instead
    await journal.locator('[data-right="journal.waitlist"]').evaluate((el) => el.scrollIntoView({ block: "center" }));
    await wait.click({ force: true });
    await journal.locator('[data-right="journal.waitlist"] .rt-toggle').click({ force: true });
    expect(await wait.isChecked()).toBe(state);
    await expect(line(page)).toHaveCount(0);
    // «Выдать все» of a group we have nothing of is not offered at all
    await expect(goods.getByRole("button", { name: R.giveAll })).toHaveCount(0);
    // «Финансы»: the list's rights stay locked (folded), ours works
    const finance = await rightsGroup(page, "finance");
    await expect(finance.locator(".rt-gtitle .rt-lock")).toHaveCount(0);
    await expect(finance.locator(".rt-row")).toHaveCount(1);
    await unfold(finance, 38);
    await expect(finance.locator('[data-right="finance.flow"]')).toHaveClass(/is-locked/);
    await expect(finance.locator('[data-right="finance.invoices"]')).not.toHaveClass(/is-locked/);
    await expect(finance.locator(".rt-row .rt-sw:enabled")).toHaveCount(1);
    // «Журнал изменений данных» works for the owner's login alone: shown by the role, «только у владельца», never switched
    const reports = await rightsGroup(page, "reports");
    await expect(page.locator('.rt-group[data-group="reports"]:visible .rt-phead small')).toHaveText(R.works(11, 14));
    const changes = reports.locator('[data-right="reports.changes"]');
    await expect(changes).not.toHaveClass(/is-locked/);
    await expect(changes.locator(".rt-lock")).toHaveText(R.ownerRole);
    await expect(changes.getByRole("switch")).toBeDisabled();
    await expect(changes.getByRole("switch")).not.toBeChecked();

    // the search: only the groups with a match, opened, with what the match is nested under
    const search = page.locator(".rt:visible").getByRole("searchbox", { name: R.search });
    await search.fill("телефон");
    await expect(page.locator(".rt-group:visible")).toHaveCount(4);
    await expect(page.locator('.rt-group[data-group="journal"]:visible .rt-row')).toHaveCount(1);
    await expect(page.locator('.rt-group[data-group="visit"]:visible .rt-row')).toHaveText([new RegExp(rightDef("visit.client_list")!.ru), new RegExp(PHONES)]);
    await search.fill("такого права нет");
    await expect(page.locator(".rt:visible")).toContainText(R.nothing);
    await search.fill("");
    await expect(page.locator(".rt-gitem:visible")).toHaveCount(14);
  });

  test("a value: whose columns a login sees is a select and a chip per barber", async ({ page }, info) => {
    const email = `rights-value-${info.project.name}@example.test`;
    await addLogin(page, email);
    await openRights(page, email);
    const journal = await rightsGroup(page, "journal");
    const row = journal.locator('[data-right="journal.staff"]');
    const select = row.getByRole("combobox");
    await expect(select).toHaveValue("all");
    await select.selectOption("chosen");
    const chips = row.getByRole("group", { name: R.staffChosen }).getByRole("button");
    await expect(chips.first()).toBeVisible();
    await chips.first().click();
    await expect(chips.first()).toHaveAttribute("aria-pressed", "true");
    // how far back: the list's own choices
    await journal.locator('[data-right="journal.history"]').getByRole("combobox").selectOption({ label: R.historyNone });
    await saveRights(page);
    const hist = page.locator(".rt-hist:visible li").first();
    await expect(hist).toContainText(R.valueChanged);
    await expect(hist).toContainText(rightDef("journal.staff")!.ru);
    await openRights(page, email);
    const again = (await rightsGroup(page, "journal")).locator('[data-right="journal.staff"]');
    await expect(again.getByRole("combobox")).toHaveValue("chosen");
    await expect(again.getByRole("group", { name: R.staffChosen }).getByRole("button", { pressed: true })).toHaveCount(1);
  });

  test.describe("360 px", () => {
    // a common narrow phone, set as the other specs set it (e2e/screens.spec.ts)
    test.use({ viewport: { width: 360, height: 740 } });

    test("on a 360px phone the screen is usable: nothing scrolls sideways, everything is big enough to tap", async ({ page, barber }, info) => {
      await openRights(page, barber.email);
      await expectNoSideScroll(page);
      expect(await smallTargets(page)).toEqual([]);
      const journal = await rightsGroup(page, "journal");
      if (info.project.name === "android") {
        await page.locator(".rt:visible .rt-tools").scrollIntoViewIfNeeded();
        await page.evaluate(() => window.scrollBy(0, 240));
        await shot(page, "android-rights");
      }
      await rightsGroup(page, "visit");
      await rightsGroup(page, "clients");
      await rightsGroup(page, "goods");
      await expectNoSideScroll(page);
      expect(await smallTargets(page)).toEqual([]);
      // a switch is 42 × 24, and the lime one is on
      const box = await sw(journal, "journal.stats").boundingBox();
      expect([Math.round(box!.width), Math.round(box!.height)]).toEqual([42, 24]);
      // «Выдать все» · «Убрать все» on top of a group's rights, inside the screen
      const visit = page.locator('.rt-group[data-group="visit"]:visible');
      await expect(visit.getByRole("button", { name: R.giveAll, exact: true })).toBeVisible();
      await expect(visit.getByRole("button", { name: R.takeAll, exact: true })).toBeVisible();
      // a change saves by itself: under the group's head the small green «Сохранено» and «Вернуть как было»,
      // which puts it back (and saves that)
      await expect(line(page)).toHaveCount(0);
      await sw(journal, "journal.stats").uncheck();
      await expect(line(page)).toHaveText(A.auto.saving);
      await expect(line(page)).toHaveText(A.saved);
      await expect(line(page)).toHaveCSS("color", "rgb(23, 132, 90)");
      await expect(page.locator(".rt-save")).toHaveCount(0);
      await expectNoSideScroll(page);
      expect(await smallTargets(page)).toEqual([]);
      if (info.project.name === "android") {
        await page.locator('.rt-group[data-group="journal"]:visible .rt-phead').evaluate((el) => el.scrollIntoView({ block: "center" }));
        await shot(page, "android-rights-saved");
      }
      await page.locator(".rt:visible .rt-state").getByRole("button", { name: A.auto.undo, exact: true }).click();
      await expect(sw(journal, "journal.stats")).toBeChecked();
      await expect(line(page)).toHaveText(A.auto.saving);
      await expect(line(page)).toHaveText(A.saved);
      if (info.project.name === "android") {
        // the nested rights of «Окно записи», as a phone shows them
        await page.locator('[data-right="visit.edit"]:visible').scrollIntoViewIfNeeded();
        await shot(page, "android-rights-nested");
      }
    });
  });

  test.describe("on a wide screen", () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test("the rights page: 32px controls, the groups on the left, the chosen one's rights beside them, the history beside those", async ({ page, barber }, info) => {
      test.skip(info.project.name !== "android", "one wide run is enough");
      await openRights(page, barber.email);
      await expect(page.locator(".rt-gitem:visible")).toHaveCount(14);
      // as wide as the page (it stopped at 860px), one group's rights at a time: the journal's first
      expect((await page.locator(".rt:visible").boundingBox())!.width).toBeGreaterThan(1000);
      await expect(page.locator(".rt-group:visible")).toHaveCount(1);
      await expect(page.locator('.rt-gitem[data-group="journal"]:visible')).toHaveClass(/is-chosen/);
      await expect(page.getByRole("navigation", { name: R.groups }).locator(".rt-later-h")).toHaveText(R.laterGroups);
      await expect(line(page)).toHaveCount(0);
      await expectNoSideScroll(page);
      const role = page.locator(".rt:visible").getByLabel(R.role, { exact: true });
      expect(Math.round((await role.boundingBox())!.height)).toBe(32);
      expect(Math.round((await page.locator(".rt:visible .rt-tools").getByRole("button", { name: R.copy, exact: true }).boundingBox())!.height)).toBe(32);
      await shot(page, "pc-rights");
      const journal = await rightsGroup(page, "journal");
      // a switch that is on is lime
      expect(await sw(journal, "journal.stats").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(233, 252, 83)");
      // three columns, side by side, from the same line
      const nav = (await page.locator(".rt-nav:visible").boundingBox())!;
      const pane = (await page.locator('.rt-group[data-group="journal"]:visible').boundingBox())!;
      const hist = (await page.locator(".rt-hist:visible").boundingBox())!;
      expect(pane.x).toBeGreaterThan(nav.x + nav.width);
      expect(hist.x).toBeGreaterThan(pane.x + pane.width);
      expect(Math.abs(pane.y - nav.y)).toBeLessThan(2);
      expect(Math.abs(hist.y - nav.y)).toBeLessThan(2);
      await shot(page, "pc-rights-group");
      // another group: its rights in place of the journal's
      const visit = await rightsGroup(page, "visit");
      await expect(page.locator(".rt-group:visible")).toHaveCount(1);
      // «Ещё 16 прав появятся позже» unfolded: the paid visit's right, two steps in, is one of them
      await unfold(visit, 16);
      // a nested right stands under its parent, further in
      const parent = (await page.locator('[data-right="visit.edit"]:visible .rt-sw').boundingBox())!;
      const child = (await page.locator('[data-right="visit.edit.arrived"]:visible .rt-sw').boundingBox())!;
      const grandchild = (await page.locator('[data-right="visit.edit.arrived.paid"]:visible .rt-sw').boundingBox())!;
      expect(child.x).toBeGreaterThan(parent.x + 10);
      expect(grandchild.x).toBeGreaterThan(child.x + 10);
      // a change saves by itself: under the group's head the small green «Сохранено» (17.12.2026: no dark bar)
      const edit = sw(visit, "visit.edit");
      const wasOn = await edit.isChecked();
      await edit.click();
      const said = page.locator('.rt-group[data-group="visit"]:visible .rt-state [role=status]');
      await expect(said).toHaveText(A.auto.saving);
      await expect(said).toHaveText(A.saved);
      await expect(said).toHaveCSS("color", "rgb(23, 132, 90)");
      await expect(said).toHaveCSS("font-size", "13px");
      await expect(said).toBeInViewport();
      await expect(page.locator(".rt-save")).toHaveCount(0);
      await shot(page, "pc-rights-saved");
      // a save that went through opens no box at the bottom left (Dim, 17.12.2026: not a toast); «Вернуть как было»
      // is on the line, wide too: the set as it was, saved again
      await expect(page.locator(".adm-savetoast")).toHaveCount(0);
      await page.locator('.rt-group[data-group="visit"]:visible .rt-state').getByRole("button", { name: A.auto.undo, exact: true }).click();
      await expect(edit).toBeChecked({ checked: wasOn });
      await expect(said).toHaveText(A.auto.saving);
      await expect(said).toHaveText(A.saved);
      await expect(page.locator(".rt:visible .rt-changed")).toHaveCount(0);
      await expectNoSideScroll(page);
    });
  });
});

test.describe("who may open a login's rights", () => {
  test("a barber's login never gets there: the admin is not his side", async ({ browser, barber }, info) => {
    const his = await phoneOf(browser, info, barber.slug);
    try {
      await his.goto("/admin/account");
      await his.waitForURL((u) => u.pathname === "/b");
      await expect(his.locator(".rt")).toHaveCount(0);
    } finally {
      await his.context().close();
    }
  });

  test("«Запросы» lists requests only: no card about the rights (Dim, 20.11)", async ({ browser }, info) => {
    const owner = await phoneOf(browser, info, "owner");
    try {
      await owner.goto("/admin/requests");
      await hydrated(owner);
      // «Ждут ответа» is the first tab now, «История» the second (design artifact, 25.11)
      await expect(owner.getByRole("navigation", { name: A.req.title }).getByRole("link", { name: new RegExp(`^${A.req.open}`) })).toHaveAttribute("aria-current", "page");
      await expect(owner.getByText(rightDef("journal.schedule")!.ru)).toHaveCount(0);
      await expect(owner.getByRole("link", { name: /«Доступ»/ })).toHaveCount(0);
      await expectNoSideScroll(owner);
    } finally {
      await owner.context().close();
    }
  });

  test("the barber app says so when a login has no right to a page", async ({ browser, barber }, info) => {
    test.skip(info.project.name !== "android", "one run is enough");
    // «Проводить продажу товаров» off: «Продать» is closed to him, and on again it opens
    const owner = await phoneOf(browser, info, "owner");
    const his = await phoneOf(browser, info, barber.slug);
    const visit = async (on: boolean) => {
      await openRights(owner, barber.email);
      const block = await rightsGroup(owner, "visit");
      const s = block.locator('[data-right="visit.sell"]').getByRole("switch");
      if ((await s.isChecked()) !== on) {
        await s.setChecked(on);
        // switched on again, what was nested under it comes back with it only by hand
        if (on) for (const k of ["visit.sell.create", "visit.sell.edit"]) await block.locator(`[data-right="${k}"]`).getByRole("switch").check();
        await saveRights(owner);
      }
    };
    try {
      await visit(false);
      await his.goto("/b/sell");
      await expect(his.getByRole("heading", { level: 1, name: B.rights.none })).toBeVisible();
      await expect(his.getByText(B.rights.noneLead)).toBeVisible();
    } finally {
      await visit(true);
      await his.goto("/b/sell");
      await expect(his.getByRole("heading", { level: 1, name: B.rights.none })).toHaveCount(0);
      await owner.context().close();
      await his.context().close();
    }
  });
});

test.describe("«Ресепшн»: the shared desk computer (round 20)", () => {
  test.use(asOwner);

  test("a Ресепшн login sees no Счета in the menu and gets the no-rights page at /admin/invoices", async ({ page, browser }, info) => {
    const email = `desk-pc-${info.project.name}@example.test`;
    // «Новый вход»: «Ресепшн» right after «Администратор», with its one line
    await page.goto("/admin/account");
    await hydrated(page);
    if (!(await page.getByRole("link", { name: `${R.open}: ${email}` }).count())) {
      await page.getByRole("button", { name: A.account.addUser }).click();
      const dw = page.getByRole("dialog", { name: A.account.newLogin });
      // the roles, not the ways in («По коду из письма», «С паролем») below them
      const roles = dw.locator('.ac-opt:has(input[name="preset"])');
      await expect(roles.locator("b")).toHaveText((["OW", "MG", "AD", "RC", "SP", "CC", "AC", "SM", "VW"] as const).map((c) => PRESETS[c].ru));
      await expect(roles.filter({ hasText: PRESETS.RC.ru }).locator("small")).toHaveText(A.account.presetHint.RC);
      await dw.locator('input[type="email"]').fill(email);
      await dw.getByRole("radio", { name: new RegExp(`^${PRESETS.RC.ru}`) }).check();
      await dw.getByRole("button", { name: A.account.addUser }).click();
      await expect(dw).toHaveCount(0);
    }
    await expect(page.locator(".ac-row", { hasText: email })).toContainText(PRESETS.RC.ru);
    // its rights: the role, and nothing in «Финансы»
    await openRights(page, email);
    await expect(page.locator(".rt:visible").getByLabel(R.role, { exact: true })).toHaveValue("RC");
    await expect(counter(page, "finance")).toHaveText(R.count(0, 39));
    await expect(counter(page, "staff")).toHaveText(R.count(0, 8));

    // the desk computer itself
    const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, locale, timezoneId } = info.project.use;
    // its own address (TEST-NET, as e2e/shell.spec.ts): the code letter it asks for leaves the run's hourly limit per address to the others
    const extraHTTPHeaders = { "x-real-ip": info.project.name === "iphone" ? "203.0.113.21" : "203.0.113.20" };
    const ctx = await browser.newContext({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, locale, timezoneId, extraHTTPHeaders, baseURL: info.project.use.baseURL });
    const desk = await ctx.newPage();
    try {
      await loginByCode(desk, email);
      await desk.goto("/admin");
      await hydrated(desk);
      // the bottom bar: the journal, the clients and «Ещё»; no «Счета», no «Отчёты»
      await expect(desk.getByRole("navigation", { name: A.sections }).getByRole("link")).toHaveText([A.nav.calendar, A.nav.clients, A.nav.more]);
      await desk.goto("/admin/more");
      await hydrated(desk);
      const salon = desk.locator(".adm-more:visible").getByRole("region", { name: A.more.salonGroup });
      await expect(salon.locator(".mo-row b").first()).toBeVisible();
      await expect(salon.locator(".mo-row b", { hasText: A.nav.invoices })).toHaveCount(0);
      await expect(salon.locator(".mo-row b", { hasText: A.nav.team })).toHaveCount(0);

      // an address of «Счета» typed in: «Нет доступа», for the list and for a page inside
      for (const where of ["/admin/invoices", "/admin/invoices/settings"]) {
        await desk.goto(where);
        await desk.waitForURL((u) => u.pathname === "/admin/no-access");
        await expect(desk.locator("[data-no-rights]:visible")).toBeVisible();
        await expect(desk.getByRole("heading", { level: 1, name: A.rights.none })).toBeVisible();
      }
      // a file of «Счета» too: sent away, nothing in it
      const csv = await desk.request.get("/admin/invoices/csv?m=2026-11", { maxRedirects: 0 });
      expect(csv.status()).toBe(307);
      expect(new URL(csv.headers()["location"] ?? "", "http://x").pathname).toBe("/admin/no-access");
    } finally {
      await ctx.close();
    }
  });
});
