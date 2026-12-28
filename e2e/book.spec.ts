import { EDIT_WORDS } from "../src/app/admin/(app)/edit-words";
import { asBarber, B, expect, expectNoSideScroll, hydrated, nextWorkday, sheet, smallTargets, test, toast } from "./helpers";

const E = EDIT_WORDS.ru;

/**
 * B3: booking, moving and cancelling from his phone, in his own column of
 * the journal's grid (day-view.tsx). Fake names only.
 */
test.describe("booking from the phone", () => {
  test.use(asBarber);
  // every test here is on his next working day: the demo visits are there, inside his hours

  test("«+»: a new client on a free time, then moved, then cancelled with a reason", async ({ page, barber }, info) => {
    const day = nextWorkday(barber.slug);
    const who = `E2E ${info.project.name} один`;
    await page.goto(`/b?d=${day}`);
    await hydrated(page);
    await page.getByRole("button", { name: B.book.new }).click();
    const s = sheet(page);
    await expect(s.getByRole("heading", { name: B.book.new })).toBeVisible();
    await expect(s.getByLabel(B.book.day, { exact: true })).toHaveValue(day);
    const book = s.getByRole("button", { name: B.book.book, exact: true });
    await expect(book).toBeDisabled();
    await s.getByRole("group", { name: B.book.services }).getByRole("button").first().click();
    const times = s.getByRole("group", { name: B.book.time });
    await times.getByRole("button").first().click();
    await s.getByLabel(B.book.name, { exact: true }).fill(who);
    expect(await smallTargets(page)).toEqual([]);
    await expectNoSideScroll(page);
    await book.click();
    await expect(toast(page)).toContainText(B.book.booked("").trim());
    const row = page.locator(".bx-cal .cal-v", { hasText: who });
    await expect(row).toBeVisible();
    const was = await row.locator(".t span").first().innerText();

    // move it to another free time the same day
    await row.click();
    await sheet(page).getByRole("button", { name: B.book.move }).click();
    const m = sheet(page);
    await expect(m.getByRole("heading", { name: E.when })).toBeVisible();
    await m.getByRole("group", { name: /^Свободное время/ }).getByRole("button").last().click();
    // a tapped time goes back to the window of the change; nothing is written until «Сохранить»
    await expect(m.getByRole("heading", { name: E.title })).toBeVisible();
    await m.getByRole("button", { name: E.save, exact: true }).click();
    await expect(toast(page)).toContainText(E.moved("").trim());
    await expect(row.locator(".t span").first()).not.toHaveText(was);

    // cancel it: not without a reason
    await row.click();
    await sheet(page).getByRole("button", { name: B.book.cancel }).click();
    const c = sheet(page);
    await expect(c.getByRole("heading", { name: B.book.cancelTitle })).toBeVisible();
    const go = c.getByRole("button", { name: B.book.cancelGo });
    await expect(go).toBeDisabled();
    await c.getByRole("group", { name: B.book.reason }).getByRole("button", { name: B.book.reasons[0] }).click();
    await expect(go).toBeEnabled();
    await go.click();
    await expect(toast(page)).toContainText(B.book.cancelled);
    await expect(row).toHaveCount(0);
  });

  test("a tap on free time books into that gap", async ({ page, barber }, info) => {
    const day = nextWorkday(barber.slug);
    const who = `E2E ${info.project.name} два`;
    await page.goto(`/b?d=${day}`);
    await hydrated(page);
    // «Свободно · 1 ч 15 мин» in minutes
    const minutes = (t: string) => Number(/(\d+)\s*ч/.exec(t)?.[1] ?? 0) * 60 + Number(/(\d+)\s*мин/.exec(t)?.[1] ?? 0);
    // the first free time with room for a 30-minute service: «Записать на 12:15. Свободно · 1 ч 15 мин»
    const gaps = page.locator(".bx-cal .cal-free");
    await gaps.first().waitFor();
    const labels = await gaps.evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")!));
    const i = labels.findIndex((t) => minutes(t.split(". ")[1]) >= 30);
    const gap = gaps.nth(i);
    const at = /\d\d:\d\d/.exec(labels[i])![0];
    // a tap at its top is its start
    await gap.click({ position: { x: 20, y: 2 } });
    const s = sheet(page);
    // the green «Новый сеанс» bar marks the time on the grid while the sheet is open
    await expect(page.locator(".bx-cal .jr-slot.is-mark")).toContainText(`${at}${B.day.newSlot}`);
    // the shortest service
    const svcs = s.getByRole("group", { name: B.book.services }).getByRole("button");
    await svcs.first().waitFor();
    const mins = (await svcs.locator("small").allInnerTexts()).map((t) => minutes(t.split("·")[0]));
    await svcs.nth(mins.indexOf(Math.min(...mins))).click();
    await expect(s.getByRole("group", { name: B.book.time }).getByRole("button", { pressed: true })).toContainText(at);
    await s.getByLabel(B.book.name, { exact: true }).fill(who);
    await s.getByRole("button", { name: B.book.book, exact: true }).click();
    await expect(toast(page)).toContainText(at);
    await expect(page.locator(".bx-cal .cal-v", { hasText: who }).locator(".t span").first()).toHaveText(new RegExp(`^${at}–`));
    await expect(page.locator(".bx-cal .jr-slot.is-mark")).toHaveCount(0);
  });

  test("free time too short for any of his services is no place to tap", async ({ page, barber }) => {
    const day = nextWorkday(barber.slug);
    await page.goto(`/b?d=${day}`);
    await hydrated(page);
    const minutes = (t: string) => Number(/(\d+)\s*ч/.exec(t)?.[1] ?? 0) * 60 + Number(/(\d+)\s*мин/.exec(t)?.[1] ?? 0);
    // his shortest service, from the «+» sheet
    await page.getByRole("button", { name: B.book.new }).click();
    const svcs = sheet(page).getByRole("group", { name: B.book.services }).getByRole("button");
    await svcs.first().waitFor();
    const shortest = Math.min(...(await svcs.locator("small").allInnerTexts()).map((t) => minutes(t.split("·")[0])));
    await sheet(page).getByRole("button", { name: B.close }).click();

    // the demo day has a 15-minute gap after the first visit: grey, as any time between visits, with nothing to tap;
    // every free time that is tapped holds at least his shortest service
    const labels = await page.locator(".bx-cal .cal-free").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")!));
    expect(labels.length).toBeGreaterThan(0);
    for (const t of labels) expect(minutes(t.split(". ")[1])).toBeGreaterThanOrEqual(shortest);
  });

  test("a taken time is refused; outside his hours asks first", async ({ page, barber }) => {
    const day = nextWorkday(barber.slug);
    await page.goto(`/b?d=${day}`);
    await hydrated(page);
    await page.getByRole("button", { name: B.book.new }).click();
    const s = sheet(page);
    await s.getByRole("group", { name: B.book.services }).getByRole("button").first().click();
    await s.getByRole("button", { name: B.book.otherTime }).click();
    await s.getByLabel(B.book.name, { exact: true }).fill("E2E занято");
    // 10:00: the demo client's visit
    await s.getByLabel(B.book.otherTime).fill("10:00");
    await s.getByRole("button", { name: B.book.book, exact: true }).click();
    await expect(s.getByRole("alert")).toHaveText(B.book.overlap);
    // 22:30: after his day (and after Valentin's demo special time, 20:00–22:00)
    await s.getByLabel(B.book.otherTime).fill("22:30");
    await s.getByRole("button", { name: B.book.book, exact: true }).click();
    await expect(s.getByRole("alert")).toHaveText(B.book.outsideHours);
    await s.getByRole("button", { name: B.cancel, exact: true }).click();
    await s.getByRole("button", { name: B.close }).click();
    await expect(page.locator(".bx-cal .cal-v", { hasText: "E2E занято" })).toHaveCount(0);
  });
});
