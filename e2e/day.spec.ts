import path from "node:path";
import type { Page } from "@playwright/test";
import { cap, dateWords } from "../src/app/b/copy.shared";
import { OUT } from "./env";
import { A, asBarber, B, expect, expectNoSideScroll, hydrated, nextWorkday, openRights, phoneOf, rightsGroup, saveRights, sheet, smallTargets, tallinnDate, test } from "./helpers";

/**
 * B2: his day and his week. His day is one column of the salon's journal
 * (board MyDay-Grid): the dark bar with the day, a row with him and the day's
 * numbers, the grid, the week floating at the bottom.
 */
test.describe("his day", () => {
  test.use(asBarber);

  test("today: his one column of the journal; a tap on a visit opens the visit sheet, «Пришёл» marks it, «Ожидание» back; no «Готово»", async ({ page, barber }) => {
    await page.goto("/b");
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1, name: B.day.today })).toBeVisible();
    // one column, his: his name over it, the day's visits and, on a working day, how full it is
    // (the demo gives today's visits even on his day off: then the line says «Выходной» instead)
    await expect(page.locator(".bx-cal .cal-col")).toHaveCount(1);
    await expect(page.locator(".bx-cal-sum b")).toHaveText(barber.name);
    await expect(page.locator(".bx-cal-sum p")).toHaveText(/^\d+ запис/);
    const sumLine = (await page.locator(".bx-cal-sum p").innerText()).trim();
    if (sumLine.endsWith(B.day.off)) await expect(page.locator(".bx-cal-load")).toHaveCount(0);
    else await expect(page.locator(".bx-cal-load small")).toHaveText(new RegExp(`^${B.day.busy(0).replace("0", "\\d+")}$`));
    // today is in the strip: no «Сегодня» in the bar
    await expect(page.locator(".bx-cal .cal-bar").getByRole("button", { name: B.day.today, exact: true })).toHaveCount(0);

    // a visit still waiting: the app's one visit sheet, its four chips
    const visit = page.locator(".bx-cal .cal-v.st-booked", { hasText: "Demo client" }).first();
    const times = (await visit.locator(".t span").first().innerText()).trim();
    const same = page.locator(".bx-cal .cal-v").filter({ has: page.locator(".t span", { hasText: times }) });
    await visit.click();
    const s = sheet(page);
    await expect(s.locator(".vs-time")).toHaveText(times);
    const chips = s.getByRole("group", { name: B.vs.status });
    await expect(chips.getByRole("button")).toHaveText([B.vs.chips.booked, B.vs.chips.arrived, B.vs.chips.no_show, B.vs.chips.confirmed]);
    await expect(s.getByRole("button", { name: "Готово" })).toHaveCount(0);
    const arrived = chips.getByRole("button", { name: B.vs.chips.arrived, exact: true });
    await arrived.click();
    await expect(arrived).toHaveAttribute("aria-pressed", "true");
    await expect(same).toHaveClass(/st-arrived/);
    // «Ожидание» takes it back
    const waiting = chips.getByRole("button", { name: B.vs.chips.booked, exact: true });
    await waiting.click();
    await expect(waiting).toHaveAttribute("aria-pressed", "true");
    await expect(same).toHaveClass(/st-booked/);
    await s.getByRole("button", { name: B.close }).click();
    await expect(s).toHaveCount(0);
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
  });

  test("today: who is next over his row (round 22), a tap opens that visit; not on another day", async ({ page }) => {
    // the phone's clock early this morning: the whole day is still ahead, so someone is next
    await page.clock.install({ time: new Date(`${tallinnDate()}T03:00:00Z`) });
    await page.goto("/b");
    await hydrated(page);
    const next = page.locator(".bx-cal .bx-next");
    await expect(next).toHaveText(new RegExp(`^${B.day.next("\\d\\d:\\d\\d")}· .+${B.day.inMin(5).replace("5", "\\d+").replace(/ мин$/, "")}`));
    // the server drew the line with its own clock; wait until the phone's early clock has redrawn it («через 4 ч» or so, not the server's «через 25 мин»)
    await expect(next.locator(".in")).toHaveText(/ ([3-9]|1\d) ч/);
    const time = (await next.locator("b").innerText()).replace(B.day.next(""), "").trim();
    const name = (await next.locator(".who").innerText()).replace(/^·\s*/, "").trim();
    // above his row, under the bar
    const [line, row] = await Promise.all([next.boundingBox(), page.locator(".bx-cal-sum").boundingBox()]);
    expect(line!.y + line!.height).toBeLessThanOrEqual(row!.y + 1);
    await next.click();
    const s = sheet(page);
    await expect(s.getByRole("heading", { name })).toBeVisible();
    await expect(s.locator(".vs-time")).toHaveText(new RegExp(`^${time}–`));
    await s.getByRole("button", { name: B.close }).click();
    await expect(s).toHaveCount(0);
    // another day has no «Дальше»
    await page.goto(`/b?d=${tallinnDate(1)}`);
    await hydrated(page);
    await expect(page.locator(".bx-cal-sum")).toBeVisible();
    await expect(page.locator(".bx-cal .bx-next")).toHaveCount(0);
  });

  test("another day: the strip, or the date in the bar for another week; the visits, the lunch break; «Сегодня» back", async ({ page, barber }) => {
    // his next working day: the second day of the demo visits
    const day = nextWorkday(barber.slug);
    await page.goto("/b");
    await hydrated(page);
    const strip = page.getByRole("navigation", { name: B.day.days });
    await expect(strip.getByRole("button")).toHaveCount(7);
    await expect(strip.getByRole("button", { pressed: true })).toHaveCount(1);
    // the strip's buttons carry the day's words; `day` may be in a later week (he may be away for a week)
    const button = strip.getByRole("button", { name: new RegExp(`^${cap(dateWords(day, "ru", { weekday: "long", day: "numeric", month: "long" }))}`) });
    if (await button.count()) await button.click();
    else await page.locator(".bx-cal .cal-bar").getByLabel(B.day.pickDate).fill(day);
    await expect(page).toHaveURL(new RegExp(`d=${day}`));
    await expect(page.locator(".bx-cal .cal-bar").getByLabel(B.day.pickDate)).toHaveValue(day);
    // the five demo visits of that day in his column, and the lunch break
    const visits = page.locator(".bx-cal .cal-v:visible", { hasText: "Demo client" });
    await expect(visits).toHaveCount(5);
    await expect(visits.first().locator(".t span").first()).toHaveText(/^\d\d:\d\d–\d\d:\d\d$/);
    await expect(visits.first().locator(".bx-cv-sum")).toContainText("€");
    await expect(page.locator(".bx-cal .cal-off", { hasText: B.day.kinds.block })).toBeVisible();
    await expect(page.locator(".bx-cal-sum p")).toContainText("€");
    // back to today: the bar's «Сегодня» when today is in another week, else the strip
    const toToday = page.locator(".bx-cal .cal-bar").getByRole("button", { name: B.day.today, exact: true });
    if (await toToday.count()) await toToday.click();
    else await strip.locator("button.is-today").click();
    await expect(page.getByRole("heading", { level: 1, name: B.day.today })).toBeVisible();
  });

  test("a swipe on the strip is the next week; the bar's «Сегодня» comes back", async ({ page }) => {
    await page.goto("/b");
    await hydrated(page);
    const strip = page.getByRole("navigation", { name: B.day.days });
    const b = (await strip.boundingBox())!;
    await page.mouse.move(b.x + b.width * 0.75, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.2, b.y + b.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.waitForURL((u) => u.searchParams.get("d") === tallinnDate(7));
    await hydrated(page);
    const toToday = page.locator(".bx-cal .cal-bar").getByRole("button", { name: B.day.today, exact: true });
    await expect(toToday).toBeVisible();
    await toToday.click();
    await page.waitForURL((u) => u.pathname === "/b" && !u.searchParams.has("d"));
    await expect(page.getByRole("heading", { level: 1, name: B.day.today })).toBeVisible();
  });

  test("a visit's sheet: the time, the services, the total, the four chips", async ({ page, barber }) => {
    await page.goto(`/b?d=${nextWorkday(barber.slug)}`);
    await hydrated(page);
    await page.locator(".bx-cal .cal-v").first().click();
    const s = sheet(page);
    await expect(s.locator(".vs-time")).toHaveText(/^\d\d:\d\d–\d\d:\d\d$/);
    await expect(s.getByRole("button", { name: B.vs.edit, exact: true })).toBeVisible();
    await expect(s.locator(".vs-total b")).toContainText("€");
    await expect(s.getByRole("group", { name: B.vs.status }).getByRole("button")).toHaveText([B.vs.chips.booked, B.vs.chips.arrived, B.vs.chips.no_show, B.vs.chips.confirmed]);
    await expect(s.getByRole("button", { name: B.book.move })).toBeVisible();
    await expect(s.getByRole("button", { name: B.client.card })).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);
    await s.getByRole("button", { name: B.close }).click();
    await expect(s).toHaveCount(0);
  });

  test("the week: the day's own head, seven days with their visits, the weeks before and after", async ({ page }) => {
    await page.goto("/b");
    await hydrated(page);
    const segAt = async () => (await page.locator(".cal-bar:visible .bx-own-seg").boundingBox())!;
    const onDay = await segAt();
    await page.locator(".cal-bar:visible").getByRole("navigation", { name: B.own.view }).getByRole("link", { name: B.own.week }).click();
    await page.waitForURL((u) => u.pathname === "/b/week");
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // option А (Dim, 26.11): «День | Неделя» stays in the dark bar, in the same place as on the day
    const bar = page.locator(".cal-bar:visible");
    await expect(bar.getByRole("navigation", { name: B.own.view }).getByRole("link", { name: B.own.week })).toHaveAttribute("aria-current", "page");
    const onWeek = await segAt();
    expect([Math.round(onWeek.x), Math.round(onWeek.y), Math.round(onWeek.width)]).toEqual([Math.round(onDay.x), Math.round(onDay.y), Math.round(onDay.width)]);
    // the bar's title is the week; its ▾ picks a date; «Сегодня» only off this week
    await expect(bar.locator(".cal-title")).toContainText(/\d/);
    await expect(bar.getByLabel(B.day.pickDate)).toHaveCount(1);
    await expect(bar.getByRole("button", { name: B.day.today, exact: true })).toHaveCount(0);
    // his row: the week's visits and money, how full it is
    await expect(page.locator(".bx-wkv .bx-cal-sum p")).toContainText(new RegExp(`^${B.week.total}: \\d+ `));
    await expect(page.locator(".bx-wkv .bx-cal-sum .bx-cal-load")).toBeVisible();
    // seven days, today marked; «Мой день» in the tabs stays lit
    await expect(page.locator(".bx-wk > li")).toHaveCount(7);
    // round 22 (board 17): a card lists its first three visits, then «ещё N»; a working day says how full it is
    for (const li of await page.locator(".bx-wk > li").all()) {
      const lines = li.locator(".bx-wk-list > span:not(.bx-wk-more)");
      expect(await lines.count()).toBeLessThanOrEqual(3);
      if (await li.locator(".bx-wk-more").count()) {
        await expect(lines).toHaveCount(3);
        await expect(li.locator(".bx-wk-more")).toHaveText(new RegExp(`^${B.week.more(9).replace("9", "\\d+")}$`));
      }
      const load = li.locator(".bx-cal-load small");
      if (await load.count()) await expect(load).toHaveText(new RegExp(`^${B.day.busy(0).replace("0", "\\d+")}$`));
    }
    expect(await page.locator(".bx-wk .bx-cal-load").count()).toBeGreaterThan(0);
    await expect(page.locator(".bx-wk > li.is-today .bx-wk-now")).toHaveText(B.day.today);
    await expect(page.getByRole("navigation", { name: B.nav.label }).getByRole("link", { name: B.nav.day, exact: true })).toHaveAttribute("aria-current", "page");
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);

    // the weeks float at the bottom: the next one, then «Сегодня» brings this week back
    const weeks = page.getByRole("navigation", { name: B.week.weeks });
    await expect(weeks.locator("small")).toHaveText(B.week.thisWeek);
    await weeks.getByRole("link", { name: B.day.nextWeek }).click();
    await page.waitForURL((u) => u.pathname === "/b/week" && u.searchParams.has("d"));
    await hydrated(page);
    await expect(page.locator(".bx-wk > li.is-today")).toHaveCount(0);
    await expect(weeks.locator("small")).toHaveCount(0);
    await bar.getByRole("button", { name: B.day.today, exact: true }).click();
    await page.waitForURL((u) => u.pathname === "/b/week" && !u.search);
    await hydrated(page);
    await expect(page.locator(".bx-wk > li.is-today")).toHaveCount(1);

    // a day's card opens that day
    await page.locator(".bx-wk > li.is-today a").click();
    await page.waitForURL((u) => u.pathname === "/b" && !u.search);
    await expect(page.locator(".cal-bar:visible .bx-own-seg [aria-current='page']")).toHaveText(B.own.day);
  });

  test("the bottom bar takes him everywhere", async ({ page }) => {
    await page.goto("/b");
    await hydrated(page);
    // (the dark bar's «День | Неделя» has the same words: the tabs are the «Разделы» ones)
    const tabs = page.getByRole("navigation", { name: B.nav.label });
    // four tabs: the week is «День | Неделя» in the dark bar, not a tab (Dim, round 13)
    await expect(tabs.getByRole("link")).toHaveText([B.nav.day, B.nav.time, B.nav.sell, B.nav.more]);
    for (const [name, path] of [
      [B.nav.time, "/b/time"],
      [B.nav.sell, "/b/sell"],
      [B.nav.more, "/b/more"],
      [B.nav.day, "/b"],
    ] as const) {
      await tabs.getByRole("link", { name, exact: true }).click();
      await page.waitForURL((u) => u.pathname === path);
      await expectNoSideScroll(page);
    }
  });
});

/**
 * Round 20, item 7 (board 7): «Мой день | Весь салон» on top of his day. A
 * barber's login starts with his own column only, so Renat opens the others
 * first («Доступ» → his login → «Просматривать расписание и записи
 * сотрудников»: all) and closes them again at the end.
 */
test.describe("the whole salon", () => {
  test.use(asBarber);

  const shot = async (page: Page, name: string) => {
    const body = await page.screenshot({ path: path.join(OUT, "screens", `${test.info().project.name}-salon-${name}.png`) });
    await test.info().attach(`salon-${name}`, { body, contentType: "image/png" });
  };

  /** Whose columns this phone's barber sees: everyone's (as a barber's login starts since round 20), or his own only. Already so: nothing to save. */
  async function columnsOf(owner: Page, barber: { email: string; name: string }, to: "all" | "own") {
    await openRights(owner, barber.email);
    const row = (await rightsGroup(owner, "journal")).locator('[data-right="journal.staff"]');
    const select = row.getByRole("combobox");
    if ((await select.inputValue()) === (to === "all" ? "all" : "chosen")) return;
    if (to === "all") await select.selectOption("all");
    else {
      await select.selectOption("chosen");
      await row.getByRole("group", { name: A.rights.staffChosen }).getByRole("button", { name: barber.name, exact: true }).click();
    }
    await saveRights(owner);
  }

  test("barber switches to «Весь салон», sees colleagues' columns, opens one: to look at, and to move", async ({ page, barber, browser }, info) => {
    const owner = await phoneOf(browser, info, "owner");
    try {
      await columnsOf(owner, barber, "all");
      await page.goto("/b");
      await hydrated(page);
      const seg = page.getByRole("group", { name: B.salon.view });
      await expect(seg.getByRole("button", { name: B.salon.mine, exact: true })).toHaveAttribute("aria-pressed", "true");
      // «Мой день» is as it was: his one column and his row
      await expect(page.locator(".bx-cal .cal-col")).toHaveCount(1);
      await expect(page.locator(".bx-cal-sum")).toBeVisible();

      await seg.getByRole("button", { name: B.salon.all, exact: true }).click();
      await expect(seg.getByRole("button", { name: B.salon.all, exact: true })).toHaveAttribute("aria-pressed", "true");
      const salon = page.locator(".bx-cal.is-salon");
      // every barber has demo visits today: his column first, tinted, then his colleagues'
      const heads = salon.locator(".cal-head");
      await expect.poll(() => heads.count()).toBeGreaterThan(1);
      // a head (board 11): the photo, «Valentin · я», his visits under it
      await expect(heads.first().locator("b")).toHaveText(`${barber.name.split(" ")[0]} · ${B.salon.me}`);
      await expect(heads.first().locator("small")).toHaveText(/^\d+ запис/);
      await expect(heads.first()).toHaveClass(/is-mine/);
      await expect(salon.locator(".cal-col").first()).toHaveAttribute("data-mine", "");
      await expect(salon.locator(".cal-col[data-mine]")).toHaveCount(1);
      await expect(page.locator(".bx-cal-sum")).toBeHidden();
      // the time stays on the left, the columns scroll sideways inside their box: the page itself does not
      await expectNoSideScroll(page);
      expect(await smallTargets(page)).toEqual([]);
      await shot(page, "grid");

      // the client's number stands on a visit of an hour or more, his and a colleague's (Dim, 29.12.2026: as in Altegio);
      // a shorter one has no room for it
      const cards = await salon.locator(".cal-v").evaluateAll((els) =>
        els.map((e) => {
          const p = e.querySelector(".p");
          const [a, b] = [...(e.getAttribute("aria-label") ?? "").matchAll(/(\d\d):(\d\d)/g)].map((x) => +x[1] * 60 + +x[2]);
          return { p: p?.textContent ?? "", whole: !p || p.scrollWidth <= p.clientWidth, minutes: b - a };
        }),
      );
      expect(cards.some((c) => c.p), "a number somewhere").toBe(true);
      for (const c of cards.filter((x) => x.p)) {
        expect(c.p).toMatch(/^\+\d[\d ]{6,}$/);
        expect(c.whole, c.p).toBe(true);
        expect(c.minutes, c.p).toBeGreaterThanOrEqual(60);
      }

      // a colleague's visit opens in the same sheet as his own: the barber's name, the statuses, the number to call or write to
      const other = salon.locator(".cal-v.is-other").first();
      await other.click();
      const s = sheet(page);
      await expect(s.getByRole("group", { name: B.vs.status })).toBeVisible();
      await expect(s.locator(".vs-staff")).toHaveText(/\S/);
      const call = s.locator('a[href^="tel:"]');
      await expect(call).toBeVisible();
      const digits = (await call.getAttribute("href"))!.replace(/\D/g, "");
      await expect(s.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", `https://wa.me/${digits}`);
      for (const b of [B.vs.edit, B.vs.move]) await expect(s.getByRole("button", { name: b, exact: true })).toBeVisible();
      // «…»: the client's card, and no «Записать снова»: a new visit goes into his own column
      await s.getByRole("button", { name: B.vs.more, exact: true }).click();
      const menu = page.getByRole("dialog", { name: B.vs.more });
      await expect(menu.getByRole("button", { name: new RegExp(`^${B.vs.card}`) })).toBeVisible();
      await expect(menu.getByRole("button", { name: B.vs.again })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await expectNoSideScroll(page);
      expect(await smallTargets(page)).toEqual([]);
      await shot(page, "sheet");
      await s.getByRole("button", { name: B.close, exact: true }).click();
      await expect(s).toHaveCount(0);

      // his own visit opens his own sheet, as on «Мой день»
      await salon.locator(".cal-v.is-mine").first().click();
      await expect(s.getByRole("group", { name: B.vs.status })).toBeVisible();
      await s.getByRole("button", { name: B.close }).click();
      await expect(s).toHaveCount(0);

      // the device remembers it; the strip changes the day there too
      await page.reload();
      await hydrated(page);
      await expect(page.locator(".bx-cal.is-salon .cal-head").first()).toHaveClass(/is-mine/);
      const strip = page.getByRole("navigation", { name: B.day.days });
      await strip.getByRole("button", { pressed: false }).first().click();
      await expect(page).toHaveURL(/[?&]d=\d{4}-\d\d-\d\d/);
      await expect(page.locator(".bx-cal.is-salon .cal-head").first()).toBeVisible();
      // his column is first again, or, on his day off, not there at all (Slava, 30.12.2026)
      const his = page.locator(".bx-cal.is-salon .cal-head.is-mine");
      const works = (await his.count()) > 0;
      if (works) await expect(page.locator(".bx-cal.is-salon .cal-head").first()).toHaveClass(/is-mine/);

      // and back to his day, which says the same
      await page.getByRole("group", { name: B.salon.view }).getByRole("button", { name: B.salon.mine, exact: true }).click();
      await expect(page.locator(".bx-cal.is-salon")).toHaveCount(0);
      const sum = page.locator(".bx-cal-sum p").first();
      if (works) await expect(sum).not.toHaveText(B.day.off);
      else await expect(sum).toHaveText(B.day.off);
      await expect(page.locator(".bx-cal .cal-col")).toHaveCount(1);
      await expect(page.locator(".bx-cal-sum")).toBeVisible();
    } finally {
      // every column again, as a barber's login starts (round 20)
      await columnsOf(owner, barber, "all").catch((e) => console.warn(`could not put ${barber.email}'s columns back: ${e}`));
      await owner.context().close();
    }
  });

  test("a barber who sees only his own column has no switch", async ({ page, barber, browser }, info) => {
    const owner = await phoneOf(browser, info, "owner");
    try {
      // narrowed on «Доступ» to his own column
      await columnsOf(owner, barber, "own");
      await page.goto("/b");
      await hydrated(page);
      await expect(page.locator(".bx-cal .cal-col")).toHaveCount(1);
      await expect(page.getByRole("group", { name: B.salon.view })).toHaveCount(0);
    } finally {
      await columnsOf(owner, barber, "all").catch((e) => console.warn(`could not put ${barber.email}'s columns back: ${e}`));
      await owner.context().close();
    }
  });
});
