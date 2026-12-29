import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { EDIT_WORDS } from "../src/app/admin/(app)/edit-words";
import { OUT } from "./env";
import { A, asBarber, asOwner, B, cutTexts, demoId, expect, expectNoSideScroll, hydrated, nextWorkday, sheet, smallTargets, tallinnDate, test, toast, workdayFrom } from "./helpers";

/**
 * «Изменить запись» (Renat, 28.12.2026: as in Altegio): the length, the
 * services and the time of a visit in one window on a phone, by its bottom
 * edge and by dragging on a computer, each with «Вернуть» afterwards.
 *
 * Every test books its own visits far ahead, on days no other test goes to,
 * and cancels them again.
 */
const E = EDIT_WORDS.ru;
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(OUT, "screens", `edit-${name}.png`) });
const plus = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const words = (date: string) => new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${date}T12:00:00Z`));

test.describe("the barber's phone", () => {
  test.use(asBarber);
  const card = (page: Page, who: string) => page.locator(".bx-cal .cal-v", { hasText: who });
  const times = (page: Page, who: string) => card(page, who).locator(".t span").first();

  /** A walk-in of his first service at that free time. */
  async function book(page: Page, date: string, who: string, time: string) {
    await page.goto(`/b?d=${date}`);
    await hydrated(page);
    await page.getByRole("button", { name: B.book.new }).click();
    const s = page.getByRole("dialog", { name: B.book.new });
    await s.getByRole("group", { name: B.book.services }).getByRole("button").first().click();
    await s.getByRole("group", { name: B.book.time }).getByRole("button", { name: new RegExp(`^${time}`) }).click();
    await s.getByLabel(B.book.name, { exact: true }).fill(who);
    await s.getByRole("button", { name: B.book.book, exact: true }).click();
    await expect(toast(page)).toContainText(B.book.booked("").trim());
    await expect(card(page, who)).toBeVisible();
  }
  async function edit(page: Page, who: string) {
    await card(page, who).click();
    await page.getByRole("dialog", { name: who, exact: true }).getByRole("button", { name: B.vs.edit, exact: true }).click();
    const s = sheet(page);
    await expect(s.getByRole("heading", { name: E.title })).toBeVisible();
    return s;
  }
  async function cancel(page: Page, who: string) {
    await card(page, who).click();
    await sheet(page).getByRole("button", { name: B.book.cancel }).click();
    const c = page.getByRole("dialog", { name: B.book.cancelTitle });
    await c.getByRole("group", { name: B.book.reason }).getByRole("button", { name: B.book.reasons[0] }).click();
    await c.getByRole("button", { name: B.book.cancelGo }).click();
    await expect(card(page, who)).toHaveCount(0);
  }
  const undo = (page: Page) => toast(page).getByRole("button", { name: E.undo }).click();
  /** A row of the list: «Услуги», «Специалист», «День и время», each with what it is now. */
  const row = (s: Locator, name: string) => s.getByRole("button", { name: new RegExp(`^${name}`) });
  const total = (s: Locator) => s.locator(".vs-foot .vs-total b");

  test("longer up to the next client, to the minute on the wheel, other services, and «Вернуть»", async ({ page, barber }, info) => {
    const date = workdayFrom(barber.slug, tallinnDate(info.project.name === "iphone" ? 100 : 90));
    const [a, b] = [`Edit ${info.project.name} A`, `Edit ${info.project.name} B`];
    await book(page, date, a, "10:00");
    await book(page, date, b, "11:30");
    const was = await times(page, a).innerText();
    expect(was).toBe("10:00–11:00");

    let s = await edit(page, a);
    const save = s.getByRole("button", { name: E.save, exact: true });
    await expect(save).toBeDisabled();
    const len = s.getByRole("group", { name: E.length });
    await expect(len.getByText(E.upTo("1 ч 30 мин"))).toBeVisible();
    const more = s.getByRole("button", { name: E.longer });
    await more.click();
    await more.click();
    // the next client is there: no further, and it says so
    await expect(len.locator(".val")).toHaveText("1 ч 30 мин");
    await expect(more).toBeDisabled();
    await expect(len.getByText(E.noMore)).toBeVisible();
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);

    // a tap on the length: the day around it and the wheel. Five minutes more does not fit and cannot be saved, ten less does
    await s.getByRole("button", { name: E.exact("1 ч 30 мин") }).click();
    await expect(s.getByRole("heading", { name: E.length })).toBeVisible();
    await expect(s.getByText(E.full("11:30"))).toBeVisible();
    await expect(s.getByText(/^10:00–11:30/)).toBeVisible();
    const wheel = s.getByRole("listbox", { name: E.minutes });
    await wheel.press("ArrowDown");
    await expect(s.getByText(E.over("11:30"))).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);
    await s.getByRole("button", { name: E.done }).click();
    await expect(len.getByText(E.noFit)).toBeVisible();
    await expect(save).toBeDisabled();
    await len.locator(".val").click();
    for (let i = 0; i < 3; i++) await wheel.press("ArrowUp");
    await expect(s.getByText(/^10:00–11:20/)).toBeVisible();
    await s.getByRole("button", { name: E.done }).click();
    await save.click();
    await expect(toast(page)).toContainText(E.saved(a, "11:20"));
    await expect(card(page, a)).toHaveClass(/is-fresh/);
    await expect(times(page, a)).toHaveText("10:00–11:20");
    await undo(page);
    await expect(toast(page)).toHaveText(E.undone);
    await expect(times(page, a)).toHaveText(was);

    // another service instead of the first: the sum and the length are its own
    s = await edit(page, a);
    const cost = await total(s).innerText();
    await row(s, E.services).click();
    await s.getByRole("button", { name: E.add }).click();
    await expect(s.locator(".vs-offer.is-there")).toHaveCount(1);
    await s.locator(".vs-offer:not([disabled])").first().click();
    await expect(total(s)).not.toHaveText(cost);
    expect(await smallTargets(page)).toEqual([]);
    await s.locator(".vs-add-go").click();
    await expect(s.locator(".ev-line")).toHaveCount(2);
    await s.getByRole("button", { name: new RegExp(`^${E.drop("")}`) }).first().click();
    await expect(s.locator(".ev-line")).toHaveCount(1);
    await expect(total(s)).not.toHaveText(cost);
    await s.getByRole("button", { name: E.done }).click();
    await s.getByRole("button", { name: E.save, exact: true }).click();
    await expect(toast(page)).toContainText(E.undo);
    await expect(times(page, a)).not.toHaveText(was);
    await undo(page);
    await expect(toast(page)).toHaveText(E.undone);
    await expect(times(page, a)).toHaveText(was);
    await expect(card(page, a)).toContainText(cost);

    // to a day of the next week, by the month; the toast is still there after the week has changed
    const next = workdayFrom(barber.slug, plus(date, 7));
    s = await edit(page, a);
    await row(s, E.when).click();
    if (next.slice(0, 7) !== date.slice(0, 7)) await s.getByRole("button", { name: E.nextMonth }).click();
    await s.getByRole("button", { name: words(next), exact: true }).click();
    await s.getByRole("group", { name: /^Свободное время/ }).getByRole("button").first().click();
    await expect(s.getByRole("heading", { name: E.title })).toBeVisible();
    await s.getByRole("button", { name: E.save, exact: true }).click();
    await page.waitForURL((u) => u.searchParams.get("d") === next);
    await expect(toast(page)).toContainText(E.moved(""));
    await expect(card(page, a)).toBeVisible();
    await undo(page);
    await page.waitForURL((u) => u.searchParams.get("d") === date);
    await expect(times(page, a)).toHaveText(was);

    // closed without saving, nothing is written
    s = await edit(page, a);
    await s.getByRole("button", { name: E.longer }).click();
    await s.getByRole("button", { name: E.closeNoSave }).click();
    await page.getByRole("dialog", { name: a, exact: true }).getByRole("button", { name: B.close }).click();
    await expect(times(page, a)).toHaveText(was);
    await cancel(page, a);
    await cancel(page, b);
  });

  test("a strip that comes as the one before it goes keeps its «Вернуть»", async ({ page, barber }, info) => {
    // the time of «Клиент записан» runs out right after the next strip is drawn, as it can on a slow phone
    await page.addInitScript(() => {
      const [start, stop] = [window.setTimeout.bind(window), window.clearTimeout.bind(window)];
      const held = new Map<number, () => void>();
      let [next, over] = [-1, false];
      window.setTimeout = ((f: () => void, ms?: number, ...rest: unknown[]) => {
        if (over || ms === undefined || ms <= 3000 || ms > 3200) return start(f, ms, ...rest);
        held.set(next, f);
        return next--;
      }) as typeof window.setTimeout;
      window.clearTimeout = ((id?: number) => {
        if (id === undefined || !held.delete(id)) stop(id);
      }) as typeof window.clearTimeout;
      new MutationObserver(() => {
        if (over || !document.querySelector(".adm-toast.has-act")) return;
        over = true;
        for (const [id, f] of [...held]) {
          held.delete(id);
          f();
        }
      }).observe(document, { childList: true, subtree: true });
    });
    const date = workdayFrom(barber.slug, tallinnDate(info.project.name === "iphone" ? 142 : 135));
    const who = `Strip ${info.project.name}`;
    await book(page, date, who, "11:00");
    // what is still said about the booking is not in the way of the window's buttons
    await expect(toast(page)).toBeVisible();
    const s = await edit(page, who);
    await s.getByRole("button", { name: E.longer }).click();
    await s.getByRole("button", { name: E.save, exact: true }).click();
    await expect(times(page, who)).toHaveText("11:00–12:15");
    await page.waitForTimeout(300);
    await undo(page);
    await expect(times(page, who)).toHaveText("11:00–12:00");
    await cancel(page, who);
  });

  test("a tap on the price types another for this visit alone, and «Вернуть» (Dim, 29.12.2026: as in Altegio)", async ({ page, barber }, info) => {
    const date = workdayFrom(barber.slug, tallinnDate(info.project.name === "iphone" ? 128 : 121));
    const who = `Price ${info.project.name}`;
    await book(page, date, who, "11:00");
    // a tap on the service in the visit opens the services at once
    await card(page, who).click();
    await sheet(page).locator("button.vs-line").first().click();
    const s = sheet(page);
    await expect(s.getByRole("heading", { name: E.services })).toBeVisible();
    const line = s.locator(".ev-line").first();
    const save = s.getByRole("button", { name: E.save, exact: true });
    const was = await total(s).innerText();
    const price = line.locator("button.ev-price");
    const box = line.getByRole("textbox");
    await price.click();
    await expect(box).toBeFocused();
    // the old one is selected: what is typed takes its place, and the sum follows at once
    await page.keyboard.type("35,5");
    await expect(total(s)).toHaveText("35.50 €");
    await expect(line.locator("small")).toContainText(E.listed(was));
    expect(await smallTargets(page)).toEqual([]);
    await expectNoSideScroll(page);
    await page.keyboard.press("Enter");
    await expect(price).toHaveText("35.50 €");
    await expect(save).toBeEnabled();
    // emptied, it is as it was, and there is nothing to save; Escape leaves the box, not the window
    await price.click();
    await box.fill("");
    await expect(total(s)).toHaveText(was);
    await expect(save).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(price).toHaveText(was);
    await expect(s.getByRole("heading", { name: E.services })).toBeVisible();
    await price.click();
    await page.keyboard.type("20");
    await save.click();
    await expect(toast(page)).toContainText(E.undo);
    await expect(card(page, who)).toContainText("20 €");
    // the next visit has the price list's price
    await undo(page);
    await expect(toast(page)).toHaveText(E.undone);
    await expect(card(page, who)).toContainText(was);
    await cancel(page, who);
  });

  test("a colleague's visit changes like his own, in «Весь салон»", async ({ page, barber }, info) => {
    const date = workdayFrom(barber.slug, tallinnDate(info.project.name === "iphone" ? 142 : 135));
    const who = `Mate ${info.project.name}`;
    await book(page, date, who, "11:00");
    // to a colleague first, by «Специалист» and «День и время»
    let s = await edit(page, who);
    await row(s, E.barber).click();
    await expect(s.locator('.ev-who[aria-pressed="true"]')).toHaveText(barber.name);
    expect(await smallTargets(page)).toEqual([]);
    const mate = (await s.locator('.ev-who[aria-pressed="false"] b').first().innerText()).trim();
    await s.locator(".ev-who", { hasText: mate }).click();
    await expect(row(s, E.barber)).toContainText(mate);
    await row(s, E.when).click();
    await expect(s.locator(".ev-days.is-asking")).toHaveCount(0);
    await s.locator(".ev-days .is-free").last().click();
    await s.locator(".ev-times button").first().click();
    await s.getByRole("button", { name: E.save, exact: true }).click();
    await expect(toast(page)).toContainText(mate);
    await page.getByRole("button", { name: B.salon.all, exact: true }).click();
    const his = page.locator(".bx-cal.is-salon .cal-v.is-other", { hasText: who });
    await his.click();
    s = page.getByRole("dialog", { name: who, exact: true });
    await expect(s.locator(".vs-staff")).toContainText(mate);
    // his status, in the colleague's column
    const chips = s.getByRole("group", { name: B.vs.status });
    await chips.getByRole("button", { name: B.vs.chips.arrived, exact: true }).click();
    await expect(chips.getByRole("button", { name: B.vs.chips.arrived, exact: true })).toHaveAttribute("aria-pressed", "true");
    await chips.getByRole("button", { name: B.vs.chips.booked, exact: true }).click();
    await expect(chips.getByRole("button", { name: B.vs.chips.booked, exact: true })).toHaveAttribute("aria-pressed", "true");
    await shot(page, `mate-${info.project.name}-visit`);
    // longer, and dearer
    await s.getByRole("button", { name: B.vs.edit, exact: true }).click();
    s = sheet(page);
    await expect(row(s, E.barber)).toContainText(mate);
    await s.getByRole("button", { name: E.longer }).click();
    await row(s, E.services).click();
    await s.locator("button.ev-price").first().click();
    await page.keyboard.type("77");
    await s.getByRole("button", { name: E.done }).click();
    await expect(total(s)).toHaveText("77 €");
    await shot(page, `mate-${info.project.name}-edit`);
    await s.getByRole("button", { name: E.save, exact: true }).click();
    await expect(toast(page)).toContainText(E.undo);
    await his.click();
    await expect(sheet(page).locator(".vs-body").last()).toContainText("77 €");
    // and cancelled, with the reason
    await sheet(page).getByRole("button", { name: B.book.cancel }).click();
    const c = page.getByRole("dialog", { name: B.book.cancelTitle });
    await c.getByRole("group", { name: B.book.reason }).getByRole("button", { name: B.book.reasons[0] }).click();
    await c.getByRole("button", { name: B.book.cancelGo }).click();
    await expect(his).toHaveCount(0);
    await page.getByRole("button", { name: B.salon.mine, exact: true }).click();
  });

  test("a new visit can be longer than its services", async ({ page, barber }, info) => {
    const date = workdayFrom(barber.slug, tallinnDate(info.project.name === "iphone" ? 116 : 108));
    const who = `Long ${info.project.name}`;
    await page.goto(`/b?d=${date}`);
    await hydrated(page);
    await page.getByRole("button", { name: B.book.new }).click();
    const s = page.getByRole("dialog", { name: B.book.new });
    await s.getByRole("group", { name: B.book.services }).getByRole("button").first().click();
    await s.getByRole("group", { name: B.book.time }).getByRole("button", { name: /^10:00/ }).click();
    await s.getByRole("button", { name: E.longer }).click();
    await s.getByRole("button", { name: E.longer }).click();
    // the time tapped stays
    await expect(s.locator(".adm-bar")).toContainText("10:00–11:30");
    await s.getByLabel(B.book.name, { exact: true }).fill(who);
    await s.getByRole("button", { name: B.book.book, exact: true }).click();
    await expect(times(page, who)).toHaveText("10:00–11:30");
    await cancel(page, who);
  });

  // Dim's own phone, 28.12.2026: «Длительнос» beside the −, at 360px; the drawing was 390px wide
  test("no word is cut, from the narrowest phone to a common one, in the three languages", async ({ page, barber }) => {
    test.slow();
    const say = async (name: string) => {
      await page.goto("/b/more");
      await hydrated(page);
      const own = page.getByRole("button", { name, exact: true });
      await own.click();
      await expect(own).toHaveAttribute("aria-pressed", "true");
    };
    const widths = async (what: string) => {
      for (const width of [320, 360, 375, 390]) {
        await page.setViewportSize({ width, height: 780 });
        expect(await cutTexts(page), `${what}, ${width}px`).toEqual([]);
        await expectNoSideScroll(page);
      }
    };
    try {
      for (const [lang, name] of [["ru", "Русский"], ["et", "Eesti"], ["en", "English"]] as const) {
        const w = EDIT_WORDS[lang];
        await say(name);
        await page.goto(`/b?d=${nextWorkday(barber.slug)}`);
        await hydrated(page);
        await page.locator(".bx-cal .cal-v", { hasText: "Demo client" }).first().click();
        const s = sheet(page);
        await expect(s.locator(".vs-count").nth(1)).toBeVisible();
        await widths(`${lang}, the visit`);
        await s.locator(".vs-edit").click();
        await expect(s.getByRole("heading", { name: w.title })).toBeVisible();
        await widths(`${lang}, as it is`);
        await s.getByRole("button", { name: w.shorter }).click();
        await widths(`${lang}, shorter`);
        // another price: the box, and the price list's beside it
        await row(s, w.services).click();
        await s.locator("button.ev-price").first().click();
        await page.keyboard.type("123,45");
        await widths(`${lang}, a price typed`);
        await page.keyboard.press("Enter");
        await widths(`${lang}, another price`);
        await s.getByRole("button", { name: w.back }).click();
        // the word and its three buttons share a line from 360px up
        await page.setViewportSize({ width: 360, height: 780 });
        const [word, step] = [(await s.locator(".ev-long .txt").boundingBox())!, (await s.locator(".ev-by").boundingBox())!];
        expect(word.x + word.width).toBeLessThanOrEqual(step.x);
        expect(step.y).toBeLessThan(word.y + word.height);
        // text enlarged on the phone: the buttons go under the word, never over it
        await page.addStyleTag({ content: ".ev-long .ev-room { font-size: 24px !important; line-height: 30px !important; }" });
        await widths(`${lang}, enlarged`);
        await s.locator(".ev-by .val").click();
        await widths(`${lang}, the wheel`);
        await s.getByRole("button", { name: w.back }).click();
        await row(s, w.barber).click();
        await widths(`${lang}, the barbers`);
        await s.getByRole("button", { name: w.back }).click();
        await row(s, w.when).click();
        await expect(s.locator(".ev-days.is-asking")).toHaveCount(0);
        await widths(`${lang}, the day and the time`);
      }
    } finally {
      await say("Русский");
    }
  });
});

test.describe("Renat's", () => {
  test.use(asOwner);
  const SLUG = "slava";
  const cal = (page: Page) => page.locator(".cal:visible");
  const said = (page: Page) => cal(page).locator(".adm-toast");
  const column = (page: Page, date: string) => cal(page).locator(`[data-col="${demoId("staff", SLUG)}:${date}"]`);
  const spanOf = (c: Locator, times: string, who: string) => expect(c).toHaveAccessibleName(new RegExp(`^${times}, ${who}`));

  /** Where a time of the day is on the screen, in that column. */
  async function yOf(page: Page, col: Locator, minute: number): Promise<number> {
    const [from, to] = await cal(page)
      .locator(".cal-grid")
      .evaluate((el) => [Number((el as HTMLElement).dataset.from), Number((el as HTMLElement).dataset.to)]);
    const box = (await col.boundingBox())!;
    return box.y + ((minute - from) * box.height) / (to - from);
  }
  async function open(page: Page, date: string): Promise<Locator> {
    await page.goto(`/admin?d=${date}`);
    await hydrated(page);
    const col = column(page, date);
    await col.scrollIntoViewIfNeeded();
    await expect(col.locator(".cal-v")).toHaveCount(0);
    return col;
  }
  async function book(page: Page, col: Locator, minute: number, who: string, wide: boolean): Promise<Locator> {
    const box = (await col.boundingBox())!;
    await col.click({ position: { x: Math.min(40, box.width / 2), y: (await yOf(page, col, minute)) - box.y + 3 } });
    const form = page.getByRole("dialog", { name: A.visit.new });
    await form.getByLabel(wide ? A.newVisit.clientName : A.visit.name, { exact: true }).fill(who);
    await form.getByRole("group", { name: A.visit.services }).getByRole("button").first().click();
    await form.getByRole("button", { name: wide ? A.newVisit.create : A.visit.book, exact: true }).click();
    await expect(form).toHaveCount(0);
    return col.locator(".cal-v", { hasText: who });
  }
  async function cancel(page: Page, c: Locator) {
    await c.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: A.visit.cancelVisit }).click();
    await dialog.getByRole("button", { name: A.visit.cancelYes }).click();
    await expect(c).toHaveCount(0);
  }
  const undo = async (page: Page) => {
    await said(page).getByRole("button", { name: E.undo }).click();
    await expect(said(page)).toHaveText(E.undone);
  };

  test("phone: «Изменить» makes it longer, «Вернуть» takes it back", async ({ page }, info) => {
    const date = workdayFrom(SLUG, tallinnDate(info.project.name === "iphone" ? 126 : 122));
    const col = await open(page, date);
    const who = `Owner ${info.project.name}`;
    const c = await book(page, col, 12 * 60, who, false);
    await spanOf(c, "12:00–13:00", who);
    await c.click();
    await page.getByRole("dialog", { name: who }).getByRole("button", { name: A.vs.edit, exact: true }).click();
    const s = page.getByRole("dialog", { name: E.title });
    await s.getByRole("button", { name: E.shorter }).click();
    await expectNoSideScroll(page);
    await s.getByRole("button", { name: E.save, exact: true }).click();
    await expect(said(page)).toContainText(E.saved(who, "12:45"));
    await spanOf(c, "12:00–12:45", who);
    await undo(page);
    await spanOf(c, "12:00–13:00", who);
    await cancel(page, c);
  });

  test.describe("computer", () => {
    // a mouse, not a finger
    test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

    test("the bottom edge, the arrow keys, a drag that stops at the neighbours, and the window's − and +", async ({ page }, info) => {
      test.skip(info.project.name !== "android", "one wide run is enough");
      const date = workdayFrom(SLUG, tallinnDate(130));
      const col = await open(page, date);
      const [a, b] = ["Pull A", "Pull B"];
      const one = await book(page, col, 11 * 60, a, true);
      const two = await book(page, col, 14 * 60, b, true);
      await spanOf(one, "11:00–12:00", a);
      await spanOf(two, "14:00–15:00", b);
      const grip = col.getByRole("button", { name: new RegExp(`^${E.length}: ${a}`) });
      const mid = (await one.boundingBox())!.x + 60;
      const hold = async () => {
        const g = (await grip.boundingBox())!;
        await page.mouse.move(mid, g.y + g.height / 2);
        await page.mouse.down();
      };

      // half an hour longer
      await hold();
      await page.mouse.move(mid, await yOf(page, col, 12 * 60 + 30), { steps: 5 });
      await expect(grip.locator(".cal-tip")).toHaveText(E.till("1 ч 30 мин", "12:30"));
      await page.mouse.up();
      await expect(said(page)).toContainText(E.stretched(a, "1 ч 30 мин", "12:30"));
      await spanOf(one, "11:00–12:30", a);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await undo(page);
      await spanOf(one, "11:00–12:00", a);

      // far down: no further than the next visit
      await hold();
      await page.mouse.move(mid, await yOf(page, col, 16 * 60), { steps: 5 });
      await expect(grip.locator(".cal-tip")).toHaveText(E.nextAt("14:00"));
      await page.mouse.up();
      await expect(said(page)).toContainText(E.stretched(a, "3 ч", "14:00"));
      await undo(page);
      await spanOf(one, "11:00–12:00", a);

      // past his hours, below the grid: asked first; «Отмена» leaves it as it was
      await page.mouse.move(mid, (await two.boundingBox())!.y + 25);
      const last = col.getByRole("button", { name: new RegExp(`^${E.length}: ${b}`) });
      const day = await cal(page).locator(".cal-grid").evaluate((el) => Number((el as HTMLElement).dataset.to));
      for (const yes of [false, true]) {
        await last.scrollIntoViewIfNeeded();
        const g = (await last.boundingBox())!;
        await page.mouse.move(mid, g.y + g.height / 2);
        await page.mouse.down();
        await page.mouse.move(mid, await yOf(page, col, day + 30), { steps: 6 });
        await expect(last.locator(".cal-tip")).toContainText(hhmm(day + 30));
        await page.mouse.up();
        const ask = page.getByRole("alertdialog", { name: E.length });
        await expect(ask).toBeVisible();
        await ask.locator(".adm-bar-row button").nth(yes ? 1 : 0).click();
        await expect(ask).toHaveCount(0);
        if (!yes) await spanOf(two, "14:00–15:00", b);
      }
      await spanOf(two, `14:00–${hhmm(day + 30)}`, b);
      await undo(page);
      await spanOf(two, "14:00–15:00", b);

      // Escape while it is held: nothing is written
      await hold();
      await page.mouse.move(mid, await yOf(page, col, 13 * 60), { steps: 5 });
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await spanOf(one, "11:00–12:00", a);

      // the keyboard
      await grip.focus();
      await grip.press("ArrowDown");
      await grip.press("Enter");
      await expect(said(page)).toContainText(E.stretched(a, "1 ч 15 мин", "12:15"));
      await undo(page);
      await spanOf(one, "11:00–12:00", a);

      // dragged onto the other visit it lands right after it
      const top = (await one.boundingBox())!.y;
      await page.mouse.move(mid, top + 25);
      await page.mouse.down();
      await page.mouse.move(mid, (await yOf(page, col, 14 * 60 + 25)) + 25, { steps: 8 });
      await page.mouse.up();
      await expect(said(page)).toContainText(E.carried(a, "15:00"));
      await spanOf(one, "15:00–16:00", a);
      await undo(page);
      await spanOf(one, "11:00–12:00", a);

      // the window: − and + without «Изменить», and what is after it
      await one.click();
      const w = page.getByRole("dialog", { name: a }).getByRole("region", { name: A.win.cols.visit });
      await expect(w.getByText(E.endsRoom("12:00", "2 ч"))).toBeVisible();
      await w.getByRole("button", { name: E.longer }).click();
      await expect(w.locator(".vw-when small")).toHaveText(/^11:00–12:15 · /);
      await page.getByRole("dialog", { name: a }).getByRole("button", { name: A.visit.saveChanges, exact: true }).click();
      await expect(said(page)).toContainText(A.saved);
      await spanOf(one, "11:00–12:15", a);
      await undo(page);
      await spanOf(one, "11:00–12:00", a);
      await cancel(page, one);
      await cancel(page, two);
    });
  });
});
