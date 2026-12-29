import path from "node:path";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { EDIT_WORDS } from "../src/app/admin/(app)/edit-words";
import { OUT } from "./env";
import { A, asBarber, asOwner, B, demoId, expect, expectNoSideScroll, hydrated, sheet, smallTargets, tallinnDate, test, toast, workdayFrom } from "./helpers";

/**
 * A visit held by a finger lifts and is carried to another time (use-lift.ts; the barbers' video of Altegio's
 * phone app, Dim 29.12.2026), his own or, in «Весь салон», anybody's, to any barber there. On Android the finger is
 * a real touch through the DevTools protocol, so the page's own scrolling, its pull-to-refresh and the phone's long
 * press are in play; WebKit has no such door, so there the pointer events are sent, and a touchmove to see that the
 * page would stay.
 *
 * Every test books its own visits far ahead, on days no other test goes to, and cancels them again.
 */
const E = EDIT_WORDS.ru;
const HOLD = 550;

/** One finger on the glass. */
class Finger {
  private cdp: Awaited<ReturnType<ReturnType<Page["context"]>["newCDPSession"]>> | null = null;
  private at = { x: 0, y: 0 };
  constructor(
    private page: Page,
    private info: TestInfo,
  ) {}
  private async send(type: "down" | "move" | "up") {
    const { x, y } = this.at;
    if (this.info.project.name === "android") {
      this.cdp ??= await this.page.context().newCDPSession(this.page);
      const t = { down: "touchStart", move: "touchMove", up: "touchEnd" } as const;
      await this.cdp.send("Input.dispatchTouchEvent", { type: t[type], touchPoints: type === "up" ? [] : [{ x, y }] });
      return;
    }
    await this.page.evaluate(
      ({ type, x, y }) => {
        const w = window as unknown as { finger?: Element; stays?: boolean };
        if (type === "down") w.finger = document.elementFromPoint(x, y) ?? undefined;
        w.finger?.dispatchEvent(new PointerEvent(`pointer${type}`, { pointerType: "touch", pointerId: 7, isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true }));
        if (type !== "move") return;
        const e = new Event("touchmove", { bubbles: true, cancelable: true });
        w.finger?.dispatchEvent(e);
        w.stays = e.defaultPrevented;
      },
      { type, x, y },
    );
  }
  async down(x: number, y: number) {
    this.at = { x, y };
    await this.send("down");
  }
  async to(x: number, y: number, steps = 6) {
    const from = { ...this.at };
    for (let i = 1; i <= steps; i++) {
      this.at = { x: from.x + ((x - from.x) * i) / steps, y: from.y + ((y - from.y) * i) / steps };
      await this.send("move");
      await this.page.waitForTimeout(16);
    }
  }
  async up() {
    await this.send("up");
  }
  /** Down on the middle of it, and still until it lifts. */
  async hold(on: Locator) {
    const b = (await on.boundingBox())!;
    const p = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    await this.down(p.x, p.y);
    await this.page.waitForTimeout(HOLD);
    return p;
  }
  /** On an iPhone the page asks the listener whether it may scroll. */
  async stays() {
    if (this.info.project.name === "iphone") expect(await this.page.evaluate(() => (window as unknown as { stays?: boolean }).stays)).toBe(true);
  }
}

const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: path.join(OUT, "screens", `lift-${name}-${info.project.name}.png`) });
const lifted = (page: Page) => page.locator("[data-lifted]:visible");
const tag = (page: Page) => page.locator(".cal-lifttag:visible");
const bar = (page: Page) => page.locator(".cal-keep:visible");
const press = (page: Page, name: string) => bar(page).getByRole("button", { name, exact: true }).click();
/** Where a time of the day is on the screen, in that column. */
async function yOf(col: Locator, minute: number): Promise<number> {
  const [from, to] = await col.evaluate((el) => {
    const g = el.closest<HTMLElement>(".cal-grid")!;
    return [Number(g.dataset.from), Number(g.dataset.to)];
  });
  const box = (await col.boundingBox())!;
  return box.y + ((minute - from) * box.height) / (to - from);
}
const minutes = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));

test.describe("the barber's phone", () => {
  test.use(asBarber);
  const card = (page: Page, who: string) => page.locator(".bx-cal .cal-v:not([data-lifted])", { hasText: who });
  const times = (page: Page, who: string) => card(page, who).locator(".t span").first();
  const strip = (page: Page) => page.locator(".bx-cal .cal-strip");
  const col = (page: Page) => page.locator(".bx-cal [data-col]").first();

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
  async function cancel(page: Page, who: string) {
    await card(page, who).click();
    await sheet(page).getByRole("button", { name: B.book.cancel }).click();
    const c = page.getByRole("dialog", { name: B.book.cancelTitle });
    await c.getByRole("group", { name: B.book.reason }).getByRole("button", { name: B.book.reasons[0] }).click();
    await c.getByRole("button", { name: B.book.cancelGo }).click();
    await expect(card(page, who)).toHaveCount(0);
  }

  test("held it lifts, is carried, taken again, put back or saved; a swipe scrolls and a tap opens", async ({ page, barber }, info) => {
    const date = workdayFrom(barber.slug, tallinnDate(info.project.name === "iphone" ? 150 : 140));
    const [a, b] = [`Lift ${info.project.name} A`, `Lift ${info.project.name} B`];
    await book(page, date, a, "10:00");
    await book(page, date, b, "13:00");
    const f = new Finger(page, info);
    await expect(times(page, a)).toHaveText("10:00–11:00");
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(toast(page)).toHaveCount(0, { timeout: 12_000 });

    // a finger that moves at once only scrolls
    if (info.project.name === "android") {
      const c = (await card(page, a).boundingBox())!;
      await f.down(c.x + c.width / 2, c.y + 40);
      await f.to(c.x + c.width / 2, c.y - 100);
      await page.waitForTimeout(HOLD);
      await f.up();
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(20);
      await expect(bar(page)).toHaveCount(0);
      await page.evaluate(() => window.scrollTo(0, 0));
    }

    // held: it lifts where it is, and the two buttons stand where the week was
    const p = await f.hold(card(page, a));
    await expect(lifted(page)).toBeVisible();
    await expect(tag(page)).toHaveText("10:00");
    await expect(bar(page)).toBeVisible();
    await expect(strip(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: B.book.new })).toHaveCount(0);
    // carried down at the top of the page: neither the page nor its pull-to-refresh goes with it
    const y = await yOf(col(page), 11 * 60 + 30);
    await f.to(p.x, p.y + (y - (await yOf(col(page), 10 * 60))));
    await f.stays();
    await expect(tag(page)).toHaveText("11:30");
    await expect(lifted(page).locator(".t span").first()).toHaveText("11:30–12:30");
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.locator(".bx-pull span")).toHaveCount(0);
    await shot(page, info, "carried");
    await f.up();
    // let go: it waits there, and its old place is still its own
    await page.waitForTimeout(500);
    await expect(lifted(page)).toBeVisible();
    await expect(times(page, a)).toHaveText("10:00–11:00");
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
    for (const b of await bar(page).getByRole("button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    // a tap beside it books nothing, a tap on another visit opens nothing
    await card(page, b).click({ force: true });
    await col(page).click({ position: { x: 100, y: 5 }, force: true });
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // taken again without a wait, and onto the next client: it stands right before
    const l = (await lifted(page).boundingBox())!;
    await f.down(l.x + 80, l.y + 30);
    await f.to(l.x + 80, l.y + 30 + (await yOf(col(page), 12 * 60 + 15)) - (await yOf(col(page), 11 * 60 + 30)));
    await expect(tag(page)).toHaveText("12:00");
    // on over that client: it stays under the finger, red, and cannot be saved
    const over = (await yOf(col(page), 12 * 60 + 50)) - (await yOf(col(page), 12 * 60 + 15));
    await f.to(l.x + 80, l.y + 75 + over);
    await expect(tag(page)).toHaveText("12:50");
    await f.up();
    await expect(lifted(page)).toHaveClass(/is-bad/);
    await expect(bar(page).getByText(E.overlap)).toBeVisible();
    await expect(bar(page).getByRole("button", { name: E.save, exact: true })).toBeDisabled();
    await shot(page, info, "taken");
    // «Отмена»: as it was
    await press(page, E.cancel);
    await expect(lifted(page)).toHaveCount(0);
    await expect(strip(page)).toBeVisible();
    await expect(times(page, a)).toHaveText("10:00–11:00");

    // «Сохранить»: written, said, and «Вернуть»
    const q = await f.hold(card(page, a));
    await f.to(q.x, q.y + (await yOf(col(page), 11 * 60 + 15)) - (await yOf(col(page), 10 * 60)));
    await f.up();
    await press(page, E.save);
    await expect(toast(page)).toContainText(E.carried(a, "11:15"));
    await expect(bar(page)).toHaveCount(0);
    await expect(times(page, a)).toHaveText("11:15–12:15");
    await shot(page, info, "saved");
    await toast(page).getByRole("button", { name: E.undo }).click();
    await expect(times(page, a)).toHaveText("10:00–11:00");
    await page.reload();
    await hydrated(page);
    await expect(times(page, a)).toHaveText("10:00–11:00");

    // a tap still opens it
    await card(page, a).click();
    await expect(page.getByRole("dialog", { name: a, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await cancel(page, a);
    await cancel(page, b);
  });

  test("at the end of the screen the day runs on under it, and past his hours it is asked first", async ({ page, barber }, info) => {
    const date = workdayFrom(barber.slug, tallinnDate(info.project.name === "iphone" ? 170 : 160));
    const who = `Run ${info.project.name}`;
    await book(page, date, who, "10:00");
    const f = new Finger(page, info);
    // a small phone: more of the day is below the screen
    await page.setViewportSize({ width: 360, height: 560 });
    await page.evaluate(() => window.scrollTo(0, 0));
    const end = await page.locator(".bx-cal .cal-grid").evaluate((el) => Number((el as HTMLElement).dataset.to));
    const p = await f.hold(card(page, who));
    const low = (await bar(page).boundingBox())!.y - 6;
    await f.to(p.x, low);
    // it runs by itself, down to the last line of the day
    await expect.poll(async () => minutes((await tag(page).innerText()).trim()), { timeout: 8000 }).toBeGreaterThan(end - 60);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
    await f.up();
    const at = (await tag(page).innerText()).trim();

    // it would end after his hours: «Отмена» there leaves it lifted, to carry it on
    await press(page, E.save);
    const ask = page.getByRole("dialog").filter({ hasText: E.outside });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: E.cancel, exact: true }).click();
    await expect(lifted(page)).toBeVisible();
    await expect(tag(page)).toHaveText(at);
    await press(page, E.save);
    await ask.getByRole("button", { name: E.anyway, exact: true }).click();
    await expect(toast(page)).toContainText(E.carried(who, at));
    await expect(bar(page)).toHaveCount(0);
    await expect(times(page, who)).toContainText(`${at}–`);
    await cancel(page, who);
  });

  /* ---- «Весь салон»: any visit, to any of the columns there (Dim, 29.12.2026: as in Altegio) ---- */
  const cols = (page: Page) => page.locator(".bx-cal.is-salon .cal-col");
  const inCol = (page: Page, n: number, who: string) => cols(page).nth(n).locator(".cal-v:not([data-lifted])", { hasText: who });
  const nameOf = (page: Page, n: number) => page.locator(".bx-cal.is-salon .cal-head").nth(n).getAttribute("title");
  const toSalon = async (page: Page) => {
    await page.getByRole("button", { name: B.salon.all, exact: true }).click();
    await expect(cols(page).first()).toBeVisible();
    await expect(toast(page)).toHaveCount(0, { timeout: 12_000 });
  };
  /** Hold it, carry it into that column at that minute, let go. */
  async function carry(page: Page, f: Finger, on: Locator, from: number, to: Locator, min: number) {
    const p = await f.hold(on);
    await expect(lifted(page)).toBeVisible();
    const t = (await to.boundingBox())!;
    await f.to(t.x + t.width / 2, p.y + (await yOf(to, min)) - (await yOf(to, from)), 10);
    await f.stays();
    await expect(to.locator("[data-lifted]")).toHaveCount(1);
  }
  /** A barber may not work that day: then it is asked first. */
  async function save(page: Page, said: string) {
    await press(page, E.save);
    const ask = page.getByRole("dialog").filter({ hasText: E.outside });
    await expect(toast(page).filter({ hasText: said }).or(ask)).toBeVisible();
    if (await ask.isVisible()) await ask.getByRole("button", { name: E.anyway, exact: true }).click();
    await expect(toast(page)).toContainText(said);
    await expect(bar(page)).toHaveCount(0);
  }

  test("«Весь салон»: his own visit to a colleague, from him to another, and back", async ({ page, barber }, info) => {
    // a day when two of his colleagues work too
    let date = "";
    for (let n = info.project.name === "iphone" ? 190 : 180; ; n = Math.round((Date.parse(date) - Date.parse(tallinnDate(0))) / 86_400_000) + 1) {
      date = workdayFrom(barber.slug, tallinnDate(n));
      await page.goto(`/b?d=${date}`);
      await hydrated(page);
      await page.getByRole("button", { name: B.salon.all, exact: true }).click();
      await expect(cols(page).first()).toBeVisible();
      const there = await cols(page).count();
      await page.getByRole("button", { name: B.salon.mine, exact: true }).click();
      if (there > 2) break;
    }
    const who = `Salon ${info.project.name}`;
    await book(page, date, who, "11:00");
    await toSalon(page);
    const f = new Finger(page, info);
    const [one, two] = [(await nameOf(page, 1))!, (await nameOf(page, 2))!];

    // in his own column, as before
    await carry(page, f, inCol(page, 0, who), 11 * 60, cols(page).nth(0), 12 * 60 + 30);
    await expect(tag(page)).toHaveText("12:30");
    await f.up();
    await save(page, E.carried(who, "12:30"));

    // to the colleague beside him; the toast names him, «Вернуть» brings it back
    await carry(page, f, inCol(page, 0, who), 12 * 60 + 30, cols(page).nth(1), 13 * 60);
    await expect(tag(page)).toHaveText("13:00");
    await shot(page, info, "salon");
    await f.up();
    await expect(bar(page).locator("p")).toHaveText(E.carried(who, `13:00, ${one}`));
    await expectNoSideScroll(page);
    await save(page, E.carried(who, `13:00, ${one}`));
    await expect(inCol(page, 1, who)).toHaveAccessibleName(/^13:00–/);
    await expect(inCol(page, 0, who)).toHaveCount(0);
    await shot(page, info, "salon-gone");
    // a visit opened meanwhile is not covered by it; closed again, it is still there
    await inCol(page, 1, who).click();
    await expect(sheet(page)).toBeVisible();
    await expect(toast(page)).toBeHidden();
    await sheet(page).getByRole("button", { name: B.close, exact: true }).last().click();
    await expect(toast(page)).toBeVisible();
    await toast(page).getByRole("button", { name: E.undo }).click();
    await expect(inCol(page, 0, who)).toHaveAccessibleName(/^12:30–/);
    await expect(inCol(page, 1, who)).toHaveCount(0);

    // a colleague's visit is carried too: on to a third barber, and then to himself
    await expect(toast(page)).toHaveCount(0, { timeout: 12_000 });
    await carry(page, f, inCol(page, 0, who), 12 * 60 + 30, cols(page).nth(1), 12 * 60);
    await f.up();
    await save(page, E.carried(who, `12:00, ${one}`));
    await carry(page, f, inCol(page, 1, who), 12 * 60, cols(page).nth(2), 13 * 60);
    await f.up();
    await save(page, E.carried(who, `13:00, ${two}`));
    await expect(inCol(page, 2, who)).toHaveAccessibleName(/^13:00–/);
    await page.reload();
    await hydrated(page);
    await expect(inCol(page, 2, who)).toHaveAccessibleName(/^13:00–/);
    // it is not in his day meanwhile
    await page.getByRole("button", { name: B.salon.mine, exact: true }).click();
    await expect(card(page, who)).toHaveCount(0);
    await toSalon(page);
    await carry(page, f, inCol(page, 2, who), 13 * 60, cols(page).nth(0), 11 * 60);
    await f.up();
    await save(page, E.carried(who, "11:00"));
    await expect(inCol(page, 0, who)).toHaveAccessibleName(/^11:00–/);
    await page.getByRole("button", { name: B.salon.mine, exact: true }).click();
    await cancel(page, who);
  });

  test("a visit marked «Пришёл» is carried as well; «Изменить» has its day and time", async ({ page, barber }, info) => {
    const date = workdayFrom(barber.slug, tallinnDate(info.project.name === "iphone" ? 214 : 206));
    const who = `Came ${info.project.name}`;
    await book(page, date, who, "11:00");
    const mark = async (chip: string) => {
      await card(page, who).click();
      await sheet(page).getByRole("group", { name: B.vs.status }).getByRole("button", { name: chip, exact: true }).click();
      await expect(sheet(page).getByRole("button", { name: chip, exact: true })).toHaveAttribute("aria-pressed", "true");
    };
    await mark(B.vs.chips.arrived);
    // «Перенести» in the head is for the visits ahead, the window has the day and time for this one too
    await expect(sheet(page).getByRole("button", { name: B.vs.move, exact: true })).toHaveCount(0);
    await sheet(page).getByRole("button", { name: E.edit, exact: true }).click();
    await expect(sheet(page).getByRole("button", { name: new RegExp(`^${E.when}`) })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const f = new Finger(page, info);
    const p = await f.hold(card(page, who));
    await expect(lifted(page)).toBeVisible();
    await f.to(p.x, p.y + (await yOf(col(page), 12 * 60)) - (await yOf(col(page), 11 * 60)));
    await f.up();
    await press(page, E.save);
    await expect(toast(page)).toContainText(E.carried(who, "12:00"));
    await expect(times(page, who)).toHaveText("12:00–13:00");
    await mark(B.vs.chips.booked);
    await page.keyboard.press("Escape");
    await cancel(page, who);
  });

  test("«День и время»: another barber is chosen there, for his own visit and for a colleague's", async ({ page, barber }, info) => {
    const date = workdayFrom(barber.slug, tallinnDate(info.project.name === "iphone" ? 230 : 222));
    const who = `Pick ${info.project.name}`;
    await book(page, date, who, "11:00");
    const w = page.locator(".ev");
    const barberOf = w.getByRole("button", { name: new RegExp(`^${E.barber}`) });
    const choose = async (name: string) => {
      await barberOf.click();
      await w.locator(".ev-who", { hasText: name }).click();
      await expect(barberOf).toContainText(name);
    };
    await card(page, who).click();
    await sheet(page).getByRole("button", { name: B.vs.move, exact: true }).click();
    // his own name is chosen; the list has everybody he sees
    await expect(barberOf).toContainText(barber.name);
    await barberOf.click();
    await expect(w.locator('.ev-who[aria-pressed="true"]')).toHaveText(barber.name);
    const names = (await w.locator(".ev-who b").allInnerTexts()).map((n) => n.trim());
    expect(names.length).toBeGreaterThan(2);
    await w.getByRole("button", { name: E.back }).click();
    const [first, second] = names.filter((n) => n !== barber.name);
    await choose(first);
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
    await shot(page, info, "when");
    // a time of his: any day he works in that month
    await expect(w.locator(".ev-days.is-asking")).toHaveCount(0);
    await w.locator(".ev-days .is-free").last().click();
    await w.locator(".ev-times button").first().click();
    await expect(barberOf).toContainText(first);
    // his list of services is not here: they stay as they are
    await w.getByRole("button", { name: new RegExp(`^${E.services}`) }).click();
    await expect(w.locator(".ev-line")).toHaveCount(1);
    await expect(w.getByRole("button", { name: E.add, exact: true })).toHaveCount(0);
    await w.getByRole("button", { name: E.done }).click();
    await expectNoSideScroll(page);
    await shot(page, info, "chosen");
    await w.getByRole("button", { name: E.save, exact: true }).click();
    await expect(toast(page)).toContainText(first);
    await expect(card(page, who)).toHaveCount(0);

    // there it is a colleague's: it opens whole and moves on from there
    await toSalon(page);
    const his = page.locator(".bx-cal.is-salon .cal-v.is-other", { hasText: who });
    await his.click();
    await sheet(page).getByRole("button", { name: B.vs.move, exact: true }).click();
    await expect(barberOf).toContainText(first);
    await choose(second);
    await expect(w.locator(".ev-days.is-asking")).toHaveCount(0);
    await w.locator(".ev-days .is-free").last().click();
    await w.locator(".ev-times button").first().click();
    await expect(barberOf).toContainText(second);
    await shot(page, info, "colleague");
    await w.getByRole("button", { name: E.save, exact: true }).click();
    await expect(toast(page)).toContainText(second);

    // and to himself again: it is his to cancel
    await his.click();
    await sheet(page).getByRole("button", { name: B.vs.move, exact: true }).click();
    await choose(barber.name);
    await expect(w.locator(".ev-days.is-asking")).toHaveCount(0);
    await w.locator(".ev-days .is-free").last().click();
    await w.locator(".ev-times button").first().click();
    await w.getByRole("button", { name: E.save, exact: true }).click();
    await expect(toast(page)).toContainText(barber.name);
    await page.getByRole("button", { name: B.salon.mine, exact: true }).click();
    await cancel(page, who);
  });

  test("on a computer a mouse drops it at a colleague at once", async ({ page, barber }, info) => {
    const date = workdayFrom(barber.slug, tallinnDate(info.project.name === "iphone" ? 246 : 238));
    const who = `Mouse ${info.project.name}`;
    await book(page, date, who, "11:00");
    await page.setViewportSize({ width: 1280, height: 900 });
    await toSalon(page);
    const one = (await nameOf(page, 1))!;
    const from = (await inCol(page, 0, who).boundingBox())!;
    const to = (await cols(page).nth(1).boundingBox())!;
    const down = (await yOf(cols(page).nth(1), 14 * 60)) - (await yOf(cols(page).nth(1), 11 * 60));
    await page.mouse.move(from.x + 30, from.y + 12);
    await page.mouse.down();
    await page.mouse.move(to.x + 30, from.y + 12 + down, { steps: 8 });
    await expect(cols(page).nth(1).locator(".cal-ghost")).toBeVisible();
    await page.mouse.up();
    const ask = page.getByRole("dialog").filter({ hasText: E.outside });
    await expect(toast(page).or(ask)).toBeVisible();
    if (await ask.isVisible()) await ask.getByRole("button", { name: E.anyway, exact: true }).click();
    await expect(toast(page)).toContainText(E.carried(who, `14:00, ${one}`));
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(inCol(page, 1, who)).toHaveAccessibleName(/^14:00–/);
    await toast(page).getByRole("button", { name: E.undo }).click();
    await expect(inCol(page, 0, who)).toHaveAccessibleName(/^11:00–/);
    await page.getByRole("button", { name: B.salon.mine, exact: true }).click();
    await cancel(page, who);
  });
});

test.describe("Renat's phone", () => {
  test.use(asOwner);
  const cal = (page: Page) => page.locator(".cal:visible");
  const said = (page: Page) => cal(page).locator(".adm-toast");

  test("in a barber's week it goes to another day", async ({ page }, info) => {
    const date = workdayFrom("slava", tallinnDate(info.project.name === "iphone" ? 238 : 224));
    const who = `Week ${info.project.name}`;
    const sid = demoId("staff", "slava");
    await page.goto(`/admin?d=${date}&v=week&s=${sid}`);
    await hydrated(page);
    const all = await cal(page)
      .locator("[data-col]")
      .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.date!));
    const other = all[all.indexOf(date) + (date === all[6] ? -1 : 1)];
    const [one, two] = [date, other].map((d) => cal(page).locator(`[data-col="${sid}:${d}"]`));
    await one.click({ position: { x: 15, y: (await yOf(one, 12 * 60)) - (await one.boundingBox())!.y + 3 } });
    const form = page.getByRole("dialog", { name: A.visit.new });
    await form.getByLabel(A.visit.name, { exact: true }).fill(who);
    await form.getByRole("group", { name: A.visit.services }).getByRole("button").first().click();
    await form.getByRole("button", { name: A.visit.book, exact: true }).click();
    await expect(form).toHaveCount(0);
    const c = one.locator(".cal-v:not([data-lifted])", { hasText: who });
    await expect(c).toHaveAccessibleName(/^12:00–/);
    const f = new Finger(page, info);
    const p = await f.hold(c);
    const t = (await two.boundingBox())!;
    await f.to(t.x + t.width / 2, p.y + (await yOf(one, 14 * 60)) - (await yOf(one, 12 * 60)), 10);
    await expect(two.locator("[data-lifted]")).toHaveCount(1);
    await expect(tag(page)).toHaveText("14:00");
    await shot(page, info, "week");
    await f.up();
    await press(page, E.save);
    // it may not work that day: then it is asked first
    const ask = page.getByRole("alertdialog");
    await expect(said(page).filter({ hasText: who }).or(ask)).toBeVisible();
    if (await ask.isVisible()) await ask.getByRole("button", { name: A.visit.anywayMove, exact: true }).click();
    await expect(said(page)).toContainText(`${Number(other.slice(8))} `);
    await expect(said(page)).toContainText("14:00");
    const moved = two.locator(".cal-v:not([data-lifted])", { hasText: who });
    await expect(moved).toHaveAccessibleName(/^14:00–/);
    await moved.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: A.visit.cancelVisit }).click();
    await dialog.getByRole("button", { name: A.visit.cancelYes }).click();
    await expect(moved).toHaveCount(0);
  });

  test("in the salon's journal it goes to another barber too", async ({ page }, info) => {
    const date = workdayFrom("slava", tallinnDate(info.project.name === "iphone" ? 210 : 200));
    const who = `Owner ${info.project.name}`;
    await page.goto(`/admin?d=${date}`);
    await hydrated(page);
    const cols = cal(page).locator("[data-col]");
    expect(await cols.count()).toBeGreaterThan(1);
    const keyOf = (n: number) => cols.nth(n).getAttribute("data-col");
    const [one, two] = [cal(page).locator(`[data-col="${await keyOf(0)}"]`), cal(page).locator(`[data-col="${await keyOf(1)}"]`)];
    const name = await cal(page).locator(".cal-head").nth(1).locator("b").innerText();
    // booked by a tap on the first barber's free time
    await one.click({ position: { x: 40, y: (await yOf(one, 12 * 60)) - (await one.boundingBox())!.y + 3 } });
    const form = page.getByRole("dialog", { name: A.visit.new });
    await form.getByLabel(A.visit.name, { exact: true }).fill(who);
    await form.getByRole("group", { name: A.visit.services }).getByRole("button").first().click();
    await form.getByRole("button", { name: A.visit.book, exact: true }).click();
    await expect(form).toHaveCount(0);
    const c = one.locator(".cal-v:not([data-lifted])", { hasText: who });
    await expect(c).toHaveAccessibleName(new RegExp(`^12:00–`));
    await expect(said(page)).toHaveCount(0, { timeout: 12_000 });

    const f = new Finger(page, info);
    const p = await f.hold(c);
    await expect(lifted(page)).toBeVisible();
    const t = (await two.boundingBox())!;
    await f.to(t.x + t.width / 2, p.y + (await yOf(one, 13 * 60)) - (await yOf(one, 12 * 60)), 10);
    await f.stays();
    await expect(two.locator("[data-lifted]")).toHaveCount(1);
    await expect(tag(page)).toHaveText("13:00");
    await shot(page, info, "journal");
    await f.up();
    await expectNoSideScroll(page);
    await press(page, E.save);
    await expect(said(page)).toContainText(E.carried(who, `13:00, ${name}`));
    const moved = two.locator(".cal-v:not([data-lifted])", { hasText: who });
    await expect(moved).toHaveAccessibleName(new RegExp(`^13:00–`));
    await expect(one.locator(".cal-v", { hasText: who })).toHaveCount(0);
    await said(page).getByRole("button", { name: E.undo }).click();
    await expect(c).toHaveAccessibleName(new RegExp(`^12:00–`));

    await c.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: A.visit.cancelVisit }).click();
    await dialog.getByRole("button", { name: A.visit.cancelYes }).click();
    await expect(c).toHaveCount(0);
  });
});
