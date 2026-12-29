import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { test as base, expect, type APIRequestContext, type APIResponse, type Browser, type Locator, type Page, type TestInfo } from "@playwright/test";
import { ru as A } from "../src/app/admin/copy.ru";
import { ru as B } from "../src/app/b/copy.ru";
import { LOGIN } from "../src/components/login/words";
import { GROUPS, rightDef, type RightKey } from "../src/lib/auth/rights-catalogue";
import { addDays, DEMO, demoWorkday } from "../tools/demo-structure.mjs";
import { authFile, E2E_WHATSAPP_SECRET, SERVER_LOG } from "./env";

/** The login page's words (one set for both apps). */
export const L = LOGIN.ru;
export { A, B, expect };

/**
 * The tests' `test`: `next dev`'s own badge (bottom left) is hidden, as it
 * sits over the bottom bar's «День»; `barber` is this phone's barber.
 */
export const test = base.extend<{ barber: ReturnType<typeof barberOf> }>({
  barber: async ({}, use, info) => use(barberOf(info)),
  page: async ({ page }, use) => {
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        const s = document.createElement("style");
        s.textContent = "nextjs-portal{display:none!important}";
        document.head.append(s);
      });
    });
    await use(page);
  },
});

/**
 * A second phone in the same test: Renat's (or another login's), the same
 * model as this project's. Close its context at the end.
 */
export async function phoneOf(browser: Browser, info: TestInfo, who: string): Promise<Page> {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, locale, timezoneId } = info.project.use;
  const ctx = await browser.newContext({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, locale, timezoneId, baseURL: info.project.use.baseURL, storageState: authFile(who) });
  await ctx.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const s = document.createElement("style");
      s.textContent = "nextjs-portal{display:none!important}";
      document.head.append(s);
    });
  });
  return ctx.newPage();
}

/** The rights page of a login: «Доступ» → «Права» beside its e-mail (src/app/admin/(app)/account/[id]/). */
export async function openRights(owner: Page, email: string): Promise<void> {
  await owner.goto("/admin/account");
  await hydrated(owner);
  await owner.getByRole("link", { name: `${A.rights.open}: ${email}` }).click();
  await owner.waitForURL((u) => /^\/admin\/account\/[0-9a-f-]{36}$/.test(u.pathname));
  await expect(owner.locator("h1:visible", { hasText: A.rights.title })).toBeVisible();
  await hydrated(owner);
}

/**
 * A group on the rights page, opened: from 900px picked in the list on the
 * left, its rights beside it; on a phone opened under its name (round 22).
 * What it returns holds both, the group in the list (its name, counter and
 * switch) and its rights.
 */
export async function rightsGroup(page: Page, group: keyof typeof GROUPS) {
  const head = page.locator(`.rt-gitem[data-group="${group}"]:visible .rt-gtitle`);
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(`.rt-group[data-group="${group}"]:visible`)).toBeVisible();
  return page.locator(`[data-group="${group}"]:visible`);
}

/**
 * What auto-save says, in its one place (Dim, 18.12.2026; autosave.tsx,
 * SaveStatus): the phone's dark bar on top, or beside the title of the card
 * or page from 900px; the one on screen. Empty while nothing is to be said.
 */
export const saveStatus = (page: Page) => page.locator(".adm-savest:visible [role=status]");

/**
 * Just after a change: «Сохранено» for this change. The status goes quiet while the change waits, then speaks;
 * a quick save can be over before the test looks, and the «Сохранено» showing is then already the new one. It
 * stays 8 s (autosave.tsx, UNDO_FOR), so the quiet moment is looked for briefly, never waited out: waiting it
 * out left nothing to read (full run, 18.12.2026, invoices on Android).
 */
export async function savedNow(page: Page, status: Locator = saveStatus(page)): Promise<void> {
  await expect(status)
    .toHaveCount(0, { timeout: 1500 })
    .catch(() => undefined);
  await expect(status).toHaveText(A.saved);
}

/**
 * The rights page saves a change by itself (17.12.2026: no «Сохранить»):
 * wait until the status on top says «Сохранено» and no right is marked
 * «изменено» any more.
 */
export async function saveRights(page: Page): Promise<void> {
  await expect(saveStatus(page)).toHaveText(A.saved);
  await expect(page.locator(".rt:visible .rt-changed")).toHaveCount(0);
}

/**
 * Switch one right of a login on or off on its rights page; it saves by
 * itself (17.12.2026), and this waits for «Сохранено». With
 * it on, its group's switch goes on first. Nothing is saved when it is as
 * asked already.
 */
export async function setRight(owner: Page, email: string, right: RightKey, on: boolean): Promise<void> {
  await openRights(owner, email);
  const def = rightDef(right)!;
  const block = await rightsGroup(owner, def.group);
  const groupSwitch = block.getByRole("switch", { name: A.rights.groupOn(GROUPS[def.group].ru) });
  if (on && def.group !== "single" && !(await groupSwitch.isChecked())) await groupSwitch.check();
  const sw = block.locator(`[data-right="${right}"]`).getByRole("switch");
  if ((await sw.isChecked()) === on) {
    // as asked already; a group switched on just now is not kept either
    return;
  }
  await sw.setChecked(on);
  await saveRights(owner);
}

/**
 * What a barber changes himself, «Сразу» or «С моего ОК». Until 19.11.2026
 * these were Renat's two switches on /admin/requests; now each barber's own
 * login has a right for each (src/lib/barber/requests.ts), so this sets the
 * right of this phone's barber on his rights page.
 * `which`: his time or his prices; `to`: at once («now», the right on) or
 * not («ask», the right off). Off, his time waits for Renat's OK; his
 * prices are not his at all (no request either: Renat, 16.12.2026).
 * A barber starts with his time «now» (Renat, 18.11) and his prices off.
 */
export async function setSwitch(owner: Page, which: "time" | "price", to: "now" | "ask"): Promise<void> {
  const barber = barberOf(base.info());
  await setRight(owner, barber.email, which === "price" ? "services.staff" : "journal.schedule", to === "now");
}

/** Log this file's tests in as this phone's barber. */
export const asBarber = { storageState: async ({}, use: (s: string) => Promise<void>, info: TestInfo) => use(authFile(barberOf(info).slug)) };
/** …or as Renat (the owner). */
export const asOwner = { storageState: authFile("owner") };

export const TZ = "Europe/Tallinn";

/**
 * This phone's barber (playwright.config.ts): Valentin on Android, Jevgeni on the iPhone.
 * `name`: his name and surname, as the demo has him (tools/demo-structure.mjs) and every page shows him.
 */
export function barberOf(info: TestInfo): { slug: string; name: string; email: string } {
  const slug = String(info.project.metadata.barber ?? "valentin");
  const name = (DEMO.staff as { slug: string; name: string }[]).find((s) => s.slug === slug)?.name ?? slug[0].toUpperCase() + slug.slice(1);
  return { slug, name, email: `${slug}@example.test` };
}

/** A demo row's fixed id, as tools/seed-demo.mjs makes it (that file can't be imported here). */
export function demoId(kind: string, slug: string): string {
  const h = createHash("sha256").update(`rempire-demo:${kind}:${slug}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The newest login code the server printed for this address (e2e/server.mjs). */
export function lastCode(email: string): string | null {
  const text = readFileSync(SERVER_LOG, "utf8");
  const marker = `[email:console] to=${email} `;
  const at = text.lastIndexOf(marker);
  if (at < 0) return null;
  const m = /login code: (\d{6})/.exec(text.slice(at, at + 2000));
  return m ? m[1] : null;
}

/**
 * The SMS code for a number the salon has not seen (src/lib/booking-code.ts):
 * the e2e server's console transport prints each SMS to its log
 * («[sms:console] to=+372… segments=1», then the text). `logMark` is where
 * the log ends now; `bookingCode` the newest code to that number after it.
 */
export function logMark(): number {
  return readFileSync(SERVER_LOG, "utf8").length;
}
/** A number as typed («+372 5555 0401») as the server has it: E.164. */
export const e164 = (phone: string) => `+${phone.replace(/\D/g, "")}`;
export function bookingCode(phone: string, from = 0, words = /booking code is (\d{4})/): string | null {
  const text = readFileSync(SERVER_LOG, "utf8").slice(from);
  const marker = `[sms:console] to=${e164(phone)} `;
  let code: string | null = null;
  for (let at = text.indexOf(marker); at >= 0; at = text.indexOf(marker, at + marker.length)) {
    // the header line, then the text on the next one
    const head = text.indexOf("\n", at);
    if (head < 0) break;
    const end = text.indexOf("\n", head + 1);
    const m = words.exec(text.slice(head + 1, end < 0 ? undefined : end));
    if (m) code = m[1];
  }
  return code;
}
/** How many SMS went to that number after `from`. */
export function smsCount(phone: string, from = 0): number {
  return readFileSync(SERVER_LOG, "utf8").slice(from).split(`[sms:console] to=${e164(phone)} `).length - 1;
}

/**
 * The booking code that went by WhatsApp (src/lib/whatsapp.ts): the e2e
 * server prints it «[whatsapp:console] to=+372… template=… wamid=…», then
 * the template's parameters (the code). The newest after `from`.
 */
export function whatsappCode(phone: string, from = 0): { code: string; wamid: string } | null {
  const text = readFileSync(SERVER_LOG, "utf8").slice(from);
  const marker = `[whatsapp:console] to=${e164(phone)} `;
  let out: { code: string; wamid: string } | null = null;
  for (let at = text.indexOf(marker); at >= 0; at = text.indexOf(marker, at + marker.length)) {
    const head = text.indexOf("\n", at);
    if (head < 0) break;
    const end = text.indexOf("\n", head + 1);
    const wamid = /wamid=(\S+)/.exec(text.slice(at, head))?.[1];
    const code = /^(\d{4})\s*$/.exec(text.slice(head + 1, end < 0 ? undefined : end))?.[1];
    if (wamid && code) out = { code, wamid };
  }
  return out;
}
export async function waitWhatsAppCode(phone: string, from: number): Promise<{ code: string; wamid: string }> {
  let out: { code: string; wamid: string } | null = null;
  await expect.poll(() => (out = whatsappCode(phone, from)), { message: `a WhatsApp code to ${phone}` }).not.toBeNull();
  return out!;
}

/** Meta's webhook telling one message's status, signed as Meta signs it (with the e2e server's test secret). */
export async function postWhatsAppStatus(request: APIRequestContext, wamid: string, status: "sent" | "delivered" | "read" | "failed"): Promise<APIResponse> {
  const s: Record<string, unknown> = { id: wamid, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: "37255550000" };
  if (status === "failed") s.errors = [{ code: 131026, title: "Message undeliverable" }];
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "0", changes: [{ field: "messages", value: { messaging_product: "whatsapp", statuses: [s] } }] }] });
  const sig = createHmac("sha256", E2E_WHATSAPP_SECRET).update(body).digest("hex");
  return request.post("/api/webhooks/whatsapp", { headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${sig}` }, data: body });
}

/** Wait for a new code to that number, printed after `from`. */
export async function waitBookingCode(phone: string, from: number): Promise<string> {
  let code: string | null = null;
  await expect.poll(() => (code = bookingCode(phone, from)), { message: `a booking code to ${phone}` }).not.toBeNull();
  return code!;
}
/** The code of «Мои записи» (docs/client-app.md) sent to this number after `from`. */
export async function waitSignInCode(phone: string, from: number): Promise<string> {
  let code: string | null = null;
  await expect.poll(() => (code = bookingCode(phone, from, /your code is (\d{4})/)), { message: `a sign-in code to ${phone}` }).not.toBeNull();
  return code!;
}

/**
 * POST /api/bookings as the booking page does it, through the SMS code when
 * the number is new to the salon (202: the code from the server's log, then
 * the same request with it). The last answer.
 */
export async function postBooking(request: APIRequestContext, key: string, data: Record<string, unknown>): Promise<APIResponse> {
  const from = logMark();
  const first = await request.post("/api/bookings", { headers: { "idempotency-key": key }, data });
  if (first.status() !== 202) return first;
  const code = await waitBookingCode(String(data.phone), from);
  return request.post("/api/bookings", { headers: { "idempotency-key": key }, data: { ...data, code } });
}

/**
 * The booking page after «Записаться» (taken at `from`, a logMark): a number
 * the salon has not seen gets the code step, filled in here with the code
 * the server printed; any other goes straight on. (No code step either when
 * none can be sent: the visit is booked, marked.)
 */
export async function passBookingCode(page: Page, phone: string, from: number, words: { booked: string; codeConfirm: string }): Promise<void> {
  const input = page.locator("#f-code");
  await expect(input.or(page.getByRole("heading", { level: 1, name: words.booked }))).toBeVisible();
  if (!(await input.isVisible())) return;
  // its fourth digit sends the code by itself (Dim, 17.12.2026); «Подтвердить» stays for who prefers it
  await input.fill(await waitBookingCode(phone, from));
}

/** Log in on /b/login by an e-mail code, as a barber does. */
export async function loginByCode(page: Page, email: string): Promise<void> {
  await page.goto("/b/login");
  await hydrated(page);
  await page.getByRole("button", { name: L.tabCode }).click();
  const before = lastCode(email);
  await page.locator('input[name="email"]').fill(email);
  await page.getByRole("button", { name: L.sendCode }).click();
  await expect(page.locator('input[name="code"]')).toBeVisible();
  let code: string | null = null;
  await expect
    .poll(() => {
      code = lastCode(email);
      return code && code !== before ? code : null;
    })
    .not.toBeNull();
  await page.locator('input[name="code"]').fill(code!);
  await page.locator('input[name="code"]').press("Enter");
  await page.waitForURL((u) => !u.pathname.startsWith("/b/login"));
}

/** A date in Tallinn as YYYY-MM-DD, `days` from today. */
export function tallinnDate(days = 0, now = Date.now()): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const [y, m, d] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * The `nth` day from tomorrow on that this demo barber works: a dated shift
 * of his, or his weekly hours (tools/demo-structure.mjs, the salon's own
 * schedule). Each barber has his own days, and some weeks he is away: a
 * test never counts on a weekday, it asks here, and two tests that must not
 * meet on one day ask for two different numbers.
 * The first one is also the second day of his demo visits (seedDemoVisits
 * in tools/seed-demo.mjs): five of them from 10:00 and lunch at 13:00.
 */
export function nextWorkday(slug: string, nth = 1): string {
  let day = tallinnDate(0);
  for (let i = 0; i < nth; i++) day = workdayFrom(slug, addDays(day, 1));
  return day;
}

/** The first day from `date` on (YYYY-MM-DD) that this demo barber works. */
export function workdayFrom(slug: string, date: string): string {
  return demoWorkday(slug, date);
}

/** The page is no wider than the phone: nothing to scroll sideways. */
export async function expectNoSideScroll(page: Page): Promise<void> {
  const r = await page.evaluate(() => {
    const vw = window.innerWidth;
    // the innermost elements that stick out on the right
    const out = Array.from(document.querySelectorAll<HTMLElement>("body *"))
      .filter((el) => el.getBoundingClientRect().right > vw + 0.5 && !Array.from(el.children).some((c) => c.getBoundingClientRect().right > vw + 0.5))
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${el.className} → ${Math.round(el.getBoundingClientRect().right)}px`);
    return { w: document.documentElement.scrollWidth, vw, out };
  });
  expect(r.w, `page is ${r.w}px wide on a ${r.vw}px screen: ${r.out.join("; ")}`).toBeLessThanOrEqual(r.vw);
}

/**
 * Words that do not fit: a line of text wider than the box it stands in, so
 * it is cut or runs under its neighbour (Dim, 28.12.2026: «Длительнос» beside
 * the − on a 360px phone). A text that ends in «…» on purpose is left out,
 * and so are the visits' cards on the grid.
 */
export async function cutTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const text = (n.textContent ?? "").trim();
      let box = n.parentElement;
      if (!text || !box || box.closest("script, style, select, svg, .cal-v, [aria-hidden=true]")) continue;
      while (box && /^(inline|contents)$/.test(getComputedStyle(box).display)) box = box.parentElement;
      if (!box) continue;
      const cs = getComputedStyle(box);
      const b = box.getBoundingClientRect();
      // hidden, for a screen reader only, or shortened on purpose
      if (cs.visibility === "hidden" || b.width < 2 || b.height < 2 || cs.textOverflow === "ellipsis" || cs.webkitLineClamp !== "none") continue;
      const r = document.createRange();
      r.selectNodeContents(n);
      const t = r.getBoundingClientRect();
      if (!t.width) continue;
      const by = Math.max(t.right - b.right, b.left - t.left);
      if (by > 1) out.push(`«${text.slice(0, 40)}» is ${Math.round(by)}px wider than ${box.tagName.toLowerCase()}.${box.className}`);
    }
    return [...new Set(out)];
  });
}

/**
 * A line of words of which only a sliver shows: the tops of its letters at the
 * foot of a box that hides what does not fit (28.12.2026: the services of a
 * 45-minute visit on the owner's calendar). What is scrolled away is not cut.
 */
export async function halfLines(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const text = (n.textContent ?? "").trim();
      const own = n.parentElement;
      if (!text || !own || own.closest("script, style, select, svg, [aria-hidden=true]") || getComputedStyle(own).visibility === "hidden") continue;
      const r = document.createRange();
      r.selectNodeContents(n);
      for (const t of r.getClientRects()) {
        let [top, bottom] = [t.top, t.bottom];
        for (let el: HTMLElement | null = own; el && el !== document.body; el = el.parentElement) {
          const y = getComputedStyle(el).overflowY;
          if (y === "auto" || y === "scroll") break;
          if (y !== "hidden" && y !== "clip") continue;
          const b = el.getBoundingClientRect();
          [top, bottom] = [Math.max(top, b.top), Math.min(bottom, b.bottom)];
        }
        // (a pixel is the air above the letters of the line after the last whole one, or a word for a screen reader only)
        if (t.width > 2 && bottom - top > 1.5 && bottom - top < t.height * 0.6) out.push(`«${text.slice(0, 40)}» shows ${Math.round(bottom - top)} of ${Math.round(t.height)}px (${own.closest("[class]")?.className})`);
      }
    }
    return [...new Set(out)];
  });
}

/**
 * A button's words at its very edge, or off its middle (Dim, 28.12.2026:
 * «Открыть запись» began on the button's own line, as the app-wide button has
 * no padding and takes the text's side from around it). Only a button one can
 * see the shape of, with a border or a ground of its own, and one line of
 * words; one with a picture or a badge is asked for the edge alone.
 */
export async function edgeTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const clear = (c: string) => c === "transparent" || /, 0\)$/.test(c);
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("button, a, [role=button]"))) {
      const cs = getComputedStyle(el);
      const b = el.getBoundingClientRect();
      if (cs.visibility === "hidden" || cs.display === "inline" || b.width < 30 || b.height < 8 || b.height > 72 || el.closest(".cal-v, [aria-hidden=true]")) continue;
      const around = el.parentElement ? getComputedStyle(el.parentElement).backgroundColor : "";
      const framed = (parseFloat(cs.borderLeftWidth) > 0 && !clear(cs.borderLeftColor)) || (!clear(cs.backgroundColor) && cs.backgroundColor !== around);
      if (!framed) continue;
      const lines: DOMRect[] = [];
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const p = n.parentElement!;
        if (!n.textContent?.trim() || getComputedStyle(p).visibility === "hidden" || p.clientWidth === 1) continue;
        const r = document.createRange();
        r.selectNodeContents(n);
        lines.push(...Array.from(r.getClientRects()).filter((q) => q.width > 1));
      }
      if (!lines.length) continue;
      const left = Math.min(...lines.map((q) => q.left)) - b.left;
      const right = b.right - Math.max(...lines.map((q) => q.right));
      const name = `«${(el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 40)}» (${el.className || el.tagName.toLowerCase()}, ${Math.round(b.width)}px wide)`;
      if (left < 4 || right < 4) out.push(`${name}: ${left.toFixed(0)}px and ${right.toFixed(0)}px from its edges`);
      else if (lines.length === 1 && !el.querySelector("svg, img, i, small") && Math.abs(left - right) > 6 && cs.justifyContent !== "space-between") out.push(`${name}: off its middle, ${left.toFixed(0)}px and ${right.toFixed(0)}px`);
    }
    return [...new Set(out)];
  });
}

/**
 * Icons drawn out of their shape: one side given way to a button's padding
 * or a badge (Dim 18.12: the analytics funnel was 6px wide
 * in its 32px button, and read as a dot).
 */
export async function squeezedIcons(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const svg of Array.from(document.querySelectorAll<SVGSVGElement>("svg[width][height]"))) {
      const r = svg.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      if (getComputedStyle(svg).visibility === "hidden" || svg.closest("[aria-hidden=true]:not(svg)")) continue;
      const w = Number(svg.getAttribute("width"));
      const h = Number(svg.getAttribute("height"));
      if (!w || !h) continue;
      // a CSS size that keeps the shape (22 → 20 square) is meant; one side given way is the squeeze
      if (Math.abs(r.width / r.height - w / h) > 0.1) {
        const host = svg.closest<HTMLElement>("button, a, [role=button], label") ?? svg.parentElement;
        out.push(`${host?.tagName.toLowerCase()}.${host?.className} «${(host?.getAttribute("aria-label") || host?.textContent || "").trim().slice(0, 30)}» icon ${w}×${h} drawn ${r.width.toFixed(1)}×${r.height.toFixed(1)}`);
      }
    }
    return out;
  });
}

/**
 * Boxes that scroll by a pixel or two: a scrollbar for nothing (Dim 18.12:
 * one under the «Уведомления» tabs, from a tab's -1px margin). A box that
 * really holds more is not one of them.
 */
export async function strayScrollbars(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const cs = getComputedStyle(el);
      const y = cs.overflowY === "auto" || cs.overflowY === "scroll";
      const x = cs.overflowX === "auto" || cs.overflowX === "scroll";
      if (!x && !y) continue;
      if (!el.clientWidth || !el.clientHeight) continue;
      const dy = el.scrollHeight - el.clientHeight;
      const dx = el.scrollWidth - el.clientWidth;
      if ((y && dy > 0 && dy <= 2) || (x && dx > 0 && dx <= 2)) out.push(`${el.tagName.toLowerCase()}.${el.className} scrolls by ${y && dy > 0 ? `${dy}px down` : `${dx}px across`}`);
    }
    return out;
  });
}

/** Visible buttons, links and fields smaller than WCAG 2.2's minimum target (24 × 24 CSS px). */
export async function smallTargets(page: Page, min = 24): Promise<string[]> {
  return page.evaluate((min) => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, [role=button]"))) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || el.closest("[aria-hidden=true]")) continue;
      if (el instanceof HTMLInputElement && (el.type === "hidden" || el.type === "checkbox")) continue;
      if (r.height < min || r.width < min) out.push(`${el.tagName.toLowerCase()} «${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30)}» ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    return out;
  }, min);
}

/**
 * «Ещё»: «Сотрудники», «Настройки» and «Отчёты» open their pages in a sheet
 * (Dim, 19.12.2026, board «Ещё: how the groups open», A). A group's pages,
 * its sheet opened by its tile and closed again by ✕.
 */
async function groupPages(page: Page, tile: Locator): Promise<string[]> {
  await tile.click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  const rows = (await sheet.locator(".adm-item b").allTextContents()).map((t) => t.trim());
  await sheet.getByRole("button", { name: A.close }).click();
  await expect(sheet).toHaveCount(0);
  return rows;
}

/**
 * Every page «Салон» on «Ещё» offers, in the tiles' order: a group's pages
 * where its tile is, with the group's own name before them when `groups`.
 */
export async function morePages(page: Page, { groups = false } = {}): Promise<string[]> {
  const out: string[] = [];
  const salon = page.locator(".adm-more:visible").getByRole("region", { name: A.more.salonGroup });
  for (const li of await salon.locator(".mo-tiles > li").all()) {
    const tile = li.locator("button.mo-gtile");
    if (await tile.count()) {
      if (groups) out.push(((await tile.locator("b").textContent()) ?? "").trim());
      out.push(...(await groupPages(page, tile)));
    } else out.push(...(await li.locator(".adm-item b").allTextContents()).map((t) => t.trim()));
  }
  return out;
}

/** Tap a page on «Ещё»: its own tile or row, or the row in the sheet of the group that holds it. */
export async function tapMore(page: Page, label: string): Promise<void> {
  const more = page.locator(".adm-more:visible");
  // a group's words under its name («список, график работы») are not its pages
  const own = more.locator(".mo-row:not(.mo-gtile)", { hasText: label });
  if (await own.count()) return own.first().click();
  for (const tile of await more.locator("button.mo-gtile").all()) {
    await tile.click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    // by its words: the row's › is part of its accessible name
    const row = sheet.locator(".adm-item", { has: page.getByText(label, { exact: true }) });
    if (await row.count()) return row.click();
    await sheet.getByRole("button", { name: A.close }).click();
    await expect(sheet).toHaveCount(0);
  }
  throw new Error(`«Ещё» offers no «${label}»`);
}

/**
 * Wait until React answers taps: every button, link and field on the page is
 * hydrated. Before that a tap or typed text is lost, on a phone as here
 * (React has no listeners yet); WebKit shows it more often than Chromium.
 */
export async function hydrated(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const els = Array.from(document.querySelectorAll("button, a[href], input:not([type=hidden])"));
    return els.length > 0 && els.every((el) => Object.keys(el).some((k) => k.startsWith("__react")));
  });
}

/** Nothing moves any more: a sheet comes up in a quarter of a second (admin.css, «how a sheet comes and goes»), and is measured where it stands. */
export async function still(page: Page): Promise<void> {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity));
}

/** The toast or status line after an action. */
export function toast(page: Page) {
  return page.locator(".adm-toast");
}

/** The open sheet (BSheet: role dialog). */
export function sheet(page: Page) {
  return page.getByRole("dialog");
}
