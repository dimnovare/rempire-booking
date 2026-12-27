import type { Page } from "@playwright/test";
import { A, asBarber, asOwner, B, demoId, expect, expectNoSideScroll, hydrated, nextWorkday, phoneOf, setSwitch, sheet, smallTargets, tallinnDate, test, toast } from "./helpers";

/** B4: «Моё время» on his phone, and Renat's «Запросы» in the admin. */

const T = B.time;
/** round 20: several days, the whole day, «Изменить», the month on top */
const S = B.special;

/** Everything ahead shown: past six rows the rest wait under «Показать всё». */
async function showAll(page: Page) {
  const all = page.getByRole("button", { name: /^Показать всё/ });
  if (await all.count()) await all.click();
}

/** Open /b/time with everything ahead shown. */
async function openTime(page: Page) {
  await page.goto("/b/time");
  await hydrated(page);
  await showAll(page);
}

/** «История запросов · 30 дней»: his requests open in a sheet. */
async function openHistory(page: Page) {
  await page.getByRole("button", { name: new RegExp(`^${T.history}`) }).click();
  await expect(sheet(page).getByRole("heading", { name: T.requests })).toBeVisible();
  return sheet(page);
}

/** Remove one of his entries in «Впереди» by its kind and its words. */
async function removeAhead(page: Page, title: string, when: RegExp) {
  await page.getByRole("button", { name: new RegExp(`^${T.remove}: ${title}, ${when.source}`) }).click();
  await page.getByRole("button", { name: T.removeYes }).click();
  await expect(toast(page)).toHaveText(T.removed);
}

test.describe("his time", () => {
  test.use(asBarber);

  test("the page: four ways to add, his hours, his prices, no sideways scroll", async ({ page }) => {
    await openTime(page);
    await expect(page.getByRole("heading", { level: 1, name: T.title })).toBeVisible();
    const add = page.getByRole("group", { name: T.title });
    for (const k of ["block", "vacation", "sick", "special"] as const) {
      const b = add.getByRole("button", { name: T.add[k], exact: true });
      await expect(b).toBeVisible();
      // the line under the word says what it is (aria-describedby)
      await expect(b).toHaveAccessibleDescription(T.addSub[k]);
      expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(64);
    }
    // the actions first, the month under them (round 22, board 17)
    const [acts, month] = await Promise.all([add.boundingBox(), page.getByRole("region", { name: B.special.month }).boundingBox()]);
    expect(acts!.y + acts!.height).toBeLessThanOrEqual(month!.y);
    // the history is one button, and it opens as a sheet
    const s = await openHistory(page);
    await s.getByRole("button", { name: B.close }).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: T.hours })).toBeVisible();
    await expect(page.getByRole("heading", { name: T.prices })).toBeVisible();
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
  });

  test("a break applies at once, shows on his day, and goes away again", async ({ page, browser, barber }, info) => {
    const owner = await phoneOf(browser, info, "owner");
    await setSwitch(owner, "time", "now");
    const day = nextWorkday(barber.slug);
    await openTime(page);
    await page.getByRole("button", { name: T.add.block, exact: true }).click();
    const s = sheet(page);
    await s.getByLabel(T.day, { exact: true }).fill(day);
    await s.getByLabel(T.start, { exact: true }).fill("19:00");
    await s.getByLabel(T.end, { exact: true }).fill("19:30");
    await s.getByLabel(T.note).fill("E2E перерыв");
    await s.getByRole("button", { name: T.save, exact: true }).click();
    await expect(toast(page)).toHaveText(T.saved);
    await expect(page.getByText("E2E перерыв")).toBeVisible();

    await page.goto(`/b?d=${day}`);
    await expect(page.locator(".bx-cal .cal-off", { hasText: "E2E перерыв" })).toContainText("19:00");

    await openTime(page);
    await removeAhead(page, T.add.block, /.*19:00/);
    await expect(page.getByText("E2E перерыв")).toHaveCount(0);
    await owner.context().close();
  });

  test("with «С моего ОК» a vacation waits; Renat approves it with an answer", async ({ page, browser, barber }, info) => {
    const owner = await phoneOf(browser, info, "owner");
    await setSwitch(owner, "time", "ask");
    try {
      // his fourth working day from tomorrow: no demo visit and no other test's visit is inside it
      const day = nextWorkday(barber.slug, 4);
      const note = `E2E отпуск ${barber.name}`;
      await openTime(page);
      await expect(page.getByText(`${T.applies.time}: ${T.when.ask}`)).toBeVisible();
      await page.getByRole("button", { name: T.add.vacation, exact: true }).click();
      const s = sheet(page);
      await s.getByLabel(T.from, { exact: true }).fill(day);
      await s.getByLabel(T.to, { exact: true }).fill(day);
      await s.getByLabel(T.note).fill(note);
      await s.getByRole("button", { name: T.send }).click();
      await expect(toast(page)).toHaveText(T.sent);
      const mine = page.locator(".bx-rows li", { hasText: note });
      await expect(mine.getByText(T.waiting, { exact: true })).toBeVisible();
      // a waiting one is withdrawn, not removed: the link, no ×
      await expect(mine.getByRole("button", { name: T.withdraw })).toBeVisible();
      await expect(mine.getByRole("button", { name: new RegExp(`^${T.remove}:`) })).toHaveCount(0);
      // a waiting vacation already holds the day
      await page.goto(`/b?d=${day}`);
      await expect(page.locator(".bx-cal-sum p")).toContainText(B.day.kinds.vacation);

      // Renat: waiting, with the barber's name and his words
      await owner.goto("/admin/requests");
      await hydrated(owner);
      const row = owner.locator(".adm-req li", { hasText: note });
      await expect(row).toContainText(barber.name);
      // «Ответ барберу» opens the field; the toast names what was approved
      await row.getByRole("button", { name: A.req.note }).click();
      await row.getByLabel(A.req.note).fill("E2E хорошо");
      await row.getByRole("button", { name: A.req.approve }).click();
      await expect(owner.locator(".adm-toast")).toContainText(A.req.approvedWhat(barber.name, ""));
      // answered: in «История» now, with the answer
      await owner.goto("/admin/requests?tab=history");
      await hydrated(owner);
      const done = owner.locator(".adm-req li", { hasText: note });
      await expect(done).toContainText(A.req.status.approved);
      await expect(done).toContainText("E2E хорошо");
      await expectNoSideScroll(owner);

      // the barber sees the answer, in his requests
      await openTime(page);
      await expect(page.locator(".bx-rows li", { hasText: note }).getByText(T.waiting, { exact: true })).toHaveCount(0);
      const h = await openHistory(page);
      await expect(h.getByText(T.answer("E2E хорошо"))).toBeVisible();
      await h.getByRole("button", { name: B.close }).click();
      // taking time back always applies at once
      await removeAhead(page, T.add.vacation, /.*/);
    } finally {
      await setSwitch(owner, "time", "now");
      await owner.context().close();
    }
  });

  test("his prices are the salon's (Renat, 16.12): shown, nothing to open; given the right on «Доступ», a new one applies at once", async ({ page, browser }, info) => {
    const owner = await phoneOf(browser, info, "owner");
    // a barber's login starts without the right (056); «ask» is «off» for prices: no request either
    await setSwitch(owner, "price", "ask");
    try {
      await openTime(page);
      const prices = page.locator("section.bx-sec", { has: page.getByRole("heading", { name: T.prices }) });
      await expect(page.getByText(T.pricesBySalon)).toBeVisible();
      await expect(prices.locator(".bx-row").first()).toBeVisible();
      await expect(prices.locator("button.bx-row")).toHaveCount(0);

      await setSwitch(owner, "price", "now");
      await openTime(page);
      await expect(page.getByText(`${T.applies.price}: ${T.when.now}`)).toBeVisible();
      const first = prices.locator("button.bx-row").first();
      const name = (await first.locator(".plain").innerText()).trim();
      const before = (await first.locator(".price").innerText()).trim();
      await first.click();
      const s = sheet(page);
      await expectNoSideScroll(page);
      expect(await smallTargets(page)).toEqual([]);
      const price = s.getByLabel(T.price);
      const was = await price.inputValue();
      await price.fill(String(Number(was.replace(",", ".")) + 1));
      await s.getByRole("button", { name: T.save, exact: true }).click();
      await expect(toast(page)).toHaveText(T.saved);
      const row = prices.locator("button.bx-row", { hasText: name });
      await expect(row.locator(".price")).not.toHaveText(before);
      await expect(row).not.toContainText(/ждёт ответа: /);
      // back as it was, for the other tests
      await row.click();
      await sheet(page).getByLabel(T.price).fill(was);
      await sheet(page).getByRole("button", { name: T.save, exact: true }).click();
      await expect(toast(page)).toHaveText(T.saved);
      await expect(row.locator(".price")).toHaveText(before);
    } finally {
      await setSwitch(owner, "price", "ask");
      await owner.context().close();
    }
  });

  test("a break with «С моего ОК» waits; Renat declines it and the time stays free", async ({ page, browser, barber }, info) => {
    // was a price request until 16.12; his prices are the salon's now, so a break carries the decline
    const owner = await phoneOf(browser, info, "owner");
    await setSwitch(owner, "time", "ask");
    try {
      // his eighth working day from tomorrow: no other test's break or vacation is on it
      const day = nextWorkday(barber.slug, 8);
      const note = `E2E отклонить ${barber.name}`;
      await openTime(page);
      await page.getByRole("button", { name: T.add.block, exact: true }).click();
      const s = sheet(page);
      await s.getByLabel(T.day, { exact: true }).fill(day);
      await s.getByLabel(T.start, { exact: true }).fill("19:00");
      await s.getByLabel(T.end, { exact: true }).fill("19:30");
      await s.getByLabel(T.note).fill(note);
      await s.getByRole("button", { name: T.send }).click();
      await expect(toast(page)).toHaveText(T.sent);
      // with six rows ahead before it, this one is the seventh and folds (the demo's days ahead depend on the date)
      const mine = page.locator(".bx-rows li", { hasText: note });
      await expect(mine.or(page.getByRole("button", { name: /^Показать всё/ })).first()).toBeVisible();
      await showAll(page);
      await expect(mine.getByText(T.waiting, { exact: true })).toBeVisible();

      await owner.goto("/admin/requests");
      await hydrated(owner);
      const req = owner.locator(".adm-req li", { hasText: note }).filter({ has: owner.getByRole("button", { name: A.req.decline }) });
      await expect(req).toContainText(barber.name);
      // «Отклонить» asks first, with the answer to the barber
      await req.getByRole("button", { name: A.req.decline }).click();
      const ask = owner.getByRole("alertdialog", { name: A.req.declineAsk(barber.name) });
      // on a phone it rests over the bottom bar, never behind it, wherever the card is (26.11)
      const [box, tabs] = [(await ask.boundingBox())!, (await owner.locator(".adm-nav").boundingBox())!];
      expect(box.y + box.height).toBeLessThanOrEqual(tabs.y);
      await ask.getByRole("button", { name: A.req.decline }).click();
      await expect(owner.locator(".adm-toast")).toContainText(A.req.declinedWhat(barber.name, ""));

      // a no frees the waiting time: gone from «Впереди», «Отклонён» in his requests
      await openTime(page);
      await expect(page.locator(".bx-rows li", { hasText: note })).toHaveCount(0);
      const h = await openHistory(page);
      await expect(h.getByText(T.status.declined).first()).toBeVisible();
    } finally {
      await setSwitch(owner, "time", "now");
      await owner.context().close();
    }
  });

  test("a request he regrets: «Отозвать запрос», after a question", async ({ page, browser, barber }, info) => {
    // a request is his time with «С моего ОК» (his prices are the salon's since 16.12: no requests)
    const owner = await phoneOf(browser, info, "owner");
    await setSwitch(owner, "time", "ask");
    try {
      // his fifth working day from tomorrow: no other test's break or vacation is on it
      const day = nextWorkday(barber.slug, 5);
      const note = `E2E отозвать ${barber.name}`;
      await openTime(page);
      await page.getByRole("button", { name: T.add.block, exact: true }).click();
      const s = sheet(page);
      await s.getByLabel(T.day, { exact: true }).fill(day);
      await s.getByLabel(T.start, { exact: true }).fill("19:00");
      await s.getByLabel(T.end, { exact: true }).fill("19:30");
      await s.getByLabel(T.note).fill(note);
      await s.getByRole("button", { name: T.send }).click();
      await expect(toast(page)).toHaveText(T.sent);
      // the history button counts what waits (another test's request may wait too)
      await expect(page.getByRole("button", { name: new RegExp(`^${T.history}`) })).toContainText(T.waitingN(0).replace(/0$/, ""));
      // his waiting break, in «Впереди» with his note: withdrawn, not removed
      const mine = page.locator(".bx-rows li", { hasText: note });
      await mine.getByRole("button", { name: T.withdraw }).click();
      // it asks first; «Оставить» keeps it
      await mine.getByRole("button", { name: T.keep }).click();
      await expect(mine.getByRole("button", { name: T.withdrawYes })).toHaveCount(0);
      await mine.getByRole("button", { name: T.withdraw }).click();
      await mine.getByRole("button", { name: T.withdrawYes }).click();
      await expect(toast(page)).toHaveText(T.withdrawn);
      // its time is free again, and his requests say so
      await expect(page.locator(".bx-rows li", { hasText: note })).toHaveCount(0);
      const h = await openHistory(page);
      await expect(h.getByText(T.status.withdrawn).first()).toBeVisible();
    } finally {
      await setSwitch(owner, "time", "now");
      await owner.context().close();
    }
  });

  test("his hours: saving the same week says nothing changed", async ({ page }) => {
    await openTime(page);
    await page.getByRole("button", { name: T.hoursEdit }).click();
    const s = sheet(page);
    await expect(s.getByRole("heading", { name: T.hours })).toBeVisible();
    await expectNoSideScroll(page);
    await s.getByRole("button", { name: T.save, exact: true }).click();
    await expect(s.getByRole("alert")).toHaveText(T.same);
  });

  test("special time in percent: the chips, «+20 %» ahead and on his day, money for a visit", async ({ page, browser, barber }, info) => {
    const owner = await phoneOf(browser, info, "owner");
    await setSwitch(owner, "time", "now");
    await owner.context().close();
    // early morning well ahead: no demo visit and no other test is there
    const day = nextWorkday(barber.slug, 9);
    // the sheet opens on a day from the address, as the holiday reminder's tap does
    await page.goto(`/b/time?special=${day}`);
    await hydrated(page);
    const s = sheet(page);
    await expect(s.getByRole("heading", { name: S.title })).toBeVisible();
    await expect(s.getByRole("group", { name: S.days })).toContainText(`${day.slice(8, 10)}.${day.slice(5, 7)}`);
    // a new window is the whole day at +20 % until he says otherwise
    const time = s.getByRole("group", { name: S.time });
    await expect(time.getByRole("button", { name: S.wholeDay })).toHaveAttribute("aria-pressed", "true");
    await time.getByRole("button", { name: S.setHours }).click();
    await s.getByLabel(T.start, { exact: true }).fill("06:00");
    await s.getByLabel(T.end, { exact: true }).fill("08:00");
    const extra = s.getByRole("group", { name: S.extra });
    await expect(extra.getByRole("button", { name: "+20 %" })).toHaveAttribute("aria-pressed", "true");
    // «+ €»: an amount of his own, a number or nothing
    const save = s.getByRole("button", { name: T.save, exact: true });
    await extra.getByRole("button", { name: S.plusEur }).click();
    for (const bad of ["", "abc", "-5"]) {
      await s.getByLabel(S.amount).fill(bad);
      await expect(save).toBeDisabled();
    }
    await s.getByLabel(S.amount).fill("5");
    await expect(save).toBeEnabled();
    await extra.getByRole("button", { name: "+20 %" }).click();
    await expect(s.getByText(/^Клиент увидит: /)).toBeVisible();
    await expect(s.getByText(S.keepPrice)).toBeVisible();
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
    await save.click();
    await expect(toast(page)).toHaveText(T.saved);

    // «Впереди»: the window as he set it; his requests say the same in words
    await openTime(page);
    const ahead = page.locator("section.bx-sec", { has: page.getByRole("heading", { name: T.ahead }) }).locator(".bx-rows li", { hasText: "06:00–08:00" });
    await expect(ahead).toContainText(`${T.add.special} ${T.extraTag("+20 %")}`);
    const h = await openHistory(page);
    await expect(h.locator(".bx-rows li", { hasText: "06:00–08:00" }).first()).toContainText(`${T.add.special} +20 % ·`);
    await h.getByRole("button", { name: B.close }).click();

    // his day: the window says the percent, and that it is still free; no money yet
    await page.goto(`/b?d=${day}`);
    await hydrated(page);
    const sp = page.locator(".bx-cal .cal-sp", { hasText: "06:00–08:00" });
    await expect(sp).toContainText(B.day.spTitle("+20 %"));
    await expect(sp).toContainText(`06:00–08:00 · ${B.day.spFree}`);

    // a visit there: the percent of this service's price, in euros
    await page.getByRole("button", { name: B.book.new }).click();
    const first = sheet(page).getByRole("group", { name: B.book.services }).getByRole("button").first();
    const price = Number(/· ([\d.]+) €/.exec(await first.innerText())![1]);
    await first.click();
    const fifth = Math.round(price * 20) / 100;
    const at6 = sheet(page).getByRole("group", { name: B.book.time }).getByRole("button", { name: /^06:00/ });
    await expect(at6).toHaveClass(/is-sp/);
    await expect(at6.locator("small")).toHaveText(`+${Number.isInteger(fifth) ? fifth : fifth.toFixed(2)} €`);
    await sheet(page).getByRole("button", { name: B.close }).click();

    await openTime(page);
    await removeAhead(page, T.add.special, /.*06:00/);
    await expect(ahead).toHaveCount(0);
  });

  test("barber marks 13.02 and 14.02 special +20 % and edits it to +30 %", async ({ page, browser }, info) => {
    const owner = await phoneOf(browser, info, "owner");
    await setSwitch(owner, "time", "now");
    await owner.context().close();
    // the next 13 and 14 February ahead of today, whatever day the tests run
    const today = tallinnDate(0);
    const year = Number(today.slice(0, 4)) + (today > `${today.slice(0, 4)}-02-13` ? 1 : 0);
    const sat = `${year}-02-13`;
    const sun = `${year}-02-14`;
    const months = (year - Number(today.slice(0, 4))) * 12 + 2 - Number(today.slice(5, 7));
    const ahead = () => page.locator("section.bx-sec", { has: page.getByRole("heading", { name: T.ahead }) }).locator(".bx-rows li", { hasText: "06:00–07:00" });

    // the reminder's tap: the sheet on 13.02; «+ день» adds 14.02
    await page.goto(`/b/time?special=${sat}`);
    await hydrated(page);
    const s = sheet(page);
    const days = s.getByRole("group", { name: S.days });
    await days.getByRole("button", { name: S.addDay }).click();
    await days.getByLabel(S.newDay).fill(sun);
    await expect(days).toContainText("13.02");
    await expect(days).toContainText("14.02");
    await expect(days.getByRole("button", { name: new RegExp(`^${S.removeDay("")}`) })).toHaveCount(2);
    // set hours early in the morning: whatever his days off, nobody is booked there
    await s.getByRole("group", { name: S.time }).getByRole("button", { name: S.setHours }).click();
    await s.getByLabel(T.start, { exact: true }).fill("06:00");
    await s.getByLabel(T.end, { exact: true }).fill("07:00");
    await expect(s.getByRole("group", { name: S.extra }).getByRole("button", { name: "+20 %" })).toHaveAttribute("aria-pressed", "true");
    await s.getByRole("button", { name: T.save, exact: true }).click();
    await expect(toast(page)).toHaveText(T.saved);

    await openTime(page);
    await expect(ahead()).toHaveCount(2);
    for (const row of await ahead().all()) await expect(row).toContainText(T.extraTag("+20 %"));

    // the month: both days filled, Valentine's Day ringed as a holiday
    const cal = page.getByRole("region", { name: S.month });
    for (let i = 0; i < months; i++) await cal.getByRole("button", { name: S.nextMonth }).click();
    await expect(cal.locator(".bx-month-day.is-special")).toHaveText(["13", "14"]);
    await expect(cal.locator(".bx-month-day.is-holiday", { hasText: /^14$/ })).toHaveCount(1);
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);

    // «Изменить» on 13.02: +30 %
    await page.getByRole("button", { name: new RegExp(`^${S.edit}: ${T.add.special}, .*13 .*06:00`) }).click();
    await expect(s.getByRole("heading", { name: S.editTitle })).toBeVisible();
    await s.getByRole("group", { name: S.extra }).getByRole("button", { name: "+30 %" }).click();
    await s.getByRole("button", { name: T.save, exact: true }).click();
    await expect(toast(page)).toHaveText(T.saved);
    // 14.02 from the month: a tap on his special day opens that window to change
    await openTime(page);
    for (let i = 0; i < months; i++) await cal.getByRole("button", { name: S.nextMonth }).click();
    await cal.locator(".bx-month-day.is-special", { hasText: /^14$/ }).click();
    await expect(s.getByRole("heading", { name: S.editTitle })).toBeVisible();
    await s.getByRole("group", { name: S.extra }).getByRole("button", { name: "+30 %" }).click();
    await s.getByRole("button", { name: T.save, exact: true }).click();
    await expect(toast(page)).toHaveText(T.saved);

    await openTime(page);
    await expect(ahead()).toHaveCount(2);
    for (const row of await ahead().all()) await expect(row).toContainText(T.extraTag("+30 %"));
    // the same again: nothing changed
    await page.getByRole("button", { name: new RegExp(`^${S.edit}: ${T.add.special}, .*13 .*06:00`) }).click();
    await s.getByRole("button", { name: T.save, exact: true }).click();
    await expect(s.getByRole("alert")).toHaveText(T.same);
    await s.getByRole("button", { name: B.close }).click();

    await removeAhead(page, T.add.special, /.*13 .*06:00/);
    await removeAhead(page, T.add.special, /.*14 .*06:00/);
    await expect(ahead()).toHaveCount(0);
  });
});

test.describe("Renat: special time for a barber", () => {
  test.use(asOwner);

  test("an amount or a percent: «€ | %» next to the number; the list and the calendar say «+50 %»", async ({ page }) => {
    const day = nextWorkday("slava", 10);
    await page.goto(`/admin/staff/${demoId("staff", "slava")}`);
    await hydrated(page);
    // on a phone «Исключения и особые дни» opens as a sheet; «+ Добавить» asks the kind, then its form
    await page.getByRole("button", { name: new RegExp(`^${A.staff.exceptions}`) }).click();
    const list = page.getByRole("region", { name: A.staff.exceptions });
    await list.getByRole("button", { name: A.add, exact: true }).click();
    await page.getByRole("dialog", { name: A.staff.exceptions }).getByRole("button", { name: new RegExp(`^${A.staff.special}`) }).click();
    const pane = page.getByRole("dialog", { name: A.staff.special });
    await expect(pane.getByRole("group", { name: A.staff.exPick }).getByRole("button", { name: A.staff.special })).toHaveAttribute("aria-pressed", "true");
    await pane.getByLabel(A.visit.date).fill(day);
    const unit = pane.getByRole("group", { name: A.staff.extraUnit });
    const field = pane.getByLabel(A.staff.extra, { exact: true });
    await expect(unit.getByRole("button", { name: "€" })).toHaveAttribute("aria-pressed", "true");
    await expect(field).toHaveValue("20");
    await unit.getByRole("button", { name: "%" }).click();
    await expect(field).toHaveValue("50");
    await expect(pane.getByText(A.staff.extraPctHint)).toBeVisible();
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);

    // the server's rule: a whole percent from 1 to 300
    const add = pane.getByRole("button", { name: A.add, exact: true });
    await field.fill("301");
    await add.click();
    await expect(pane.getByRole("alert")).toHaveText(A.visit.invalid("extra"));
    await field.fill("50");
    await add.click();
    const row = pane.locator(".adm-mini li", { hasText: "+50 %" });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("22:00");
    // the one list of exceptions says it on its chip
    await expect(list.locator(".sp-ex-row", { hasText: A.staff.exSpecial("+50 %") })).toHaveCount(1);

    // the calendar's band for that day says the percent too
    await page.goto(`/admin?d=${day}`);
    await hydrated(page);
    await expect(page.locator(".cal-sp", { hasText: "+50 %" })).toHaveCount(1);

    await page.goto(`/admin/staff/${demoId("staff", "slava")}`);
    await hydrated(page);
    // its line in the list opens the form of its kind, where it is removed
    await page.getByRole("button", { name: new RegExp(`^${A.staff.exceptions}`) }).click();
    await page.getByRole("region", { name: A.staff.exceptions }).locator(".sp-ex-row", { hasText: A.staff.exSpecial("+50 %") }).click();
    const again = page.getByRole("dialog", { name: A.staff.special });
    await again.locator(".adm-mini li", { hasText: "+50 %" }).getByRole("button", { name: A.remove }).click();
    await expect(again.locator(".adm-mini li", { hasText: "+50 %" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: A.staff.exceptions }).locator(".sp-ex-row", { hasText: A.staff.exSpecial("+50 %") })).toHaveCount(0);
  });
});
