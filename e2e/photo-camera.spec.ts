import path from "node:path";
import type { Page } from "@playwright/test";
import { OUT } from "./env";
import { asBarber, B, expect, expectNoSideScroll, hydrated, smallTargets, test } from "./helpers";

/**
 * «Фото» with the app's own camera (src/app/b/(app)/sell/photo-camera.tsx) and what the barber sees while
 * the shop looks. On 27.12.2026 a photo from the phone's camera app came back to a page Android had dropped:
 * nothing was sent and nothing was said. Chromium's fake camera; its own file for the launch options.
 */
test.skip(({ browserName }) => browserName !== "chromium", "the fake camera is Chromium's");
test.use({ ...asBarber, permissions: ["camera"], launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } });

const status = (page: Page) => page.locator(".bx-sell-find [role=status]");
const rows = (page: Page) => page.locator(".bx-sell-find .bx-rows .bx-row");
const isPhoto = (body: string | null) => (body ?? "").includes("data:image/");
const screen = (page: Page, name: string) => (process.env.PHOTO_SCREENS ? page.screenshot({ path: path.join(OUT, "screens", `${name}.png`) }) : null);

async function open(page: Page) {
  await page.goto("/b/sell");
  await hydrated(page);
}
async function shoot(page: Page) {
  await page.getByRole("button", { name: B.sell.photo, exact: true }).click();
  const sheet = page.getByRole("dialog", { name: B.sell.photoAim });
  await expect(sheet.getByRole("button", { name: B.sell.photoShoot })).toBeEnabled();
  await expectNoSideScroll(page);
  expect(await smallTargets(page)).toEqual([]);
  await screen(page, "1-camera");
  await sheet.getByRole("button", { name: B.sell.photoShoot }).click();
  await expect(sheet).toBeHidden();
}
/** The answers to photos wait until let go (or fail). */
async function hold(page: Page) {
  const held: { go: () => Promise<void>; fail: () => Promise<void> }[] = [];
  await page.route("**/b/sell", async (route) => {
    if (route.request().method() !== "POST" || !isPhoto(route.request().postData())) return route.fallback();
    await new Promise<void>((done) => held.push({ go: async () => (await route.continue(), done()), fail: async () => (await route.abort(), done()) }));
  });
  return { next: async () => { await expect.poll(() => held.length).toBeGreaterThan(0); return held.shift()!; } };
}

test("the app's camera: the picture and the wait are on screen at once, then the products", async ({ page }) => {
  const held = await hold(page);
  await open(page);
  let body: string | null = null;
  page.on("request", (r) => { if (isPhoto(r.postData())) body = r.postData(); });
  await shoot(page);
  const box = page.locator(".bx-shot");
  await expect(status(page)).toHaveText(B.sell.photoLooking);
  await expect(box.locator("img")).toBeVisible();
  await expect(box.locator(".bx-shot-spin")).toBeVisible();
  await expect(box.getByRole("button", { name: B.cancel, exact: true })).toBeVisible();
  await expectNoSideScroll(page);
  expect(await smallTargets(page)).toEqual([]);
  await screen(page, "2-waiting");
  await (await held.next()).go();
  await expect(status(page)).toHaveText(B.sell.photoPick);
  expect(body).toContain("data:image/jpeg;base64,");
  await expect(rows(page)).toHaveCount(3);
  await expect(box.locator(".bx-shot-spin")).toHaveCount(0);
  await screen(page, "3-found");
  // one tapped: it is in the sale, and the photo goes
  await rows(page).first().click();
  await expect(box).toHaveCount(0);
});

test("«Отмена» while it looks: the late answer changes nothing", async ({ page }) => {
  const held = await hold(page);
  await open(page);
  await shoot(page);
  const it = await held.next();
  await page.locator(".bx-shot").getByRole("button", { name: B.cancel, exact: true }).click();
  await expect(status(page)).toHaveCount(0);
  const answered = page.waitForResponse((r) => isPhoto(r.request().postData()));
  await it.go();
  await answered;
  await page.waitForTimeout(500);
  await expect(status(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(0);
});

test("no answer: it is said, and «Повторить» sends the same photo again", async ({ page }) => {
  const held = await hold(page);
  await open(page);
  await shoot(page);
  await (await held.next()).fail();
  await expect(status(page)).toHaveText(B.sell.shopDown);
  await expect(page.locator(".bx-shot img")).toBeVisible();
  await screen(page, "4-no-answer");
  await page.getByRole("button", { name: B.sell.photoRetry }).click();
  await expect(status(page)).toHaveText(B.sell.photoLooking);
  await (await held.next()).go();
  await expect(rows(page)).toHaveCount(3);
});

test("the phone dropped the page under its own camera: the new page says so", async ({ page }) => {
  await open(page);
  await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: B.sell.gallery }).click()]);
  await page.reload();
  await hydrated(page);
  await expect(status(page)).toHaveText(B.sell.photoLost);
  await expect(page.getByRole("button", { name: B.sell.photoAgain })).toBeVisible();
  await expectNoSideScroll(page);
  await screen(page, "5-lost");
  // said once
  await page.reload();
  await hydrated(page);
  await expect(status(page)).toHaveCount(0);
});
