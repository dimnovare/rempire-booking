import { readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { defaultRecords } from "../src/lib/admin/record-filter";
import { readXlsx } from "../src/lib/xlsx";
import { OUT } from "./env";
import { A, asOwner, demoId, expect, expectNoSideScroll, hydrated, postBooking, smallTargets, tallinnDate, tapMore, test, toast } from "./helpers";

/**
 * «Записи» (/admin/records): every visit in one table, the first page of
 * «Отчёты». On a wide screen: the one filter bar (round 22: the period first,
 * the date it is of, applied as it changes), the table, the pencil that opens
 * the journal's own visit window, «Отменить выбранные» and the export to
 * Excel. On a phone: a row per visit and the filters in a sheet.
 *
 * The visits that are changed here are this file's own: four online
 * bookings of one fake client («E2E Records», +372 5555 0611) with Milena,
 * twelve days ahead and on (inside the page's first month, on days of hers
 * no other test goes to). The demo visits are only looked at. Screenshots: e2e/.out/screens/pc-records.png,
 * pc-records-filters.png and <phone>-records.png. The file the export
 * test downloads lives in the browser's own temporary folder and is gone
 * with it.
 */
const R = A.records;
const CLIENT = "E2E Records";
const PHONE = "+37255550611";

// Next keeps the page that was left in the document, hidden: everything is looked for in the page that shows
const root = (page: Page) => page.locator(".rc:visible");
const rows = (page: Page) => root(page).locator(".rc-table tbody tr");
const found = (page: Page) => root(page).locator(".rc-found b");
const filters = (page: Page) => root(page).getByRole("search", { name: R.filters });
const L = A.listBar;
const period = (page: Page) => filters(page).getByRole("group", { name: L.period });
const which = (page: Page) => filters(page).getByRole("group", { name: L.which });
/** A chip with its count (round 22, board 18): «Записан 3», by its word alone, in the row named `row`. */
const chipIn = (page: Page, row: string, word: string) =>
  filters(page)
    .getByRole("group", { name: row, exact: true })
    .getByRole("button", { name: new RegExp(`^${word} \\d+$`) });
/** The number a chip shows. */
const countOf = async (chip: ReturnType<typeof chipIn>) => Number(await chip.locator(".num").innerText());
const menu =(page: Page) => page.getByRole("navigation", { name: A.sections });
const visitSheet = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });
const shot = async (page: Page, name: string) => {
  const body = await page.screenshot({ path: path.join(OUT, "screens", `${name}.png`) });
  await test.info().attach(name, { body, contentType: "image/png" });
};

/** A change of the bar asks at once (the search a moment after the typing): do it, and wait for the answer. */
async function ask(page: Page, change: () => Promise<unknown>) {
  const answer = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/admin/records" && !!r.request().headers()["next-action"]);
  await change();
  await answer;
  await expect(root(page).locator(".rc-list.is-busy")).toHaveCount(0);
}
/** «16.11.2026» from «2026-11-16». */
const ddmm = (d: string) => d.split("-").reverse().join(".");

/**
 * Book `n` visits online for the fake client with a demo barber: one a day,
 * on the first days from `from` days ahead that have a free time, at a time
 * in the middle of the day's free ones. Through the booking's own API, as
 * the client pages do.
 */
async function bookOnline(page: Page, slug: string, n: number, from = 12): Promise<void> {
  const staff = demoId("staff", slug);
  const service = demoId("service", "clip");
  const res = await page.request.get(`/api/slots?services=${service}&staff=${staff}&from=${tallinnDate(from)}&days=16`);
  expect(res.ok()).toBe(true);
  const days = ((await res.json()) as { days: { d: string; s: [number, string, number][] }[] }).days.filter((d) => d.s.length > 0);
  expect(days.length).toBeGreaterThanOrEqual(n);
  for (const d of days.slice(0, n)) {
    const slot = d.s[Math.floor(d.s.length / 2)];
    // (through the SMS code while the number is new: postBooking)
    const r = await postBooking(page.request, `e2e-records-${slug}-${d.d}-0000`, {
      serviceIds: [service],
      staffId: staff,
      startsAt: new Date(slot[0]).toISOString(),
      extraCents: slot[2],
      name: CLIENT,
      phone: PHONE,
      locale: "ru",
      smsReminder: false,
    });
    expect([200, 201]).toContain(r.status());
  }
}

test.describe("records", () => {
  test.use(asOwner);

  test.describe("on a wide screen", () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test("the list: its menu, its filters by barber and by status, the pencil, «Отменить выбранные» and the export", async ({ page }, info) => {
      test.skip(info.project.name !== "android", "one wide run is enough");
      await bookOnline(page, "milena", 4);
      await page.goto("/admin/records");
      await hydrated(page);

      /* ---- the page and its place in the menu ---- */
      await expect(root(page).getByRole("heading", { level: 1, name: R.title })).toBeVisible();
      await expect(root(page).locator(".cb-crumb")).toHaveText(R.crumb);
      await expect(page).toHaveTitle(`${R.title} · REMPIRE`);
      // «Отчёты» is the first group of the menu, open on its first page
      await expect(menu(page).getByRole("button").first()).toHaveText(A.nav.reports);
      await expect(menu(page).getByRole("button", { name: A.nav.reports })).toHaveAttribute("aria-expanded", "true");
      await expect(menu(page).getByRole("link", { name: A.nav.records, exact: true })).toHaveAttribute("aria-current", "page");
      // a star beside the title
      const star = root(page).getByRole("button", { name: A.frame.favAdd(A.nav.records) });
      await expect(star).toBeVisible();

      /* ---- the first page: the last month to one month ahead, by the visit's date ---- */
      const first = defaultRecords(tallinnDate(0));
      const own = period(page).getByRole("button", { name: new RegExp(ddmm(first.visitFrom)) });
      await expect(own).toHaveText(`${ddmm(first.visitFrom)} – ${ddmm(first.visitTo)}`);
      await expect(own).toHaveAttribute("aria-pressed", "true");
      for (const k of [L.today, L.week, L.month]) await expect(period(page).getByRole("button", { name: k, exact: true })).toHaveAttribute("aria-pressed", "false");
      await expect(which(page).getByRole("button", { name: L.byVisit })).toHaveAttribute("aria-pressed", "true");
      await own.click();
      const dates = filters(page).getByRole("dialog", { name: L.dates });
      await expect(dates.getByLabel(R.visitFrom)).toHaveValue(first.visitFrom);
      await expect(dates.getByLabel(R.visitTo)).toHaveValue(first.visitTo);
      await page.keyboard.press("Escape");
      await expect(dates).toHaveCount(0);
      await expect(root(page).locator(".rc-table thead th[scope=col]")).toHaveText([R.cols.staff, R.cols.services, R.cols.client, R.cols.visit, R.cols.by, R.cols.status, R.cols.source]);
      // the demo visits of today and of each barber's next day: more than one page of them
      const total = Number(await found(page).innerText());
      expect(total).toBeGreaterThan(25);
      await expect(rows(page)).toHaveCount(25);
      await expect(root(page).locator(".rc-rows:visible")).toHaveCount(0);
      // the newest visit first
      const times = await rows(page).locator('td[data-col="visit"]').allInnerTexts();
      expect(times[0]).toMatch(/^[А-Я][а-я], \d{2}\.\d{2}, \d{2}:\d{2}$/);
      // the new-style controls: 32px, 8px corners, a 1px #e0e3eb line; the one lime button
      const look = (sel: string) =>
        root(page)
          .locator(sel)
          .first()
          .evaluate((el) => {
            const cs = getComputedStyle(el);
            return { h: Math.round(el.getBoundingClientRect().height), radius: cs.borderTopLeftRadius, line: `${cs.borderTopWidth} ${cs.borderTopColor}`, bg: cs.backgroundColor };
          });
      // the menus of ticks (multi-pick.tsx): «Сотрудник», «Кто создал», «Услуги»
      expect(await look(".rb-bar .mp-btn")).toMatchObject({ h: 32, radius: "8px", line: "1px rgb(224, 227, 235)" });
      expect(await look(".rb-search input")).toMatchObject({ h: 32, radius: "8px", line: "1px rgb(223, 227, 234)" });
      expect(await look(".rb-bar .rb-seg")).toMatchObject({ h: 32 });
      expect(await look(".rc-head-btns .jr-btn")).toMatchObject({ h: 32, radius: "8px", line: "1px rgb(224, 227, 235)" });
      // one compact bar: no «Показать», «Найдено N» beside the title, the table right under the bar
      await expect(filters(page).getByRole("button", { name: R.show, exact: true })).toHaveCount(0);
      const box = async (sel: string) => (await root(page).locator(sel).first().boundingBox())!;
      expect((await box(".rb-found")).y).toBeLessThan((await box(".rb-bar")).y);
      // on the board's 1920px: three lines of 32px (the period, the menus, the chips), the table right under them (it was 380px down)
      await page.setViewportSize({ width: 1920, height: 1080 });
      expect((await box(".rb-bar")).height).toBeLessThan(120);
      expect((await box(".rc-sheet")).y).toBeLessThan(300);
      // the status and the source chips on one line there, the status first
      const [st, src] = [chipIn(page, R.status, R.chipAll), chipIn(page, R.source, R.chipAll)];
      expect(Math.abs((await st.boundingBox())!.y - (await src.boundingBox())!.y)).toBeLessThan(2);
      await page.setViewportSize({ width: 1440, height: 900 });
      // the three menus they replace are gone from the wide bar, and «Кто создал» is ticks too (Dim 19.12): no select is left in it
      for (const name of [R.status, R.cancelled, R.source, R.by]) await expect(filters(page).getByRole("combobox", { name })).toHaveCount(0);
      await expect(filters(page).getByRole("combobox")).toHaveCount(0);
      await expect(filters(page).getByRole("button", { name: R.byAll, exact: true })).toBeVisible();
      // «Все» picked in both rows; its count is the list's
      await expect(chipIn(page, R.status, R.chipAll)).toHaveAttribute("aria-pressed", "true");
      await expect(chipIn(page, R.source, R.chipAll)).toHaveAttribute("aria-pressed", "true");
      expect(await countOf(chipIn(page, R.status, R.chipAll))).toBe(total);
      expect(await countOf(chipIn(page, R.source, R.chipAll))).toBe(total);
      await expect(filters(page).getByRole("group", { name: R.status, exact: true }).getByRole("button")).toHaveText(
        [R.chipAll, R.chipLive, R.chips.waiting, R.chips.confirmed, R.chips.arrived, R.chips.no_show, R.chips.cancelled].map((w) => new RegExp(`^${w} \\d+$`)),
      );
      await expect(filters(page).getByRole("group", { name: R.source, exact: true }).getByRole("button")).toHaveText([R.chipAll, R.sources.online, R.sources.admin, R.sources.import].map((w) => new RegExp(`^${w} \\d+$`)));
      // the status and the source as chips
      await expect(rows(page).first().locator('td[data-col="status"] .rb-st')).toBeVisible();
      await expect(rows(page).first().locator('td[data-col="source"] .rb-src')).toBeVisible();
      await expectNoSideScroll(page);
      await shot(page, "pc-records");

      // the pager, at the bottom right: the second page has other visits
      const pager = root(page).getByRole("navigation", { name: A.clients.pages });
      const firstRow = await rows(page).first().getAttribute("data-id");
      await pager.getByRole("button", { name: A.clients.base.pageN(2) }).click();
      await expect(pager.getByRole("button", { name: A.clients.base.pageN(2) })).toHaveAttribute("aria-current", "page");
      await expect(rows(page).first()).not.toHaveAttribute("data-id", firstRow!);
      // under the list: «26–50 из N»; 50 a page, at once: all of them, or fifty
      await expect(root(page).locator(".rb-range")).toHaveText(L.range(26, Math.min(50, total), total));
      await root(page).locator(".rb-foot").getByLabel(R.perPageLabel).selectOption("50");
      await expect(rows(page)).toHaveCount(Math.min(total, 50));

      /* ---- a filter by barber: ticks in a menu, as the services (Dim 18.12), asked as each is ticked ---- */
      const staffBtn = filters(page).getByRole("button", { name: R.allStaff, exact: true });
      await staffBtn.click();
      const staffMenu = page.getByRole("menu", { name: R.staff, exact: true });
      await ask(page, () => staffMenu.getByRole("menuitemcheckbox", { name: "Milena Orehhova", exact: true }).click());
      await expect(staffMenu.getByRole("menuitemcheckbox", { name: "Milena Orehhova", exact: true })).toHaveAttribute("aria-checked", "true");
      // one picked: the button says her name (named «Сотрудник: …», multi-pick.tsx)
      await expect(filters(page).getByRole("button", { name: `${R.staff}: Milena Orehhova`, exact: true })).toHaveText("Milena Orehhova");
      const hers = Number(await found(page).innerText());
      expect(hers).toBeGreaterThanOrEqual(4);
      expect(hers).toBeLessThan(total);
      await expect(rows(page)).toHaveCount(Math.min(hers, 50));
      expect(new Set(await rows(page).locator('td[data-col="staff"] b').allInnerTexts())).toEqual(new Set(["Milena Orehhova"]));
      await expect(rows(page).first().locator('td[data-col="staff"] small')).toHaveText("Барбер");
      // the chips count her visits now
      expect(await countOf(chipIn(page, R.status, R.chipAll))).toBe(hers);
      expect(await countOf(chipIn(page, R.source, R.chipAll))).toBe(hers);
      // a second barber as well: a visit of either of them
      const other = staffMenu.getByRole("menuitemcheckbox").filter({ hasNotText: "Milena Orehhova" }).first();
      const otherName = (await other.innerText()).trim();
      await ask(page, () => other.click());
      await expect(filters(page).getByRole("button", { name: `${R.staff}: ${R.staffN(2)}`, exact: true })).toHaveText(R.staffN(2));
      const both = Number(await found(page).innerText());
      expect(both).toBeGreaterThan(hers);
      for (const name of new Set(await rows(page).locator('td[data-col="staff"] b').allInnerTexts())) expect(["Milena Orehhova", otherName]).toContain(name);
      // and off again: hers alone
      await ask(page, () => other.click());
      await expect(found(page)).toHaveText(String(hers));
      await page.keyboard.press("Escape");
      await expect(staffMenu).toHaveCount(0);
      // what is asked is not in the address: a client's name or phone never is
      expect(new URL(page.url()).search).toBe("");

      /* ---- the client by name, asked a moment after the typing: this file's own four visits, booked online by the client himself ---- */
      await ask(page, () => filters(page).getByLabel(R.client, { exact: true }).fill("e2e rec"));
      await expect(found(page)).toHaveText("4");
      await expect(rows(page)).toHaveCount(4);
      await expect(rows(page).locator('td[data-col="client"] span')).toHaveText([CLIENT, CLIENT, CLIENT, CLIENT]);
      // the owner's login sees phones whole
      await expect(rows(page).first().locator('td[data-col="client"] small')).toHaveText(PHONE);
      await expect(rows(page).first().locator('td[data-col="by"] span')).toHaveText(R.madeByClient);
      await expect(rows(page).first().locator('td[data-col="source"]')).toHaveText(R.sources.online);
      await expect(rows(page).first().locator('td[data-col="status"]')).toHaveText(A.visit.status.booked);
      await expect(rows(page).first().locator('td[data-col="services"]')).not.toBeEmpty();
      expect(new URL(page.url()).search).toBe("");
      // by the phone's digits too
      await ask(page, () => filters(page).getByLabel(R.client, { exact: true }).fill("5555 0611"));
      await expect(rows(page)).toHaveCount(4);
      // the chips follow the search: four online, all «Записан», the row's own word (round 22, board 18)
      expect(R.chips.waiting).toBe(A.visit.status.booked);
      expect(await countOf(chipIn(page, R.source, R.sources.online))).toBe(4);
      expect(await countOf(chipIn(page, R.source, R.sources.admin))).toBe(0);
      expect(await countOf(chipIn(page, R.status, R.chips.waiting))).toBe(4);
      expect(await countOf(chipIn(page, R.status, R.chips.arrived))).toBe(0);
      await shot(page, "pc-records-filters");

      /* ---- the period's date: the switch moves the period to the day the visit was made, and back ---- */
      // made today, all four (online, by this test): «по дате создания» keeps the period, then «Сегодня»
      await ask(page, () => which(page).getByRole("button", { name: L.byCreated }).click());
      await expect(which(page).getByRole("button", { name: L.byCreated })).toHaveAttribute("aria-pressed", "true");
      await expect(rows(page)).toHaveCount(4);
      await ask(page, () => period(page).getByRole("button", { name: L.today, exact: true }).click());
      await expect(period(page).getByRole("button", { name: L.today, exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(rows(page)).toHaveCount(4);
      await period(page).locator('button[aria-haspopup="dialog"]').click();
      await expect(filters(page).getByRole("dialog", { name: L.dates }).getByLabel(R.createdFrom)).toHaveValue(tallinnDate(0));
      await page.keyboard.press("Escape");
      // «Сегодня» by the visit's date: they are twelve days ahead and on, none today
      await ask(page, () => which(page).getByRole("button", { name: L.byVisit }).click());
      await expect(found(page)).toHaveText("0");
      await expect(root(page).getByText(R.none)).toBeVisible();
      // own dates: the page's first ones again
      await period(page).locator('button[aria-haspopup="dialog"]').click();
      const own2 = filters(page).getByRole("dialog", { name: L.dates });
      await ask(page, () => own2.getByLabel(R.visitTo).fill(first.visitTo));
      await ask(page, () => own2.getByLabel(R.visitFrom).fill(first.visitFrom));
      await page.keyboard.press("Escape");
      await expect(rows(page)).toHaveCount(4);

      /* ---- the pencil: the journal's own visit window; «Клиент пришёл» there is the row's status here ---- */
      const one = rows(page).nth(3);
      const id = await one.getAttribute("data-id");
      await one.getByRole("button", { name: new RegExp(`^${R.open(CLIENT, "")}`) }).click();
      const sheet = visitSheet(page, CLIENT);
      await expect(sheet).toBeVisible();
      const W = A.win;
      await expect(sheet.getByRole("region", { name: W.cols.visit }).locator(".vw-who b")).toHaveText("Milena Orehhova");
      const client = sheet.getByRole("region", { name: W.cols.client });
      await expect(client.locator(".vw-who small")).toHaveText(PHONE);
      await expect(client.getByRole("link", { name: W.whatsapp })).toHaveAttribute("href", `https://wa.me/${PHONE.slice(1)}`);
      await expect(client.locator(".vw-grid").last()).toContainText(R.sources.online);
      // no grid to tap a new time on: «Изменить» is offered, «Перенести» is not
      await expect(sheet.getByRole("region", { name: W.cols.visit }).getByRole("button", { name: W.edit, exact: true })).toBeVisible();
      await expect(sheet.getByRole("button", { name: A.visit.move, exact: true })).toHaveCount(0);
      // the window lies over the dimmed page, and the page does not scroll sideways
      await expectNoSideScroll(page);
      const chip = sheet.getByRole("group", { name: W.status }).getByRole("button", { name: W.chips.arrived, exact: true });
      await chip.click();
      await expect(page.locator(".adm-frame-toast")).toHaveText(W.chips.arrived);
      await expect(chip).toHaveAttribute("aria-pressed", "true");
      // the window stays open, the table is asked again behind it
      await expect(root(page).locator(`.rc-table tbody tr[data-id="${id}"] td[data-col="status"]`)).toHaveText(A.visit.status.arrived);
      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);

      /* ---- a filter by status: chips with their counts, applied at once (round 22, board 18), any number of them (Dim 19.12) ---- */
      const status = (word: string) => ask(page, () => chipIn(page, R.status, word).click());
      expect(await countOf(chipIn(page, R.status, R.chips.arrived))).toBe(1);
      await status(R.chips.arrived);
      await expect(chipIn(page, R.status, R.chips.arrived)).toHaveAttribute("aria-pressed", "true");
      await expect(chipIn(page, R.status, R.chipAll)).toHaveAttribute("aria-pressed", "false");
      await expect(found(page)).toHaveText("1");
      await expect(rows(page)).toHaveCount(1);
      await expect(rows(page).first()).toHaveAttribute("data-id", id!);
      // the chip and the row's pill say one word
      await expect(rows(page).first().locator('td[data-col="status"]')).toHaveText(R.chips.arrived);
      // each row leaves out its own pick: the statuses still count all four, the sources only the one that came
      expect(await countOf(chipIn(page, R.status, R.chipAll))).toBe(4);
      expect(await countOf(chipIn(page, R.status, R.chips.waiting))).toBe(3);
      expect(await countOf(chipIn(page, R.source, R.chipAll))).toBe(1);
      expect(await countOf(chipIn(page, R.source, R.sources.online))).toBe(1);
      // «Пришёл» is a dark chip
      expect(await rows(page).first().locator(".rb-st").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(43, 49, 52)");
      // a second status as well: a visit of either; both chips pressed, the counts as they were
      await status(R.chips.waiting);
      await expect(chipIn(page, R.status, R.chips.arrived)).toHaveAttribute("aria-pressed", "true");
      await expect(chipIn(page, R.status, R.chips.waiting)).toHaveAttribute("aria-pressed", "true");
      await expect(rows(page)).toHaveCount(4);
      expect(await countOf(chipIn(page, R.status, R.chips.waiting))).toBe(3);
      // «Пришёл» off again: the waiting three
      await status(R.chips.arrived);
      await expect(chipIn(page, R.status, R.chips.arrived)).toHaveAttribute("aria-pressed", "false");
      await expect(rows(page)).toHaveCount(3);
      await expect(rows(page).locator('td[data-col="status"]')).toHaveText([R.chips.waiting, R.chips.waiting, R.chips.waiting]);
      // and «Записан» off: nothing picked is every status
      await status(R.chips.waiting);
      await expect(chipIn(page, R.status, R.chipAll)).toHaveAttribute("aria-pressed", "true");
      await expect(rows(page)).toHaveCount(4);
      await status(R.chips.no_show);
      await expect(found(page)).toHaveText("0");
      await expect(root(page).getByText(R.none)).toBeVisible();
      // the one picked chip again: none picked, its row's «Все»
      await status(R.chips.no_show);
      await expect(chipIn(page, R.status, R.chipAll)).toHaveAttribute("aria-pressed", "true");
      await expect(rows(page)).toHaveCount(4);
      // «Все» clears however many are picked
      await status(R.chips.waiting);
      await status(R.chips.no_show);
      await expect(rows(page)).toHaveCount(3);
      await status(R.chipAll);
      await expect(chipIn(page, R.status, R.chipAll)).toHaveAttribute("aria-pressed", "true");
      for (const w of [R.chips.waiting, R.chips.no_show]) await expect(chipIn(page, R.status, w)).toHaveAttribute("aria-pressed", "false");
      await expect(rows(page)).toHaveCount(4);
      // a source chip: «Салон» has none of these online bookings
      await ask(page, () => chipIn(page, R.source, R.sources.admin).click());
      await expect(found(page)).toHaveText("0");
      // and «Онлайн-запись» as well: either of the two
      await ask(page, () => chipIn(page, R.source, R.sources.online).click());
      await expect(chipIn(page, R.source, R.sources.admin)).toHaveAttribute("aria-pressed", "true");
      await expect(chipIn(page, R.source, R.sources.online)).toHaveAttribute("aria-pressed", "true");
      await expect(rows(page)).toHaveCount(4);
      await ask(page, () => chipIn(page, R.source, R.chipAll).click());
      await expect(chipIn(page, R.source, R.chipAll)).toHaveAttribute("aria-pressed", "true");
      await expect(chipIn(page, R.source, R.sources.admin)).toHaveAttribute("aria-pressed", "false");
      await expect(rows(page)).toHaveCount(4);

      /* ---- «Отменить выбранные»: it asks first, then cancels the two ticked visits ---- */
      const cancelBtn = root(page).getByRole("button", { name: R.cancelPicked });
      await expect(cancelBtn).toBeDisabled();
      const waiting = root(page).locator('.rc-table tbody tr[data-status="booked"]');
      await expect(waiting).toHaveCount(3);
      const two = [await waiting.nth(0).getAttribute("data-id"), await waiting.nth(1).getAttribute("data-id")];
      for (const v of two) await root(page).locator(`.rc-table tbody tr[data-id="${v}"]`).getByRole("checkbox").check();
      await expect(cancelBtn).toBeEnabled();
      await cancelBtn.click();
      const question = page.getByRole("alertdialog", { name: R.cancelAsk(2) });
      await expect(question).toContainText(R.cancelLead);
      // «Нет, оставить»: nothing happens
      await question.getByRole("button", { name: A.visit.keep }).click();
      await expect(question).toHaveCount(0);
      await expect(waiting).toHaveCount(3);
      await cancelBtn.click();
      await question.getByRole("button", { name: R.cancelYes }).click();
      await expect(question.getByRole("status")).toHaveText(R.cancelDone(2));
      await question.getByRole("button", { name: A.close }).click();
      // the two rows are pale red with red text, say «Отменён», and have no tick any more
      for (const v of two) {
        const row = root(page).locator(`.rc-table tbody tr[data-id="${v}"]`);
        await expect(row).toHaveAttribute("data-status", "cancelled");
        await expect(row.locator('td[data-col="status"]')).toHaveText(A.visit.status.cancelled);
        await expect(row.getByRole("checkbox")).toHaveCount(0);
        expect(await row.locator('td[data-col="status"]').evaluate((el) => `${getComputedStyle(el).backgroundColor} ${getComputedStyle(el).color}`)).toBe("rgb(253, 238, 238) rgb(180, 35, 24)");
      }
      await expect(cancelBtn).toBeDisabled();
      // a cancelled visit's window only shows it: nothing to press
      await root(page).locator(`.rc-table tbody tr[data-id="${two[0]}"]`).getByRole("button").click();
      await expect(visitSheet(page, CLIENT).locator(".vw-gone")).toHaveText(A.visit.status.cancelled);
      await expect(visitSheet(page, CLIENT).getByRole("group", { name: A.win.status })).toHaveCount(0);
      await expect(visitSheet(page, CLIENT).getByRole("button", { name: A.visit.cancelVisit })).toHaveCount(0);
      await expect(visitSheet(page, CLIENT).getByRole("button", { name: A.visit.saveChanges })).toHaveCount(0);
      await visitSheet(page, CLIENT).getByRole("button", { name: A.win.close }).click();
      // cancelled, not cancelled, or both: «Отменён», «Без отменённых», «Все» in the status row
      expect(await countOf(chipIn(page, R.status, R.chips.cancelled))).toBe(2);
      expect(await countOf(chipIn(page, R.status, R.chipLive))).toBe(2);
      await status(R.chips.cancelled);
      await expect(rows(page)).toHaveCount(2);
      await expect(rows(page).locator('td[data-col="status"]')).toHaveText([R.chips.cancelled, R.chips.cancelled]);
      // «Без отменённых» is exactly the four statuses not cancelled: «Отменён» goes off, the four go on
      await status(R.chipLive);
      await expect(rows(page)).toHaveCount(2);
      await expect(root(page).locator(".rc-table tbody tr.is-cancelled")).toHaveCount(0);
      await expect(chipIn(page, R.status, R.chipLive)).toHaveAttribute("aria-pressed", "true");
      await expect(chipIn(page, R.status, R.chips.cancelled)).toHaveAttribute("aria-pressed", "false");
      for (const w of [R.chips.waiting, R.chips.confirmed, R.chips.arrived, R.chips.no_show]) await expect(chipIn(page, R.status, w)).toHaveAttribute("aria-pressed", "true");
      // «Отменён» added to them: every status, and «Без отменённых» is no longer pressed
      await status(R.chips.cancelled);
      await expect(rows(page)).toHaveCount(4);
      await expect(chipIn(page, R.status, R.chipLive)).toHaveAttribute("aria-pressed", "false");
      await status(R.chips.cancelled);
      await expect(chipIn(page, R.status, R.chipLive)).toHaveAttribute("aria-pressed", "true");
      // pressed again, it clears
      await status(R.chipLive);
      await expect(chipIn(page, R.status, R.chipAll)).toHaveAttribute("aria-pressed", "true");
      await expect(rows(page)).toHaveCount(4);

      /* ---- «Операции с Excel» → «Выгрузить в Excel»: the filtered list as a real file ---- */
      await root(page).getByRole("button", { name: R.excel }).click();
      const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menu", { name: R.excel }).getByRole("menuitem", { name: R.exportXlsx }).click()]);
      expect(download.suggestedFilename()).toMatch(/^rempire-records-\d{4}-\d{2}-\d{2}\.xlsx$/);
      await expect(toast(page).filter({ hasText: R.exported(4) })).toBeVisible();
      // (the file is in the browser's own temporary folder: read from there, never copied into the repo)
      const file = readXlsx(new Uint8Array(readFileSync(await download.path())));
      expect(file.name).toBe(R.title);
      const X = R.xlsx;
      expect(file.rows[0]).toEqual([X.staff, X.services, X.client, X.phone, X.visit, X.by, X.created, X.status, X.source, X.total]);
      expect(file.rows).toHaveLength(5);
      for (const row of file.rows.slice(1)) {
        expect(row[0]).toBe("Milena Orehhova");
        expect(row[2]).toBe(CLIENT);
        expect(row[3]).toBe(PHONE);
        expect(typeof row[4]).toBe("number");
        expect(row[5]).toBe(R.madeByClient);
        expect(row[8]).toBe(R.sources.online);
      }
      expect(file.rows.slice(1).map((r) => r[7]).sort()).toEqual([A.visit.status.booked, A.visit.status.arrived, A.visit.status.cancelled, A.visit.status.cancelled].sort());
      // the route is ours alone: a request from another site gets nothing
      expect((await page.request.post("/admin/records/export", { headers: { origin: "https://example.test" }, data: {} })).status()).toBe(403);
      await expectNoSideScroll(page);

      // a small laptop: the table is wider than what the sidebar leaves, so it scrolls inside its sheet, never the page
      await page.setViewportSize({ width: 1024, height: 768 });
      await expect(rows(page)).toHaveCount(4);
      expect(await root(page).locator(".rc-sheet").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0);
      await expectNoSideScroll(page);
      await page.setViewportSize({ width: 1440, height: 900 });
    });
  });

  test("on a phone: a row per visit, the filters in a sheet, a tap opens the visit; reached from «Ещё»", async ({ page, barber }, info) => {
    // from «Ещё»
    await page.goto("/admin/more");
    await hydrated(page);
    await tapMore(page, A.nav.records);
    await page.waitForURL(/\/admin\/records$/);
    await hydrated(page);
    await expect(root(page).getByRole("heading", { level: 1, name: R.title })).toBeVisible();
    await expect(menu(page).getByRole("link", { name: A.nav.more })).toHaveAttribute("aria-current", "page");
    await expect(page).toHaveTitle(`${R.title} · REMPIRE`);

    // stacked rows, no table, no ticks, no file, no bulk actions
    const items = root(page).locator(".rc-item:visible");
    await expect(items).toHaveCount(25);
    await expect(root(page).locator(".rc-table:visible")).toHaveCount(0);
    await expect(root(page).getByRole("checkbox")).toHaveCount(0);
    await expect(root(page).getByRole("button", { name: R.cancelPicked })).toBeHidden();
    await expect(root(page).getByRole("button", { name: R.excel })).toBeHidden();
    const total = Number(await root(page).locator(".rc-found b").innerText());
    expect(total).toBeGreaterThan(25);
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
    await shot(page, `${info.project.name}-records`);

    // the status and the source as one row of chips above the list that scrolls sideways, one «Все» (round 22, board 18)
    const strip = root(page).getByRole("group", { name: R.chipsBoth });
    const chip = (word: string) => strip.getByRole("button", { name: new RegExp(`^${word} \\d+$`) });
    await expect(strip.getByRole("button")).toHaveText(
      [R.chipAll, R.chipLive, R.chips.waiting, R.chips.confirmed, R.chips.arrived, R.chips.no_show, R.chips.cancelled, R.sources.online, R.sources.admin, R.sources.import].map((w) => new RegExp(`^${w} \\d+$`)),
    );
    await expect(chip(R.chipAll)).toHaveAttribute("aria-pressed", "true");
    expect(Number(await chip(R.chipAll).locator(".num").innerText())).toBe(total);
    expect((await strip.boundingBox())!.y).toBeLessThan((await items.first().boundingBox())!.y);
    expect(await strip.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    const salon = Number(await chip(R.sources.admin).locator(".num").innerText());
    await chip(R.sources.admin).click();
    await expect(chip(R.sources.admin)).toHaveAttribute("aria-pressed", "true");
    await expect(chip(R.chipAll)).toHaveAttribute("aria-pressed", "false");
    await expect(root(page).locator(".rc-found b")).toHaveText(String(salon));
    await expectNoSideScroll(page);
    await shot(page, `${info.project.name}-records-chips`);
    // a second source as well: either of the two (Dim 19.12)
    const online = Number(await chip(R.sources.online).locator(".num").innerText());
    await chip(R.sources.online).click();
    await expect(chip(R.sources.online)).toHaveAttribute("aria-pressed", "true");
    await expect(chip(R.sources.admin)).toHaveAttribute("aria-pressed", "true");
    await expect(root(page).locator(".rc-found b")).toHaveText(String(salon + online));
    // and a status: the one «Все» clears both rows
    await chip(R.chips.cancelled).click();
    await expect(chip(R.chips.cancelled)).toHaveAttribute("aria-pressed", "true");
    await chip(R.chipAll).click();
    await expect(chip(R.chipAll)).toHaveAttribute("aria-pressed", "true");
    for (const w of [R.sources.admin, R.sources.online, R.chips.cancelled]) await expect(chip(w)).toHaveAttribute("aria-pressed", "false");
    await expect(root(page).locator(".rc-found b")).toHaveText(String(total));

    // the filters are a sheet behind the funnel alone: no word on it, the word its name and its tooltip, 44px square (Dim's review of board 18)
    const funnel = root(page).getByRole("button", { name: R.filters, exact: true });
    await expect(funnel).toHaveText("");
    await expect(funnel).toHaveAttribute("title", R.filters);
    await expect(funnel.locator(".rb-fbadge")).toHaveCount(0);
    const fb = (await funnel.boundingBox())!;
    expect(Math.min(fb.width, fb.height)).toBeGreaterThanOrEqual(40);
    // this phone's own barber
    await funnel.click();
    const sheet = page.getByRole("dialog", { name: R.filters });
    await expect(sheet).toBeVisible();
    // every choice there is a list of ticks (Dim 19.12): no select is left; «Отменён» is one of the statuses,
    // so «Отменённые или нет» is gone
    await expect(sheet.getByRole("combobox")).toHaveCount(0);
    await expect(sheet.getByRole("group", { name: R.status, exact: true }).locator("label")).toHaveText([R.chips.waiting, R.chips.confirmed, R.chips.arrived, R.chips.no_show, R.chips.cancelled]);
    await expect(sheet.getByRole("group", { name: R.source, exact: true }).locator("label")).toHaveText([R.sources.online, R.sources.admin, R.sources.import]);
    await expect(sheet.getByRole("group", { name: R.by, exact: true }).getByLabel(R.byClient, { exact: true })).not.toBeChecked();
    await expect(sheet.getByText(R.cancelled, { exact: true })).toHaveCount(0);
    await sheet.getByRole("group", { name: R.staff, exact: true }).getByLabel(barber.name, { exact: true }).check();
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
    await sheet.getByRole("button", { name: R.show, exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await expect(root(page).locator(".rc-list.is-busy")).toHaveCount(0);
    const his = Number(await root(page).locator(".rc-found b").innerText());
    expect(his).toBeGreaterThan(0);
    expect(his).toBeLessThan(total);
    // one filter set: a badge «1» on the funnel, «Фильтры · 1» its name
    const set = root(page).getByRole("button", { name: `${R.filters} · 1`, exact: true });
    await expect(set.locator(".rb-fbadge")).toHaveText("1");
    await expect(set).toHaveAttribute("title", R.filters);
    await shot(page, `${info.project.name}-records-funnel-badge`);
    await expect(items).toHaveCount(Math.min(his, 25));
    for (const text of await items.allInnerTexts()) expect(text).toContain(barber.name);
    expect(new URL(page.url()).search).toBe("");

    // a tap opens the visit, as the calendar does; closed without a change
    const name = (await items.first().locator("b").innerText()).split(" · ")[1];
    await items.first().click();
    const visit = visitSheet(page, name);
    await expect(visit).toBeVisible();
    await expect(visit.locator(".vs-staff")).toContainText(barber.name);
    await expectNoSideScroll(page);
    // «Перенести» is a form here, no grid being under it; its ✕ and Escape go back to the visit
    for (const leave of [() => page.getByRole("dialog").getByRole("button", { name: A.close }).click(), () => page.keyboard.press("Escape")]) {
      await visit.getByRole("button", { name: A.vs.move, exact: true }).click();
      await expect(page.getByRole("dialog").getByLabel(A.visit.date)).toBeVisible();
      await leave();
      await expect(page.getByLabel(A.visit.date)).toHaveCount(0);
      await expect(visit).toBeVisible();
    }
    await visit.getByRole("button", { name: A.close }).click();
    await expect(visit).toHaveCount(0);
  });
});
