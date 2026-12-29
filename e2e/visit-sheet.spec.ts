import path from "node:path";
import type { Page } from "@playwright/test";
import { EDIT_WORDS } from "../src/app/admin/(app)/edit-words";
import { OUT } from "./env";
import { A, asBarber, B, demoId, expect, expectNoSideScroll, hydrated, phoneOf, setRight, sheet, smallTargets, tallinnDate, test, toast, workdayFrom } from "./helpers";

/**
 * One visit page for Renat's phone and the barber app (decision round 11;
 * drawn calmer on 29.12.2026, as in Altegio): four statuses that write at a
 * tap, no «Готово», «+ Добавить услугу» for whoever may change the
 * services, a tap on a service to take it out, and no payment.
 *
 * Each phone books its own walk-in far ahead, on a day no other test goes
 * to, and cancels it again; the barber's right to change services (his
 * since 28.12.2026) is switched off for a moment and on again.
 */
const E = EDIT_WORDS.ru;
const shot = async (page: Page, name: string) => {
  const file = `${test.info().project.name}-vs-${name}.png`;
  const body = await page.screenshot({ path: path.join(OUT, "screens", file) });
  await test.info().attach(file, { body, contentType: "image/png" });
};

const day = (slug: string, project: string) => workdayFrom(slug, tallinnDate(project === "iphone" ? 36 : 32));

/** A walk-in from his «Новая запись»: the first service, the first free time. */
async function book(page: Page, date: string, who: string) {
  await page.goto(`/b?d=${date}`);
  await hydrated(page);
  await page.getByRole("button", { name: B.book.new }).click();
  const s = page.getByRole("dialog", { name: B.book.new });
  await s.getByRole("group", { name: B.book.services }).getByRole("button").first().click();
  await s.getByRole("group", { name: B.book.time }).getByRole("button").first().click();
  await s.getByLabel(B.book.name, { exact: true }).fill(who);
  await s.getByRole("button", { name: B.book.book, exact: true }).click();
  await expect(toast(page)).toContainText(B.book.booked("").trim());
  await expect(page.locator(".bx-cal .cal-v", { hasText: who })).toBeVisible();
}

async function openIn(page: Page, who: string) {
  await page.locator(".bx-cal .cal-v", { hasText: who }).click();
  const s = page.getByRole("dialog", { name: who, exact: true });
  await expect(s).toBeVisible();
  return s;
}

test.describe("the visit sheet", () => {
  test.use(asBarber);

  test("the barber's: chips write at a tap, no «Готово», no payment, «+» only with the right", async ({ page, browser, barber }, info) => {
    const date = day(barber.slug, info.project.name);
    const who = `Sheet ${info.project.name} ${barber.name}`;
    await book(page, date, who);

    let s = await openIn(page, who);
    const chips = s.getByRole("group", { name: B.vs.status });
    await expect(chips.getByRole("button")).toHaveText([B.vs.chips.booked, B.vs.chips.arrived, B.vs.chips.no_show, B.vs.chips.confirmed]);
    await expect(chips.getByRole("button", { name: B.vs.chips.booked })).toHaveAttribute("aria-pressed", "true");
    await expect(s.getByRole("button", { name: "Готово" })).toHaveCount(0);
    // no payment: Renat wants it only for the barbers who ask for it (16.12.2026)
    await expect(s.getByRole("button", { name: "Наличные" })).toHaveCount(0);
    // a barber changes the services of his own visits (Renat, 28.12.2026)
    await expect(s.getByRole("button", { name: B.vs.add })).toBeVisible();
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);

    // «Подтвердил»: written at once, still there after a reload
    await chips.getByRole("button", { name: B.vs.chips.confirmed }).click();
    await expect(toast(page)).toHaveText(B.vs.chips.confirmed);
    await expect(chips.getByRole("button", { name: B.vs.chips.confirmed })).toHaveAttribute("aria-pressed", "true");
    await shot(page, "barber");

    const owner = await phoneOf(browser, info, "owner");
    try {
      // without the right there is no «+»
      await setRight(owner, barber.email, "visit.edit.services", false);
      await page.reload();
      await hydrated(page);
      s = await openIn(page, who);
      await expect(s.getByRole("group", { name: B.vs.status })).toBeVisible();
      await expect(s.getByRole("button", { name: B.vs.add })).toHaveCount(0);
      await setRight(owner, barber.email, "visit.edit.services", true);
      await page.reload();
      await hydrated(page);
      s = await openIn(page, who);
      await expect(s.getByRole("group", { name: B.vs.status }).getByRole("button", { name: B.vs.chips.confirmed })).toHaveAttribute("aria-pressed", "true");

      // «+ Добавить услугу»: his own services, the one in the visit marked
      const total = (await s.locator(".vs-total b").innerText()).trim();
      await s.getByRole("button", { name: B.vs.add }).click();
      const add = page.getByRole("dialog", { name: B.vs.addTitle });
      await expect(add.locator(".vs-offer.is-there")).toHaveCount(1);
      await expect(add.locator(".vs-offer.is-there")).toBeDisabled();
      await expect(add.locator(".vs-add-go")).toBeDisabled();
      await add.locator(".vs-offer:not([disabled])").first().click();
      await expect(add.locator(".vs-total b")).not.toHaveText(total);
      await shot(page, "add");
      await add.locator(".vs-add-go").click();
      await expect(toast(page)).toHaveText(B.vs.added);
      await expect(add).toHaveCount(0);
      await expect(s.locator(".vs-line")).toHaveCount(2);
      await expect(s.locator(".vs-total b")).not.toHaveText(total);

      // and taken out again: a tap on it opens the services of the visit
      await s.locator("button.vs-line").last().click();
      const lines = page.getByRole("dialog", { name: E.services });
      await expect(lines.locator(".ev-line")).toHaveCount(2);
      await expect(lines.getByRole("button", { name: E.save, exact: true })).toBeDisabled();
      await lines.getByRole("button", { name: new RegExp(`^${E.drop("")}`) }).last().click();
      await expect(lines.locator(".ev-line")).toHaveCount(1);
      await lines.getByRole("button", { name: E.save, exact: true }).click();
      await expect(toast(page)).toContainText(E.undo);
      s = await openIn(page, who);
      await expect(s.locator(".vs-line")).toHaveCount(1);
      await expect(s.locator(".vs-total b")).toHaveText(total);
    } finally {
      await setRight(owner, barber.email, "visit.edit.services", true);
      await owner.context().close();
    }

    // «Пришёл»: nothing left to move or cancel; then back to «Ожидание», and cancelled
    s = page.getByRole("dialog", { name: who, exact: true });
    const pressed = (name: string) => s.getByRole("group", { name: B.vs.status }).getByRole("button", { name, exact: true });
    await pressed(B.vs.chips.arrived).click();
    await expect(pressed(B.vs.chips.arrived)).toHaveAttribute("aria-pressed", "true");
    await expect(pressed(B.vs.chips.confirmed)).toHaveAttribute("aria-pressed", "false");
    for (const b of [B.vs.move, B.vs.cancelVisit]) await expect(s.getByRole("button", { name: b, exact: true })).toHaveCount(0);
    await pressed(B.vs.chips.booked).click();
    await expect(pressed(B.vs.chips.booked)).toHaveAttribute("aria-pressed", "true");
    await s.getByRole("button", { name: B.book.cancel }).click();
    const c = page.getByRole("dialog", { name: B.book.cancelTitle });
    await c.getByRole("group", { name: B.book.reason }).getByRole("button", { name: B.book.reasons[0] }).click();
    await c.getByRole("button", { name: B.book.cancelGo }).click();
    await expect(toast(page)).toContainText(B.book.cancelled);
    await expect(page.locator(".bx-cal .cal-v", { hasText: who })).toHaveCount(0);
  });

  test("Android's Back: from a screen to the one before, from the window to the visit, from the visit to the day", async ({ page, barber }, info) => {
    test.skip(info.project.name !== "android", "only Android has the button");
    // the button itself is not to be had here: Chrome asks the newest watcher to close, and so does this
    await page.addInitScript(() => {
      type W = { requestClose(): void; destroy(): void; addEventListener(type: string, f: () => void): void };
      const w = window as unknown as { CloseWatcher: new () => W; back: () => number };
      const Real = w.CloseWatcher;
      const live: W[] = [];
      const drop = (x: W) => live.includes(x) && live.splice(live.indexOf(x), 1);
      w.CloseWatcher = class extends Real {
        constructor() {
          super();
          live.push(this);
          this.addEventListener("close", () => drop(this));
        }
        destroy() {
          drop(this);
          super.destroy();
        }
      };
      w.back = () => (live.at(-1)?.requestClose(), live.length);
    });
    const back = () => page.evaluate(() => (window as unknown as { back: () => number }).back());
    await page.goto(`/b?d=${day(barber.slug, "android")}`);
    await hydrated(page);
    const who = `Back ${barber.name}`;
    await book(page, day(barber.slug, "android"), who);
    const url = page.url();
    const s = await openIn(page, who);
    await s.getByRole("button", { name: B.vs.edit, exact: true }).click();
    await sheet(page).getByRole("button", { name: new RegExp(`^${E.services}`) }).click();
    await sheet(page).getByRole("button", { name: E.add }).click();
    for (const title of [E.services, E.title]) {
      await back();
      await expect(sheet(page).getByRole("heading", { name: title })).toBeVisible();
    }
    await back();
    await expect(s).toBeVisible();
    await s.getByRole("button", { name: B.vs.more }).click();
    await expect(page.getByRole("dialog", { name: B.vs.more })).toBeVisible();
    await back();
    await expect(s).toBeVisible();
    // Escape closes one window too, not two
    await s.getByRole("button", { name: B.vs.edit, exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(s).toBeVisible();
    await back();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(page.url()).toBe(url);
    await page.locator(".bx-cal .cal-v", { hasText: who }).click();
    await s.getByRole("button", { name: B.book.cancel }).click();
    const c = page.getByRole("dialog", { name: B.book.cancelTitle });
    await c.getByRole("group", { name: B.book.reason }).getByRole("button", { name: B.book.reasons[0] }).click();
    await c.getByRole("button", { name: B.book.cancelGo }).click();
    await expect(page.locator(".bx-cal .cal-v", { hasText: who })).toHaveCount(0);
  });

  test("Renat's phone: the same sheet, a chip and «+» write at once, the barber sees them", async ({ page, browser, barber }, info) => {
    const date = day(barber.slug, info.project.name);
    const who = `Sheet admin ${info.project.name} ${barber.name}`;
    await book(page, date, who);

    const owner = await phoneOf(browser, info, "owner");
    try {
      await owner.goto(`/admin?d=${date}&s=${demoId("staff", barber.slug)}`);
      await hydrated(owner);
      await owner.locator(".cal:visible").getByRole("button", { name: new RegExp(who) }).first().click();
      const s = owner.getByRole("dialog", { name: who, exact: true });
      await expect(s.locator(".vs-staff")).toContainText(barber.name);
      const chip = (name: string) => s.getByRole("group", { name: A.vs.status }).getByRole("button", { name, exact: true });
      await expect(s.getByRole("group", { name: A.vs.status }).getByRole("button")).toHaveText([A.vs.chips.booked, A.vs.chips.arrived, A.vs.chips.no_show, A.vs.chips.confirmed]);
      await expect(s.getByRole("button", { name: "Готово" })).toHaveCount(0);
      await expect(s.getByRole("button", { name: "Наличные" })).toHaveCount(0);
      await expectNoSideScroll(owner);
      expect(await smallTargets(owner)).toEqual([]);
      await shot(owner, "admin");

      // «Пришёл» at a tap
      await chip(A.vs.chips.arrived).click();
      await expect(owner.locator(".adm-frame-toast")).toHaveText(A.vs.chips.arrived);
      await expect(chip(A.vs.chips.arrived)).toHaveAttribute("aria-pressed", "true");

      // «+ Добавить услугу» from the barber's services
      await s.getByRole("button", { name: A.vs.add }).click();
      const add = owner.getByRole("dialog", { name: A.vs.addTitle });
      await expect(add.locator(".vs-offer.is-there")).toHaveCount(1);
      await add.locator(".vs-offer:not([disabled])").first().click();
      await add.locator(".vs-add-go").click();
      await expect(owner.locator(".adm-frame-toast")).toHaveText(A.vs.added);
      await expect(s.locator(".vs-line")).toHaveCount(2);

      // the barber's phone shows both
      await page.reload();
      await hydrated(page);
      const mine = await openIn(page, who);
      await expect(mine.getByRole("group", { name: B.vs.status }).getByRole("button", { name: B.vs.chips.arrived, exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(mine.locator(".vs-line")).toHaveCount(2);
      await mine.getByRole("button", { name: B.vs.close }).click();

      // back to «Ожидание», and cancelled from Renat's sheet
      await chip(A.vs.chips.booked).click();
      await expect(chip(A.vs.chips.booked)).toHaveAttribute("aria-pressed", "true");
      await s.getByRole("button", { name: A.vs.cancelVisit }).click();
      await owner.getByRole("dialog", { name: A.vs.cancelSure }).getByRole("button", { name: A.vs.cancelYes }).click();
      await expect(s).toHaveCount(0);
      await expect(owner.locator(".cal:visible").getByRole("button", { name: new RegExp(who) })).toHaveCount(0);
    } finally {
      await owner.context().close();
    }
  });
});
