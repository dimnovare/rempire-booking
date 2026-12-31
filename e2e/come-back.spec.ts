import type { Browser, Page } from "@playwright/test";
import { COPY } from "../src/lib/i18n";
import { demoId, expect, hydrated, logMark, passBookingCode, postBooking, tallinnDate, test } from "./helpers";

/**
 * A page left open and looked at again (docs/client-app.md, «A page left
 * open»; stay-fresh.tsx). An app on the home screen stays open for days: a
 * visit the salon cancelled meanwhile must not go on standing there. Each
 * visit here is cancelled somewhere else (its link, in another browser),
 * and the page hears that it is on the screen again.
 *
 * Without a network the page stays as it was; the steps of a booking being
 * made are never touched.
 */
const c = COPY.ru;
const SERVICE = demoId("service", "clip");
const STAFF = demoId("staff", "milena");

/** A visit booked by this browser, by the page's own request: its link. */
async function bookFar(page: Page, phone: string, from: number): Promise<string> {
  const res = await page.request.get(`/api/slots?services=${SERVICE}&staff=${STAFF}&from=${tallinnDate(from)}&days=14`);
  const { days } = (await res.json()) as { days: { s: [number, string, number][] }[] };
  const [at, , extraCents] = days.flatMap((d) => d.s)[0];
  const booked = await postBooking(page.request, `come-back-${phone.replace(/\D/g, "")}-${Date.now()}`, {
    serviceIds: [SERVICE],
    staffId: STAFF,
    startsAt: new Date(at).toISOString(),
    extraCents,
    name: "Come Back Client",
    phone,
    email: "",
    comment: "",
    locale: "ru",
  });
  expect(booked.status()).toBe(201);
  return new URL(((await booked.json()) as { manageUrl: string }).manageUrl, "https://x").pathname;
}

/** The visit cancelled by its link in another browser. */
async function cancelElsewhere(browser: Browser, link: string): Promise<void> {
  const other = await browser.newContext();
  const page = await other.newPage();
  await page.goto(link);
  await hydrated(page);
  await page.getByRole("button", { name: c.cancel }).click();
  await page.getByRole("button", { name: c.cancelYes }).click();
  await expect(page.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);
  await other.close();
}

/** The app is on the screen again (a browser under test never goes to the background by itself). */
const comeBack = (page: Page) => page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));

/** new to the salon (+372 5555 09xx are the demo's own clients): only then does the booking's code sign him in */
const phoneFor = (project: string, n: number) => `+372 5555 04${project === "iphone" ? 6 : 5}${n}`;

test("the visit's page: cancelled meanwhile, it says so; without a network it stays", async ({ page, browser, context }, info) => {
  const link = await bookFar(page, phoneFor(info.project.name, 0), 36);
  await page.goto(link);
  await hydrated(page);
  await expect(page.getByRole("button", { name: c.cancel })).toBeVisible();
  await cancelElsewhere(browser, link);

  // no network: both tries fail, and the visit he can read stays
  await context.setOffline(true);
  await comeBack(page);
  await page.waitForTimeout(4500);
  await expect(page.locator(".vb .vb-when")).toBeVisible();
  await expect(page.getByRole("button", { name: c.cancel })).toBeVisible();
  await context.setOffline(false);

  await comeBack(page);
  await expect(page.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);
  await expect(page.getByRole("button", { name: c.cancel })).toHaveCount(0);
});

test("a visit cancelled a moment ago does not flash on the start; one this device alone remembers comes back", async ({ page, browser, context }, info) => {
  const link = await bookFar(page, phoneFor(info.project.name, 3), 44);
  const remember = () =>
    page.evaluate((url) => localStorage.setItem("rempire-booking:visit", JSON.stringify({ url, start: Date.now() + 864e5, end: Date.now() + 9e7, staffId: "x", services: [] })), link);
  await page.goto("/ru/privacy");
  await remember();
  // its cookie gone: the device's memory is all there is; the card comes as the visit stands, not as remembered
  const jar = await context.cookies();
  await context.clearCookies();
  await page.goto("/ru");
  await expect(page.locator(".next")).toHaveAttribute("href", link);
  await expect(page.locator(".next")).toContainText("Milena");

  await context.addCookies(jar);
  await cancelElsewhere(browser, link);
  await remember();
  await page.addInitScript(() => {
    new MutationObserver(() => document.querySelector(".next") && ((window as unknown as { flashed: boolean }).flashed = true)).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/ru");
  await hydrated(page);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("rempire-booking:visit"))).toBeNull();
  expect(await page.evaluate(() => (window as unknown as { flashed?: boolean }).flashed ?? false)).toBe(false);
});

/**
 * «Back» wakes the page the browser froze (pageshow), as it stood when he left it: Dim's recording of 30.12.2026
 * showed the visit he had just cancelled for a quarter of a second, until the server answered. The browsers under
 * test keep no frozen pages unless asked to, so this one is started for it.
 */
test("back to the start and to «Мои записи» after a cancel or a move: never the visit as it was", async ({ page, baseURL, playwright }, info) => {
  test.skip(info.project.name !== "android", "only Chromium says how to keep frozen pages");
  const { channel } = info.project.use as { channel?: string };
  const browser = await playwright.chromium.launch({ channel, ignoreDefaultArgs: ["--disable-back-forward-cache"] });
  const context = await browser.newContext({ ...playwright.devices["Pixel 7"], baseURL, locale: "ru-RU", timezoneId: "Europe/Tallinn" });
  const p = await context.newPage();
  await p.goto("/ru/privacy");
  const phone = phoneFor(info.project.name, 6);
  await bookFar(p, phone, 50);
  // a phone's network: the server answers late enough to see what stands there until then
  const cdp = await context.newCDPSession(p);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 300, downloadThroughput: -1, uploadThroughput: -1 });

  type Seen = { frames: string[]; frozen: boolean };
  /** From here on, what `sel` says in each frame drawn once the page is back. */
  const watch = (sel: string) =>
    p.evaluate((sel) => {
      const w = window as unknown as { seen: Seen };
      w.seen = { frames: [], frozen: false };
      const frame = () => {
        if (w.seen.frozen) w.seen.frames.push((document.querySelector(sel) as HTMLElement | null)?.innerText.replace(/\s+/g, " ") ?? "");
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      window.addEventListener("pageshow", (e) => (w.seen.frozen = e.persisted));
    }, sel);
  const back = async () => {
    await p.evaluate(() => history.back());
    await p.waitForFunction(() => (window as unknown as { seen?: Seen }).seen?.frozen, undefined, { timeout: 10_000 });
    await p.waitForTimeout(1500);
    return p.evaluate(() => [...new Set((window as unknown as { seen: Seen }).seen.frames)]);
  };

  const cancelHere = async () => {
    await p.getByRole("button", { name: c.cancel }).click();
    await p.getByRole("button", { name: c.cancelYes }).click();
    await expect(p.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);
  };
  const card = p.locator(".next");
  const start = async () => {
    await p.goto("/ru");
    await hydrated(p);
    await expect(card).toBeVisible();
    await watch(".next");
  };

  // cancelled on the visit's page, back to the start; and his page shows its head again
  await start();
  await card.click();
  await cancelHere();
  await expect.poll(() => p.evaluate(() => window.scrollY)).toBe(0);
  expect(await back()).toEqual([""]);

  // cancelled in «Мои записи», back to the start
  await bookFar(p, phone, 50);
  await start();
  await p.locator(".hero-me").click();
  await hydrated(p);
  await p.getByRole("button", { name: c.me.cancel, exact: true }).click();
  await p.getByRole("button", { name: c.cancelYes }).click();
  await expect(p.getByText(c.me.none)).toBeVisible();
  expect(await back()).toEqual([""]);

  // cancelled on the visit's page, back to «Мои записи»: the other visit stays, then none is left
  await bookFar(p, phone, 50);
  await bookFar(p, phone, 52);
  for (const left of [1, 0]) {
    await p.goto("/ru/me");
    await hydrated(p);
    await expect(p.locator(".me-open")).toHaveCount(left + 1);
    const other = left ? await p.locator(".me-when h2").nth(1).innerText() : c.me.none;
    await watch("main .me-title + .blk");
    await p.locator(".me-open").first().click();
    await cancelHere();
    const seen = await back();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain(other);
    await expect(p.locator(".me-open")).toHaveCount(left);
  }

  // moved: the visit's page, «Мои записи» and the start say the new time at once
  await bookFar(p, phone, 50);
  await start();
  const before = await card.locator("b").innerText();
  await p.locator(".hero-me").click();
  await hydrated(p);
  await watch(".me-when h2");
  await p.locator(".me-open").click();
  await hydrated(p);
  await watch(".vb-when");
  await p.locator('a[href$="/move"]').click();
  await p.locator(".slots .slot").nth(4).click();
  await p.getByRole("button", { name: c.moveHere }).click();
  await expect(p.locator(".vb .vb-chip")).toHaveText(c.movedChip);
  const [day, from] = [await p.locator(".vb-date").innerText(), (await p.locator(".vb-time").innerText()).slice(0, 5)];
  expect(before).not.toBe(`${day}, ${from}`);
  await p.evaluate(() => history.back());
  await expect(p).toHaveURL(/\/move$/);
  const page1 = await back();
  expect(page1).toHaveLength(1);
  expect(page1[0]).toContain(`${from} — `);
  expect(await back()).toEqual([`${day}, ${from}`]);
  const page3 = await back();
  expect(page3).toHaveLength(1);
  expect(page3[0]).toContain(`${day}, ${from}`);
  await browser.close();
});

/**
 * The page a cancel leads to takes the place of the one it was made on. After a move the address ends in ?moved=1, and
 * the cancelled visit's page came on top of it: «back» showed the visit as it stood before, with both its buttons, and
 * nothing asked the server again (a real iPhone, 31.12.2026). The same after a cancel on «Вы записаны» itself.
 * `frozen`: the browser keeps the pages he left, as a phone's does.
 */
for (const frozen of [false, true]) {
  test(`cancelled, then «back»${frozen ? " to a page the browser froze" : ""}: the visit is nowhere as if it still stood`, async ({ baseURL, playwright }, info) => {
    test.skip(frozen && info.project.name !== "android", "only Chromium says how to keep frozen pages");
    const { channel, defaultBrowserType } = info.project.use as { channel?: string; defaultBrowserType?: "chromium" | "webkit" };
    const browser = await playwright[defaultBrowserType ?? "chromium"].launch({ channel, ignoreDefaultArgs: frozen ? ["--disable-back-forward-cache"] : [] });
    const context = await browser.newContext({ ...info.project.use, baseURL });
    const p = await context.newPage();
    await p.goto("/ru/privacy");
    const phone = phoneFor(info.project.name, frozen ? 8 : 7);
    const cancelHere = async () => {
      await p.getByRole("button", { name: c.cancel }).click();
      await p.getByRole("button", { name: c.cancelYes }).click();
      await expect(p.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);
    };
    /** «Back», and a moment for what the page then does: nothing of a visit that stands. */
    const backToNothing = async () => {
      await p.evaluate(() => void setTimeout(() => history.back()));
      await p.waitForTimeout(2500);
      await expect(p.getByRole("button", { name: c.cancel })).toHaveCount(0);
      await expect(p.getByRole("link", { name: c.move })).toHaveCount(0);
      await expect(p.getByRole("button", { name: c.moveHere })).toHaveCount(0);
      await expect(p.locator(".slots .slot")).toHaveCount(0);
      await expect(p.getByRole("heading", { level: 1, name: c.booked })).toHaveCount(0);
      await expect(p.locator(".next")).toHaveCount(0);
    };

    // moved, then cancelled: behind it, the page he moved it on, then the start
    const link = await bookFar(p, phone, 54);
    await p.goto("/ru");
    await hydrated(p);
    await p.goto(link);
    await hydrated(p);
    await p.locator('a[href$="/move"]').click();
    await p.locator(".slots .slot").nth(3).click();
    await p.getByRole("button", { name: c.moveHere }).click();
    await expect(p.locator(".vb .vb-chip")).toHaveText(c.movedChip);
    await hydrated(p);
    await cancelHere();
    for (let i = 0; i < 3; i++) await backToNothing();

    // sent back to «Мои записи» with its question open, and cancelled there
    await bookFar(p, phone, 54);
    await p.goto("/ru/me");
    const id = (await p.locator(".me-open").getAttribute("href"))!.split("/").pop();
    await p.goto(`/ru/me?ask=${id}`);
    await hydrated(p);
    await p.getByRole("button", { name: c.me.cancel, exact: true }).click();
    await p.getByRole("button", { name: c.cancelYes }).click();
    await expect(p.getByText(c.me.none)).toBeVisible();
    await p.evaluate(() => void setTimeout(() => history.back()));
    await p.waitForTimeout(2500);
    await expect(p.locator(".me-open")).toHaveCount(0);

    // booked, and cancelled on «Вы записаны»
    await p.goto("/ru");
    await p.goto(`/ru?b=milena&s=${SERVICE}`);
    await hydrated(p);
    await p.locator(".slots .slot").first().click();
    await p.getByRole("button", { name: new RegExp(`^${c.cont}`) }).click();
    await p.locator("#f-name").fill("Come Back Client");
    await p.locator("#f-phone").fill(phone);
    await p.locator("#f-consent").click();
    const from = logMark();
    await p.getByRole("button", { name: c.book, exact: true }).click();
    await passBookingCode(p, phone, from, c);
    await expect(p.getByRole("heading", { level: 1, name: c.booked })).toBeVisible();
    await cancelHere();
    await backToNothing();
    await browser.close();
  });
}

/**
 * A real iPhone opened «Вы записаны» at its bottom in two bookings of three (30 and 31.12.2026). No browser here does
 * that by itself: the page is pushed down as it comes, which the phone's own scroll view did. Once he has touched it,
 * it is his: it stays where he puts it.
 */
test("«Вы записаны» opens at its top, whatever pushed it down as it came; touched, it stays where he leaves it", async ({ page }, info) => {
  const phone = phoneFor(info.project.name, 9);
  for (const touched of [false, true]) {
    await page.goto(`/ru?b=milena&s=${SERVICE}`);
    await hydrated(page);
    await page.locator(".slots .slot").first().click();
    await page.getByRole("button", { name: new RegExp(`^${c.cont}`) }).click();
    await page.locator("#f-name").fill("Come Back Client");
    await page.locator("#f-phone").fill(phone);
    if ((await page.locator("#f-consent").getAttribute("aria-checked")) !== "true") await page.locator("#f-consent").click();
    await page.evaluate(
      ([title, touched]) => {
        const w = window as unknown as { pushed?: number };
        const seen = new MutationObserver(() => {
          if (document.querySelector("h1")?.textContent !== title) return;
          seen.disconnect();
          setTimeout(() => {
            if (touched) window.dispatchEvent(new Event("touchstart"));
            window.scrollTo(0, 300);
            w.pushed = window.scrollY;
          }, 20);
        });
        seen.observe(document.body, { childList: true, subtree: true, characterData: true });
      },
      [c.booked, touched] as const,
    );
    const from = logMark();
    await page.getByRole("button", { name: c.book, exact: true }).click();
    await passBookingCode(page, phone, from, c);
    await expect(page.getByRole("heading", { level: 1, name: c.booked })).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as unknown as { pushed?: number }).pushed ?? 0)).toBeGreaterThan(100);
    await page.waitForTimeout(1000);
    const y = await page.evaluate(() => window.scrollY);
    if (touched) expect(y).toBeGreaterThan(100);
    else expect(y).toBe(0);
  }
});

test("the goodbye after «Добавить в календарь» waits for him to come back from the calendar, and offers it again", async ({ page }, info) => {
  const phone = phoneFor(info.project.name, 4);
  await page.goto(`/ru?b=milena&s=${SERVICE}`);
  await hydrated(page);
  await page.locator(".slots .slot").first().click();
  await page.getByRole("button", { name: new RegExp(`^${c.cont}`) }).click();
  await page.locator("#f-name").fill("Come Back Client");
  await page.locator("#f-phone").fill(phone);
  await page.locator("#f-consent").click();
  const from = logMark();
  await page.getByRole("button", { name: c.book, exact: true }).click();
  await passBookingCode(page, phone, from, c);
  await expect(page.getByRole("heading", { level: 1, name: c.booked })).toBeVisible();

  // the calendar app comes over the page: neither it nor the file is opened here
  await page.evaluate(() => {
    document.addEventListener("click", (e) => (e.target as Element).closest?.("a") && e.preventDefault());
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (window as unknown as { away?: boolean }).away ? "hidden" : "visible" });
  });
  const away = (on: boolean) => page.evaluate((v) => ((window as unknown as { away: boolean }).away = v, void document.dispatchEvent(new Event("visibilitychange"))), on);
  const add = page.getByRole("link", { name: c.addCal });
  const href = await add.getAttribute("href");
  await add.click();
  await away(true);
  const bye = page.getByRole("heading", { level: 1, name: c.byeTitle("Come") });
  await expect(bye).toBeVisible();
  // longer than the goodbye lasts
  await page.waitForTimeout(8000);
  await expect(bye).toBeVisible();
  await away(false);
  await page.waitForTimeout(3000);
  await expect(bye).toBeVisible();
  await expect(page.getByRole("link", { name: c.calAgain[1] })).toHaveAttribute("href", href!);
  // then the start by itself, with the visit on it
  await expect(page.locator(".next")).toBeVisible({ timeout: 8000 });
});

test("the client's pages come whole: no empty frame first", async ({ page }, info) => {
  const link = await bookFar(page, phoneFor(info.project.name, 5), 45);
  for (const path of ["/ru", "/ru/about", "/ru/barber/milena", "/ru/me", "/ru/me/notifications", link, `${link}/move`]) {
    const res = await page.request.get(path);
    expect(res.status(), path).toBe(200);
    // React's marks of a part that comes later
    expect(await res.text(), path).not.toMatch(/id="[BS]:0"/);
  }
});

test("«Ваш визит» on the first screen and «Мои записи» go with a visit cancelled meanwhile", async ({ page, browser }, info) => {
  const phone = phoneFor(info.project.name, 1);
  const second = await bookFar(page, phone, 41);
  const first = await bookFar(page, phone, 40);
  // the card by the visit's own link: the one booked last
  await page.goto("/ru");
  await hydrated(page);
  await expect(page.locator(".next")).toHaveAttribute("href", first);
  await cancelElsewhere(browser, first);
  await comeBack(page);
  await expect(page.locator(".next")).toHaveCount(0);

  // the card of a client signed in: no visit of this browser's own is ahead any more, one of his number is
  await page.goto("/ru");
  await hydrated(page);
  await expect(page.locator(".next")).toHaveAttribute("href", /^\/ru\/me\/visit\/[0-9a-f-]{36}$/);
  const list = await page.context().newPage();
  await list.goto("/ru/me");
  await hydrated(list);
  await expect(list.getByRole("button", { name: c.me.cancel, exact: true })).toHaveCount(1);
  await cancelElsewhere(browser, second);
  await comeBack(page);
  await expect(page.locator(".next")).toHaveCount(0);
  await comeBack(list);
  await expect(list.getByText(c.me.none)).toBeVisible();
});

test("a booking being made stays as it is; «Вы записаны» gives way to the visit's page once it is cancelled", async ({ page, browser }, info) => {
  const phone = phoneFor(info.project.name, 2);
  await page.goto(`/ru?b=milena&s=${SERVICE}`);
  await hydrated(page);
  await page.locator(".slots .slot").first().click();
  await page.getByRole("button", { name: new RegExp(`^${c.cont}`) }).click();
  await page.locator("#f-name").fill("Come Back Client");
  await page.locator("#f-phone").fill(phone);
  await page.locator("#f-consent").click();
  await comeBack(page);
  await page.waitForTimeout(1200);
  await expect(page.locator("#f-name")).toHaveValue("Come Back Client");
  await expect(page.locator("#f-consent")).toHaveAttribute("aria-checked", "true");

  const from = logMark();
  await page.getByRole("button", { name: c.book, exact: true }).click();
  await passBookingCode(page, phone, from, c);
  const booked = page.getByRole("heading", { level: 1, name: c.booked });
  await expect(booked).toBeVisible();
  // as it was: the confirmation stays
  await comeBack(page);
  await page.waitForTimeout(1200);
  await expect(booked).toBeVisible();

  const link = await page.evaluate(() => JSON.parse(localStorage.getItem("rempire-booking:visit") ?? "null").url as string);
  await cancelElsewhere(browser, link);
  await comeBack(page);
  await page.waitForURL((u) => u.pathname === link);
  await expect(page.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);
});
