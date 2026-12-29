import path from "node:path";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { OUT } from "./env";
import { A, asBarber, asOwner, B, demoId, expect, expectNoSideScroll, hydrated, nextWorkday, phoneOf, sheet, smallTargets, still, test } from "./helpers";

/**
 * A sheet from the bottom is pulled down by its strip or its head to close it (use-pull.ts; Dim, 27.12.2026),
 * and the client's card in the barber app calls with a button. On Android the finger is a real touch, sent
 * through the DevTools protocol, so the page's own scrolling and pull-to-refresh are in play; WebKit has no
 * such door, so there the pointer events are sent to the head.
 */
async function finger(page: Page, info: TestInfo, on: Locator, dy: number, ms = 400) {
  await still(page);
  const b = (await on.boundingBox())!;
  const x = Math.round(b.x + b.width / 3);
  const y = Math.round(b.y + Math.min(12, b.height / 2));
  // a flick is a few moves close together
  const steps = ms < 100 ? 2 : 8;
  if (info.project.name === "android") {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", to: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: to }] });
    await touch("touchStart", y);
    for (let i = 1; i <= steps; i++) {
      await page.waitForTimeout(ms / steps);
      await touch("touchMove", y + (dy * i) / steps);
    }
    await touch("touchEnd", y + dy);
    await cdp.detach();
    return;
  }
  // all of it inside the page: a step per round trip would make a quick flick slow on a busy machine
  await on.evaluate(
    async (el, f) => {
      const send = (type: string, to: number) => el.dispatchEvent(new PointerEvent(type, { pointerType: "touch", pointerId: 5, isPrimary: true, clientX: f.x, clientY: to, bubbles: true }));
      send("pointerdown", f.y);
      for (let i = 1; i <= f.steps; i++) {
        await new Promise((r) => setTimeout(r, f.ms / f.steps));
        send("pointermove", f.y + (f.dy * i) / f.steps);
      }
      send("pointerup", f.y + f.dy);
    },
    { x, y, dy, ms, steps },
  );
}

/** A picture for Dim, in e2e/.out/screens. */
const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: path.join(OUT, "screens", `sheet-pull-${name}-${info.project.name}.png`) });

const top = async (s: Locator) => {
  await still(s.page());
  return Math.round((await s.boundingBox())!.y);
};

test.describe("a sheet is pulled down to close: the barber", () => {
  test.use(asBarber);

  test("his visit and the client's card, by the strip and by the head; too short and it stays", async ({ page, barber }, info) => {
    await page.goto(`/b?d=${nextWorkday(barber.slug)}`);
    await hydrated(page);
    const visit = page.locator(".bx-cal .cal-v", { hasText: "Demo client" }).first();
    await visit.click();
    const s = sheet(page);
    await expect(s.locator(".vs-top")).toBeVisible();
    // no payment in a visit (Renat, 16.12.2026: only for the barbers who ask for it)
    await expect(s.getByRole("button", { name: /Наличные|Карта$/ })).toHaveCount(0);
    await expect(s.getByText(/согласован/)).toHaveCount(0);
    await shot(page, info, "visit");

    // slow and short: back in its place
    const y = await top(s);
    await finger(page, info, s.locator(".vs-top"), 40, 600);
    await expect.poll(() => top(s)).toBe(y);
    await expect(s).toBeVisible();
    // far enough: closed, and the day is as it was
    await finger(page, info, s.locator(".vs-grab"), 140);
    await expect(s).toHaveCount(0);
    await expect(visit).toBeVisible();
    // a short quick flick closes too
    await visit.click();
    await expect(s.locator(".vs-top")).toBeVisible();
    await finger(page, info, s.locator(".vs-top"), 60, 40);
    await expect(s).toHaveCount(0);

    // the client's card: a button to call, and the same pull
    await visit.click();
    await s.getByRole("button", { name: B.vs.card }).click();
    const call = s.getByRole("link", { name: B.vs.call, exact: true });
    await expect(call).toHaveAttribute("href", /^tel:\+/);
    await still(page);
    const cb = (await call.boundingBox())!;
    expect(cb.height).toBeGreaterThanOrEqual(44);
    expect(await call.evaluate((a) => getComputedStyle(a).borderTopWidth)).not.toBe("0px");
    await expect(s.getByText(B.vs.phone, { exact: true })).toBeVisible();
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
    await shot(page, info, "card");
    // it goes, and the visit it was opened from is still there
    await finger(page, info, s.locator(".adm-grab"), 140);
    await expect(call).toHaveCount(1);
    await expect(s.locator(".vs-time")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(s).toHaveCount(0);
  });

  test("a finger in the sheet's body only scrolls it", async ({ page, barber }, info) => {
    test.skip(info.project.name !== "android", "a real touch is only to be had in Chromium");
    await page.setViewportSize({ width: 390, height: 520 });
    await page.goto(`/b?d=${nextWorkday(barber.slug)}`);
    await hydrated(page);
    await page.locator(".bx-cal .cal-v", { hasText: "Demo client" }).first().click();
    const s = sheet(page);
    const body = s.locator(".vs-body");
    await expect(body).toBeVisible();
    const y = await top(s);
    const from = await body.evaluate((el) => (el.scrollTo(0, 200), el.scrollTop));
    expect(from).toBeGreaterThan(60);
    await finger(page, info, body, 120);
    await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeLessThan(from);
    await expect(s).toBeVisible();
    expect(await top(s)).toBe(y);
  });

  test("a form's sheet too: a break in «Моё время»", async ({ page }, info) => {
    await page.goto("/b/time");
    await hydrated(page);
    await page.getByRole("button", { name: B.time.add.block }).first().click();
    const s = sheet(page);
    await expect(s.locator(".adm-sheet-head")).toBeVisible();
    await finger(page, info, s.locator(".adm-sheet-head"), 140);
    await expect(s).toHaveCount(0);
  });

  test("on a tablet the sheet stands in the middle and stays put", async ({ page, barber }, info) => {
    await page.setViewportSize({ width: 1000, height: 760 });
    await page.goto(`/b?d=${nextWorkday(barber.slug)}`);
    await hydrated(page);
    await page.locator(".bx-cal .cal-v:visible", { hasText: "Demo client" }).first().click();
    const s = sheet(page);
    await expect(s.locator(".vs-top")).toBeVisible();
    const y = await top(s);
    await finger(page, info, s.locator(".vs-top"), 140);
    await expect(s).toBeVisible();
    expect(await top(s)).toBe(y);
  });
});

test.describe("a sheet is pulled down to close: the admin on a phone", () => {
  test.use(asOwner);

  test("a visit, «Добавить услугу» over it, and a new booking", async ({ page, barber }, info) => {
    const d = nextWorkday(barber.slug);
    await page.goto(`/admin?d=${d}&s=${demoId("staff", barber.slug)}`);
    await hydrated(page);
    await page.locator(".cal:visible").getByRole("button", { name: /Demo client/ }).first().click();
    const visit = page.locator(".vs-sheet").first();
    await expect(visit).toBeVisible();
    await expect(visit.getByText(/после ответа/)).toHaveCount(0);
    // the sheet on top goes, the visit under it stays
    await visit.getByRole("button", { name: A.vs.add }).click();
    const add = page.getByRole("dialog", { name: A.vs.addTitle });
    await expect(add).toBeVisible();
    await finger(page, info, add.locator(".vs-title"), 140);
    await expect(add).toHaveCount(0);
    await expect(visit).toBeVisible();
    await finger(page, info, visit.locator(".vs-top"), 140);
    await expect(visit).toHaveCount(0);
  });

  test("a part of a barber's page: closed by a pull, whole when it opens again", async ({ page, barber }, info) => {
    await page.goto(`/admin/staff/${demoId("staff", barber.slug)}`);
    await hydrated(page);
    const pane = page.locator(".adm-pane-wrap.is-open .adm-pane");
    const row = page.locator(".adm-sumrow:visible, button.adm-item:visible").first();
    await row.click();
    await expect(pane).toBeVisible();
    const y = await top(pane);
    await finger(page, info, pane.locator(".adm-sheet-head"), 140);
    await expect(pane).toHaveCount(0);
    await row.click();
    await expect(pane).toBeVisible();
    await expect.poll(() => top(pane)).toBe(y);
  });
});
