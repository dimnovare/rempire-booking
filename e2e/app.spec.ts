import path from "node:path";
import type { Page } from "@playwright/test";
import { COPY } from "../src/lib/i18n";
import { DEMO_REVIEWS } from "../tools/demo-structure.mjs";
import { OUT } from "./env";
import { A, asBarber, B, demoId, expect, expectNoSideScroll, hydrated, logMark, passBookingCode, postBooking, smallTargets, tallinnDate, test, workdayFrom } from "./helpers";
import { png } from "./png";

/**
 * The client app (docs/apps.md): the booking site with its own manifest and
 * icon, the install offer after a booking (never before), and the visit
 * this device booked on top of the booking page until it is over or
 * cancelled. A fake client books Milena, whom no other test uses, and
 * cancels at the end.
 *
 * The path is the Altegio widget's (docs/client-flow.md): barber, services,
 * day and time, details, each ending on «Продолжить».
 */
const c = COPY.ru;
const shot = async (page: Page, name: string) => {
  const body = await page.screenshot({ fullPage: true, path: path.join(OUT, "screens", `${test.info().project.name}-app-${name}.png`) });
  await test.info().attach(`app-${name}`, { body, contentType: "image/png" });
};

/** With push keys (E2E_VAPID=yes) an iPhone's install steps are in «Уведомления на iPhone», once, and the install card is not there. */
const stepsAbove = (info: { project: { name: string } }) => info.project.name === "iphone" && process.env.E2E_VAPID === "yes";
const cont = (page: Page) => page.getByRole("button", { name: new RegExp(`^${c.cont}`) });

/**
 * A fake client books Milena some days ahead, so the visit can still be
 * cancelled. Ends on the confirmation. `snap` takes a picture of each step.
 * `tooManyFirst`: the first «Записаться» meets the limit per address (429).
 */
async function bookMilena(page: Page, phone: string, dayIndex = 3, snap: (name: string) => Promise<void> = async () => {}, tooManyFirst = false) {
  await page.goto("/ru");
  await hydrated(page);
  // 1 the barber
  await page.getByRole("radio", { name: /Milena/ }).click();
  await expect(page.getByRole("radio", { name: /Milena/ })).toHaveAttribute("aria-checked", "true");
  await snap("1-barber");
  await cont(page).click();
  // 2 the services: the bar with the count comes with the first tick
  await expect(page.getByRole("heading", { level: 1, name: c.chooseServices })).toBeVisible();
  await expect(page.locator(".basket")).toHaveCount(0);
  await page.getByRole("checkbox").first().click();
  await expect(page.locator(".basket")).toContainText(c.nServices(1));
  await snap("2-services");
  await cont(page).click();
  // 3 the day and the time: a free day some days ahead, in this month or the next
  const free = page.locator(".cal-d:not(.off):not([disabled])");
  await expect(free.first()).toBeVisible();
  if ((await free.count()) <= dayIndex) await page.getByRole("button", { name: c.nextMonth }).click();
  await free.nth(Math.min(dayIndex, (await free.count()) - 1)).click();
  // «Продолжить» only once a time is picked
  await expect(cont(page)).toHaveCount(0);
  await page.locator(".slots .slot").first().click();
  await snap("3-time");
  await cont(page).click();
  // 4 the details: nothing is booked without the tick
  await expect(page.getByRole("heading", { level: 1, name: c.visitDetails })).toBeVisible();
  await page.locator("#f-name").fill("App Test Client");
  await page.locator("#f-phone").fill(phone);
  await page.getByRole("button", { name: c.book, exact: true }).click();
  await expect(page.getByText(c.errConsent)).toBeVisible();
  // the policy's link opens the policy in a new tab and leaves the tick and the form as they were
  const policy = page.locator("#f-consent-words a");
  await expect(policy).toHaveAttribute("href", "/ru/privacy");
  const [tab] = await Promise.all([page.context().waitForEvent("page"), policy.click()]);
  await tab.close();
  await expect(page.locator("#f-consent")).toHaveAttribute("aria-checked", "false");
  await expect(page.locator("#f-name")).toHaveValue("App Test Client");
  await page.locator("#f-consent").click();
  await expect(page.locator("#f-consent")).toHaveAttribute("aria-checked", "true");
  await snap("4-details");
  // the «Записаться» panel: rounded on top, as the services bar (round 20)
  expect(await page.locator(".foot").evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe("24px");
  if (tooManyFirst) {
    // many bookings from this address lately (src/lib/booking-limit.ts): «call the salon», with the call
    await page.route("**/api/bookings", (r) => r.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ error: "too_many" }) }), { times: 1 });
    await page.getByRole("button", { name: c.book, exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: c.errTooMany })).toBeVisible();
    await expect(page.locator("a:visible", { hasText: c.callSalon })).toHaveAttribute("href", /^tel:\+?\d+$/);
    await expect(page.locator("#f-name")).toHaveValue("App Test Client");
    await expectNoSideScroll(page);
  }
  const from = logMark();
  await page.getByRole("button", { name: c.book, exact: true }).click();
  // a number new to the salon: the SMS code first (e2e/booking-code.spec.ts)
  await passBookingCode(page, phone, from, c);
  await expect(page.getByRole("heading", { level: 1, name: c.booked })).toBeVisible();
}

/** From the booking page: open the visit on top and cancel it. */
async function cancelFromTop(page: Page) {
  await page.goto("/ru");
  await hydrated(page);
  await page.locator(".next").click();
  await page.waitForURL((u) => /^\/ru\/visit\//.test(u.pathname));
  await hydrated(page);
  await page.getByRole("button", { name: c.cancel }).click();
  await page.getByRole("button", { name: c.cancelYes }).click();
  // round 20: «Отменено» on the grey band
  await expect(page.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);
}

test.describe("the client app", () => {
  test("its own manifest and icon on every client page, never the staff app's", async ({ page, request }) => {
    for (const locale of ["ru", "et", "en"]) {
      await page.goto(`/${locale}`);
      const href = await page.locator('link[rel="manifest"]').getAttribute("href");
      expect(href).toBe(`/${locale}/manifest.webmanifest`);
      const m = await (await request.get(href!)).json();
      expect(m).toMatchObject({ id: "/", short_name: "REMPIRE", start_url: `/${locale}`, display: "standalone" });
      for (const icon of m.icons) {
        const r = await request.get(icon.src);
        expect(r.status(), icon.src).toBe(200);
        expect(r.headers()["content-type"]).toMatch(/image\/png/);
      }
    }
    // the iPhone's home-screen icon: the client's own, and it loads
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
    const apple = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
    expect(apple).toMatch(/^\/en\/apple-icon/);
    expect((await request.get(apple!)).status()).toBe(200);
  });

  test("books; the install offer comes only then; the visit is on top next time, until it is cancelled", async ({ page }, info) => {
    test.skip(stepsAbove(info), "an iPhone has the steps in the notifications' block then");
    const phone = `+372 5555 04${info.project.name === "iphone" ? "02" : "01"}`;
    await page.goto("/ru");
    await hydrated(page);
    // nothing about installing, and no visit yet
    await expect(page.locator(".install")).toHaveCount(0);
    await expect(page.locator(".next")).toHaveCount(0);

    // barber, services, a time some days ahead, details: booked
    await bookMilena(
      page,
      phone,
      3,
      async (name) => {
        await expectNoSideScroll(page);
        await shot(page, name);
      },
      true,
    );
    // a client moves or cancels at any time: no cutoff, no «call the salon»
    await expect(page.getByText(c.anyTime)).toBeVisible();

    // this server has no push keys (unless E2E_VAPID=yes), so the reminder as a notification is not offered
    if (process.env.E2E_VAPID !== "yes") await expect(page.locator(".remind")).toHaveCount(0);

    // now the offer: one quiet line, the screen's last (round 20); a tap opens it, in this phone's own words
    const offer = page.getByRole("region", { name: c.install.title });
    await expect(offer).toBeVisible();
    expect(await offer.evaluate((el) => el.nextElementSibling?.className)).toBe("tail");
    const line = offer.getByRole("button", { name: c.install.title });
    await expect(line).toHaveAttribute("aria-expanded", "false");
    const step = info.project.name === "iphone" ? c.install.ios[1].button : c.install.android[1].button;
    await expect(offer.getByText(step)).toHaveCount(0);
    await line.click();
    await expect(line).toHaveAttribute("aria-expanded", "true");
    await expect(offer.getByText(step)).toBeVisible();
    await expectNoSideScroll(page);
    await shot(page, "booked");

    // «Не сейчас»: gone, and it stays gone
    await offer.getByRole("button", { name: c.install.later }).click();
    await expect(page.locator(".install")).toHaveCount(0);

    // the next time the app opens: the visit on top
    await page.goto("/ru");
    await hydrated(page);
    const next = page.locator(".next");
    await expect(next).toBeVisible();
    await expect(next).toContainText(c.yourVisit);
    await expect(next).toContainText("Milena");
    await expect(next).toContainText(c.changeCancel);
    await expectNoSideScroll(page);
    await shot(page, "next-visit");

    // it leads to the visit; cancelled there, it is gone from the booking page
    await next.click();
    await page.waitForURL((u) => /^\/ru\/visit\//.test(u.pathname));
    await hydrated(page);
    await expect(page.getByText(c.anyTime)).toBeVisible();
    await expectNoSideScroll(page);
    await shot(page, "visit");
    // the salon (Dim, 17.12.2026): its name a heading as «Услуги», then one white card as theirs: the map, then
    // a row each for the address, the phone, the e-mail and the site, each a tap as wide as the card
    const salon = page.locator("section.vp-salon");
    const services = page.getByRole("heading", { level: 2, name: c.services, exact: true });
    const salonH = page.locator("#vp-salon");
    await expect(salon).toHaveAttribute("aria-labelledby", "vp-salon");
    for (const k of ["font-size", "font-weight", "line-height"]) {
      expect(await salonH.evaluate((el, k) => getComputedStyle(el).getPropertyValue(k), k)).toBe(await services.evaluate((el, k) => getComputedStyle(el).getPropertyValue(k), k));
    }
    expect(await salon.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(await page.locator(".vp-svcs").evaluate((el) => getComputedStyle(el).backgroundColor));
    await expect(salon.locator(".vp-map")).toHaveCount(1);
    await expect(page.locator(".vp > .vp-row, .vp > a")).toHaveCount(0);
    const rows = salon.locator("a.vp-row");
    expect(await rows.count()).toBeGreaterThanOrEqual(2);
    const card = (await salon.boundingBox())!;
    for (const row of await rows.all()) {
      const r = (await row.boundingBox())!;
      expect(Math.abs(r.width - card.width)).toBeLessThanOrEqual(1);
      expect(r.height).toBeGreaterThanOrEqual(48);
    }
    await expect(rows.nth(1)).toHaveCSS("border-top-width", "1px");
    await expect(salon.locator('a.vp-row[href^="tel:"]')).toHaveCount(1);
    await page.getByRole("button", { name: c.cancel }).click();
    await page.getByRole("button", { name: c.cancelYes }).click();
    await expect(page.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);
    await expect(page.getByText(c.cancelledLead)).toBeVisible();
    await expect(page.getByRole("link", { name: c.again })).toBeVisible();
    await page.goto("/ru");
    await hydrated(page);
    await expect(page.locator(".next")).toHaveCount(0);
    await expect(page.locator(".install")).toHaveCount(0);
  });
});

test.describe("moving a visit", () => {
  test("from the last screen of the booking: straight to the times, and «cancel» asks there; no page with the same buttons between (Dim, 29.12.2026)", async ({ page }, info) => {
    const iphone = info.project.name === "iphone";
    await bookMilena(page, `+372 5555 04${iphone ? "84" : "83"}`, 6);
    // the visit's own buttons, not a link to them
    await expect(page.getByRole("link", { name: c.changeCancel })).toHaveCount(0);
    const move = page.getByRole("link", { name: c.moveBtn, exact: true });
    const cancel = page.getByRole("button", { name: c.cancel });
    await expect(move).toBeVisible();

    // «cancel» asks on this screen, in view; «keep» puts the buttons back, still booked
    await cancel.click();
    await expect(page.getByRole("heading", { name: c.cancelSure })).toBeInViewport();
    await expect(page.getByRole("heading", { level: 1, name: c.booked })).toHaveCount(1);
    await expectNoSideScroll(page);
    await shot(page, "booked-cancel");
    await page.getByRole("button", { name: c.keep }).click();
    await expect(page.getByRole("heading", { name: c.cancelSure })).toHaveCount(0);

    // one tap and the times are here
    await move.click();
    await page.waitForURL((u) => /^\/ru\/visit\//.test(u.pathname));
    expect(new URL(page.url()).pathname).toMatch(/^\/ru\/visit\/[^/]+\/move$/);
    await hydrated(page);
    await expect(page.getByRole("heading", { name: c.movingTitle })).toBeVisible();
    await page.locator(".slots .slot:not([disabled])").last().click();
    await page.getByRole("button", { name: c.moveHere }).click();
    await page.waitForURL((u) => u.searchParams.get("moved") === "1");
    await hydrated(page);
    await expect(page.locator(".vb-chip")).toHaveText(c.movedChip);
    await expect(page.getByText(c.calMoved)).toBeVisible();
    await page.getByRole("button", { name: c.cancel }).click();
    await page.getByRole("button", { name: c.cancelYes }).click();
    await expect(page.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);
  });

  test("from its own link: another time, the same barber; then its page says so", async ({ page }, info) => {
    const iphone = info.project.name === "iphone";
    await bookMilena(page, `+372 5555 04${iphone ? "06" : "05"}`, 5);
    await page.goto("/ru");
    await hydrated(page);
    await page.locator(".next").click();
    await page.waitForURL((u) => /^\/ru\/visit\/[^/]+$/.test(u.pathname));
    await hydrated(page);
    // the time on the band (round 20)
    const when = page.locator(".vb-time");
    const before = await when.innerText();

    // «Перенести»: the day and time step alone, for this visit
    await page.getByRole("link", { name: c.moveBtn, exact: true }).click();
    await page.waitForURL((u) => /^\/ru\/visit\/[^/]+\/move$/.test(u.pathname));
    await hydrated(page);
    await expect(page.getByRole("heading", { name: c.movingTitle })).toBeVisible();
    await expect(page.locator(".slots .slot").first()).toBeVisible();
    // not today: less than two hours before a visit its page asks to call instead (below it is cancelled)
    const free = page.locator(".cal-d:not(.off):not([disabled])");
    if ((await free.count()) < 2) await page.getByRole("button", { name: c.nextMonth }).click();
    await free.nth(1).click();
    await expect(page.locator(".slots .slot:not([disabled])").first()).toBeVisible();
    // nothing to press until a time is picked
    await expect(page.getByRole("button", { name: c.moveHere })).toHaveCount(0);
    await page.locator(".slots .slot:not([disabled])").first().click();
    await expectNoSideScroll(page);
    await shot(page, "move");
    // someone else takes that time first: «только что заняли», and it goes with the next pick (real phones, 23.11)
    await page.route("**/api/visit/*/move", (r) => r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "slot_taken" }) }), { times: 1 });
    await page.getByRole("button", { name: c.moveHere }).click();
    await expect(page.getByText(c.taken)).toBeVisible();
    // the day's last time: never the one it had
    await page.locator(".slots .slot:not([disabled])").last().click();
    await expect(page.getByText(c.taken)).toHaveCount(0);
    // many moves from this address lately: «call the salon», and the picked time stays
    await page.route("**/api/visit/*/move", (r) => r.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ error: "too_many" }) }), { times: 1 });
    await page.getByRole("button", { name: c.moveHere }).click();
    await expect(page.getByText(c.errTooMany)).toBeVisible();
    await page.getByRole("button", { name: c.moveHere }).click();

    // back on the visit's page, at the new time
    await page.waitForURL((u) => /^\/ru\/visit\/[^/]+$/.test(u.pathname) && u.searchParams.get("moved") === "1");
    await hydrated(page);
    await expect(page.locator(".vb-chip")).toHaveText(c.movedChip);
    expect(await when.innerText()).not.toBe(before);
    await expectNoSideScroll(page);
    await shot(page, "moved");

    // and it can still be cancelled; the question comes up into view, not below the fold
    await page.getByRole("button", { name: c.cancel }).click();
    await expect(page.getByRole("button", { name: c.cancelYes })).toBeInViewport();
    await page.getByRole("button", { name: c.cancelYes }).click();
    await expect(page.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);

    // one «RU» on the band opens the booking's language sheet; «Eesti» opens this page in Estonian (round 20, board 9)
    await page.getByRole("button", { name: `${c.lang}: RU` }).click();
    const sheet = page.getByRole("dialog", { name: c.lang });
    await expect(sheet.getByRole("button", { name: "Русский" })).toHaveAttribute("aria-pressed", "true");
    // its words in the page's ink, not the band's white (the sheet opens from the band)
    expect(await sheet.getByRole("button", { name: "Eesti" }).evaluate((el) => getComputedStyle(el).color)).toBe("rgb(38, 38, 38)");
    // the viewport, not the full page: a fixed sheet does not stitch into a full-page picture
    await page.screenshot({ path: path.join(OUT, "screens", `${info.project.name}-app-visit-lang.png`) });
    await sheet.getByRole("button", { name: "Eesti" }).click();
    await page.waitForURL((u) => /^\/et\/visit\/[^/]+$/.test(u.pathname));
    await expect(page.locator(".vb-chip")).toHaveText(COPY.et.cancelled);
    await expect(page.getByRole("button", { name: `${COPY.et.lang}: ET` })).toBeVisible();
  });
});

test.describe("the booking path", () => {
  test("a link with ?b= opens with that barber picked; the language opens as a sheet", async ({ page }) => {
    await page.goto("/ru?b=milena");
    await hydrated(page);
    await expect(page.getByRole("radio", { name: /Milena/ })).toHaveAttribute("aria-checked", "true");
    await expect(cont(page)).toBeEnabled();

    // the language: the page turns Estonian, the barber stays picked
    await page.getByRole("button", { name: new RegExp(`^${c.lang}`) }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Eesti" }).click();
    await expect(page.getByRole("button", { name: new RegExp(`^${COPY.et.cont}`) })).toBeVisible();
    await expect(page).toHaveURL(/\/et\?b=milena$/);
    await expect(page.getByRole("radio", { name: /Milena/ })).toHaveAttribute("aria-checked", "true");
    await expectNoSideScroll(page);
  });

  test("«any» is picked from the start, so «Продолжить» is ready; another barber keeps only the services he does", async ({ page }) => {
    await page.goto("/ru");
    await hydrated(page);
    // nobody has to be picked first (Dim, round 19). With «Любой специалист» off it waits for a barber: booking-round19.spec.ts
    await expect(page.getByRole("radio", { name: c.anyBarber })).toHaveAttribute("aria-checked", "true");
    await expect(cont(page)).toBeEnabled();
    await cont(page).click();
    await page.getByRole("checkbox").first().click();
    await expect(page.locator(".basket")).toContainText(c.nServices(1));
    // back, a barber by name: his own price is on the bar now
    await page.getByRole("button", { name: c.back }).click();
    await page.getByRole("radio", { name: /Milena/ }).click();
    await cont(page).click();
    await expect(page.getByRole("checkbox").first()).toHaveAttribute("aria-checked", "true");
    await expect(page.locator(".basket")).toContainText("€");
  });
});

/**
 * The salon's own page (docs/client-flow.md, «The salon's page»): «REMPIRE ▾»
 * opens it at /ru/about over the step the client is on, as the widget opens
 * its «about» page. The demo has REMPIRE's public details and made-up
 * reviews of the salon (tools/seed-demo.mjs, DEMO_REVIEWS: one hidden).
 */
test.describe("the salon's page", () => {
  const shown = DEMO_REVIEWS.filter((r) => !r.hidden);
  const salon = (page: Page) => page.locator("main.ab-app");
  /**
   * For the picture only: the map scrolled into view and its tiles loaded
   * or failed (or 8 s gone by, on a machine that cannot reach
   * OpenStreetMap), then back to the top. Nothing is asserted about the
   * tiles themselves.
   */
  const mapShown = async (page: Page) => {
    const map = salon(page).locator(".ab-map .osm");
    await map.scrollIntoViewIfNeeded();
    await map.evaluate(
      (el) =>
        new Promise<void>((done) => {
          setTimeout(done, 8000);
          const wait = [...el.querySelectorAll("img")].map((i) => (i.complete ? null : new Promise((ok) => (i.addEventListener("load", ok), i.addEventListener("error", ok)))));
          void Promise.all(wait).then(() => done());
        }),
    );
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(salon(page).locator(".ab-bar")).not.toHaveClass(/\bsolid\b/);
    await page.waitForTimeout(300); // the bar's name has faded out
  };

  test("«REMPIRE ▾» opens it: contacts, words, photo, map, reviews six at a time; back returns to the step, the phone's back too", async ({ page }) => {
    await page.goto("/ru?b=milena");
    await hydrated(page);
    await page.getByRole("button", { name: "REMPIRE" }).click();
    await expect(page).toHaveURL(/\/ru\/about$/);
    const s = salon(page);
    await expect(s.getByRole("heading", { level: 1, name: "REMPIRE" })).toBeVisible();
    // the step under it is out of sight, its button too; «Записаться» instead
    await expect(page.getByRole("radio", { name: /Milena/ })).toHaveCount(0);
    await expect(cont(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: c.book, exact: true })).toBeVisible();

    // where, when, how to reach it
    for (const h of [c.salon.contacts, c.salon.about, c.salon.photos, c.salon.where, c.salon.reviews]) {
      await expect(s.getByRole("heading", { level: 2, name: h, exact: true })).toBeVisible();
    }
    await expect(s.getByText("пн–сб 10:00–19:00")).toBeVisible();
    await expect(s.getByRole("link", { name: "+372 5623 7237" })).toHaveAttribute("href", "tel:+37256237237");
    await expect(s.getByRole("link", { name: "www.rempire.ee" })).toHaveAttribute("href", "https://www.rempire.ee");
    await expect(s.getByText(/^Барберы из Эстонии/)).toBeVisible();
    await expect(s.locator(".ab-photos img")).toHaveCount(1);
    // our own map of OpenStreetMap's tiles, the pin where the salon is, the copyright line a link of its own
    const map = s.locator(".ab-map .osm");
    await expect(map.locator(".osm-pin")).toHaveAttribute("data-lat", "59.430883");
    await expect(map.locator(".osm-pin")).toHaveAttribute("data-lng", "24.761967");
    await expect(map.locator(".osm-tiles img").first()).toHaveAttribute("src", /^https:\/\/tile\.openstreetmap\.org\/16\/\d+\/\d+\.png$/);
    await expect(map.getByRole("link", { name: "© OpenStreetMap" })).toHaveAttribute("href", "https://www.openstreetmap.org/copyright");
    // «Отзывы» opens with the card to write one
    await expect(s.getByRole("region", { name: c.salon.rate }).getByRole("button", { name: c.salon.rateN(5) })).toBeVisible();
    await expect(s.getByRole("link", { name: new RegExp(`^${c.salon.openMap}`) })).toHaveAttribute("href", /google\.com\/maps\/search\/\?api=1&query=59\.430883,24\.761967$/);

    // «★ 8 отзывов» leads down to them: six, the newest first, the hidden one never
    await s.getByRole("button", { name: new RegExp(`^${c.nReviews(shown.length)}`) }).click();
    await expect(s.getByRole("heading", { level: 2, name: c.salon.reviews })).toBeInViewport();
    const rows = s.locator(".rv");
    await expect(rows).toHaveCount(6);
    await expect(rows.first()).toContainText(shown[0].name);
    await expect(rows.first()).toContainText("2 октября 2025");
    await expect(rows.first()).toContainText(shown[0].body);
    await expect(rows.first().getByRole("img", { name: c.rated("5") })).toBeVisible();
    await expect(s.getByText("Hidden Example")).toHaveCount(0);
    await expectNoSideScroll(page);
    // scrolled down (the smooth scroll over), the top bar is white and names the salon
    await page.waitForFunction(() => new Promise<boolean>((done) => ((y) => setTimeout(() => done(window.scrollY === y), 250))(window.scrollY)));
    await expect(s.locator(".ab-bar")).toHaveClass(/\bnamed\b/);
    await expect(s.locator(".ab-bar")).toContainText("REMPIRE");
    const bar = await page.screenshot({ path: path.join(OUT, "screens", `${test.info().project.name}-app-salon-bar.png`) });
    await test.info().attach("app-salon-bar", { body: bar, contentType: "image/png" });
    await mapShown(page);
    await expect(s.locator(".ab-bar")).not.toHaveClass(/\bsolid\b/);
    await shot(page, "salon");

    // «Ещё отзывы»: the rest, and the button is gone. Scrolled up from under
    // «Записаться» first, as a thumb does: the page's end leaves room for it
    const more = s.getByRole("button", { name: c.salon.more });
    await more.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await more.click();
    await expect(rows).toHaveCount(shown.length);
    await expect(rows.last()).toContainText(shown[shown.length - 1].name);
    await expect(s.getByRole("button", { name: c.salon.more })).toHaveCount(0);
    await expectNoSideScroll(page);

    // back: the step as it was, the barber still picked
    await s.getByRole("button", { name: c.back }).click();
    await expect(page).toHaveURL(/\/ru\?b=milena$/);
    await expect(salon(page)).toHaveCount(0);
    await expect(page.getByRole("radio", { name: /Milena/ })).toHaveAttribute("aria-checked", "true");
    await expect(cont(page)).toBeEnabled();

    // the phone's back closes it too, and forward opens it again
    await page.getByRole("button", { name: "REMPIRE" }).click();
    await expect(salon(page)).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/ru\?b=milena$/);
    await expect(salon(page)).toHaveCount(0);
    await expect(page.getByRole("radio", { name: /Milena/ })).toHaveAttribute("aria-checked", "true");
    await page.goForward();
    await expect(salon(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(salon(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/ru\?b=milena$/);
  });

  test("from a later step: the header's salon opens it, «Записаться» goes to the start with the choice kept", async ({ page }) => {
    await page.goto("/ru?b=milena");
    await hydrated(page);
    await cont(page).click();
    await page.getByRole("checkbox").first().click();
    await page.locator(".hd-co").click();
    await expect(page).toHaveURL(/\/ru\/about$/);
    await expect(salon(page).getByRole("heading", { level: 1, name: "REMPIRE" })).toBeVisible();
    await expect(page.locator(".basket")).toHaveCount(0);
    await page.getByRole("button", { name: c.book, exact: true }).click();
    await expect(page).toHaveURL(/\/ru\?b=milena$/);
    await expect(salon(page)).toHaveCount(0);
    await expect(page.getByRole("radio", { name: /Milena/ })).toHaveAttribute("aria-checked", "true");
  });

  test("its own address opens it; back goes to the booking start; in Estonian, and on a wide screen", async ({ page }, info) => {
    await page.goto("/et/about");
    await hydrated(page);
    const s = salon(page);
    const e = COPY.et;
    await expect(s.getByRole("heading", { level: 2, name: e.salon.about })).toBeVisible();
    await expect(s.getByText("E–L 10:00–19:00")).toBeVisible();
    await expect(s.getByText(/^Barberid Eestist/)).toBeVisible();
    await expect(s.locator(".rv")).toHaveCount(6);
    await expect(s.locator(".rv").first()).toContainText("2. oktoober 2025");
    await expectNoSideScroll(page);
    await s.getByRole("button", { name: e.back }).click();
    await expect(page).toHaveURL(/\/et$/);
    await expect(page.getByRole("radio", { name: e.anyBarber })).toBeVisible();

    // a wide screen: the same 600 px column, centred
    if (info.project.name !== "android") return;
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/ru/about");
    await hydrated(page);
    await expect(salon(page).locator(".rv")).toHaveCount(6);
    const box = await salon(page).boundingBox();
    expect(box && Math.round(box.width)).toBe(600);
    expect(box && Math.round(box.x)).toBe(340);
    await expectNoSideScroll(page);
    // the whole page in one window: a full-page picture beyond the window leaves its end unpainted
    await page.setViewportSize({ width: 1280, height: await page.evaluate(() => document.documentElement.scrollHeight) });
    await mapShown(page);
    const body = await page.screenshot({ path: path.join(OUT, "screens", "pc-app-salon.png") });
    await test.info().attach("pc-app-salon", { body, contentType: "image/png" });
  });
});

/**
 * «Включить уведомления» (docs/apps.md, step 4; docs/client-app.md). The e2e server has
 * no push keys, so clients are not offered it; run with E2E_VAPID=yes to
 * look at the block itself. No phone is subscribed here: that needs a real
 * push service.
 */
test.describe("notifications on the client's phone", () => {
  test("with keys: offered on the confirmation and on the visit page, above the install offer", async ({ page }, info) => {
    test.skip(process.env.E2E_VAPID !== "yes", "needs E2E_VAPID=yes: the e2e server has no push keys otherwise");
    const iphone = info.project.name === "iphone";
    await bookMilena(page, `+372 5555 04${iphone ? "04" : "03"}`, 4);
    const remind = page.locator(".remind");
    // an iPhone in Safari: the steps to the home screen, once; anything else: one button. The line says what the
    // salon sends: the reminder and a cancel (a move is off, as in Altegio, until Renat turns it on)
    if (iphone) {
      await expect(remind).toContainText(c.remind.iosTitle);
      await expect(remind).toContainText(`${c.remind.leads.remCancelled} ${c.remind.iosAdd}`);
      await expect(remind.locator("li")).toHaveCount(3);
      await expect(remind).toContainText(c.remind.iosThen);
    } else {
      await expect(remind.getByRole("button", { name: c.remind.ask })).toBeVisible();
      await expect(remind.getByText(c.remind.leads.remCancelled)).toBeVisible();
    }
    // the notifications first, the install offer under them; an iPhone has the same steps in the first already
    const order = await page.evaluate(() => Array.from(document.querySelectorAll(".remind, .install")).map((el) => el.className));
    expect(order).toEqual(iphone ? ["remind"] : ["remind", "install"]);
    await expectNoSideScroll(page);
    const body = await page.screenshot({ fullPage: true, path: path.join(OUT, "screens", `${info.project.name}-app-remind.png`) });
    await info.attach("app-remind", { body, contentType: "image/png" });

    await page.goto("/ru");
    await hydrated(page);
    await page.locator(".next").click();
    await page.waitForURL((u) => /^\/ru\/visit\//.test(u.pathname));
    await expect(page.locator(".remind")).toBeVisible();
    await expectNoSideScroll(page);
    await cancelFromTop(page);
  });

  // «SMS, push or both», once on «Запросы», is on «Настройки → Уведомления» now: notifications.spec.ts
});

/** «Продать»: «Фото» opens the phone's camera; an older picture has its own way in (Dim, 18.11). */
test.describe("a product by photo", () => {
  test.use(asBarber);

  // no camera for the app here (e2e/photo-camera.spec.ts has one): the phone's own is one tap away
  test("«Фото» without the app's camera offers the phone's, «Выбрать из галереи» a picture", async ({ page }) => {
    await page.goto("/b/sell");
    await hydrated(page);
    await expect(page.getByRole("button", { name: B.sell.photo, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: B.sell.gallery })).toBeVisible();
    const inputs = page.locator('.bx-sell-find input[type="file"]');
    await expect(inputs).toHaveCount(2);
    await expect(inputs.nth(0)).toHaveAttribute("capture", "environment");
    expect(await inputs.nth(1).getAttribute("capture")).toBeNull();
    // each button opens its own chooser
    await page.getByRole("button", { name: B.sell.photo, exact: true }).click();
    const sheet = page.getByRole("dialog", { name: B.sell.photoAim });
    await expect(sheet.getByRole("alert")).toHaveText(B.sell.photoNoCamera);
    expect(await smallTargets(page)).toEqual([]);
    const [camera] = await Promise.all([page.waitForEvent("filechooser"), sheet.getByRole("button", { name: B.sell.photoPhoneCam }).click()]);
    expect(await camera.element().getAttribute("capture")).toBe("environment");
    await expect(sheet).toBeHidden();
    const [picture] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: B.sell.gallery }).click()]);
    expect(await picture.element().getAttribute("capture")).toBeNull();
    await expectNoSideScroll(page);
  });

  /*
   * The whole way (src/app/b/(app)/sell/sell-view.tsx onPhoto, shop.ts identifyPhoto): the picture is
   * shrunk to a JPEG on the phone, the shop names three that look like it (the fake shop here, by the
   * picture's bytes), one tapped is the card, sold, and taken back. A file that is no picture says
   * «По фото не нашлось» and leaves nothing to tap.
   */
  test("a photo: three that look like it, one tapped is sold and taken back; a file that is no picture finds nothing", async ({ page }) => {
    await page.goto("/b/sell");
    await hydrated(page);
    const status = page.locator(".bx-sell-find [role=status]");
    const inputs = page.locator('.bx-sell-find input[type="file"]');
    const rows = page.locator(".bx-sell-find .bx-rows .bx-row");

    // the camera's picture, larger than the phone sends: it goes as a JPEG
    const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("data:image/"));
    await inputs.nth(0).setInputFiles({ name: "shelf.png", mimeType: "image/png", buffer: png(1600, 1200, (x, y) => [x % 256, y % 256, 120]) });
    expect((await sent).postData()).toContain("data:image/jpeg;base64,");
    await expect(status).toHaveText(B.sell.photoPick);
    await expect(rows).toHaveCount(3);
    for (const r of await rows.all()) await expect(r.locator(".price")).toHaveText(/€|—/);

    // one that can be sold (the fake shop has one without a purchase price and one out of stock)
    const pick = rows.filter({ hasNotText: "Shine Pomade" }).filter({ hasNotText: "Aftershave Balm" }).first();
    const name = (await pick.locator(".plain").innerText()).trim();
    await pick.click();
    await page.getByRole("button", { name: new RegExp(`^${B.sell.sellFor("").trim()}`) }).click();
    await expect(page.locator(".bx-sell-msg")).toContainText(B.sell.sold);
    const sale = page.locator(".bx-sale", { hasText: `${name} × 1` }).first();
    await expect(sale.locator("small").first()).toHaveText(new RegExp(`^\\d\\d:\\d\\d · ${B.money.mode.client}`));
    await sale.getByRole("button", { name: B.sell.undo, exact: true }).click();
    await expect(sale.locator("small").first()).toContainText(B.sell.undone);

    // from the gallery, a file that is no picture: said, and nothing left to tap from the photo before
    await inputs.nth(1).setInputFiles({ name: "notes.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a picture at all") });
    await expect(status).toHaveText(B.sell.photoNone);
    await expect(status).toHaveClass(/adm-err/);
    await expect(rows).toHaveCount(0);
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
  });
});

/** «Продать» (round 22, board 17): the field says «Название товара»; today's sales with their time, the day's count and sum, «Отменить». */
test.describe("today's sales", () => {
  test.use(asBarber);

  test("a sale shows under «Сегодня» with its time, the day adds it up, «Отменить» takes it back", async ({ page }) => {
    await page.goto("/b/sell");
    await hydrated(page);
    await page.getByPlaceholder(B.sell.search, { exact: true }).fill("pocket comb");
    await page.locator(".bx-sell-find .bx-row", { hasText: "Pocket Comb" }).click();
    await page.getByRole("button", { name: new RegExp(`^${B.sell.sellFor("").trim()}`) }).click();
    await expect(page.locator(".bx-sell-msg")).toContainText(B.sell.sold);
    // where the client pays for it: REMPIRE's terminal, not the barber's own (23.12.2026)
    await expect(page.locator(".bx-sell-msg .bx-sell-pay")).toHaveText(B.sell.payAt);
    const row = page.locator(".bx-sale", { hasText: "Pocket Comb × 1" }).first();
    await expect(row.locator("small").first()).toHaveText(new RegExp(`^\\d\\d:\\d\\d · ${B.money.mode.client}`));
    await expect(page.locator(".bx-sell-foot > span").first()).toHaveText(new RegExp(`^\\d+ [а-я]+ · \\d+,\\d\\d €$`));
    await row.getByRole("button", { name: B.sell.undo, exact: true }).click();
    await expect(row.locator("small").first()).toContainText(B.sell.undone);
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
  });

  /*
   * Several products in one sale (Dim, 19.12.2026, board MultiSale A): each one found is a line with
   * − n + and ×, the same one again is one more of it, «Клиенту | Себе» is for the whole sale, one
   * «Продать 3 товара за …» makes one sale: one row under «Сегодня» with its products, one «Отменить».
   */
  test("several products: lines with − n + and ×, the same one twice is 2, one sale and one «Отменить»", async ({ page }) => {
    await page.goto("/b/sell");
    await hydrated(page);
    const q = page.getByPlaceholder(B.sell.search, { exact: true });
    const add = async (text: string, name: string) => {
      await q.fill(text);
      await page.locator(".bx-sell-find .bx-row", { hasText: name }).click();
      await expect(q).toHaveValue("");
    };
    await add("matte paste", "Matte Paste");
    // the scan button gives way: «Продать …» is the one lime button now
    await expect(page.getByRole("button", { name: B.sell.scan })).toHaveClass(/adm-btn-line/);
    await add("beard oil", "Beard Oil");
    await add("matte paste", "Matte Paste");
    await add("pocket comb", "Pocket Comb");
    const lines = page.locator(".bx-line");
    await expect(lines).toHaveCount(3);
    await expect(lines.filter({ hasText: "Matte Paste" }).locator("output")).toHaveText("2");
    // × takes a product out
    await page.getByRole("button", { name: new RegExp(`^${B.sell.remove("")}.*Pocket Comb`) }).click();
    await expect(lines).toHaveCount(2);
    await expect(page.getByRole("heading", { name: B.sell.inSale(3) })).toBeVisible();
    await expect(page.locator(".bx-sell-sum b")).toHaveText(/^\d+,\d\d €$/);
    // «Себе» is for the whole sale: the purchase prices, and what goes off «Мои расчёты»
    await page.getByRole("button", { name: B.sell.self, exact: true }).click();
    await expect(page.locator(".bx-sell-sum span")).toHaveText(B.sell.fromMoney);
    await expect(page.getByRole("button", { name: new RegExp(`^${B.sell.takeMany(3, "").trim()}`) })).toBeVisible();
    await page.getByRole("button", { name: B.sell.client, exact: true }).click();
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);

    await page.getByRole("button", { name: B.sell.sellMany(3, "71,70 €") }).click();
    await expect(page.locator(".bx-sell-msg")).toContainText(B.sell.sold);
    await expect(lines).toHaveCount(0);
    const sale = page.locator(".bx-sale", { hasText: B.sell.items(3) }).first();
    await expect(sale.locator(".bx-sale-lines")).toContainText("Matte Paste 100 ml × 2");
    await expect(sale.locator(".bx-sale-lines")).toContainText("Beard Oil Cedar 30 ml × 1");
    await expect(sale.getByRole("button", { name: B.sell.undo, exact: true })).toHaveCount(1);
    await sale.getByRole("button", { name: B.sell.undo, exact: true }).click();
    await expect(sale.locator("small").first()).toContainText(B.sell.undone);
  });
});

/**
 * «REMPIRE на экране телефона» at the foot of the visit page only on a phone (Dim, 17.12.2026): a computer
 * (a fine pointer, a wide window) never gets it, whatever its browser calls itself. A visit of Milena's far
 * ahead, booked through the API as the page books it, then cancelled.
 */
test.describe("the visit page: the install card only on a phone", () => {
  async function openVisit(page: Page, project: string, desk: boolean) {
    // six to eight weeks ahead (the horizon is 60 days), a day of its own for each phone and screen
    const day = workdayFrom("milena", tallinnDate(44 + (project === "iphone" ? 6 : 0) + (desk ? 3 : 0)));
    const staff = demoId("staff", "milena");
    const service = demoId("service", "clip");
    const res = await page.request.get(`/api/slots?services=${service}&staff=${staff}&from=${day}&days=1`);
    const slots = ((await res.json()) as { days: { d: string; s: [number, string, number][] }[] }).days[0]?.s ?? [];
    expect(slots.length, `Milena's free times on ${day}`).toBeGreaterThan(0);
    const slot = slots[slots.length - 1];
    const r = await postBooking(page.request, `e2e-install-card-${project}-${desk ? "desk" : "phone"}-${day}`, {
      serviceIds: [service],
      staffId: staff,
      startsAt: new Date(slot[0]).toISOString(),
      extraCents: slot[2] ?? 0,
      name: "Install Card Client",
      phone: `+372 5555 08${project === "iphone" ? "6" : "5"}${desk ? "2" : "1"}`, // 0851–0862, free: 0611 is records.spec's «E2E Records»
      locale: "ru",
      smsReminder: false,
    });
    expect([200, 201]).toContain(r.status());
    await page.goto(((await r.json()) as { manageUrl: string }).manageUrl);
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 2, name: c.services, exact: true })).toBeVisible();
  }
  async function cancel(page: Page) {
    await page.getByRole("button", { name: c.cancel }).click();
    await page.getByRole("button", { name: c.cancelYes }).click();
    await expect(page.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);
  }

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test("shown at the foot", async ({ page }, info) => {
      test.skip(stepsAbove(info), "an iPhone has the steps in the notifications' block then");
      await openVisit(page, info.project.name, false);
      await expect(page.getByRole("region", { name: c.install.title })).toBeVisible();
      await cancel(page);
    });
  });

  test.describe("on a computer", () => {
    test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });
    test("never shown", async ({ page }, info) => {
      await openVisit(page, info.project.name, true);
      // the browser still calls itself a phone here (the project's device), so the card is made; the screen hides it
      // (an iPhone's, with push keys, is in the notifications' block instead)
      await expect(page.locator(".install")).toHaveCount(stepsAbove(info) ? 0 : 1);
      await expect(page.locator(".install")).toBeHidden();
      await expect(page.getByRole("region", { name: c.install.title })).toHaveCount(0);
      await cancel(page);
    });
  });
});
