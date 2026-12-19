import path from "node:path";
import type { Page } from "@playwright/test";
import { OUT } from "./env";
import { A, asOwner, demoId, expect, expectNoSideScroll, hydrated, postBooking, smallTargets, tallinnDate, test, toast } from "./helpers";

/**
 * The reports Dim asked for in round 10 (20.11): «Основные показатели»
 * (sales, attendance, fill rate), «Визиты» (today's visits and the booking
 * feed) and «Отзывы»; then «Сообщения» (every message the app sent) and
 * «Изменения данных» (the change log, the owner's), decision 29. The owner
 * opens each on a phone and on a wide screen; the page has its title and its
 * cards, and nothing scrolls sideways. The demo has no reviews in the last
 * twelve months, so «Отзывы» says there are none unless salon-review.spec.ts
 * has sent one; it and the two logs hold whatever the other specs did, so
 * they show their count, and a change unfolds when there is one.
 */
const D = A.dash;
/** The fake client of the feed's test, and the comment he books with. */
const FEED_CLIENT = "E2E Visits";
const FEED_PHONE = "+37255550631";
const FEED_NOTE = "Коротко по бокам";

const shot = async (page: Page, name: string, wide = false) => {
  const file = wide ? `pc-rep-${name}.png` : `${test.info().project.name}-rep-${name}.png`;
  const body = await page.screenshot({ fullPage: true, path: path.join(OUT, "screens", file) });
  await test.info().attach(file, { body, contentType: "image/png" });
};

const open = async (page: Page, url: string, title: string) => {
  await page.goto(url);
  await expect(page.locator("h1.adm-h1:visible", { hasText: title })).toBeVisible();
  await hydrated(page);
};

const K = A.kpiPhone;

/**
 * «Отзывы» and «Изменения» from 900px: the one filter bar of «Записи»
 * (round 22): «Найдено N» beside the title, the period first, applied as it
 * is pressed, no «Показать»; the page size under the list.
 */
async function oneBar(page: Page, name: string, show: string) {
  const bar = page.getByRole("search", { name });
  await expect(bar.getByRole("button", { name: show, exact: true })).toHaveCount(0);
  expect((await page.locator(".rb-found:visible").boundingBox())!.y).toBeLessThan((await bar.boundingBox())!.y);
  const month = bar.getByRole("group", { name: A.listBar.period }).getByRole("button", { name: A.listBar.month, exact: true });
  await expect(month).toHaveAttribute("aria-pressed", "false");
  const answer = page.waitForResponse((r) => r.request().method() === "POST" && !!r.request().headers()["next-action"]);
  await month.click();
  await answer;
  await expect(month).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".rc-found:visible b")).toHaveText(/^[0-9]+$/);
  await expectNoSideScroll(page);
}

/**
 * A phone's filter button (Dim's review of board 18): the funnel alone, no word on it; the word its name and
 * its tooltip, «Фильтры · N» with N set, N a badge on it; at least 40px square.
 */
async function funnel(page: Page, word: string, n = 0) {
  const button = page.getByRole("button", { name: n ? `${word} · ${n}` : word, exact: true });
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("title", word);
  if (n) await expect(button.locator(".rb-fbadge")).toHaveText(String(n));
  else await expect(button).toHaveText("");
  const b = (await button.boundingBox())!;
  expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(40);
  return button;
}

const checks = (wide: boolean) => {
  if (wide)
    test("«Основные показатели»: sales, attendance and fill rate", async ({ page }) => {
      await open(page, "/admin/analytics", D.kpi);
      for (const h of [D.sales, D.attendance, D.fill]) {
        await expect(page.getByRole("heading", { level: 2, name: h })).toBeVisible();
      }
      // «Фильтры» is the funnel alone: the word its name and its tooltip (Dim's review of board 18)
      const funnel = page.getByRole("button", { name: D.filters, exact: true });
      await expect(funnel).toHaveText("");
      await expect(funnel).toHaveAttribute("title", D.filters);
      await expectNoSideScroll(page);
      await shot(page, "kpi", wide);

      // its barbers are ticks (Dim, 19.12.2026): two ticked are one filter set, both in the address
      await funnel.click();
      const ticks = () => page.getByRole("dialog", { name: D.filters }).getByRole("group", { name: D.staff }).getByRole("checkbox");
      await expect(ticks().first()).not.toBeChecked();
      await ticks().nth(0).check();
      await ticks().nth(1).check();
      await page.getByRole("dialog", { name: D.filters }).getByRole("button", { name: D.apply, exact: true }).click();
      await page.waitForURL((u) => (u.searchParams.get("staff") ?? "").split(",").length === 2);
      const set = page.getByRole("button", { name: `${D.filters} · 1`, exact: true });
      await expect(set).toBeVisible();
      await set.click();
      await expect(ticks().nth(0)).toBeChecked();
      await expect(ticks().nth(1)).toBeChecked();
      // «Сбросить все» takes the ticks off: everyone again
      await page.getByRole("dialog", { name: D.filters }).getByRole("button", { name: D.reset, exact: true }).click();
      await page.getByRole("dialog", { name: D.filters }).getByRole("button", { name: D.apply, exact: true }).click();
      await page.waitForURL((u) => !u.searchParams.has("staff"));
      await expect(page.getByRole("button", { name: D.filters, exact: true })).toBeVisible();
    });
  else
    test("«Отчёты» on a phone: the period, a barber, the revenue and its rows", async ({ page }) => {
      await page.goto("/admin");
      await hydrated(page);
      // the tab bar's «Отчёты» opens the phone page
      await page.getByRole("navigation", { name: A.sections }).getByRole("link", { name: A.nav.reports }).click();
      await page.waitForURL(/\/admin\/analytics$/);
      const pk = page.locator(".pk:visible");
      await expect(pk.getByRole("heading", { level: 1, name: K.title })).toBeVisible();
      await hydrated(page);
      // a month by default, against the month before
      const seg = pk.getByRole("group", { name: K.perLabel });
      await expect(seg.getByRole("button")).toHaveText([K.pers.day, K.pers.week, K.pers.month, K.pers.range]);
      await expect(seg.getByRole("button", { name: K.pers.month })).toHaveAttribute("aria-pressed", "true");
      const rev = pk.locator(".pk-rev");
      await expect(rev).toHaveAccessibleName(/^Выручка за /);
      await expect(rev.locator(".pk-sum")).toHaveText(/ €$/);
      await expect(rev.locator(".pk-bars span")).toHaveCount(7);
      await expect(rev.locator(".pk-bars")).toHaveAccessibleName(new RegExp(`^${K.bars}: `));
      await expect(pk.locator(".pk-rows dt b")).toHaveText([K.clients, K.records, K.noShows, K.goods, K.load]);
      await expect(pk.locator(".pk-rows dt small")).toHaveText([K.avg, K.online, K.cancelled, K.goodsSold, K.loadHint]);
      await expect(pk.locator(".pk-rows dd b").first()).toHaveText(/^\d+$/);
      await expectNoSideScroll(page);
      expect(await smallTargets(page)).toEqual([]);
      await shot(page, "kpi", wide);

      // a day: its own revenue
      await seg.getByRole("button", { name: K.pers.day }).click();
      await expect(seg.getByRole("button", { name: K.pers.day })).toHaveAttribute("aria-pressed", "true");
      await expect(pk).toHaveAttribute("aria-busy", "false");
      await expect(pk.locator(".pk-pick input")).toHaveAttribute("type", "date");

      // one barber: a row ticks him, «Показать» applies (Dim, 19.12.2026: any number of them)
      await expect(pk.locator(".pk-staff b")).toHaveText(K.allStaff);
      await pk.locator(".pk-staff").click();
      const sheet = page.getByRole("dialog", { name: K.staff });
      const list = sheet.getByRole("group", { name: K.staff });
      const everyone = list.getByRole("button", { name: K.allStaff });
      await expect(everyone).toHaveAttribute("aria-pressed", "true");
      const [one, two] = [list.getByRole("button").nth(1), list.getByRole("button").nth(2)];
      const name = (await one.innerText()).trim();
      await one.click();
      await expect(one).toHaveAttribute("aria-pressed", "true");
      await expect(everyone).toHaveAttribute("aria-pressed", "false");
      // the sheet stays for the next tick
      await expect(sheet).toBeVisible();
      await sheet.getByRole("button", { name: K.show, exact: true }).click();
      await expect(sheet).toHaveCount(0);
      await expect(pk.locator(".pk-staff b")).toHaveText(name);
      await expect(pk).toHaveAttribute("aria-busy", "false");
      // a second one: «Сотрудники: 2»; «Все сотрудники» takes every tick off again
      await pk.locator(".pk-staff").click();
      await expect(one).toHaveAttribute("aria-pressed", "true");
      await two.click();
      await sheet.getByRole("button", { name: K.show, exact: true }).click();
      await expect(pk.locator(".pk-staff b")).toHaveText(`${D.staff}: 2`);
      await expect(pk).toHaveAttribute("aria-busy", "false");
      await pk.locator(".pk-staff").click();
      await everyone.click();
      await expect(one).toHaveAttribute("aria-pressed", "false");
      await expect(two).toHaveAttribute("aria-pressed", "false");
      await sheet.getByRole("button", { name: K.show, exact: true }).click();
      await expect(pk.locator(".pk-staff b")).toHaveText(K.allStaff);
      await expect(pk).toHaveAttribute("aria-busy", "false");

      // «Период» asks for two dates first
      await seg.getByRole("button", { name: K.pers.range }).click();
      const range = page.getByRole("dialog", { name: K.pers.range });
      await expect(range.getByLabel(K.from)).toBeVisible();
      await expect(range.getByLabel(K.to)).toBeVisible();
      await range.getByRole("button", { name: K.show }).click();
      await expect(range).toHaveCount(0);
      await expect(seg.getByRole("button", { name: K.pers.range })).toHaveAttribute("aria-pressed", "true");
      await expect(rev).toHaveAccessibleName(K.revenueRange);
      await expectNoSideScroll(page);
    });

  test("«Визиты»: the day's visits and the booking feed", async ({ page }) => {
    await open(page, "/admin/dashboard", D.visitsTitle);
    const tabs = page.locator(".dsv-tabs:visible button");
    if (wide) {
      // both panels side by side, no tabs
      await expect(page.getByRole("heading", { level: 2, name: D.visitsTitle })).toBeVisible();
      await expect(page.getByRole("heading", { level: 2, name: D.feedTitle })).toBeVisible();
      await expect(tabs).toHaveCount(0);
    } else {
      // a phone: two tabs, «Визиты (N)» and «Лента · N новые», one panel at a time
      await expect(tabs).toHaveCount(2);
      await expect(tabs.nth(0)).toHaveText(/^\S+ \(\d+\)$/);
      await expect(tabs.nth(0)).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator(".dsv-left:visible")).toHaveCount(1);
      await expect(page.locator(".dsv-feed:visible")).toHaveCount(0);
      await tabs.nth(1).click();
      await expect(tabs.nth(1)).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator(".dsv-feed:visible")).toHaveCount(1);
      await expect(page.locator(".dsv-left:visible")).toHaveCount(0);
      await expect(page.getByRole("button", { name: D.feedFilters.online, exact: true })).toBeVisible();
      expect(await smallTargets(page)).toEqual([]);
      await shot(page, "visits-feed");
      await tabs.nth(0).click();
      await expect(page.locator(".dsv-left:visible")).toHaveCount(1);
    }
    // today's numbers on top (round 21): five, each a number; one tapped lists its visits, tapped again the list is back
    const stats = page.locator(".dsv-stat:visible");
    await expect(stats).toHaveCount(5);
    await expect(stats.first()).toContainText(D.stats.visits);
    await expect(stats.first().locator("b")).toHaveText(/^\d+$/);
    await stats.first().click();
    await expect(stats.first()).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("heading", { level: 2, name: D.pickedList(D.stats.visits) })).toBeVisible();
    await expect(page.locator(".dsv-left:visible")).toHaveAttribute("aria-busy", "false");
    await stats.first().click();
    await expect(stats.first()).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("heading", { level: 2, name: D.visitsTitle })).toBeVisible();
    await expect(page.locator(".dsv-left:visible")).toHaveAttribute("aria-busy", "false");
    // each day of the visits has its heading and its whole count («12 визитов · пришли 3»); the demo may have none ahead.
    // From 900px a table: the status by shape and word, the sum; a phone keeps its cards
    const rows = page.locator(wide ? ".dsv-tr:visible" : ".dsv-row:visible");
    if (await rows.count()) {
      await expect(page.locator(wide ? ".dsv-left .dsv-tday span:visible" : ".dsv-left .dsv-day-head span:visible").first()).toHaveText(/\d/);
      await expect(rows.first().locator(wide ? ".dsv-st" : ".dsv-pill")).toHaveText(new RegExp(Object.values(D.pill).join("|")));
      if (wide) await expect(rows.first().locator(".c-sum")).toHaveText(/\d €$/);
    }
    expect(await smallTargets(page)).toEqual([]);
    await page.getByRole("button", { name: D.past }).click();
    await expect(page.getByRole("button", { name: D.past })).toHaveAttribute("aria-pressed", "true");
    // the past visits come from the server: the panel is busy until they are in
    await expect(page.locator(".dsv-left:visible")).toHaveAttribute("aria-busy", "false");
    await expectNoSideScroll(page);
    await shot(page, "visits", wide);
  });

  test("«Визиты»: an online booking in the feed, new until ✓ confirms it", async ({ page }, info) => {
    // booked online for a fake client through the booking's own API, far enough ahead that no other spec takes the time
    const from = 30 + (wide ? 10 : 0) + (info.project.name === "iphone" ? 20 : 0);
    const staff = demoId("staff", "slava");
    const service = demoId("service", "clip");
    const res = await page.request.get(`/api/slots?services=${service}&staff=${staff}&from=${tallinnDate(from)}&days=10`);
    expect(res.ok()).toBe(true);
    const day = ((await res.json()) as { days: { d: string; s: [number, string, number][] }[] }).days.find((d) => d.s.length > 0);
    expect(day).toBeTruthy();
    const slot = day!.s[Math.floor(day!.s.length / 2)];
    // (through the SMS code when the number is new: postBooking)
    const booked = await postBooking(page.request, `e2e-reports-feed-${info.project.name}-${wide ? "wide" : "phone"}`, {
      serviceIds: [service],
      staffId: staff,
      startsAt: new Date(slot[0]).toISOString(),
      extraCents: slot[2],
      name: FEED_CLIENT,
      phone: FEED_PHONE,
      comment: FEED_NOTE,
      locale: "ru",
      smsReminder: false,
    });
    expect([200, 201]).toContain(booked.status());

    await open(page, "/admin/dashboard", D.visitsTitle);
    if (!wide) {
      // the feed's tab counts the new ones
      const feedTab = page.locator(".dsv-tabs:visible button").nth(1);
      await expect(feedTab).toHaveText(new RegExp(`^${D.tabFeed(0)} · \\d+`));
      await feedTab.click();
    }
    const entry = page.locator("article.dsv-entry:visible", { hasText: FEED_CLIENT }).first();
    await expect(entry.locator(".dsv-tag")).toHaveText(D.tags.online);
    // its history, a line a row: the client booked online, with the comment
    await expect(entry.locator(".dsv-log > li").first().locator("p").last()).toHaveText(`${D.what.online}. ${D.comment(FEED_NOTE)}`);
    await expectNoSideScroll(page);
    await shot(page, "visits-feed-new", wide);
    // ✓ on a wide screen, the big «Подтвердить» on a phone: the same action
    const confirm = entry.getByRole("button", { name: new RegExp(`^${D.confirm}: ${FEED_CLIENT}`) });
    await expect(confirm).toHaveCount(1);
    if (!wide) await expect(confirm).toHaveText(D.confirmShort);
    await confirm.click();
    await expect(toast(page)).toContainText(D.confirmed);
    await expect(confirm).toHaveCount(0);
    await expect(entry.locator(".dsv-log > li").first().locator("p").last()).toContainText(D.what.confirmed);
  });

  test("«Отзывы»: none in the demo's last twelve months, or the ones salon-review.spec.ts sent", async ({ page }) => {
    await open(page, "/admin/reviews", A.reviews.title);
    const found = page.locator(".rc-found:visible");
    await expect(found).toBeVisible();
    const n = Number(await found.locator("b").textContent());
    if (n > 0) await expect(page.locator(wide ? ".rv-table tbody tr:visible" : ".rv-rows li:visible").first()).toBeVisible();
    else await expect(page.getByText(A.reviews.none)).toBeVisible();
    await expectNoSideScroll(page);
    await shot(page, "reviews", wide);
    if (wide) await oneBar(page, A.reviews.filters, A.reviews.show);
    else await funnel(page, A.reviews.filters);
  });

  test("«Сообщения»: the log of what was sent", async ({ page }) => {
    await open(page, "/admin/messages", A.messages.title);
    const found = page.locator(".rc-found:visible");
    await expect(found).toBeVisible();
    const n = Number(await found.locator("b").textContent());
    if (n > 0) await expect(page.locator(wide ? ".msg-table tbody tr:visible" : ".msg-rows li:visible").first()).toBeVisible();
    else await expect(page.getByText(A.messages.none)).toBeVisible();
    // the channel as chips with their counts (round 21), applied at once: «WhatsApp» lists the SMS that went WhatsApp first.
    // From 900px they are in the bar; on a phone one row above the cards that scrolls sideways (round 22, board 18)
    const M = A.messages;
    const chips = page.getByRole("group", { name: M.channel, exact: true }).getByRole("button");
    const chip = (word: string) => chips.filter({ hasText: new RegExp(`^${word} \\d+$`) });
    await expect(chips).toHaveText([M.chipAll, M.channels.sms, M.channels.whatsapp, M.channels.email, M.channels.push].map((w) => new RegExp(`^${w} \\d+$`)));
    await expect(chip(M.chipAll)).toHaveAttribute("aria-pressed", "true");
    // «Все» counts what «Найдено» says
    expect(Number(await chip(M.chipAll).locator(".num").innerText())).toBe(n);
    const wa = Number(await chip(M.channels.whatsapp).locator(".num").innerText());
    const sms = Number(await chip(M.channels.sms).locator(".num").innerText());
    const answer = () => page.waitForResponse((r) => r.request().method() === "POST" && !!r.request().headers()["next-action"]);
    let asked = answer();
    await chip(M.channels.whatsapp).click();
    await asked;
    await expect(chip(M.channels.whatsapp)).toHaveAttribute("aria-pressed", "true");
    await expect(chip(M.chipAll)).toHaveAttribute("aria-pressed", "false");
    await expect(found.locator("b")).toHaveText(String(wa));
    // a second chip adds its channel (Dim 19.12.2026: any number). A WhatsApp-first message is an SMS row too,
    // so «SMS» and «WhatsApp» together are the SMS rows, each once: «SMS»'s own count, never the sum of the two
    asked = answer();
    await chip(M.channels.sms).click();
    await asked;
    await expect(chip(M.channels.sms)).toHaveAttribute("aria-pressed", "true");
    await expect(chip(M.channels.whatsapp)).toHaveAttribute("aria-pressed", "true");
    await expect(found.locator("b")).toHaveText(String(sms));
    // a picked chip again takes its channel off
    asked = answer();
    await chip(M.channels.whatsapp).click();
    await asked;
    await expect(chip(M.channels.whatsapp)).toHaveAttribute("aria-pressed", "false");
    await expect(chip(M.channels.sms)).toHaveAttribute("aria-pressed", "true");
    await expect(found.locator("b")).toHaveText(String(sms));
    // «Все» clears them
    asked = answer();
    await chip(M.chipAll).click();
    await asked;
    await expect(chip(M.chipAll)).toHaveAttribute("aria-pressed", "true");
    await expect(chip(M.channels.sms)).toHaveAttribute("aria-pressed", "false");
    await expect(found.locator("b")).toHaveText(String(n));
    if (wide) {
      const bar = page.getByRole("search", { name: M.filters });
      // the period first, then the search; the type, the status and the channel under them
      await expect(bar.getByRole("group", { name: A.listBar.period })).toBeVisible();
      await expect(bar.getByRole("searchbox", { name: M.search })).toBeVisible();
      // the type and the status: each a menu of ticks (multi-pick.tsx), «Все …» while nothing is ticked
      const kinds = bar.locator(".mp-btn").nth(0);
      const statuses = bar.locator(".mp-btn").nth(1);
      await expect(kinds).toHaveText(M.allKinds);
      await expect(statuses).toHaveText(M.allStatuses);
      // the page size and the pager under the list, not in the bar
      await expect(bar.getByRole("combobox", { name: M.perPageLabel })).toHaveCount(0);
      if (n > 0) expect((await page.getByRole("combobox", { name: M.perPageLabel }).boundingBox())!.y).toBeGreaterThan((await page.locator(".msg-table").boundingBox())!.y);
      // a type asks at once, no «Показать»; the menu stays open for the next tick
      await kinds.click();
      const menu = page.getByRole("menu", { name: M.kind });
      const tick = (name: string) => menu.getByRole("menuitemcheckbox", { name, exact: true });
      asked = answer();
      await tick(M.kinds.login_code).click();
      await asked;
      await expect(tick(M.kinds.login_code)).toHaveAttribute("aria-checked", "true");
      await expect(kinds).toHaveText(M.kinds.login_code);
      // its group «Другое» shows a dash: only some of its types are ticked
      await expect(tick(M.groups.other)).toHaveAttribute("aria-checked", "mixed");
      await expect(found.locator("b")).toHaveText(/^[0-9]+$/);
      // a second type: either one; the button says how many
      asked = answer();
      await tick(M.kinds.invoice).click();
      await asked;
      await expect(tick(M.groups.other)).toHaveAttribute("aria-checked", "true");
      await expect(kinds).toHaveText(`${M.kind}: 2`);
      await expect(found.locator("b")).toHaveText(/^[0-9]+$/);
      // «Сбросить» at the menu's foot: every type again
      asked = answer();
      await menu.getByRole("menuitem", { name: A.listBar.clear, exact: true }).click();
      await asked;
      await expect(kinds).toHaveText(M.allKinds);
      await expect(found.locator("b")).toHaveText(String(n));
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await oneBar(page, M.filters, M.show);
    } else {
      // the chip row is above the cards, and the sheet no longer has the channel
      if (n > 0) expect((await page.locator(".rb-scroll:visible").boundingBox())!.y).toBeLessThan((await page.locator(".msg-rows li:visible").first().boundingBox())!.y);
      await (await funnel(page, M.filters)).click();
      const sheet = page.locator("form#msg-f");
      await expect(sheet.getByLabel(M.channel)).toHaveCount(0);
      // the period, the type, the status and the search are there, a draft until «Показать»
      await expect(sheet.getByRole("group", { name: A.listBar.period })).toBeVisible();
      // the type and the status as ticks: a group's box ticks all its types, and is part-ticked when some are off
      const kinds = sheet.getByRole("group", { name: M.kind, exact: true });
      await expect(sheet.getByRole("group", { name: M.status, exact: true }).getByRole("checkbox", { name: M.statuses.failed, exact: true })).toBeVisible();
      const box = (name: string) => kinds.getByRole("checkbox", { name, exact: true });
      await box(M.groups.other).check();
      await expect(box(M.kinds.login_code)).toBeChecked();
      await expect(box(M.kinds.invoice)).toBeChecked();
      await box(M.kinds.invoice).uncheck();
      await expect(box(M.groups.other)).toHaveAttribute("aria-checked", "mixed");
      asked = answer();
      await page.locator("button[form=msg-f]").click();
      await asked;
      await expect(sheet).toHaveCount(0);
      await expect(found).toBeVisible();
      // the type is one filter set: a badge on the funnel
      await funnel(page, M.filters, 1);
    }
    await expectNoSideScroll(page);
    await shot(page, "messages", wide);
  });

  test("«Изменения данных»: the change log, a row unfolds", async ({ page }) => {
    await open(page, "/admin/changes", A.changes.title);
    const found = page.locator(".rc-found:visible");
    await expect(found).toBeVisible();
    const n = Number(await found.locator("b").textContent());
    if (n > 0) {
      const fold = page.locator("button[aria-controls^='chg-']:visible").first();
      await fold.click();
      await expect(fold).toHaveAttribute("aria-expanded", "true");
      await expect(page.locator(`#${await fold.getAttribute("aria-controls")}`)).toBeVisible();
    } else await expect(page.getByText(A.changes.none)).toBeVisible();
    await expectNoSideScroll(page);
    await shot(page, "changes", wide);
    // the author and the object take any number of their values (Dim 19.12.2026): a menu of ticks from 900px,
    // ticks in a phone's sheet; the authors are the logins, then the client and the app
    const C = A.changes;
    const answer = () => page.waitForResponse((r) => r.request().method() === "POST" && !!r.request().headers()["next-action"]);
    if (wide) {
      const bar = page.getByRole("search", { name: C.filters });
      const authors = bar.locator(".mp-btn").nth(0);
      const objects = bar.locator(".mp-btn").nth(1);
      await expect(authors).toHaveText(C.allAuthors);
      await expect(objects).toHaveText(C.allEntities);
      await authors.click();
      const who = await page.getByRole("menu", { name: C.author }).getByRole("menuitemcheckbox").allTextContents();
      expect(who.slice(-2)).toEqual([C.authors.client, C.systemPick]);
      await page.keyboard.press("Escape");
      await objects.click();
      const menu = page.getByRole("menu", { name: C.entity });
      const tick = (name: string) => menu.getByRole("menuitemcheckbox", { name, exact: true });
      let asked = answer();
      await tick(C.entities.appointment).click();
      await asked;
      await expect(objects).toHaveText(C.entities.appointment);
      asked = answer();
      await tick(C.entities.client).click();
      await asked;
      await expect(tick(C.entities.appointment)).toHaveAttribute("aria-checked", "true");
      await expect(tick(C.entities.client)).toHaveAttribute("aria-checked", "true");
      await expect(objects).toHaveText(`${C.entity}: 2`);
      await expect(page.locator(".rc-found:visible b")).toHaveText(/^[0-9]+$/);
      asked = answer();
      await menu.getByRole("menuitem", { name: A.listBar.clear, exact: true }).click();
      await asked;
      await expect(objects).toHaveText(C.allEntities);
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await oneBar(page, C.filters, C.show);
    } else {
      await (await funnel(page, C.filters)).click();
      const sheet = page.locator("form#chg-f");
      const who = sheet.getByRole("group", { name: C.author, exact: true });
      await expect(who.getByRole("checkbox").last()).toHaveAccessibleName(C.systemPick);
      const what = sheet.getByRole("group", { name: C.entity, exact: true });
      await what.getByRole("checkbox", { name: C.entities.appointment, exact: true }).check();
      await what.getByRole("checkbox", { name: C.entities.client, exact: true }).check();
      const asked = answer();
      await page.locator("button[form=chg-f]").click();
      await asked;
      await expect(sheet).toHaveCount(0);
      // two objects are one filter set: a badge of 1 on the funnel
      await funnel(page, C.filters, 1);
    }
  });
};

test.describe("the reports, on a phone", () => {
  test.use(asOwner);
  checks(false);
});

test.describe("the reports, on a wide screen", () => {
  test.use({ ...asOwner, viewport: { width: 1440, height: 900 } });
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== "android", "one wide run is enough");
  });
  checks(true);
});
