import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { OUT } from "./env";
import { A, asOwner, demoId, expect, hydrated, postBooking, tallinnDate, test } from "./helpers";

/**
 * «new» on a visit (Dim, round 23, 18.12.2026): the client's first visit in
 * the salon has a small dark «new» after his name, on its tile in the
 * journal and in its window (from 900px and on a phone); his next visit has
 * none. A screen reader hears «Первый визит»: the tag's own label, and the
 * tile's description (its name stays as it was).
 *
 * The visits are this file's own: two online bookings of one fake client
 * («E2E New Tag», +372 5555 0971) with Jevgeni, on the first two days from
 * 25 days ahead that have a free time (before the days other specs book
 * him on), through the booking's own API as the client pages do. They stay
 * booked, as «Записи» leaves its own.
 *
 * Not a demo client for «no tag»: in the e2e data each «Demo client N» has
 * exactly one visit (tools/seed-demo.mjs, seedDemoVisits), so every demo
 * tile is a first visit and carries «new» too. The client with a visit
 * before is this file's own, on his second day.
 * Screenshots: e2e/.out/screens/pc-new-tag.png, phone-new-tag.png.
 */
const C = A.cal;
const CLIENT = "E2E New Tag";
const PHONE = "+372 5555 0971";
const BARBER = "jevgeni";

const cal = (page: Page) => page.locator(".cal:visible");
const column = (page: Page, date: string) => cal(page).locator(`[data-col="${demoId("staff", BARBER)}:${date}"]`);
const tileOf = (page: Page, date: string) => column(page, date).locator(".cal-v", { hasText: CLIENT });
const shot = async (page: Page, name: string) => {
  const body = await page.screenshot({ path: path.join(OUT, "screens", `${name}.png`) });
  await test.info().attach(name, { body, contentType: "image/png" });
};

async function open(page: Page, date: string) {
  await page.goto(`/admin?d=${date}`);
  await hydrated(page);
  await expect(cal(page)).toBeVisible();
}

/** The client's two online visits, one on each of the first two days from 25 days ahead with a free time: those days. */
async function bookTwice(page: Page): Promise<[string, string]> {
  const staff = demoId("staff", BARBER);
  const service = demoId("service", "clip");
  const res = await page.request.get(`/api/slots?services=${service}&staff=${staff}&from=${tallinnDate(25)}&days=14`);
  expect(res.ok()).toBe(true);
  const days = ((await res.json()) as { days: { d: string; s: [number, string, number][] }[] }).days.filter((d) => d.s.length > 0);
  expect(days.length).toBeGreaterThanOrEqual(2);
  for (const d of days.slice(0, 2)) {
    const slot = d.s[Math.floor(d.s.length / 2)];
    // (through the SMS code while the number is new: postBooking; the second time it is known)
    const r = await postBooking(page.request, `e2e-new-tag-${d.d}-0000`, {
      serviceIds: [service],
      staffId: staff,
      startsAt: new Date(slot[0]).toISOString(),
      extraCents: slot[2],
      name: CLIENT,
      phone: PHONE,
      locale: "ru",
      smsReminder: false,
    });
    expect([200, 201]).toContain(r.status());
  }
  return [days[0].d, days[1].d];
}

/** The tag as the board draws it: dark, lime letters, 16px high, 10px / 700. */
const look = (tag: Locator) =>
  tag.evaluate((el) => {
    const cs = getComputedStyle(el);
    return `${el.getBoundingClientRect().height} ${cs.backgroundColor} ${cs.color} ${cs.fontSize} ${cs.fontWeight} ${cs.borderRadius}`;
  });
const LOOK = "16 rgb(34, 34, 46) rgb(233, 252, 83) 10px 700 4px";
/** On a tile from 900px: drawn to the name's 11px line, so the tile keeps its height (new-tag.css). */
const TILE_LOOK = "12 rgb(34, 34, 46) rgb(233, 252, 83) 9px 700 3px";

test.describe("«new» on a client's first visit", () => {
  test.use(asOwner);
  test.use({ viewport: { width: 1440, height: 900 } });
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== "android", "one run is enough");
  });

  test("the tile and the window of his first visit say «new», his next visit's do not; on a phone the sheet says it too", async ({ page }) => {
    const [first, next] = await bookTwice(page);

    /* ---- his first visit: «new» after the name, on the tile ---- */
    await open(page, first);
    const tile = tileOf(page, first);
    await expect(tile).toHaveCount(1);
    const tag = tile.locator(".jr-new");
    await expect(tag).toHaveText(C.newTag);
    await expect(tag).toHaveAttribute("aria-label", C.newTagLabel);
    await expect(tag).toHaveAttribute("title", C.newTagLabel);
    expect(await look(tag)).toBe(TILE_LOOK);
    // the name's line is as tall as an untagged tile's: the chip takes no more room than the name
    expect(await tile.locator(".jr-nm").evaluate((e) => e.getBoundingClientRect().height)).toBe(await tile.locator(".jr-nm b").evaluate((e) => e.getBoundingClientRect().height));
    // right after the name, on its line, inside the tile; the name is whole and first
    await expect(tile.locator(".jr-nm b")).toHaveText(CLIENT);
    const [name, t, card] = [(await tile.locator(".jr-nm b").boundingBox())!, (await tag.boundingBox())!, (await tile.boundingBox())!];
    expect(t.x).toBeGreaterThanOrEqual(name.x + name.width);
    expect(t.x + t.width).toBeLessThanOrEqual(card.x + card.width);
    expect(Math.abs(t.y + t.height / 2 - (name.y + name.height / 2))).toBeLessThanOrEqual(2);
    // the tile's name stays as it was; «Первый визит» is its description
    await expect(tile).toHaveAccessibleName(new RegExp(`^\\d\\d:\\d\\d–\\d\\d:\\d\\d, ${CLIENT}, `));
    await expect(tile).toHaveAccessibleDescription(C.newTagLabel);
    await shot(page, "pc-new-tag");

    // …and in its window, beside his name
    await tile.click();
    const win = page.getByRole("dialog", { name: CLIENT });
    const right = win.getByRole("region", { name: A.win.cols.client });
    await expect(right.locator(".vw-who b")).toHaveText(CLIENT);
    const winTag = right.getByRole("img", { name: C.newTagLabel });
    await expect(winTag).toHaveText(C.newTag);
    expect(await look(winTag)).toBe(LOOK);
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);

    /* ---- his next visit: he has been booked before, no tag ---- */
    await open(page, next);
    const again = tileOf(page, next);
    await expect(again).toHaveCount(1);
    await expect(again.locator(".jr-new")).toHaveCount(0);
    await expect(again).toHaveAccessibleDescription("");
    await again.click();
    const win2 = page.getByRole("dialog", { name: CLIENT });
    await expect(win2.getByRole("region", { name: A.win.cols.client }).locator(".vw-who b")).toHaveText(CLIENT);
    await expect(win2.locator(".jr-new")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(win2).toHaveCount(0);

    /* ---- on a phone: the visit page has it after the name, before what is done with the client ---- */
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, first);
    await expect(tileOf(page, first).locator(".jr-new")).toHaveText(C.newTag);
    await tileOf(page, first).click();
    const sheet = page.getByRole("dialog", { name: CLIENT });
    await expect(sheet.getByRole("heading", { level: 2 })).toHaveText(CLIENT);
    const sheetTag = sheet.locator(".vs-name").getByRole("img", { name: C.newTagLabel });
    await expect(sheetTag).toHaveText(C.newTag);
    const [h, s, x] = [(await sheet.getByRole("heading", { level: 2 }).boundingBox())!, (await sheetTag.boundingBox())!, (await sheet.getByRole("button", { name: A.vs.more }).boundingBox())!];
    expect(s.x).toBeGreaterThanOrEqual(h.x + h.width);
    expect(s.x - (h.x + h.width)).toBeLessThanOrEqual(8);
    expect(s.x + s.width).toBeLessThanOrEqual(x.x);
    await shot(page, "phone-new-tag");
    await sheet.getByRole("button", { name: A.close }).click();
    await expect(sheet).toHaveCount(0);

    // his next visit's sheet has none
    await open(page, next);
    await tileOf(page, next).click();
    await expect(page.getByRole("dialog", { name: CLIENT }).locator(".jr-new")).toHaveCount(0);
  });
});
