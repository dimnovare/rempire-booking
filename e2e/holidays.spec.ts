import type { Page } from "@playwright/test";
import { A, asOwner, B, expect, expectNoSideScroll, hydrated, phoneOf, smallTargets, tallinnDate, test } from "./helpers";

/**
 * «Настройки → Праздники» in the browser (src/app/admin/(app)/settings/holidays,
 * src/lib/holidays.ts; the rules themselves are tests/holidays.test.ts):
 * this year and the next, the chips that filter the list, a public holiday
 * switched off and on again (it stays after a reload, the calendar greys
 * it), a day of the salon's own added with one name, ringed in the barber's
 * «Моё время», and deleted after its question. A tap on an empty day of the
 * calendar opens «Новый день» on that date.
 *
 * Everything is on NEXT year's list, on days no other test uses, each phone
 * its own: Android 17.03 and Võidupüha 23.06, iPhone 19.03 and 20.08. The
 * test puts each back as it was.
 */
const H = A.holidays;
const URL_ = "/admin/settings/holidays";
const addText = H.add.replace(/^\+\s*/, "");

test.use(asOwner);

const open = async (page: Page, url = URL_) => {
  await page.goto(url);
  await expect(page.locator("h1.adm-h1:visible", { hasText: A.nav.holidays })).toBeVisible();
  await hydrated(page);
};
const rowOf = (page: Page, day: string) => page.locator(`.hol-list > li[data-day="${day}"]`);
/** The day in the year's calendar: its label says «ср 17.03: …» (or «Добавить день: ср 17.03»). */
const calDay = (page: Page, day: string) => page.getByRole("region", { name: H.calendar }).locator(`button.hol-d[aria-label*=" ${day.slice(8, 10)}.${day.slice(5, 7)}"]`);
const toast = (page: Page) => page.locator(".adm-toast[role=status]");

test("«Праздники»: next year's list, the chips, a public day off and on, a day of our own added, in the barber's month, and deleted", async ({ page, browser }, info) => {
  const android = info.project.name === "android";
  const year = Number(tallinnDate(0).slice(0, 4)) + 1;
  const own = `${year}-03-${android ? "17" : "19"}`;
  const empty = `${year}-03-${android ? "18" : "22"}`;
  const publicDay = android ? `${year}-06-23` : `${year}-08-20`;
  const NAME = `E2E день ${info.project.name}`;

  await open(page);
  // this year and the next; the next by its link
  const years = page.getByRole("group", { name: H.year });
  await expect(years.getByRole("link")).toHaveText([String(year - 1), String(year)]);
  await expect(years.getByRole("link", { name: String(year - 1) })).toHaveAttribute("aria-current", "page");
  await years.getByRole("link", { name: String(year) }).click();
  await expect(page).toHaveURL(new RegExp(`\\?y=${year}$`));
  await expect(years.getByRole("link", { name: String(year) })).toHaveAttribute("aria-current", "page");
  await hydrated(page);

  /* ---- the calendar on a phone: one month at a time (Dim 19.12.2026); next year's page opens on January ---- */
  const cap = (t: string) => t.charAt(0).toLocaleUpperCase("ru") + t.slice(1);
  const monthName = (m: number) => cap(new Intl.DateTimeFormat("ru", { month: "long", timeZone: "UTC" }).format(Date.UTC(year, m, 1)));
  const cal = page.getByRole("region", { name: H.calendar });
  const title = cal.locator(".hol-pager-t");
  await expect(title).toHaveText(`${monthName(0)} ${year}`);
  await expect(cal.locator(".hol-mon:visible")).toHaveCount(1);
  await expect(cal.getByRole("button", { name: H.prevMonth })).toBeDisabled();
  // big days: 40 px or more apart, where two months a row gave 22.7 on the iPhone
  const [d1, d2] = await Promise.all([cal.locator(".hol-mon.is-cur button.hol-d").nth(9).boundingBox(), cal.locator(".hol-mon.is-cur button.hol-d").nth(10).boundingBox()]);
  if (Math.abs(d1!.y - d2!.y) < 2) expect(d2!.x - d1!.x).toBeGreaterThanOrEqual(40);
  // › the next month; a finger pulled to the left, the one after; the month row follows
  await cal.getByRole("button", { name: H.nextMonth }).click();
  await expect(title).toHaveText(`${monthName(1)} ${year}`);
  const grid = cal.locator(".hol-months");
  const gb = (await grid.boundingBox())!;
  const finger = (x: number) => ({ pointerType: "touch", pointerId: 9, isPrimary: true, clientX: x, clientY: gb.y + 60, bubbles: true });
  await grid.dispatchEvent("pointerdown", finger(gb.x + gb.width - 30));
  await grid.dispatchEvent("pointerup", finger(gb.x + 30));
  await expect(title).toHaveText(`${monthName(2)} ${year}`);
  const monthsRow = cal.getByRole("group", { name: H.months });
  await expect(monthsRow.getByRole("button", { name: new RegExp(`^${monthName(2)}`) })).toHaveAttribute("aria-pressed", "true");
  // a month with days has a dot, and its days are listed under it
  await monthsRow.getByRole("button", { name: H.monthWithDays(monthName(publicDay.slice(5, 7) === "06" ? 5 : 7)) }).click();
  await expect(title).toHaveText(`${monthName(Number(publicDay.slice(5, 7)) - 1)} ${year}`);
  await expect(cal.locator(".hol-mdays button").first()).toBeVisible();
  // back to January, then a tap on a row of the list shows its day's month
  await monthsRow.getByRole("button", { name: new RegExp(`^${monthName(0)}`) }).click();
  await expect(title).toHaveText(`${monthName(0)} ${year}`);

  /* ---- the chips: «Все», «Государственные», «Поводы», each with its count, the list follows ---- */
  const chips = page.getByRole("group", { name: H.show });
  const rows = page.locator(".hol-list > li");
  const all = await rows.count();
  expect(all).toBeGreaterThanOrEqual(15);
  await expect(chips.getByRole("button", { name: new RegExp(`^${H.all} · ${all}$`) })).toHaveAttribute("aria-pressed", "true");
  await chips.getByRole("button", { name: new RegExp(`^${H.publics} · `) }).click();
  const publics = await rows.count();
  await expect(chips.getByRole("button", { name: `${H.publics} · ${publics}` })).toHaveAttribute("aria-pressed", "true");
  for (const tag of await rows.locator(".hol-name .adm-tag").allInnerTexts()) expect(tag).toBe(H.kinds.public);
  await chips.getByRole("button", { name: new RegExp(`^${H.occasions} · `) }).click();
  const occasions = await rows.count();
  expect(publics + occasions).toBe(all);
  for (const tag of await rows.locator(".hol-name .adm-tag").allInnerTexts()) expect([H.kinds.occasion, H.own]).toContain(tag);
  await chips.getByRole("button", { name: new RegExp(`^${H.all} · `) }).click();
  await expect(rows).toHaveCount(all);

  /* ---- a public holiday: no bin (only switched off), off stays after a reload, the calendar greys it; then on again ---- */
  const pub = rowOf(page, publicDay);
  await expect(pub.locator(".hol-name .adm-tag")).toHaveText(H.kinds.public);
  await expect(pub.getByRole("button", { name: /^Удалить/ })).toHaveCount(0);
  const sw = pub.locator("input.adm-sw");
  await expect(sw).toBeChecked();
  await expect(calDay(page, publicDay)).toHaveClass(/is-public/);
  await pub.locator(".hol-name b").click();
  await expect(title).toHaveText(`${monthName(Number(publicDay.slice(5, 7)) - 1)} ${year}`);
  await expect(calDay(page, publicDay)).toBeVisible();
  await expect(calDay(page, publicDay)).toHaveClass(/is-sel/);
  try {
    await sw.uncheck();
    await expect(calDay(page, publicDay)).toHaveClass(/is-off/);
    await page.reload();
    await hydrated(page);
    await expect(rowOf(page, publicDay).locator("input.adm-sw")).not.toBeChecked();
    await expect(calDay(page, publicDay)).toHaveClass(/is-off/);
  } finally {
    const back = rowOf(page, publicDay).locator("input.adm-sw");
    if (!(await back.isChecked())) await back.check();
    await expect(calDay(page, publicDay)).toHaveClass(/is-public/);
  }
  await page.reload();
  await hydrated(page);
  await expect(rowOf(page, publicDay).locator("input.adm-sw")).toBeChecked();

  /* ---- a tap on an empty day: «Новый день» on that date; «Отмена» closes it ---- */
  await cal.getByRole("group", { name: H.months }).getByRole("button", { name: new RegExp(`^${monthName(2)}`) }).click();
  const free = page.getByRole("region", { name: H.calendar }).locator(`button.hol-d[aria-label^="${addText}: "][aria-label$=" ${empty.slice(8, 10)}.${empty.slice(5, 7)}"]`);
  await expect(free).toHaveCount(1);
  await free.click();
  const form = page.locator("section.hol-add");
  await expect(form.getByRole("heading", { name: H.addTitle })).toBeVisible();
  await expect(form.locator('input[type="date"]')).toHaveValue(empty);
  await form.getByRole("button", { name: H.cancel }).click();
  await expect(form).toHaveCount(0);

  /* ---- a day of our own: one name, «Добавить»; in the list «добавлен вами», a ring in the calendar ---- */
  let added = false;
  try {
    await page.locator(".hol-bar").getByRole("button", { name: addText, exact: true }).click();
    await expect(form.getByRole("button", { name: H.save, exact: true })).toBeDisabled();
    await form.locator('input[type="date"]').fill(own);
    await form.getByLabel(`${H.name} · RU`).fill(NAME);
    await form.getByRole("button", { name: H.save, exact: true }).click();
    await expect(toast(page)).toHaveText(H.added);
    added = true;
    const mine = rowOf(page, own);
    await expect(mine.locator(".hol-name")).toContainText(NAME);
    await expect(mine.locator(".hol-name .adm-tag")).toHaveText(H.own);
    await expect(mine.locator("input.adm-sw")).toBeChecked();
    await expect(calDay(page, own)).toHaveClass(/is-occasion/);
    await expect(calDay(page, own)).toHaveAttribute("title", NAME);
    // March is on screen (the empty day's month): the new day is listed under it
    await expect(cal.locator(".hol-mdays button", { hasText: NAME })).toBeVisible();
    await expect(chips.getByRole("button", { name: new RegExp(`^${H.all} · ${all + 1}$`) })).toBeVisible();
    await expectNoSideScroll(page);
    // everything, the calendar's days too since one month shows at a time, is 24 px or more
    expect(await smallTargets(page)).toEqual([]);

    // the barber's «Моё время»: the day ringed in his month, its name on it
    const his = await phoneOf(browser, info, String(info.project.metadata.barber ?? "valentin"));
    try {
      await his.goto("/b/time");
      await hydrated(his);
      const cal = his.getByRole("region", { name: B.special.month });
      const months = (year - Number(tallinnDate(0).slice(0, 4))) * 12 + 3 - Number(tallinnDate(0).slice(5, 7));
      const next = cal.getByRole("button", { name: B.special.nextMonth });
      let at = 0;
      for (; at < months && (await next.isEnabled()); at++) await next.click();
      if (at === months) {
        const ringed = cal.locator(".bx-month-day.is-holiday", { hasText: new RegExp(`^${Number(own.slice(8))}$`) });
        await expect(ringed).toHaveCount(1);
        await expect(ringed).toHaveAttribute("title", new RegExp(NAME));
        // his month goes one year ahead (time-view.tsx): in January and February the next year's March is past its end
      } else expect(months).toBeGreaterThan(12);
    } finally {
      await his.context().close();
    }

    // its bin asks first: «Оставить» keeps it, «Да, удалить» deletes it
    await mine.getByRole("button", { name: H.remove(NAME) }).click();
    await expect(mine.getByText(H.removeQ)).toBeVisible();
    await mine.getByRole("button", { name: H.keep }).click();
    await expect(mine.getByText(H.removeQ)).toHaveCount(0);
    await expect(mine).toHaveCount(1);
    await mine.getByRole("button", { name: H.remove(NAME) }).click();
    await mine.getByRole("button", { name: H.removeYes }).click();
    await expect(toast(page)).toHaveText(H.removed);
    await expect(rowOf(page, own)).toHaveCount(0);
    added = false;
    await expect(calDay(page, own)).not.toHaveClass(/is-occasion|is-off|is-public/);
  } finally {
    if (added && (await rowOf(page, own).count())) {
      await rowOf(page, own).getByRole("button", { name: H.remove(NAME) }).click();
      await rowOf(page, own).getByRole("button", { name: H.removeYes }).click();
      await expect(rowOf(page, own)).toHaveCount(0);
    }
  }
});
