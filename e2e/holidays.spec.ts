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
    await expect(chips.getByRole("button", { name: new RegExp(`^${H.all} · ${all + 1}$`) })).toBeVisible();
    await expectNoSideScroll(page);
    // everything but the year's calendar is 24 px or more. Its days on a phone, two months a row, are
    // 22 px wide: centres 24 px apart on Android, 22.7 px on the iPhone, under WCAG 2.2's 24 px.
    // Open for Dim (18.12.2026): one month a row on a phone, or the card's padding; a layout change.
    expect((await smallTargets(page)).filter((t) => !/^button «[^»]*\d\d\.\d\d/.test(t))).toEqual([]);

    // the barber's «Моё время»: the day ringed in his month, its name on it
    const his = await phoneOf(browser, info, String(info.project.metadata.barber ?? "valentin"));
    try {
      await his.goto("/b/time");
      await hydrated(his);
      const cal = his.getByRole("region", { name: B.special.month });
      const months = (year - Number(tallinnDate(0).slice(0, 4))) * 12 + 3 - Number(tallinnDate(0).slice(5, 7));
      for (let i = 0; i < months; i++) await cal.getByRole("button", { name: B.special.nextMonth }).click();
      const ringed = cal.locator(".bx-month-day.is-holiday", { hasText: new RegExp(`^${Number(own.slice(8))}$`) });
      await expect(ringed).toHaveCount(1);
      await expect(ringed).toHaveAttribute("title", new RegExp(NAME));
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
