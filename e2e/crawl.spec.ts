/**
 * The whole app, clicked: every page each login reaches by its links, and
 * every button on it that only opens, switches or shows something. Opt-in:
 *
 *   E2E_CRAWL=yes npm run e2e -- e2e/crawl.spec.ts --project=android
 *   E2E_PROD=yes E2E_CRAWL=yes npm run e2e -- e2e/crawl.spec.ts
 *
 * For each page it records what a person would call broken: the error page
 * (`main[role=alert]`), an uncaught script error, a console error, a
 * request the server answered with 500 or more, a page that scrolls
 * sideways on a phone, a link that answers 404. A button that deletes,
 * sends, issues, cancels or logs out is left alone (SKIP): the specs test
 * those on purpose. Everything runs on the e2e server's fake data.
 *
 * The report: e2e/.out/crawl-<login>-<size>.json, and the test fails with
 * the list of problems.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { devices, expect, test, type Browser, type Page } from "@playwright/test";
import { authFile, E2E_HTTPS_URL, E2E_URL, OUT } from "./env";

test.skip(process.env.E2E_CRAWL !== "yes", "the crawl runs only with E2E_CRAWL=yes");

/** Buttons never pressed: they change or send something for real, or leave the page's login. The language too: in another one these words no longer guard anything. */
const SKIP = /выйти|log out|logi välja|^(русский|eesti|english)$|удал|отключ|включ|сделать основн|обезлич|отправ|выстав|кредит|отменить (визит|выбранн|запис)|аннулир|списа|сбросить|google|скан|камер|фото|войти|получить код|сменить пароль|записаться|сообщить о проблеме/i;
/** Links never followed: they leave the app, end the session or download a file (those are fetched instead). */
const NO_FOLLOW = /logout|signout|\/api\/|\.(csv|xlsx|pdf|ics|vcf)(\?|$)|mailto:|tel:|^https?:\/\/(?!localhost)/i;
const MAX_PAGES = 90;
const MAX_CLICKS = 30;

type Login = { who: string | null; seeds: string[]; within: RegExp };
/** Every admin page without an id (src/app/admin): the menu folds on a wide screen, so its links are not all on the page at once. */
const ADMIN = [
  "/admin",
  "/admin/more",
  "/admin/account",
  "/admin/analytics",
  "/admin/catalogue",
  "/admin/changes",
  "/admin/clients",
  "/admin/dashboard",
  "/admin/invoices",
  "/admin/invoices/desk",
  "/admin/invoices/items",
  "/admin/invoices/new",
  "/admin/invoices/receivers",
  "/admin/invoices/reports",
  "/admin/invoices/reports/receivers",
  "/admin/invoices/settings",
  "/admin/messages",
  "/admin/notifications",
  "/admin/plaque",
  "/admin/records",
  "/admin/reports",
  "/admin/requests",
  "/admin/reviews",
  "/admin/schedule",
  "/admin/services",
  "/admin/settings/brand",
  "/admin/settings/contacts",
  "/admin/settings/online",
  "/admin/staff",
];
const BARBER = ["/b", "/b/week", "/b/time", "/b/money", "/b/more", "/b/sell", "/b/install"];
/** A page that does not exist: it must be reported (404), or the crawl sees nothing. Taken out of the problems after. */
const CONTROL = "/admin/crawl-control-404";
const LOGINS: Login[] = [
  { who: "owner", seeds: [CONTROL, ...ADMIN, "/b/pick"], within: /^\/(admin|b)(\/|$)/ },
  { who: "boss", seeds: [CONTROL, ...ADMIN, ...BARBER], within: /^\/(admin|b)(\/|$)/ },
  { who: "valentin", seeds: ["/b", "/b/week", "/b/time", "/b/money", "/b/more", "/b/sell", "/b/install", "/admin", "/admin/clients", "/admin/invoices"], within: /^\/b(\/|$)/ },
  { who: null, seeds: ["/ru", "/et", "/en", "/ru/about", "/ru/privacy", "/et/about", "/en/privacy", "/b/login", "/admin/login", "/b/install"], within: /^\/(ru|et|en)(\/|$)|^\/(b|admin)\/login$/ },
];
/**
 * `engine`: the project that runs it. Phones and the computer on Chromium (android); the
 * iPad sizes on WebKit (iphone), as an iPad's Safari. «small» is a 360 px Android, the
 * narrowest phone the salon's people use (Dim, 19.12.2026).
 */
const SIZES = [
  { name: "phone", engine: "android", use: devices["Pixel 7"] },
  { name: "small", engine: "android", use: { ...devices["Pixel 7"], viewport: { width: 360, height: 740 }, screen: { width: 360, height: 740 } } },
  { name: "tablet", engine: "iphone", use: devices["iPad Mini"] },
  { name: "tablet-wide", engine: "iphone", use: devices["iPad Mini landscape"] },
  { name: "wide", engine: "android", use: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false } },
];

/** One key per kind of page: ids, tokens and dates become «:x», the query goes. */
const pattern = (p: string) =>
  p
    .split("?")[0]
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id")
    .replace(/\/[A-Za-z0-9_-]{20,}(?=\/|$)/g, "/:token")
    .replace(/\d{4}-\d{2}-\d{2}/g, ":date");

async function settle(page: Page) {
  await page.waitForLoadState("load").catch(() => {});
  // hydrated: every button and link has React's props (e2e/helpers.ts, hydrated)
  await page
    .waitForFunction(
      () => {
        const els = Array.from(document.querySelectorAll("button, a[href], input:not([type=hidden])"));
        return els.length > 0 && els.every((el) => Object.keys(el).some((k) => k.startsWith("__react")));
      },
      undefined,
      { timeout: 15_000 },
    )
    .catch(() => {});
  await page.waitForTimeout(300);
}

/**
 * Reads the page, again on the next document if the page moved on while it was read: a page that sends itself on
 * (the barber app on a wide screen goes to the desk, src/app/b/(app)/wide-own.tsx) or the dev server's own reload
 * after it compiles a new route. The crawl's timing, not the app's (19.12).
 */
async function steady<T>(page: Page, read: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await read();
    } catch (e) {
      if (tries >= 2 || !/Execution context was destroyed|reading 'scrollWidth'|Cannot find context/.test(String(e))) throw e;
      await settle(page);
    }
  }
}

async function crawl(browser: Browser, login: Login, size: (typeof SIZES)[number]) {
  // the iPad on the production build goes through the https front, as the iPhone's specs do: WebKit keeps no Secure
  // login cookie over http, and the crawl would press the login page's buttons on every page (26.12)
  const base = process.env.E2E_PROD === "yes" && size.engine === "iphone" ? E2E_HTTPS_URL : E2E_URL;
  const ctx = await browser.newContext({
    ...size.use,
    baseURL: base,
    ignoreHTTPSErrors: base !== E2E_URL,
    locale: "ru-RU",
    timezoneId: "Europe/Tallinn",
    ...(login.who ? { storageState: authFile(login.who) } : {}),
  });
  const page = await ctx.newPage();
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  const problems: string[] = [];
  const visited: { path: string; status: number; clicks: number; title: string }[] = [];
  let here = "";
  const note = (what: string) => {
    const line = `${here} · ${what}`;
    if (!problems.includes(line)) problems.push(line);
  };
  // WebKit words a request to this same site that a navigation cancelled as «… due to access control checks»: the
  // same origin can never fail an access check, so it is the crawl leaving mid-request (a server action's redirect from
  // /b/pick to /b, 19.12), not the app's error. Another origin's refusal is still reported.
  // The same when the crawl itself leaves a page (goto below) while the app still fetches: WebKit fails the fetch as
  // «Load failed», and Next.js logs «Failed to fetch RSC payload … Falling back to browser navigation» for a link it was
  // loading (a client card's new favourite in the side menu, 19.12). Only in the moment after the crawl's own goto.
  let leftAt = 0;
  const leave = (to: string) => ((leftAt = Date.now()), page.goto(to));
  const cancelled = (text: string) =>
    (text.includes("due to access control checks") && text.includes(new URL(base).host)) ||
    (Date.now() - leftAt < 2_000 && /^Failed to fetch RSC payload for https?:\/\/localhost:\d+\/[\s\S]*TypeError: Load failed/.test(text));
  page.on("pageerror", (e) => {
    if (cancelled(e.message)) return;
    note(`script error: ${e.message.slice(0, 200)}`);
  });
  page.on("console", (m) => {
    // Playwright's trace recorder puts a script into every frame; the letter preview's sandbox (no scripts) refuses it.
    // Not the app's: without the trace the preview logs nothing (26.11).
    if (/^Blocked script execution in 'about:(srcdoc|blank)'/.test(m.text())) return;
    // A letter's pictures come from SITE_URL (src/lib/site.ts). The e2e server sets none, so a local run falls back to
    // the dev server's http://localhost:3400, where nothing answers during e2e; a deployed site always has its own
    // address. The letter preview in «Уведомления» then logs a refused picture: the run's, not the app's (19.12).
    if (m.type() === "error" && /^http:\/\/localhost:3400\//.test(m.location().url)) return;
    if (m.type() === "error" && !cancelled(m.text())) note(`console: ${m.text().slice(0, 200)}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 500) note(`${r.status()} ${new URL(r.url()).pathname}`);
  });

  const queue = [...login.seeds];
  const seen = new Set<string>();
  const fetched = new Set<string>();
  while (queue.length && visited.length < MAX_PAGES) {
    const target = queue.shift()!;
    const key = pattern(target);
    if (seen.has(key)) continue;
    seen.add(key);
    here = target;
    const res = await leave(target).catch((e) => (note(`goto failed: ${String(e).slice(0, 120)}`), null));
    const status = res?.status() ?? 0;
    await settle(page);
    const landed = new URL(page.url()).pathname + new URL(page.url()).search;
    if (login.who && login.within.test(target) && /\/login$/.test(new URL(page.url()).pathname)) note("sent to the login page");
    if (status >= 400) note(`answers ${status}`);
    // the admin's and the barber app's 404 page streams inside the frame, so it answers 200: read its mark
    else if (await page.locator("main[data-not-found]:visible").count()) note("answers 404 (its page, status 200)");
    if (await page.locator("main[role=alert]").count()) note("the error page");

    // sideways scroll, at every size
    {
      const wide = await steady(page, () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth));
      if (wide > 1) note(`scrolls sideways by ${wide}px`);
    }

    // its links: pages to visit, files to fetch
    // a link with «download» is a file whatever its address (the invoices' CSV is /admin/invoices/csv?m=…)
    const links = await steady(page, () => page.$$eval("a[href]", (as) => as.map((a) => ({ h: a.getAttribute("href") ?? "", file: a.hasAttribute("download") }))));
    for (const { h, file } of links) {
      if (!h || h.startsWith("#")) continue;
      const u = new URL(h, page.url());
      if (u.origin !== new URL(base).origin) continue;
      const p = u.pathname + u.search;
      if (file || /\/api\/|\.(csv|xlsx|pdf|ics)(\?|$)/i.test(p)) {
        if (fetched.has(pattern(p)) || /logout|signout/i.test(p)) continue;
        fetched.add(pattern(p));
        const r = await ctx.request.get(p).catch(() => null);
        if (!r || r.status() >= 400) note(`file ${p.split("?")[0]} answers ${r?.status() ?? "nothing"}`);
        continue;
      }
      if (NO_FOLLOW.test(h)) continue;
      if (login.within.test(u.pathname) && !seen.has(pattern(p))) queue.push(p);
    }

    // its buttons, one by one, each once by its words
    const pressed = new Set<string>();
    let clicks = 0;
    for (let round = 0; round < MAX_CLICKS * 2 && clicks < MAX_CLICKS; round++) {
      const buttons = page.locator("button:visible");
      const n = await buttons.count();
      let next = -1;
      let label = "";
      for (let i = 0; i < n; i++) {
        const b = buttons.nth(i);
        const words = ((await b.getAttribute("aria-label").catch(() => null)) || (await b.innerText().catch(() => "")) || "").replace(/\s+/g, " ").trim().slice(0, 60);
        if (!words || pressed.has(words) || SKIP.test(words)) continue;
        if (await b.isDisabled().catch(() => true)) {
          pressed.add(words);
          continue;
        }
        next = i;
        label = words;
        break;
      }
      if (next < 0) break;
      pressed.add(label);
      clicks++;
      here = `${target} [${label}]`;
      await buttons
        .nth(next)
        .click({ timeout: 4_000 })
        .catch((e) => {
          if (!/intercept|not visible|detached|outside of the viewport|Timeout/i.test(String(e))) note(`click failed: ${String(e).slice(0, 120)}`);
        });
      await page.waitForTimeout(400);
      if (await page.locator("main[role=alert]").count()) note("the error page");
      const now = new URL(page.url()).pathname + new URL(page.url()).search;
      if (now !== landed) {
        await leave(target).catch(() => {});
        await settle(page);
      } else {
        await page.keyboard.press("Escape").catch(() => {});
        await page.waitForTimeout(150);
        if (await page.locator("[role=dialog]:visible, [role=alertdialog]:visible").count()) {
          await leave(target).catch(() => {});
          await settle(page);
        }
      }
      here = target;
    }
    visited.push({ path: target, status, clicks, title: await page.title().catch(() => "") });
  }

  const name = `${login.who ?? "client"}-${size.name}`;
  writeFileSync(path.join(OUT, `crawl-${name}.json`), JSON.stringify({ pages: visited, problems }, null, 2));
  await ctx.close();
  return { visited, problems };
}

test.describe.configure({ mode: "serial" });

for (const login of LOGINS) {
  for (const size of SIZES) {
    // the barber's app and the client's pages are for phones first; the wide run is for the admin and the booking on a computer
    if (size.name === "wide" && login.who === "valentin") continue;
    test(`crawl: ${login.who ?? "client"} on a ${size.name}`, async ({ browser }, info) => {
      test.skip(info.project.name !== size.engine, "each size runs once, on its own engine");
      test.setTimeout(60 * 60_000);
      const { visited, problems } = await crawl(browser, login, size);
      console.log(`${login.who ?? "client"} ${size.name}: ${visited.length} pages, ${visited.reduce((s, v) => s + v.clicks, 0)} buttons`);
      // the control page must have been caught, or the crawl is blind
      if (login.seeds.includes(CONTROL)) expect(problems.some((p) => p.startsWith(`${CONTROL} · answers 404`)), problems.join("\n")).toBe(true);
      const real = problems.filter((p) => !p.startsWith(CONTROL));
      expect(real, real.join("\n")).toEqual([]);
    });
  }
}
