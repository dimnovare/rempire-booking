import path from "node:path";
import { devices, type BrowserContext, type Page } from "@playwright/test";
import { COPY as ADMIN } from "../src/app/admin/copy";
import { NB_WORDS } from "../src/app/admin/(app)/new-business/words";
import { STAFF_WORDS } from "../src/lib/brand";
import { COPY } from "../src/lib/i18n";
import { DEMO } from "../tools/demo-structure.mjs";
import { E2E_CLIENT_URL, E2E_SCREENS, E2E_SITE_URL, OUT } from "./env";
import { png } from "./png";
import { asOwner, expect, expectNoSideScroll, hydrated, logMark, passBookingCode, tallinnDate, test } from "./helpers";

/**
 * Several businesses under one login (docs/multi-business.md, «Done
 * when»): on a phone, the owner adds a second business in six steps from
 * the switch in «Ещё», adds a barber who already works at REMPIRE, opens
 * it for booking, and a test client books there from its link. Leaving at
 * step 3 and coming back goes on at step 3's next. REMPIRE's own pages are
 * the other specs'. Fake names only; the business is the run's own (an
 * empty in-memory database each run), on Android only.
 *
 * The screens (e2e/.out/screens/nb-*.png) are the phone's screen as it
 * shows, on one device. For Dim: E2E_PROD=yes E2E_SCREENS=yes
 * E2E_SITE_URL=https://booking.rempire.ee, a production build (no Next.js
 * badge) with REMPIRE's booking address in every link field, and without
 * the in-memory demo's strip «Демо: данные-примеры…» (only the in-memory
 * database shows it, never staging).
 */
const W = NB_WORDS.ru;
const AP = ADMIN.ru.places;
const BR = ADMIN.ru.loc.brand;
// the studio's logo: a lime ring on the dark, a see-through-free square («Бренд»'s own test picture, in lime)
const LOGO = png(400, 400, (x, y) => (Math.abs(Math.hypot(x - 200, y - 200) - 130) < 34 ? [233, 252, 83] : [34, 34, 46]));
// a big, noisy picture: over the server's 600 KB as it is, the browser shrinks it first (as «Бренд»)
const BIG = (() => {
  let s = 2463534242; // xorshift: noise that no PNG packs small
  const r = () => ((s ^= s << 13), (s ^= s >>> 17), (s ^= s << 5), (s >>> 0) & 0xff);
  return png(600, 600, () => [r(), r(), r()]);
})();

/** «Сменить бизнес» in «Ещё»: the mark and the «›» inside the card, as every other row there (Dim 18.12). */
const rowInset = async (page: Page) => {
  const row = page.locator(".mo-list .bs-more:visible");
  const [r, f] = [await row.boundingBox(), await row.locator(".bs-face").boundingBox()];
  expect(f!.x - r!.x).toBeGreaterThanOrEqual(12);
  expect(await row.evaluate((el) => parseFloat(getComputedStyle(el).paddingRight))).toBeGreaterThanOrEqual(12);
  expect(Math.abs(f!.y + f!.height / 2 - (r!.y + r!.height / 2))).toBeLessThanOrEqual(1);
};
const c = COPY.ru;
const VALENTIN = (DEMO.staff as { slug: string; name: string }[]).find((s) => s.slug === "valentin")!.name;

const shot = async (page: Page, name: string) => {
  // the screen as the phone shows it: the bottom bar at the bottom, a sheet over the page; no focus ring
  // left by the test's own clicks (:focus-visible, which a finger's tap never shows)
  await page.evaluate(async () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    await document.fonts.ready;
  });
  const body = await page.screenshot({ path: path.join(OUT, "screens", `nb-${name}.png`), animations: "disabled", caret: "hide" });
  await test.info().attach(`nb-${name}`, { body, contentType: "image/png" });
};
/** E2E_SCREENS: the in-memory demo's strip is not on the screens (staging has none). */
const forScreens = async (context: BrowserContext) => {
  if (!E2E_SCREENS) return;
  await context.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const s = document.createElement("style");
      s.textContent = "p.demo { display: none !important; }";
      document.head.append(s);
    });
  });
};
/** A client link as the admin shows it, opened here: on REMPIRE's address (E2E_SITE_URL) the same path on 127.0.0.1. */
const reach = (link: string) => (E2E_SITE_URL && link.startsWith(`${E2E_SITE_URL}/`) ? `${E2E_CLIENT_URL}${link.slice(E2E_SITE_URL.length)}` : link);
const topName = (page: Page) => page.locator(".one-top .one-name");
const next = (page: Page) => page.getByRole("button", { name: W.next, exact: true });
const stepIs = async (page: Page, n: number) => {
  // the step before stays in the page, hidden (Next keeps a left route for Back): only what shows counts
  await expect(page.locator(".nb-step:visible")).toHaveText(W.step(n, 6));
  await expect(page.getByRole("heading", { level: 1, name: W.steps[n - 1] })).toBeVisible();
  await hydrated(page);
  // one main button, labelled fields, nothing to scroll sideways
  await expect(page.locator(".adm-btn-lime:visible")).toHaveCount(1);
  for (const input of await page.locator(".nb input:not([type=checkbox]):not([type=radio]):not([type=hidden]):visible").all()) {
    expect(await input.evaluate((el) => !!(el as HTMLInputElement).labels?.length || !!el.getAttribute("aria-label"))).toBe(true);
  }
  await expectNoSideScroll(page);
};

test.describe("several businesses under one login", () => {
  test.use(asOwner);
  // the owner's login is every spec's: it goes back to REMPIRE whatever happened here (a push link's ?biz=, src/app/admin/switch)
  test.afterEach(async ({ page }) => {
    await page.goto("/admin?biz=rempire");
    await page.waitForURL(/\/admin$/);
  });

  test("an owner on a phone adds a business with a REMPIRE barber, opens it, and a client books there", async ({ page, browser }, info) => {
    test.skip(info.project.name !== "android", "one business per run: the steps on one phone");
    test.setTimeout(240_000);
    await forScreens(page.context());

    // «Ещё» → the switch → «Добавить бизнес»
    await page.goto("/admin/more");
    await hydrated(page);
    await rowInset(page);
    await page.getByRole("button", { name: new RegExp(AP.row) }).click();
    const list = page.getByRole("dialog", { name: AP.title });
    await expect(list.getByRole("button", { name: /REMPIRE/ })).toHaveAttribute("aria-current", "true");
    await shot(page, "0-switch");
    await list.getByRole("link", { name: AP.add }).click();

    // 1. name, kind, languages, link
    await page.waitForURL("**/admin/new-business");
    await stepIs(page, 1);
    // the top bar: the business being set up, not REMPIRE, which is still the open one
    await expect(topName(page)).toHaveText(W.title);
    await page.getByLabel(W.name, { exact: true }).fill("Näidis Ink Studio");
    await page.getByRole("button", { name: W.kinds.tattoo }).click();
    await expect(page.getByRole("button", { name: W.kinds.tattoo })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('input[name="slug"]')).toHaveValue("naidis-ink-studio");
    await shot(page, "1-name");
    await next(page).click();

    // 2. where
    await page.waitForURL(/\/admin\/new-business\/[0-9a-f-]{36}\?step=2$/);
    const id = /new-business\/([0-9a-f-]{36})/.exec(page.url())![1];
    await stepIs(page, 2);
    await expect(topName(page)).toHaveText("Näidis Ink Studio");
    await page.getByLabel(W.address, { exact: true }).fill("Rüütli 1, Pärnu");
    await page.getByLabel(W.phone, { exact: true }).fill("+372 5550 0101");
    await page.getByLabel(W.email, { exact: true }).fill("ink@example.test");
    await expect(page.getByRole("radio", { name: W.companySame("REMPIRE") })).toBeChecked();
    // the logo: a picture, not a link (Dim 18.12), as «Бренд» takes it
    const logo = page.locator(".nb-logo:visible");
    const face = logo.locator(".nb-face");
    const file = logo.locator("input[type=file]");
    await expect(page.locator('input[name="logo"]')).toHaveCount(0);
    await expect(face).toHaveText("N");
    // not a picture: «Бренд»'s words, the letter stays
    await file.setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from("not a picture at all") });
    await expect(logo.getByRole("alert")).toHaveText(BR.logoBad);
    await expect(face).toHaveText("N");
    // too big as it is: shrunk in the browser, then taken
    expect(BIG.length).toBeGreaterThan(600_000);
    await file.setInputFiles({ name: "big.png", mimeType: "image/png", buffer: BIG });
    const pic = face.locator("img");
    await expect(pic).toHaveAttribute("src", /^\/api\/salon\/image\/[0-9a-f-]{36}$/);
    await expect(logo.getByRole("alert")).toHaveCount(0);
    expect(await pic.evaluate(async (i: HTMLImageElement) => (await i.decode(), Math.max(i.naturalWidth, i.naturalHeight)))).toBeLessThanOrEqual(512);
    // «Убрать»: back to the letter
    await logo.getByRole("button", { name: W.logoRemove }).click();
    await expect(face).toHaveText("N");
    await expect(pic).toHaveCount(0);
    // the studio's own logo
    await file.setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: LOGO });
    await expect(pic).toHaveAttribute("src", /^\/api\/salon\/image\/[0-9a-f-]{36}$/);
    await pic.evaluate((i: HTMLImageElement) => i.decode());
    const logoSrc = (await pic.getAttribute("src"))!;
    await expect(logo.getByRole("button", { name: W.logoRemove })).toBeVisible();
    await page.getByLabel(W.email, { exact: true }).blur();
    await shot(page, "2-where");
    await next(page).click();

    // 3. hours: Mon–Sat 10–20, and Sunday too
    await page.waitForURL(/step=3$/);
    await stepIs(page, 3);
    await page.getByRole("button", { name: W.hoursDefault }).click();
    await page.locator(".nb-day:visible").nth(6).getByRole("checkbox").check();
    await shot(page, "3-hours");
    await next(page).click();
    await page.waitForURL(/step=4$/);

    // left here, and back: it goes on at step 4; away from the steps the top bar is REMPIRE's again
    await page.goto("/admin");
    await expect(topName(page)).toHaveText("REMPIRE");
    await page.goto(`/admin/new-business/${id}`);
    await stepIs(page, 4);
    await expect(topName(page)).toHaveText("Näidis Ink Studio");

    // 4. services: the ready list for a tattoo studio
    await expect(page.locator(".nb-svc:visible")).toHaveCount(3);
    await expect(page.locator(".nb-svc:visible input").first()).toHaveValue("Консультация");
    await shot(page, "4-services");
    await next(page).click();

    // 5. people: Valentin, who already works at REMPIRE
    await page.waitForURL(/step=5$/);
    await stepIs(page, 5);
    const other = page.locator(".nb-other:visible").filter({ hasText: VALENTIN });
    await expect(other).toContainText("REMPIRE");
    await other.getByRole("button", { name: W.addThis }).click();
    const now = page.locator("section.nb-people:visible").first();
    await expect(now.getByText(VALENTIN)).toBeVisible();
    await expect(now.getByText(W.alsoIn("REMPIRE"))).toBeVisible();
    await shot(page, "5-people");
    // the last field, focused from the top of the page, stops clear of «Назад / Дальше» (its scroll-margin)
    const lastField = page.locator("form:visible .adm-field input:visible").last();
    const foot = page.locator(".nb-foot:visible");
    const clear = async () => {
      const [f, b] = [await lastField.boundingBox(), await foot.boundingBox()];
      expect(f!.y + f!.height).toBeLessThanOrEqual(b!.y);
    };
    await lastField.focus();
    await clear();
    // and scrolled to the end, as on the screen
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await clear();
    await shot(page, "5b-people-end");
    await page.evaluate(() => window.scrollTo(0, 0));
    await next(page).click();

    // 6. check, then «Открыть запись»
    await page.waitForURL(/step=6$/);
    await expect(page.getByRole("heading", { level: 1, name: W.steps[5] })).toBeVisible();
    await hydrated(page);
    const link = await page.getByLabel(W.checkLink).inputValue();
    expect(link).toMatch(/\/naidis-ink-studio$/);
    // on REMPIRE's own booking address, while there is no neutral one (Dim, 18.12.2026)
    if (E2E_SITE_URL) expect(link).toBe(`${E2E_SITE_URL}/naidis-ink-studio`);
    await page.getByRole("button", { name: W.open, exact: true }).click();
    await expect(page.getByText(W.opened)).toBeVisible();
    await expectNoSideScroll(page);
    await shot(page, "6-open");

    // a client, from the link: the studio's own page, its own name, no REMPIRE on it
    // the same phone as the owner's
    const client = await browser.newContext({ ...devices["Pixel 7"], locale: "ru-RU", timezoneId: "Europe/Tallinn" });
    await forScreens(client);
    const cp = await client.newPage();
    await cp.goto(reach(link));
    await cp.waitForURL(/\/naidis-ink-studio\/ru$/);
    await hydrated(cp);
    await expect(cp.locator("body")).not.toContainText(/rempire/i);
    await expect(cp.getByText("Näidis Ink Studio").first()).toBeVisible();
    // the logo from step 2 on its page
    const clientLogo = cp.locator(`img[src="${logoSrc}"]:visible`).first();
    await expect(clientLogo).toBeVisible();
    await clientLogo.evaluate((i: HTMLImageElement) => i.decode());
    await shot(cp, "7-client");
    const manifest = await (await cp.request.get(`${new URL(reach(link)).origin}/naidis-ink-studio/ru/manifest.webmanifest`)).json();
    expect(manifest).toMatchObject({ id: "/naidis-ink-studio/", scope: "/naidis-ink-studio/", short_name: "Näidis Ink Studio" });
    expect(manifest.name).toMatch(/^Näidis Ink Studio/);
    // its icons, drawn from its initial (src/app/[biz]/icon)
    for (const icon of manifest.icons as { src: string }[]) {
      const r = await cp.request.get(`${new URL(reach(link)).origin}${icon.src}`);
      expect(r.status(), icon.src).toBe(200);
      expect(r.headers()["content-type"], icon.src).toMatch(/^image\/png/);
    }

    await cp.getByRole("button", { name: new RegExp(`^${c.cont}`) }).click();
    await expect(cp.getByRole("heading", { level: 1, name: c.chooseServices })).toBeVisible();
    await cp.locator(".svc").first().click();
    await cp.getByRole("button", { name: new RegExp(`^${c.cont}`) }).click();
    // a day three weeks ahead: nobody else's visits there
    const day = tallinnDate(21);
    const label = await cp.evaluate((d) => new Intl.DateTimeFormat("ru-RU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`)), day);
    const month = cp.locator(".cal-month");
    await expect(month).toBeVisible();
    if ((await month.getAttribute("aria-expanded")) !== "true") await month.click();
    const cell = cp.locator(".cal-grid").getByRole("button", { name: label, exact: true });
    for (let i = 0; i < 3 && (await cell.count()) === 0; i++) await cp.getByRole("button", { name: c.nextMonth }).click();
    await cell.click();
    await cp.locator(".slots .slot:not([disabled])").first().click();
    await cp.getByRole("button", { name: new RegExp(`^${c.cont}`) }).click();
    await expect(cp.getByRole("heading", { level: 1, name: c.visitDetails })).toBeVisible();
    const phone = "+37255517001";
    await cp.locator("#f-name").fill("Näidis Klient");
    await cp.locator("#f-phone").fill(phone);
    await cp.locator("#f-consent").click();
    const from = logMark();
    await cp.getByRole("button", { name: c.book, exact: true }).click();
    await passBookingCode(cp, phone, from, c);
    await expect(cp.getByRole("heading", { level: 1, name: c.booked })).toBeVisible();
    await expect(cp.locator("body")).not.toContainText(/rempire/i);
    await shot(cp, "8-booked");
    await client.close();

    // back in the admin: the switch lists both, the studio open
    await page.goto("/admin/more");
    await hydrated(page);
    await page.getByRole("button", { name: new RegExp(AP.row) }).click();
    const again = page.getByRole("dialog", { name: AP.title });
    await expect(again.getByRole("button", { name: /Näidis Ink Studio/ })).toBeVisible();
    await expect(again.getByText(AP.draft)).toHaveCount(0);
    // into the studio: its own name on top, its visit in its journal
    await again.getByRole("button", { name: /Näidis Ink Studio/ }).click();
    await page.waitForURL(/\/admin\/more$/);
    await expect(page.locator(".one-name:visible")).toHaveText("Näidis Ink Studio");
    await rowInset(page);
    await shot(page, "9-in-studio");
    // and on a wide screen
    const narrow = page.viewportSize()!;
    await page.setViewportSize({ width: 1280, height: 900 });
    await rowInset(page);
    await page.setViewportSize(narrow);

    // his card in the studio: «Работает также в» REMPIRE, one person in both
    await page.goto("/admin/staff");
    await hydrated(page);
    await page.locator(`a[href^="/admin/staff/"]:visible`, { hasText: VALENTIN }).first().click();
    const also = page.locator(".sp-also:visible");
    await expect(also.getByRole("heading", { name: "Работает также в" })).toBeVisible();
    await expect(also).toContainText("REMPIRE");
    // the studio's own staff word: «Тату-мастера» back to the list, no «барбер» on his card
    await expect(page.locator(".adm-back:visible")).toHaveText(STAFF_WORDS.tattoo.ru.many);
    await expect(page.locator(".adm-main main:visible")).not.toContainText(/барбер/i);
    await also.scrollIntoViewIfNeeded();
    await shot(page, "10-also-works");

    // «Удалить бизнес» at the foot of «Бренд» (Dim, 18.12: to go through it all again): it has a visit and a client,
    // so its name is typed first; done, the admin is REMPIRE's and the studio is nowhere
    await page.goto("/admin/settings/brand");
    await hydrated(page);
    await page.getByRole("button", { name: W.del.open, exact: true }).click();
    const ask = page.getByRole("alertdialog", { name: W.del.ask("Näidis Ink Studio") });
    await expect(ask).toContainText(W.del.openText(1, 1, 0));
    const go = ask.getByRole("button", { name: W.del.go, exact: true });
    await expect(go).toBeDisabled();
    await ask.getByLabel(W.del.typeName).fill("näidis ink studio");
    await shot(page, "11-delete");
    await go.click();
    await page.waitForURL(/\/admin$/);
    await expect(topName(page)).toHaveText("REMPIRE");
    await page.goto("/admin/more");
    await hydrated(page);
    await page.getByRole("button", { name: new RegExp(AP.row) }).click();
    await expect(page.getByRole("dialog", { name: AP.title }).getByRole("button", { name: /Näidis Ink Studio/ })).toHaveCount(0);
    // REMPIRE's own page shows no such button
    await page.goto("/admin/settings/brand");
    await hydrated(page);
    await expect(page.getByRole("button", { name: W.del.open, exact: true })).toHaveCount(0);
  });

  test("a draft: the link fills as the name is typed, «Дальше» at once never asks the browser's way, «Удалить черновик» starts again", async ({ page }, info) => {
    test.skip(info.project.name !== "android", "one business per run");
    await page.goto("/admin/new-business");
    await hydrated(page);
    await stepIs(page, 1);
    const slug = page.locator('input[name="slug"]');
    // no name: our own words under it, no bubble, still step 1
    await next(page).click();
    await expect(page.locator(".nb .adm-err")).toHaveText(W.nameErr);
    await expect(page.getByLabel(W.name, { exact: true })).toBeFocused();
    await expect(page).toHaveURL(/\/admin\/new-business$/);
    // the link at once, from the name: «test» is this app's own word, so «test-2»
    await page.getByLabel(W.name, { exact: true }).fill("Test");
    await expect(slug).toHaveValue("test-2");
    // the link field: one ring round the whole box, none inside it after the «/» (Dim, 18.12)
    await slug.focus();
    await expect(slug).toHaveCSS("outline-style", "none");
    await expect(page.locator(".adm-field > .nb-link")).toHaveCSS("outline-style", "solid");
    await next(page).click();
    await page.waitForURL(/\/admin\/new-business\/[0-9a-f-]{36}\?step=2$/);
    // «Удалить черновик»: asked once, no name to type (nothing booked), then the steps start from nothing
    await page.getByRole("button", { name: W.del.draft, exact: true }).click();
    const ask = page.getByRole("alertdialog", { name: W.del.ask("Test") });
    await expect(ask).toContainText(W.del.draftText);
    await expect(ask.getByLabel(W.del.typeName)).toHaveCount(0);
    await ask.getByRole("button", { name: W.del.go, exact: true }).click();
    await page.waitForURL(/\/admin$/);
    await page.goto("/admin/new-business");
    await hydrated(page);
    await expect(page.locator(".nb-drafts", { hasText: "Test" })).toHaveCount(0);
    // its link is free again: the same name gives the same link
    await page.getByLabel(W.name, { exact: true }).fill("Test");
    await expect(slug).toHaveValue("test-2");
  });
});
