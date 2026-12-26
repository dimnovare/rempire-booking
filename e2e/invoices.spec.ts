import { readFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page, type TestInfo } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { referenceNumber } from "../src/lib/billing/reference";
import { euroText } from "../src/lib/money";
import { readXlsx } from "../src/lib/xlsx";
import { authFile, OUT } from "./env";
import { A, asOwner, demoId, expect, expectNoSideScroll, hydrated, savedNow, saveStatus, smallTargets, tallinnDate, test, toast } from "./helpers";

/**
 * «Счета» in the invoicing tool's own frame (docs/reference-looks.md; the
 * design boards «Счета, список» and «Счёт, черновик»): the indigo sidebar
 * with the section's six pages and «В салон», the list, «Новый счёт» → the
 * receiver, a draft whose lines are picked from the services and the shop's
 * products or typed, the preview of its PDF, «Выставить и отправить», the
 * banner with its events («Платежи» hidden), a credit invoice and the export.
 *
 * Each phone bills another demo barber, so the runs do not meet; the wide
 * run makes its own receiver («Habe ja Käärid OÜ», no barber, made-up
 * details) and bills only him. The shop is the fake one: demo products.
 * The file the export test downloads lives in the browser's own temporary
 * folder and is gone with it; a preview is read from the answer, never
 * saved.
 */
const I = A.inv;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
// the owner's: «Процент с продаж» after «Товары и услуги» (round 21; it was at the sidebar's foot)
const MENU = [I.menu.desk, I.menu.list, I.menu.receivers, I.menu.items, I.menu.commission, I.menu.reports, I.menu.settings];
const UUID_PAGE = /\/admin\/invoices\/[0-9a-f-]{36}$/;

/** A draft's head, as Isolta's «Инвойс 423»: the number it would get now, «not reserved» beside it in the table. */
async function draftHead(page: Page) {
  await expect(page.getByRole("heading", { level: 1 }).filter({ visible: true })).toHaveText(new RegExp(`^${I.one("")}(TEST-)?DEMO-`));
  await expect(page.locator(".inv-meta:visible")).toContainText(I.notReserved);
  // round 22 (board 16): it says at the top that it is a draft: the pill beside the title, or a phone's first line under the bar
  await expect(page.locator(".iv-state:visible .inv-st, .iv-state-row:visible .inv-st").first()).toHaveText(cap(I.status.draft));
}

const shot = async (page: Page, name: string) => {
  const body = await page.screenshot({ fullPage: true, path: path.join(OUT, "screens", `${test.info().project.name}-inv-${name}.png`) });
  await test.info().attach(`inv-${name}`, { body, contentType: "image/png" });
};
const wideShot = async (page: Page, name: string) => {
  const body = await page.screenshot({ fullPage: true, path: path.join(OUT, "screens", `pc-inv-${name}.png`) });
  await test.info().attach(`pc-inv-${name}`, { body, contentType: "image/png" });
};

// Next keeps the page that was left in the document, hidden: everything is looked for in the page that shows
const lines = (page: Page) => page.locator(".inv-lines:visible .inv-row");
const total = (page: Page) => page.locator(".inv-totals:visible .tot dd");
const banner = (page: Page) => page.locator(".iv-banner:visible");
/** «Инструменты»; a phone has the same items under «⋯» in its bar (round 21). Only one of the two shows. */
const tools = (page: Page) => page.getByRole("button", { name: I.tools }).or(page.getByRole("button", { name: I.more }));
/** A phone's «☰»: the section's pages, from the left. */
async function openPages(page: Page) {
  await page.getByRole("button", { name: I.pages }).click();
  const menu = page.getByRole("dialog", { name: I.pages });
  await expect(menu).toBeVisible();
  return menu.getByRole("navigation", { name: I.title });
}
/** «Показать действия по счёту», opened (it stays open while the page is). */
async function openEvents(page: Page) {
  const chip = banner(page).getByRole("button", { name: I.showEvents });
  if ((await chip.getAttribute("aria-expanded")) !== "true") await chip.click();
  await expect(chip).toHaveAttribute("aria-expanded", "true");
}

/** «Новый счёт» → the one field finds the receiver → his draft. */
async function newInvoiceFor(page: Page, who: string) {
  await page.goto("/admin/invoices");
  await hydrated(page);
  await page.getByRole("button", { name: I.newInvoice }).click();
  await page.waitForURL(/\/admin\/invoices\/new$/);
  await hydrated(page);
  await page.getByRole("combobox", { name: I.searchReceiver }).fill(who);
  // the one field narrows the list to him
  await expect(page.locator(".inv-pick:visible li")).toHaveCount(1);
  await page.locator(".inv-pick:visible button").click();
  await page.waitForURL(UUID_PAGE);
  await hydrated(page);
}

/**
 * A line typed into the new row: a name that is in neither list, and a price. There is no button
 * (17.12.2026): the row is left, and it saves itself; «Сохранено» under the lines says so.
 */
async function typeLine(page: Page, text: string, price: string) {
  const add = page.locator("form.inv-new:visible");
  if (!(await add.count())) await page.getByRole("button", { name: I.addLine }).click();
  await expect(add.getByRole("button", { name: I.saveLine })).toHaveCount(0);
  await add.getByRole("combobox", { name: I.text }).fill(text);
  await add.getByRole("textbox", { name: I.unit }).fill(price);
  await leaveRow(page);
  await expect(add).toHaveCount(0);
  // what the added line did: «Сохранено» on top (autosave.tsx SaveStatus), no longer under the lines
  await expect(saveStatus(page)).toHaveText(A.saved);
}

/** Out of the new row: a tap on the lines' title, which takes no focus. */
const leaveRow = (page: Page) => page.locator(".inv-lines-head:visible h2").click();

/** A line picked from the lists: a few letters, then the offered item from that list. */
async function pickLine(page: Page, letters: string, source: "service" | "product", name: string): Promise<string> {
  const add = page.locator("form.inv-new:visible");
  if (!(await add.count())) await page.getByRole("button", { name: I.addLine }).click();
  await add.getByRole("combobox", { name: I.text }).fill(letters);
  const option = add.locator(`.inv-pick li[data-source="${source}"]`, { hasText: name }).first();
  await expect(option).toBeVisible();
  await expect(option.locator("small")).toHaveText(I.pickFrom[source]);
  // the name reads from the left, the price stands on the right (17.12.2026: the row's number rule had the name right-aligned)
  await expect(option.locator(".n")).toHaveCSS("text-align", "left");
  const price = (await option.locator(".p").innerText()).trim();
  await option.getByRole("button").click();
  // picked: the name and the price are both there, so the line is saved at once
  await expect(add).toHaveCount(0);
  return price;
}

/** The draft's preview as the server gives it: a PDF whose title says it is a draft. */
async function previewTitle(page: Page): Promise<string> {
  const res = await page.request.get(`${new URL(page.url()).pathname}/preview`);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("application/pdf");
  return (await PDFDocument.load(await res.body())).getTitle() ?? "";
}

/**
 * pc-inv-preview.png as a browser with a PDF viewer shows the window: the
 * draft's PDF inside it. The suite's own browser (the headless shell) has
 * no viewer, so the window there offers the PDF by its link; the picture is
 * therefore taken in the full browser, when that one is installed. False if
 * it is not: the caller then keeps the suite's own picture.
 */
async function previewShot(info: TestInfo, draftUrl: string): Promise<boolean> {
  let browser: Browser | null = null;
  try {
    browser = await chromium.launch({ channel: "chromium" });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, baseURL: info.project.use.baseURL, storageState: authFile("owner"), locale: "ru-RU", timezoneId: "Europe/Tallinn" });
    // (`next dev`'s own badge is kept out of the picture, as helpers.ts does for the suite's pages)
    await ctx.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        const s = document.createElement("style");
        s.textContent = "nextjs-portal{display:none!important}";
        document.head.append(s);
      });
    });
    const page = await ctx.newPage();
    await page.goto(draftUrl);
    await hydrated(page);
    await page.getByRole("button", { name: I.preview }).click();
    await page.getByRole("dialog", { name: I.previewTitle }).locator("iframe.inv-preview").waitFor({ state: "visible", timeout: 15_000 });
    // (the viewer draws the page a moment after the frame is there, and says so nowhere)
    await page.waitForTimeout(3000);
    const body = await page.screenshot({ path: path.join(OUT, "screens", "pc-inv-preview.png") });
    await info.attach("pc-inv-preview", { body, contentType: "image/png" });
    return true;
  } catch {
    return false;
  } finally {
    await browser?.close();
  }
}

test.describe("invoices", () => {
  test.use(asOwner);

  test("«Новый счёт» → the receiver: the month's draft with the rent; a typed line; issued; in the list", async ({ page }, info) => {
    const who = info.project.name === "iphone" ? "Slava" : "Valentin";
    await page.goto("/admin/invoices");
    await hydrated(page);
    // the section wears the invoicing tool's indigo, not the lime of the rest: a phone's own dark bar
    // (round 21, board 7) lies over the app's, «☰» the title «+»; «+» is «Новый счёт»
    const top = page.locator(".iv-title:visible");
    await expect(top).toHaveCSS("background-color", "rgb(37, 36, 66)");
    await expect(top.getByRole("heading", { level: 1 })).toHaveText(I.title);
    await expect(page.getByRole("button", { name: I.newInvoice })).toHaveCSS("background-color", "rgb(74, 71, 144)");
    expect((await top.boundingBox())!.y).toBe((await page.locator(".adm-top").boundingBox())!.y);
    // the section's pages: «☰», a panel from the left with all of them and «В салон»
    await expect(page.locator(".sb")).toBeHidden();
    await expect(page.getByRole("navigation", { name: A.sections })).toBeVisible();
    const pages = await openPages(page);
    await expect(pages.getByRole("link")).toHaveText(MENU);
    await expect(pages.getByRole("link", { name: I.menu.list, exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("dialog", { name: I.pages }).getByRole("link", { name: I.toSalon })).toHaveAttribute("href", "/admin");
    await expectNoSideScroll(page);
    await shot(page, "pages-menu");
    await pages.getByRole("link", { name: I.menu.settings }).click();
    await expect(page.getByRole("dialog", { name: I.pages })).toHaveCount(0);
    await page.waitForURL(/\/admin\/invoices\/settings$/);
    await expect(page.getByRole("heading", { level: 1, name: I.menu.settings })).toBeVisible();
    await expectNoSideScroll(page);

    await newInvoiceFor(page, who);
    // a draft: the number it would get, not reserved; the rent is there already
    await draftHead(page);
    await expect(page.locator(".inv-party:visible").nth(1)).toContainText(who);
    // (the rent, and the demo barber's product sales of that month)
    await expect(lines(page).first()).toBeVisible();
    const before = { lines: await lines(page).count(), total: await total(page).innerText() };

    // his share of a sale is a minus; retyped on a phone's number pad, which has no minus key, it stays one
    const share = lines(page).filter({ hasText: I.kind.product }).first().getByLabel(I.unit, { exact: true });
    const was = await share.inputValue();
    expect(was).toMatch(/^-\d/);
    await share.fill("");
    await share.pressSequentially("3,00");
    await expect(share).toHaveValue("-3,00");
    await share.fill(was);
    await share.blur();
    await expect(total(page)).toHaveText(before.total);

    // one more line, typed
    await typeLine(page, "Lisatöö", "25");
    await expect(lines(page)).toHaveCount(before.lines + 1);
    await expect(total(page)).not.toHaveText(before.total);
    await expectNoSideScroll(page);
    await shot(page, "draft");

    // «Посмотреть и отправить счёт»: the draft's PDF first, with no number; only its own button issues
    await page.getByRole("button", { name: I.preview }).click();
    const preview = page.getByRole("dialog", { name: I.previewTitle });
    await expect(preview.locator(".inv-st.st-draft")).toHaveText(cap(I.status.draft));
    expect(await previewTitle(page)).toContain("mustand");
    await expectNoSideScroll(page);
    await preview.getByRole("button", { name: I.issueSend }).click();
    await expect(page.getByRole("status").first()).toBeVisible();
    // (:visible: the list a visitor came from stays in the page, hidden)
    await expect(banner(page).locator(".st-issued")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 }).filter({ visible: true })).toHaveText(/DEMO-\d{4}-\d{4}$/);
    // the PDF is under «Инструменты» now
    await tools(page).click();
    await expect(page.getByRole("menuitem", { name: I.savePdf })).toHaveAttribute("href", /\/pdf\?dl=1$/);
    await page.keyboard.press("Escape");
    await expectNoSideScroll(page);
    await shot(page, "issued");

    // the list has it; the search finds it by the receiver
    await page.goto("/admin/invoices");
    await hydrated(page);
    await page.getByRole("searchbox", { name: I.search }).fill(who);
    await expect(page.locator(".inv-st.st-issued:visible").first()).toBeVisible();
    // a phone: the status as chips with their counts; «Ждут оплаты» keeps it
    const chips = page.getByRole("group", { name: I.statusLabel });
    await expect(chips.getByRole("button")).toHaveText([I.chips[""], I.chips.draft, I.chips.unpaid].map((c) => new RegExp(`^${c} · \\d+$`)));
    await chips.getByRole("button", { name: I.chips.unpaid }).click();
    await expect(chips.getByRole("button", { name: I.chips.unpaid })).toHaveAttribute("aria-pressed", "true");
    const card = page.locator(".iv-cards:visible li").first();
    await expect(card).toContainText(who);
    await expect(card.locator(".inv-st")).toHaveText(cap(I.status.issued));
    await expect(card.locator("small")).toContainText(`${I.lcols.due}: `);
    // a second chip adds its status, any of them (Dim 19.12); tapped again it goes; «Все» is pressed only with none
    const chip = (c: string) => chips.getByRole("button", { name: new RegExp(`^${c} · `) });
    await chip(I.chips.draft).click();
    await expect(chip(I.chips.draft)).toHaveAttribute("aria-pressed", "true");
    await expect(chip(I.chips.unpaid)).toHaveAttribute("aria-pressed", "true");
    await expect(chip(I.chips[""])).toHaveAttribute("aria-pressed", "false");
    await chip(I.chips.draft).click();
    await expect(chip(I.chips.draft)).toHaveAttribute("aria-pressed", "false");
    await expect(chip(I.chips.unpaid)).toHaveAttribute("aria-pressed", "true");
    // the rest of the filters in a sheet behind the funnel alone: no word on it, «Фильтры» its name and tooltip, the field's
    // 56px square; nothing set there yet (the status is a chip), so no badge (Dim's review of board 18)
    const funnel = page.getByRole("button", { name: I.filterBtn(0), exact: true });
    await expect(funnel).toHaveText("");
    await expect(funnel).toHaveAttribute("title", I.filterBtn(0));
    expect(await funnel.evaluate((el) => [el.getBoundingClientRect().width, el.getBoundingClientRect().height].map(Math.round))).toEqual([56, 56]);
    await funnel.click();
    const filters = page.getByRole("dialog", { name: I.filterBtn(0) });
    // the statuses as ticks, «Ждут оплаты» ticked from its chip
    await expect(filters.getByRole("group", { name: I.statusLabel }).getByRole("checkbox", { name: I.filters.unpaid, exact: true })).toBeChecked();
    await expect(filters.getByRole("combobox", { name: I.period })).toBeVisible();
    await expectNoSideScroll(page);
    await shot(page, "list-filters");
    await filters.getByRole("button", { name: new RegExp(`^${I.showN(0).replace("0", "\\d+")}$`) }).click();
    await expect(filters).toHaveCount(0);
    // «Сводка» and the export: under «⋯»
    await page.getByRole("button", { name: I.more }).click();
    await expect(page.getByRole("menu", { name: I.more }).getByRole("menuitem")).toHaveText([I.summary, new RegExp(`^${I.exportXlsx}`)]);
    await page.keyboard.press("Escape");
    await expectNoSideScroll(page);
    await shot(page, "list");

    // pressed again for him: the month is invoiced, so it is an empty free invoice
    await newInvoiceFor(page, who);
    await expect(lines(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: I.preview })).toBeDisabled();
    // thrown away, so the next run starts clean
    await tools(page).click();
    await page.getByRole("menuitem", { name: I.discard }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: I.discard }).click();
    await page.waitForURL(/\/admin\/invoices$/);
  });

  test("«Рабочий стол» on a phone: the section's bar and «☰» stay, the blocks one under another", async ({ page }) => {
    await page.goto("/admin/invoices/desk");
    await hydrated(page);
    // the app's tabs, and the section's own bar: on a phone its «☰» is the way to the section's pages
    await expect(page.getByRole("navigation", { name: A.sections })).toBeVisible();
    await expect((await openPages(page)).getByRole("link", { name: I.menu.desk })).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: I.pages })).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: I.menu.desk })).toHaveCount(1);
    await expect(page.locator(".iv-tile:visible")).toHaveCount(5);
    // one column: the figures, the tiles, the month's card, the unpaid ones, the events, each as wide as the column
    const col = await page.locator(".iv-desk:visible").evaluate((el) => {
      const w = (s: string) => Math.round(el.querySelector(s)!.getBoundingClientRect().width);
      const top = (s: string) => el.querySelector(s)!.getBoundingClientRect().top;
      return {
        same: new Set([w(".iv-desk-main"), w(".iv-plan"), w(".iv-desk-card.is-unpaid"), w(".iv-desk-card.is-events")]).size,
        order: top(".iv-desk-main") < top(".iv-plan") && top(".iv-plan") < top(".is-unpaid") && top(".is-unpaid") < top(".is-events"),
        stats: new Set([...el.querySelectorAll(".iv-stat")].map((s) => Math.round(s.getBoundingClientRect().left))).size,
        tilesPerRow: [...el.querySelectorAll(".iv-tile")].filter((t, _, a) => t.getBoundingClientRect().top === a[0].getBoundingClientRect().top).length,
      };
    });
    expect(col).toEqual({ same: 1, order: true, stats: 1, tilesPerRow: 2 });
    await expectNoSideScroll(page);
    await shot(page, "desk");
  });

  test("a barber's month on a phone (the board «Расчёт барбера»): the sum line by line, the month's invoice, the sales by day; «⋯» → «Сторно» asks first", async ({ page }) => {
    const BM = I.bm;
    // without ?m it is the month being invoiced, the one before this: the demo seeds Slava two sales in it, on the 5th and the 6th
    const thisMonth = tallinnDate(0).slice(0, 7);
    const [y, mo] = thisMonth.split("-").map(Number);
    const m = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
    const mi = Number(m.slice(5, 7)) - 1;
    const slava = demoId("staff", "slava");
    const PASTE = "Demo Grooming Matte Paste 100 ml × 1";
    await page.goto(`/admin/invoices/barber/${slava}`);
    await hydrated(page);
    const main = page.locator("main.iv-bm:visible");
    // the head: back to «Отчёты» of that month, his name, his company and his rent
    await expect(main.locator(".iv-bm-back")).toHaveAttribute("href", `/admin/invoices/reports?m=${m}`);
    await expect(main.locator(".iv-top h1")).toContainText("Slava");
    await expect(main.locator(".iv-top h1 small")).toHaveText(`Näidis FIE (Slava) · ${BM.rentMonth("380,00 €")}`);
    // the months keep their places: ‹ the one before · this one · the next, a link until this month
    const months = main.getByRole("navigation", { name: I.grans.month });
    await expect(months.locator("h2")).toHaveText(`${cap(BM.months[mi])} ${m.slice(0, 4)}`);
    await expect(months.getByRole("link").last()).toHaveAttribute("href", `/admin/invoices/barber/${slava}?m=${thisMonth}`);

    // «К оплате REMPIRE за …»: the big sum, the sum line by line, «Итого» the same; then where the money stands
    const owe = main.locator(".iv-bm-owe");
    await expect(owe.getByRole("heading", { level: 2 })).toHaveText(BM.owedFor(BM.monthsFor[mi]));
    const dts = owe.locator(".iv-bm-dl dt");
    // the rent, what he took, his share off, the total; what the clients paid is REMPIRE's already, so it is under the sum
    await expect(dts).toHaveCount(4);
    await expect(dts.first()).toHaveText(BM.rent);
    await expect(dts.nth(2)).toHaveClass(/is-ok/);
    await expect(dts.last()).toHaveText(BM.total);
    await expect(owe.locator(".iv-bm-where dt").first()).toHaveText(BM.client(2));
    const cents = (t: string) => Number(t.replace(/[^\d,−-]/g, "").replace("−", "-").replace(",", ""));
    const rows = (await owe.locator(".iv-bm-dl dd").allInnerTexts()).map(cents);
    expect(rows[0] + rows[1] + rows[2]).toBe(rows[3]);
    await expect(owe.locator(".iv-bm-dl dd.tot")).toHaveText((await owe.locator(".iv-bm-owe-head p").innerText()).trim());
    await expect(owe.locator(".iv-bm-where dt", { hasText: BM.open("") })).toHaveCount(1);
    await expect(owe.locator(".iv-bm-where dt", { hasText: BM.unbilled("") })).toHaveCount(1);
    // the month's invoice (or that there is none yet); the stack is one column on a phone
    await expect(main.locator(".iv-bm-inv > h2")).toHaveText(BM.invoiceFor(BM.monthsFor[mi]));
    const [oweBox, invBox] = [await owe.boundingBox(), await main.locator(".iv-bm-inv").boundingBox()];
    expect(invBox!.y).toBeGreaterThan(oweBox!.y + oweBox!.height - 1);

    // the sales by day, the newest first; the usual state («в магазине») has no tag
    const sales = main.locator(".iv-bm-sales");
    await expect(sales.getByRole("heading", { level: 2 })).toHaveText(BM.salesFor(BM.monthsFor[mi]));
    await expect(sales.locator(".iv-bm-dayh b").first()).toHaveText(BM.day(`${m}-06`));
    await expect(sales.locator(".iv-bm-dayh span").first()).toHaveText(BM.dayHead(1, "24,90 €"));
    const sale = sales.locator(".iv-bm-sale", { hasText: PASTE }).first();
    await expect(sale.locator("small")).toHaveText(`${I.mode.client} · ${BM.barber("3,41 €")}`);
    await expect(sale.locator(".adm-tag")).toHaveCount(0);

    // touch targets: 44px; nothing scrolls sideways
    const small = await main.evaluate((el) =>
      [...el.querySelectorAll<HTMLElement>(".iv-bm-back, .iv-bm-months .iv-btn, .iv-bm-inv > .iv-btn, .iv-bm-more")]
        .map((b) => b.getBoundingClientRect())
        .filter((r) => r.width > 0 && (r.height < 44 || r.width < 44))
        .map((r) => `${Math.round(r.width)}×${Math.round(r.height)}`),
    );
    expect(small).toEqual([]);
    await expectNoSideScroll(page);
    await shot(page, "barber-month");

    // «⋯» names the sale and opens a sheet from the bottom; «Сторно» is in red and asks first
    await sale.getByRole("button", { name: BM.acts(PASTE) }).click();
    const sheet = page.getByRole("dialog", { name: PASTE });
    const item = sheet.getByRole("menuitem", { name: BM.reverseItem });
    await expect(item).toHaveCSS("color", "rgb(217, 45, 32)");
    await expectNoSideScroll(page);
    await shot(page, "barber-month-sheet");
    await item.click();
    await expect(sheet).toHaveCount(0);
    const ask = page.getByRole("alertdialog", { name: I.reverse });
    await expect(ask).toContainText(I.reverseAsk);
    await expect(ask).toContainText(`${PASTE} · 24,90 €`);
    await expect(ask.getByRole("textbox", { name: I.reverseNote })).toBeVisible();
    await ask.getByRole("button", { name: A.cancel }).click();
    await expect(ask).toHaveCount(0);
    // cancelled: nothing taken back
    await expect(sale.locator(".adm-tag")).toHaveCount(0);

    // this month: the next one is greyed, not a link
    await months.getByRole("link").last().click();
    await page.waitForURL((u) => u.search === `?m=${thisMonth}`);
    await hydrated(page);
    await expect(page.locator(".iv-bm-months:visible [aria-disabled='true']")).toBeVisible();
    await expect(page.locator(".iv-bm-months:visible h2")).toHaveText(`${cap(BM.months[mo - 1])} ${y}`);

    // his older invoices: his receiver's page, opened on «Счета»
    await page.locator(".iv-bm-older:visible a").click();
    await page.waitForURL(/\/admin\/invoices\/receivers\/[0-9a-f-]{36}\?tab=invoices$/);
    await hydrated(page);
    await expect(page.getByRole("tab", { name: I.rcv.tabs.invoices })).toHaveAttribute("aria-selected", "true");
  });

  test.describe("on a wide screen", () => {
    test.use({ viewport: { width: 1440, height: 900 } });
    test.describe.configure({ mode: "serial" });
    test.beforeEach(({}, info) => {
      test.skip(info.project.name !== "android", "one wide run is enough");
    });

    const RECEIVER = "Habe ja Käärid OÜ";
    const EMAIL = "arved@example.test";
    const PHONE = "+372 5000 0042";
    const side = (page: Page) => page.locator(".sb.iv-side");
    const sideNav = (page: Page) => side(page).getByRole("navigation", { name: I.title });

    test("the section's own frame: the indigo sidebar with its pages; «В салон» goes back to the journal", async ({ page }) => {
      await page.goto("/admin/invoices");
      await hydrated(page);
      // indigo in place of the salon's sidebar, as wide as it (220px, Dim 20.11: it must not grow): no month, no tiles, no menu of sections
      expect(await side(page).evaluate((el) => [el.getBoundingClientRect().width, getComputedStyle(el).backgroundColor])).toEqual([220, "rgb(49, 46, 107)"]);
      // the head and the rows are the salon's: 48px and 40px
      expect((await side(page).locator(".iv-brand").boundingBox())!.height).toBe(48);
      expect((await sideNav(page).getByRole("link").first().boundingBox())!.height).toBe(40);
      await expect(page.locator(".sb-month, .sb-tiles, .sb-menu")).toHaveCount(0);
      await expect(side(page).locator(".iv-brand")).toContainText("REMPIRE");
      await expect(sideNav(page).getByRole("link")).toHaveText(MENU);
      const here = sideNav(page).getByRole("link", { name: I.menu.list, exact: true });
      await expect(here).toHaveAttribute("aria-current", "page");
      await expect(here).toHaveCSS("background-color", "rgb(37, 36, 66)");
      expect(await here.evaluate((el) => [el.getBoundingClientRect().height, getComputedStyle(el).borderRadius])).toEqual([40, "8px"]);
      // the page: the lilac-grey ground and the white 88px bar with the title and its buttons
      await expect(page.locator("body")).toHaveCSS("background-color", "rgb(243, 243, 247)");
      const bar = page.locator(".iv-top:visible");
      expect(await bar.evaluate((el) => [el.getBoundingClientRect().height, getComputedStyle(el).backgroundColor])).toEqual([88, "rgb(255, 255, 255)"]);
      await expect(bar.getByRole("heading", { level: 1 })).toHaveCSS("font-size", "28px");
      await expect(bar.locator(".iv-acts").getByRole("button")).toHaveText([I.newInvoice, I.summary, I.tools]);
      // «☰», «+», «⋯» and the status chips are a phone's
      await expect(page.locator(".iv-bar-btn:visible, .iv-stchips:visible, .iv-dock:visible")).toHaveCount(0);
      // full width (round 21: no 1344px box): the list's toolbar is one row, as wide as the page's body
      const row = await page.locator(".iv-tools:visible").evaluate((el) => {
        const tops = new Set([...el.querySelectorAll(".iv-field, .iv-range")].filter((x) => x.getBoundingClientRect().width > 0).map((x) => Math.round(x.getBoundingClientRect().top)));
        return { rows: tops.size, width: Math.round(el.getBoundingClientRect().width) };
      });
      expect(row).toEqual({ rows: 1, width: 1440 - 220 - 64 });
      await expectNoSideScroll(page);

      // «Рабочий стол», as the tool's own dashboard (docs/isolta-pages.md, part D); round 22 (board 16): with the white
      // bar and its title as the section's other pages, and the five tiles sharing one row
      await sideNav(page).getByRole("link", { name: I.menu.desk }).click();
      await page.waitForURL(/\/admin\/invoices\/desk$/);
      await hydrated(page);
      await expect(sideNav(page).getByRole("link", { name: I.menu.desk })).toHaveAttribute("aria-current", "page");
      const desk = page.locator(".iv-desk:visible");
      await expect(desk).toBeVisible();
      const deskBar = page.locator(".iv-top:visible");
      expect(await deskBar.evaluate((el) => [el.getBoundingClientRect().height, getComputedStyle(el).backgroundColor])).toEqual([88, "rgb(255, 255, 255)"]);
      await expect(deskBar.getByRole("heading", { level: 1 })).toHaveText(I.menu.desk);
      await expect(page.getByRole("heading", { level: 1, name: I.menu.desk })).toHaveCount(1);
      await expect(page.locator(".iv-stat:visible > b")).toHaveText([I.desk.thisMonth, I.desk.lastMonth, I.desk.overdue]);
      await expect(page.locator(".iv-tile:visible")).toHaveText([I.newInvoice, I.desk.showInvoices, I.desk.report, I.desk.newReceiver, I.desk.showReceivers]);
      const tiles = await page.locator(".iv-tiles:visible").evaluate((el) => {
        const box = el.getBoundingClientRect();
        const t = [...el.children].map((c) => c.getBoundingClientRect());
        return { rows: new Set(t.map((x) => Math.round(x.top))).size, left: Math.round(box.right - t[t.length - 1].right) };
      });
      expect(tiles).toEqual({ rows: 1, left: 0 });
      await expect(page.locator(".iv-tile:visible").nth(2)).toHaveAttribute("href", "/admin/invoices/reports");
      const plan = page.locator(".iv-plan:visible");
      await expect(plan.getByRole("heading", { level: 2 })).toHaveText(/^Счета барберам за \S+ \d{4}$/);
      await expect(plan.getByRole("link", { name: I.desk.openMonth })).toHaveAttribute("href", /^\/admin\/invoices\/reports\?m=\d{4}-\d{2}$/);
      const unpaid = page.getByRole("region", { name: I.desk.unpaid });
      await expect(unpaid.locator("thead th")).toHaveText([I.lcols.receiver, I.lcols.due, I.desk.total]);
      await expect(unpaid.getByRole("link", { name: I.desk.all, exact: true })).toHaveAttribute("href", /^\/admin\/invoices\?status=(overdue|issued)$/);
      await expect(unpaid.locator(".iv-due-foot")).toContainText(/^Итого: /);
      await expect(page.getByRole("region", { name: I.desk.events })).toBeVisible();
      // the measures, at 1440: the sidebar is 220, so the column is 1220 − 2 × 32 = 1156 (the tool's is 1041 at 1365)
      const m = await desk.evaluate((el) => {
        const q = (s: string) => el.querySelector(s)!;
        const all = (s: string) => [...el.querySelectorAll(s)];
        const box = (e: Element) => e.getBoundingClientRect();
        const cs = (e: Element) => getComputedStyle(e);
        const font = (e: Element) => [cs(e).fontWeight, cs(e).fontSize, cs(e).lineHeight];
        const d = box(el);
        // the top of the stack's content, under its 24px
        const t0 = d.top + parseFloat(cs(el).paddingTop);
        const head = q(".iv-desk-head");
        const logo = q(".iv-desk-logo");
        const stats = all(".iv-stat").map(box);
        const tiles = all(".iv-tile").map((t) => ({ b: box(t), ico: box(t.querySelector(".ico")!), txt: box(t.querySelector(".txt")!) }));
        const main = box(q(".iv-desk-main"));
        const plan = q(".iv-plan");
        const btn = box(plan.querySelector(".iv-btn")!);
        const [left, right] = all(".iv-desk-row3 > section").map(box);
        const th = all(".iv-due th").map((t) => Math.round(box(t).width));
        // a due day and a sum are never cut in their 100px
        const whole = all(".iv-due tbody td:not(:first-child):not(.is-empty)").every((td) => td.scrollWidth <= td.clientWidth);
        return {
          ground: cs(document.body).backgroundColor,
          pad: [cs(el).paddingTop, cs(el).paddingLeft, cs(el).rowGap],
          column: Math.round(d.width - 64),
          head: { top: Math.round(box(head).top - t0), h: Math.round(box(head).height), logo: [box(logo).width, box(logo).height, cs(logo).borderRadius, cs(logo).backgroundColor], name: font(q(".iv-desk-head b")), mail: font(q(".iv-desk-head > div > span")) },
          statTop: Math.round(stats[0].top - t0),
          stats: stats.map((s) => [Math.round(s.width), Math.round(s.height)]),
          statGap: Math.round(stats[1].left - stats[0].right),
          caption: [cs(q(".iv-stat > b")).textAlign, cs(q(".iv-stat > b")).fontSize, cs(q(".iv-stat > b")).letterSpacing],
          statShadow: cs(q(".iv-stat")).boxShadow,
          tiles: tiles.map((t) => [Math.round(t.b.width), Math.round(t.b.height)]),
          tileRows: [...new Set(tiles.map((t) => Math.round(t.b.top - t0)))],
          tileGap: [Math.round(tiles[1].b.left - tiles[0].b.right), Math.round(tiles[4].b.left - tiles[3].b.right)],
          chip: [tiles[0].ico.width, tiles[0].ico.height, Math.round(tiles[0].ico.top - tiles[0].b.top)],
          label: [Math.round(tiles[0].txt.height), Math.round(tiles[0].txt.top - tiles[0].b.top)],
          plan: { w: box(plan).width, h: Math.round(box(plan).height), main: Math.round(main.height), gap: Math.round(box(plan).left - main.right), band: box(plan.querySelector(".iv-plan-head")!).height, btn: [btn.height, cs(plan.querySelector(".iv-btn")!).backgroundColor, Math.round(box(plan).bottom - btn.bottom)] },
          row3: { w: [Math.round(left.width), Math.round(right.width)], gap: Math.round(right.left - left.right), same: left.height === right.height, tall: left.height >= 298, top: Math.round(left.top - main.bottom) },
          th,
          whole,
        };
      });
      expect(m).toEqual({
        ground: "rgb(243, 243, 247)",
        pad: ["24px", "32px", "24px"],
        column: 1156,
        head: { top: 0, h: 56, logo: [56, 56, "10%", "rgb(229, 248, 255)"], name: ["700", "20px", "20px"], mail: ["400", "16px", "14px"] },
        // row 2 under the 56px head and 24px; 1156 − 24 − 336 = 796 for the figures and the tiles, three each, 16px apart
        statTop: 80,
        stats: [
          [255, 104],
          [255, 104],
          [255, 104],
        ],
        statGap: 16,
        caption: ["center", "12px", "1px"],
        statShadow: "rgba(18, 63, 99, 0.08) 0px 4px 16px -1px, rgba(18, 63, 99, 0.24) 0px 0px 1px 0px",
        // round 22 (board 16): the five share one row, 16px apart: (796 − 4 × 16) / 5 = 146 (was three a row, 3 + 2)
        tiles: Array(5).fill([146, 126]),
        tileRows: [80 + 104 + 24],
        tileGap: [16, 16],
        chip: [32, 32, 26],
        label: [40, 61],
        // (with one row of tiles the month's card is the taller, 264px, and the column beside it stretches to it)
        plan: { w: 336, h: 264, main: 264, gap: 24, band: 88, btn: [40, "rgb(49, 46, 107)", 24] },
        // 5/12 and 7/12 of the column, as the tool's grid makes them: (1156 + 24) × 5/12 − 24
        row3: { w: [468, 664], gap: 24, same: true, tall: true, top: 24 },
        th: [m.th[0], 100, 100],
        whole: true,
      });
      await expect(plan.locator(".iv-plan-body")).toContainText(/^\d+ барбер\S* получа\S+ счёт каждый месяц\. /);
      // a figure lifts under the pointer, as the tool's do
      await page.locator(".iv-stat.is-month:visible").hover();
      await expect(page.locator(".iv-stat.is-month:visible")).toHaveCSS("box-shadow", "rgba(18, 63, 99, 0.24) 0px 4px 16px -1px, rgba(18, 63, 99, 0.32) 0px 0px 1px 0px");
      await expectNoSideScroll(page);
      // (the pointer away, so the picture shows the cards at rest)
      await page.mouse.move(0, 0);
      await expect(page.locator(".iv-stat.is-month:visible")).toHaveCSS("background-color", "rgb(255, 255, 255)");
      await wideShot(page, "desk");
      // a figure opens the list filtered the same way
      await page.locator(".iv-stat.is-late:visible").click();
      await page.waitForURL(/\/admin\/invoices\?status=overdue$/);
      await hydrated(page);
      // the status menu says it: «Статус: Просроченные»
      await expect(page.getByRole("button", { name: `${I.statusLabel}: ${I.filters.overdue}`, exact: true })).toBeVisible();

      // the two old tab addresses lead to where their content went
      await page.goto("/admin/invoices/month?m=2026-10");
      await page.waitForURL(/\/admin\/invoices\/reports\?m=2026-10$/);
      await expect(page.locator(".adm-inv-table:visible, .iv-empty:visible").first()).toBeVisible();
      await expect(sideNav(page).getByRole("link", { name: I.menu.reports })).toHaveAttribute("aria-current", "page");
      await page.goto("/admin/invoices/company");
      await page.waitForURL(/\/admin\/invoices\/settings$/);
      await hydrated(page);
      await expect(page.getByRole("heading", { level: 2, name: I.company })).toBeVisible();
      await expectNoSideScroll(page);
      await wideShot(page, "settings");

      // «В салон»: the journal, and the salon's own sidebar again
      await side(page).getByRole("link", { name: I.toSalon }).click();
      await page.waitForURL(/\/admin$/);
      await expect(page.locator(".sb.iv-side")).toHaveCount(0);
      expect(await page.locator(".sb").evaluate((el) => [el.getBoundingClientRect().width, getComputedStyle(el).backgroundColor])).toEqual([220, "rgb(34, 34, 46)"]);
      await expect(page.locator("body")).toHaveCSS("background-color", "rgb(247, 249, 252)");
    });

    test("the list is a table, the invoice one sheet with the lines as rows", async ({ page }) => {
      await newInvoiceFor(page, "Jevgeni");
      await expect(page.locator(".inv-row-head:visible")).toBeVisible();
      await expect(page.locator(".inv-meta:visible")).toBeVisible();
      // round 22 (board 16): the state and whose it is beside the title; the receiver's card right under the
      // sender; «Цена за единицу» on one line; the discount says it is in euros
      await expect(page.locator(".iv-top:visible .iv-state .inv-st")).toHaveText(cap(I.status.draft));
      await expect(page.locator(".iv-top:visible .iv-line")).toHaveText(/^Jevgeni Hair( · \S+ \d{4})?$/);
      expect(await page.locator(".inv-who:visible").evaluate((el) => Math.round(el.querySelector(".inv-rcv")!.getBoundingClientRect().top - el.querySelector(".inv-from")!.getBoundingClientRect().bottom))).toBe(16);
      const linesHead = page.locator(".inv-row-head:visible > span");
      await expect(linesHead.nth(2)).toHaveText(I.unitLong);
      expect(await linesHead.nth(2).evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(20);
      await expect(linesHead.nth(5)).toHaveText(I.discount);
      expect(I.discount).toContain("€");
      await page.goto("/admin/invoices");
      await hydrated(page);
      await expect(page.locator(".inv-table:visible")).toBeVisible();
      await expect(page.locator(".inv-table:visible thead th")).toHaveText([I.lcols.status, I.lcols.receiver, I.lcols.number, I.lcols.reference, I.lcols.date, I.lcols.due, I.lcols.net, I.lcols.gross]);
      await page.goto("/admin/invoices/month");
      await hydrated(page);
      await expect(page.locator(".adm-inv-table:visible")).toBeVisible();
      // round 22 (board 16): each barber's invoice in his row («Нет счёта» / its state) and the way to it; what was
      // invoiced, paid and is open under the state, the month's three in the foot; how far the month is beside it
      const mt = page.locator(".adm-inv-table:visible");
      const C = I.cols;
      await expect(mt.locator("thead th")).toHaveText([C.barber, C.rent, C.self, C.commission, C.owed, C.client, I.mv.col, I.mv.open]);
      for (const tr of await mt.locator("tbody tr").all()) {
        await expect(tr.locator(".mv-inv .inv-st").first()).toBeVisible();
      }
      const jev = mt.locator("tbody tr", { hasText: "Jevgeni Hair" });
      await expect(jev.locator(".inv-st.st-draft")).toBeVisible();
      await expect(jev.getByRole("link", { name: I.mv.openFor("Jevgeni Hair") })).toHaveAttribute("href", /^\/admin\/invoices\/[0-9a-f-]{36}$/);
      await expect(mt.locator("tfoot td").first()).toHaveText(I.mv.total);
      await expect(mt.locator("tfoot .mv-inv")).toContainText(`${C.invoiced} `);
      await expect(mt.locator("tfoot .mv-inv")).toContainText(`${C.paid} `);
      await expect(mt.locator("tfoot .mv-inv")).toContainText(`${C.open} `);
      await expect(page.locator(".mv-sum:visible")).toHaveText(/^\d+ из \d+ сч/);
      await expectNoSideScroll(page);
      // «Сделать»: his draft for that month alone, and it opens (Milena's, as «invoice companies» below would make it)
      const make = mt.getByRole("button", { name: I.mv.makeFor("Milena Orehhova") });
      if (await make.count()) {
        await make.click();
        await page.waitForURL(/\/admin\/invoices\/[0-9a-f-]{36}$/);
        await hydrated(page);
        await expect(page.locator(".iv-top:visible .iv-line")).toHaveText(/^Milena Orehhova · \S+ \d{4}$/);
        await expect(page.locator(".iv-top:visible .iv-state .inv-st")).toHaveText(cap(I.status.draft));
      }
    });

    test("a receiver → a draft with a line from the services, one from the shop and one typed → preview → issued → events → paid → credited", async ({ page }) => {
      test.setTimeout(240_000);
      /* ---- «Получатели»: the list, and a new one ---- */
      await page.goto("/admin/invoices/receivers");
      await hydrated(page);
      const R = I.rcv;
      // round 22 (board 16): the receiver, the barber, his rent, the address in one column, the invoices
      await expect(page.locator(".iv-table:visible thead th").filter({ hasText: /./ })).toHaveText([R.list.receiver, R.list.barber, R.list.rent, R.list.address, R.cols.invoices]);
      await expect(page.locator(".iv-table:visible tbody tr").first()).toBeVisible();
      const slavaRow = page.locator(".iv-table:visible tbody tr", { hasText: "Näidis FIE (Slava)" });
      await expect(slavaRow.locator("td").nth(2)).toHaveText("Slava Krasytel");
      await expect(slavaRow.locator("td").nth(3)).toHaveText(/^\d[\d\s]*,\d{2}\s€$/);
      // a barber with no receiver yet: «+ Создать» opens the dialog with him picked
      await page.getByRole("button", { name: R.makeFor("Renat Gayanov") }).click();
      const pre = page.getByRole("dialog", { name: I.newReceiver });
      await expect(pre.getByLabel(I.staff)).toHaveValue(demoId("staff", "renat"));
      await page.keyboard.press("Escape");
      await expect(pre).toHaveCount(0);
      await wideShot(page, "receivers");
      await page.getByRole("button", { name: I.newReceiver }).click();
      const form = page.getByRole("dialog", { name: I.newReceiver });
      await form.getByRole("button", { name: I.kinds.ou, exact: true }).click();
      await form.getByLabel(I.legalName).fill(RECEIVER);
      await form.getByLabel(I.regCode).fill("12345678");
      await form.getByLabel(I.address, { exact: true }).fill("Näidise 5, 10111 Tallinn");
      await form.getByLabel(I.email).fill(EMAIL);
      // a phone, as Isolta's contact has one (044); made up
      await form.getByLabel(I.phone, { exact: true }).fill(PHONE);
      await form.getByLabel(I.terms).fill("14");
      // a company of its own, nobody's barber: its invoices are free ones
      await form.getByLabel(I.staff).selectOption("");
      await form.getByRole("button", { name: I.addReceiver }).click();
      await page.waitForURL(/\/admin\/invoices\/receivers\/[0-9a-f-]{36}$/);
      await hydrated(page);
      await expect(page.getByRole("heading", { level: 1, name: RECEIVER })).toBeVisible();
      await expect(page.locator(".iv-read:visible").filter({ hasText: I.phone })).toContainText(PHONE);
      await expect(page.getByRole("tab")).toHaveText([R.tabs.log, `${R.tabs.invoices} (0)`]);
      // his journal already says he was added
      await expect(page.locator(".iv-table:visible tbody tr")).toContainText([I.event.receiver_new]);

      /* ---- «Новый счёт» → him: an empty free draft, its first line ready ---- */
      await expect(page.getByRole("button", { name: I.newInvoice })).toBeEnabled();
      await newInvoiceFor(page, "Habe");
      const draft = page.url();
      await draftHead(page);
      const card = page.locator(".inv-rcv:visible");
      await expect(card).toContainText(RECEIVER);
      await expect(card).toContainText("Näidise 5, 10111 Tallinn");
      // × on his card: the field over «Получатели» again, with the others to pick from; left as it is
      await card.getByRole("button", { name: I.changeReceiver }).click();
      await expect(page.getByRole("combobox", { name: I.searchReceiver })).toBeVisible();
      await expect(page.locator(".inv-pick:visible li").first()).toBeVisible();
      await expect(page.locator(".inv-pick:visible li", { hasText: RECEIVER })).toHaveCount(0);
      await page.getByRole("button", { name: I.keepReceiver }).click();
      await expect(card).toContainText(RECEIVER);
      await expect(lines(page)).toHaveCount(0);
      await expect(page.getByRole("button", { name: I.preview })).toBeDisabled();

      // a line from the salon's services, one from the shop's products, one typed
      expect(await pickLine(page, "детская", "service", "Детская стрижка")).toBe("35,00 €");
      await expect(lines(page)).toHaveCount(1);
      expect(await pickLine(page, "matte", "product", "Demo Grooming Matte Paste 100 ml")).toBe("24,90 €");
      await expect(lines(page)).toHaveCount(2);
      // the new row has no button: left half filled it says what is missing and stays; left empty it says nothing
      await page.getByRole("button", { name: I.addLine }).click();
      const row = page.locator("form.inv-new:visible");
      const rowSays = row.locator(".adm-auto-st");
      await expect(rowSays).toHaveCount(0);
      await leaveRow(page);
      await expect(rowSays).toHaveCount(0);
      await row.getByRole("combobox", { name: I.text }).fill("Lisatöö");
      await leaveRow(page);
      await expect(rowSays).toHaveText(I.lineFix.price);
      await expect(rowSays.locator(".bad")).toHaveCSS("color", "rgb(217, 45, 32)");
      // and the status on top says the same (18.12.2026)
      await expect(saveStatus(page)).toHaveText(I.lineFix.price);
      await expect(lines(page)).toHaveCount(2);
      // then the price, and out of the row: saved by itself, «Сохранено» on top, green beside the title
      await typeLine(page, "Lisatöö", "25");
      await expect(lines(page)).toHaveCount(3);
      const added = saveStatus(page);
      await expect(added).toHaveText(A.saved);
      await expect(added).toHaveCSS("color", "rgb(23, 132, 90)");
      await wideShot(page, "line-saved");
      const names = lines(page).getByRole("combobox", { name: I.text });
      await expect(names.nth(0)).toHaveValue("Детская стрижка");
      await expect(names.nth(1)).toHaveValue("Demo Grooming Matte Paste 100 ml");
      await expect(names.nth(2)).toHaveValue("Lisatöö");
      await expect(lines(page).getByRole("textbox", { name: I.unit })).toHaveCount(3);
      await expect(lines(page).nth(0).getByRole("textbox", { name: I.unit })).toHaveValue("35,00");
      await expect(lines(page).nth(1).getByRole("textbox", { name: I.unit })).toHaveValue("24,90");
      // each line at the invoice's own rule: the demo company charges VAT, so do all three
      await expect(lines(page).nth(1)).toContainText(I.vatOf("24 %"));
      // the totals are the invoice's own: 35,00 + 24,90 + 25,00
      await expect(total(page)).toHaveText(euroText(8490));
      await expect(page.locator(".inv-lines-head:visible h2")).toHaveText(`${I.linesTitle} (3)`);
      // a line changed in place saves by itself: «Сохранено» with «Вернуть» on top (18.12.2026), the field ticked,
      // nothing under the line
      const qty = lines(page).nth(2).getByRole("textbox", { name: I.qty });
      await qty.fill("2");
      await qty.blur();
      await expect(total(page)).toHaveText(euroText(10990));
      const lineSaved = saveStatus(page);
      await savedNow(page, lineSaved);
      await expect(lineSaved).toHaveCSS("color", "rgb(23, 132, 90)");
      await expect(qty).toHaveAttribute("data-saved", "");
      await expect(page.locator(".adm-savest:visible").getByRole("button", { name: A.auto.back, exact: true })).toBeVisible();
      await expect(lines(page).nth(2).getByRole("status")).toHaveCount(0);
      // the note is the staff's own, never printed (Isolta's «не будет видна на инвойсе»): it shows under the totals, saying so
      await page.getByRole("button", { name: I.note, exact: true }).click();
      const note = page.getByRole("dialog", { name: I.noteTitle });
      // as long as Isolta's: 4000 characters (045)
      await expect(note.getByRole("textbox", { name: I.noteLabel, exact: true })).toHaveAttribute("maxlength", "4000");
      // no «Сохранить» (17.12.2026): it saves by itself, and the window's foot says so in small green letters
      // (the window covers the bar on top: its own foot is where it is seen)
      await expect(note.getByRole("button", { name: A.save, exact: true })).toHaveCount(0);
      await note.getByRole("textbox", { name: I.noteLabel, exact: true }).fill("Tasuda ülekandega.");
      await expect(note).toContainText(I.noteCount(18, 4000));
      const noteSaved = note.locator(".adm-auto-st [role=status]");
      await expect(noteSaved).toHaveText(A.saved);
      await expect(noteSaved).toHaveCSS("color", "rgb(23, 132, 90)");
      await expect(note.getByRole("button", { name: A.auto.undo, exact: true })).toBeVisible();
      await wideShot(page, "note-saved");
      await note.getByRole("button", { name: A.close, exact: true }).click();
      await expect(note).toHaveCount(0);
      await expect(page.locator(".inv-memo:visible")).toContainText(I.noteTitle);
      await expect(page.locator(".inv-memo:visible button")).toHaveText("Tasuda ülekandega.");
      // the board's sheet: white, 8px corners, the ruled table and the totals at the right
      await expect(page.locator(".inv-sheet:visible")).toHaveCSS("border-radius", "8px");
      await expect(page.locator(".inv-row-head:visible")).toBeVisible();
      await expectNoSideScroll(page);
      // (the picture is the sheet as it stands: «Сохранено» has gone from the top, and no cell is under the pointer)
      await page.mouse.move(700, 20);
      await expect(saveStatus(page)).toHaveCount(0, { timeout: 12_000 });
      await wideShot(page, "draft");

      /* ---- «Посмотреть и отправить счёт»: the PDF of this draft, and back ---- */
      await page.getByRole("button", { name: I.preview }).click();
      const preview = page.getByRole("dialog", { name: I.previewTitle });
      await expect(preview.locator(".inv-st.st-draft")).toHaveText(cap(I.status.draft));
      await expect(preview).toContainText(EMAIL);
      await expect(preview.getByRole("link", { name: I.previewOpen })).toHaveAttribute("href", `${new URL(draft).pathname}/preview`);
      // no number yet: «mustand / draft» stands where it will be
      expect(await previewTitle(page)).toBe("ARVE / Invoice mustand / draft");
      await wideShot(page, "preview");
      // (the same window with the PDF drawn in it, where a full browser is there to draw it)
      await previewShot(test.info(), draft);
      await preview.getByRole("button", { name: I.backToDraft }).click();
      await expect(preview).toHaveCount(0);
      // looking changed nothing: still the draft, with its three lines
      await page.reload();
      await hydrated(page);
      await draftHead(page);
      await expect(lines(page)).toHaveCount(3);
      await expect(total(page)).toHaveText(euroText(10990));

      /* ---- «Выставить и отправить», from the preview: only now the number ---- */
      await page.getByRole("button", { name: I.preview }).click();
      await preview.getByRole("button", { name: I.issueSend }).click();
      await expect(banner(page).locator(".st-issued")).toHaveText(cap(I.status.issued));
      const title = await page.getByRole("heading", { level: 1 }).filter({ visible: true }).innerText();
      const number = title.replace(I.one(""), "").trim();
      expect(number).toMatch(/DEMO-\d{4}-\d{4}$/);
      await expect(toast(page).filter({ hasText: I.issued(number) })).toBeVisible();
      // the reference to pay with, from the number (7-3-1), as printed beside the IBAN; the note stays the staff's
      await expect(page.locator(".inv-meta:visible")).toContainText(referenceNumber(number));
      await expect(page.locator(".inv-memo:visible")).toContainText("Tasuda ülekandega.");
      // the sheet is read only now: nothing to type into, no «Добавить строку»
      await expect(page.locator(".inv-sheet:visible input")).toHaveCount(0);
      await expect(page.getByRole("button", { name: I.addLine })).toHaveCount(0);
      await expect(lines(page)).toHaveCount(3);
      // «Платежи» is hidden until Renat asks (PAYMENTS_SHOWN)
      await expect(page.locator(".iv-top:visible .iv-acts").getByRole("button")).toHaveText([I.createCredit, I.tools]);
      await expect(page.getByRole("button", { name: I.createCredit })).toHaveCSS("color", "rgb(10, 96, 194)");

      // the banner and «Показать действия по счёту»: issued, then sent to his address
      await expect(banner(page)).toHaveCSS("background-color", "rgb(229, 241, 255)");
      const events = page.getByRole("region", { name: I.eventsTitle });
      await expect(async () => {
        await page.reload();
        await hydrated(page);
        await openEvents(page);
        await expect(events).toContainText(I.event.issued(number));
        await expect(events).toContainText(I.event.sent(number, EMAIL), { timeout: 2000 });
      }).toPass({ timeout: 40_000 });
      await expectNoSideScroll(page);
      await wideShot(page, "sent");

      /* ---- «Платежи»: hidden until Renat asks (Dim, decisions round 10; PAYMENTS_SHOWN in common.tsx) ---- */
      await expect(page.getByRole("button", { name: I.payments })).toHaveCount(0);

      /* ---- «Инструменты»: a copy, the PDF, print ---- */
      await tools(page).click();
      await expect(page.getByRole("menuitem")).toHaveText([new RegExp(`^${I.copy}`), I.savePdf, I.print, I.resend]);
      await page.keyboard.press("Escape");

      /* ---- «Создать кредит-счёт»: asked first, then its own invoice ---- */
      await page.getByRole("button", { name: I.createCredit }).click();
      const ask = page.getByRole("alertdialog", { name: I.createCredit });
      await expect(ask).toContainText(I.creditAsk);
      await ask.getByRole("button", { name: I.createCredit }).click();
      await page.waitForURL((u) => UUID_PAGE.test(u.pathname) && u.href !== draft);
      await hydrated(page);
      await expect(page.getByRole("heading", { level: 1 }).filter({ visible: true })).toHaveText(new RegExp(`^${I.oneCredit("")}`));
      await expect(banner(page).getByRole("link", { name: I.creditOf(number) })).toBeVisible();
      await expect(total(page)).toHaveText(euroText(-10990));
      // a credit invoice is neither paid nor credited again
      await expect(page.getByRole("button", { name: I.payments })).toHaveCount(0);
      await expect(page.getByRole("button", { name: I.createCredit })).toHaveCount(0);
      // and the invoice it took back says so
      await banner(page).getByRole("link", { name: I.creditOf(number) }).click();
      await page.waitForURL(draft);
      await hydrated(page);
      await expect(banner(page).locator(".st-credited")).toHaveText(cap(I.status.credited));
      await openEvents(page);
      await expect(events).toContainText(I.event.credited(number, ""));
      await expect(events.locator("li").filter({ hasText: number })).toHaveCount(3);

      /* ---- «Сделать копию счёта»: a new draft with the same lines and no number; thrown away again ---- */
      await tools(page).click();
      await page.getByRole("menuitem", { name: I.copy }).click();
      await page.waitForURL((u) => UUID_PAGE.test(u.pathname) && u.href !== draft);
      await hydrated(page);
      await draftHead(page);
      await expect(lines(page)).toHaveCount(3);
      await expect(total(page)).toHaveText(euroText(10990));
      await tools(page).click();
      await page.getByRole("menuitem", { name: I.discard }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: I.discard }).click();
      await page.waitForURL(/\/admin\/invoices$/);
    });

    test("the list: status filter, sort, «Сводка», the export; then the receivers report and «Товары и услуги»", async ({ page }) => {
      test.setTimeout(180_000);
      await page.goto("/admin/invoices");
      await hydrated(page);
      const table = page.locator(".inv-table:visible");
      const rows = table.locator("tbody tr");
      const pills = table.locator("tbody .inv-st");
      // the status: a menu of ticks, any number (Dim 19.12); its button says «Все счета», the one picked, or «Статус: 2»
      const status = page.locator(".iv-tools:visible .iv-mp .mp-btn");
      const menu = page.getByRole("menu", { name: I.statusLabel });
      const tick = (key: string) => menu.getByRole("menuitemcheckbox", { name: I.filters[key], exact: true });
      await expect(rows.first()).toBeVisible();
      await expectNoSideScroll(page);
      await wideShot(page, "list");

      /* ---- the status menu ---- */
      await expect(status).toHaveText(I.filters[""]);
      await status.click();
      await expect(menu.getByRole("menuitemcheckbox")).toHaveText([I.filters.draft, I.filters.unpaid, I.filters.issued, I.filters.overdue, I.filters.paid, I.filters.credited]);
      await tick("draft").click();
      await expect(tick("draft")).toHaveAttribute("aria-checked", "true");
      await expect(status).toHaveText(I.filters.draft);
      await expect(pills.first()).toBeVisible();
      for (const text of await pills.allInnerTexts()) expect(text).toBe(cap(I.status.draft));
      // a second tick: either one
      await tick("issued").click();
      await expect(status).toHaveText(`${I.statusLabel}: 2`);
      await expect(pills.first()).toBeVisible();
      for (const text of await pills.allInnerTexts()) expect([cap(I.status.draft), cap(I.status.issued)]).toContain(text);
      // the drafts off again: the issued ones alone
      await tick("draft").click();
      await expect(status).toHaveText(I.filters.issued);
      await expect(pills.first()).toBeVisible();
      for (const text of await pills.allInnerTexts()) expect(text).toBe(cap(I.status.issued));
      // credited: the invoice and the credit invoice that took it back, both the new receiver's
      await tick("issued").click();
      await tick("credited").click();
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await page.getByRole("searchbox", { name: I.search }).fill("Habe");
      await expect(pills).toHaveText([cap(I.status.credit), cap(I.status.credited)]);
      await expect(page.locator(".iv-count:visible")).toHaveText(I.countLine(1, 2, 2));
      // pills as the tool's: outlined, in the status's colour
      await expect(pills.last()).toHaveCSS("border-radius", "16px");

      /* ---- «Сводка по выбранным счетам»: the rows the filters leave ---- */
      await page.getByRole("button", { name: I.summary }).click();
      const sum = page.getByRole("dialog", { name: I.summary });
      const cells = (key: string) => sum.locator(`tr[data-row="${key}"] td`);
      await expect(cells("issued")).toHaveText([I.sum.issued, "1", /€$/, euroText(10990)]);
      await expect(cells("credits")).toHaveText([I.sum.credits, "1", /€$/, euroText(-10990)]);
      await expect(cells("turnover")).toHaveText([I.sum.turnover, "", euroText(0), euroText(0)]);
      await expect(cells("unpaid")).toHaveText([I.sum.unpaid, "0", euroText(0), euroText(0)]);
      await expect(cells("drafts")).toHaveText([I.sum.drafts, "0", euroText(0), euroText(0)]);
      await sum.getByRole("button", { name: A.close, exact: true }).last().click();

      /* ---- «Инструменты» → «Экспорт счетов в таблицу»: the same two rows as a file ---- */
      await tools(page).click();
      const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menu", { name: I.tools }).getByRole("menuitem", { name: I.exportXlsx }).click()]);
      expect(download.suggestedFilename()).toMatch(/^rempire-invoices-\d{4}-\d{2}-\d{2}\.xlsx$/);
      await expect(toast(page).filter({ hasText: I.exported(2) })).toBeVisible();
      // (the file is in the browser's own temporary folder: read from there, never copied into the repo)
      const file = readXlsx(new Uint8Array(readFileSync(await download.path())));
      const X = I.xlsx;
      expect(file.rows[0]).toEqual([X.status, X.receiver, X.number, X.reference, X.date, X.due, X.net, X.vat, X.gross]);
      expect(file.rows).toHaveLength(3);
      // each with the reference its number gives
      for (const r of file.rows.slice(1)) expect(r[3]).toBe(referenceNumber(String(r[2])));
      expect(file.rows.slice(1).map((r) => [r[0], r[1], r[8]])).toEqual([
        [cap(I.status.credit), "Habe ja Käärid OÜ", -109.9],
        [cap(I.status.credited), "Habe ja Käärid OÜ", 109.9],
      ]);
      await download.delete();

      /* ---- every column sorts; a click again turns it round ---- */
      // «Сбросить» at the menu's foot: every status again
      await status.click();
      await menu.getByRole("menuitem", { name: A.listBar.clear }).click();
      await expect(status).toHaveText(I.filters[""]);
      await page.keyboard.press("Escape");
      await page.getByRole("searchbox", { name: I.search }).fill("");
      const head = (name: string) => table.locator("thead th", { hasText: name });
      // as it opens: the newest date first
      await expect(head(I.lcols.date)).toHaveAttribute("aria-sort", "descending");
      const gross = async () => (await rows.locator("td:last-child").allInnerTexts()).map((t) => Number(t.replace(/[^\d,-]/g, "").replace(",", ".")));
      await head(I.lcols.gross).getByRole("button").click();
      await expect(head(I.lcols.gross)).toHaveAttribute("aria-sort", "descending");
      await expect(head(I.lcols.date)).not.toHaveAttribute("aria-sort", /./);
      let sums = await gross();
      expect(sums.length).toBeGreaterThan(2);
      expect(sums).toEqual([...sums].sort((a, b) => b - a));
      await head(I.lcols.gross).getByRole("button").click();
      await expect(head(I.lcols.gross)).toHaveAttribute("aria-sort", "ascending");
      sums = await gross();
      expect(sums).toEqual([...sums].sort((a, b) => a - b));
      expect(sums[0]).toBe(-109.9);
      await head(I.lcols.receiver).getByRole("button").click();
      await expect(head(I.lcols.receiver)).toHaveAttribute("aria-sort", "ascending");
      const names = await rows.locator("td:nth-child(2)").allInnerTexts();
      expect(names).toEqual([...names].sort(new Intl.Collator(["ru", "et", "en"], { sensitivity: "base", numeric: true }).compare));
      for (const col of [I.lcols.status, I.lcols.number, I.lcols.due, I.lcols.net]) {
        await head(col).getByRole("button").click();
        await expect(head(col)).toHaveAttribute("aria-sort", /ending$/);
      }
      // the foot: rows a page, and a row opens the invoice
      await expect(page.locator(".iv-tfoot:visible select option")).toHaveText(["10", "25", "50", "100"]);
      await rows.first().click();
      await page.waitForURL(UUID_PAGE);

      /* ---- «Отчёты» → «Отчёт по получателям»: this month, the new receiver in it ---- */
      await page.goto("/admin/invoices/reports/receivers");
      await hydrated(page);
      const rep = page.locator(".iv-rep-table:visible tbody tr", { hasText: "Habe ja Käärid OÜ" });
      await expect(rep.locator("td")).toHaveText(["", "Habe ja Käärid OÜ", "1", "1", euroText(10990), euroText(10990), euroText(0), /DEMO-\d{4}-\d{4}, \d\d\.\d\d\.\d{4}$/]);
      // «без НДС»: the same row without the VAT
      await page.getByRole("group", { name: I.vat, exact: true }).getByRole("button", { name: I.rep.net }).click();
      await expect(rep.locator("td").nth(4)).not.toHaveText(euroText(10990));
      await expect(rep.locator("td").nth(6)).toHaveText(euroText(0));
      // a period nobody was invoiced in
      await page.getByRole("button", { name: I.periodPrev }).click();
      await page.getByRole("button", { name: I.periodPrev }).click();
      await page.getByRole("button", { name: I.periodPrev }).click();
      await expect(page.locator(".iv-empty:visible")).toHaveText(I.rep.none);
      await expectNoSideScroll(page);

      /* ---- «Товары и услуги»: two read-only views, no list of its own ---- */
      await page.goto("/admin/invoices/items");
      await hydrated(page);
      await expect(page.getByRole("tab")).toHaveText([I.items.tabs.products, I.items.tabs.services]);
      await expect(page.locator(".iv-note:visible")).toContainText(I.items.whereProducts);
      await expect(page.locator(".iv-note:visible").getByRole("link", { name: I.items.openServices })).toHaveAttribute("href", "/admin/services");
      await page.getByRole("searchbox", { name: A.catalogue.search }).fill("matte");
      const goods = page.locator(".iv-table:visible tbody tr");
      await expect(goods).toHaveCount(1);
      await expect(goods).toContainText("Demo Grooming Matte Paste 100 ml");
      await expect(goods).toContainText("24,90 €");
      await wideShot(page, "items");
      await page.getByRole("tab", { name: I.items.tabs.services }).click();
      await expect(page.locator(".iv-table:visible thead th")).toHaveText([I.items.svcName, I.items.svcTime, I.items.svcPrice]);
      await expect(page.locator(".iv-table:visible tbody tr", { hasText: "Детская стрижка" })).toBeVisible();
      // nothing to change here: the lists are the shop's and «Услуги»
      await expect(page.locator(".iv-card:visible").locator("input, select, textarea")).toHaveCount(0);
      await expectNoSideScroll(page);
    });
  });

  // round 20, board 5. Renat, whom no other run sells for or bills; the same % from the same day again is one row, so a run on each phone agrees
  test("«Процент с продаж»: the owner gives a barber 20 % from today; the row shows 20 % с <today>", async ({ page }) => {
    const C = A.comm;
    const NAME = "Renat Gayanov";
    const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
    const today = tallinnDate(0);
    // among the section's pages now, after «Товары и услуги» (round 21)
    await page.goto("/admin/invoices/items");
    await hydrated(page);
    const pages = await openPages(page);
    await expect(pages.getByRole("link").nth(4)).toHaveText(I.menu.commission);
    await pages.getByRole("link", { name: I.menu.commission }).click();
    await page.waitForURL(/\/admin\/invoices\/commission$/);
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1, name: C.title })).toBeVisible();
    await expect((await openPages(page)).getByRole("link", { name: I.menu.commission })).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("Escape");
    // a phone: a list, not the table (Dim 19.12.2026: the table ran off his screen). The salon's % for new barbers on top
    const list = page.locator(".cm-phone:visible");
    await expect(page.locator(".cm-table:visible")).toHaveCount(0);
    const forNew = list.locator(".cm-one");
    await expect(forNew.locator("b")).toHaveText(C.forNew);
    await expect(forNew.locator("small")).toHaveText(C.forNewHint);
    await expect(forNew.locator(".cm-pct")).toHaveText("17 %");
    await expect(list.getByRole("heading", { level: 2 })).toHaveText(C.barbers);
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
    await shot(page, "commission");
    // the whole row opens the barber's sheet
    const row = list.locator(".cm-list .cm-row", { hasText: NAME });
    await row.click();
    const sheet = page.getByRole("dialog", { name: C.sheet(NAME) });
    await expect(sheet).toBeVisible();
    const chips = sheet.getByRole("group", { name: C.newPct });
    await expect(chips.getByRole("button")).toHaveText(["15 %", "17 %", "20 %", "25 %"]);
    await expect(chips.getByRole("textbox", { name: C.otherLabel })).toBeVisible();
    await expect(sheet.getByLabel(C.day)).toHaveValue(today);
    await chips.getByRole("button", { name: "20 %", exact: true }).click();
    await expect(chips.getByRole("button", { name: "20 %", exact: true })).toHaveAttribute("aria-pressed", "true");
    // until when the old % stays: the day before
    await expect(sheet.locator(".cm-until")).toContainText(C.until("17 %", dmy(tallinnDate(-1))));
    const save = sheet.getByRole("button", { name: C.save, exact: true });
    // the section's own main button (indigo), as every «Счета» page has it
    await expect(save).toHaveCSS("background-color", "rgb(49, 46, 107)");
    await save.click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByRole("status").filter({ visible: true })).toContainText(C.saved(0));
    await expect(row.locator(".cm-pct")).toHaveText("20 %");
    await expect(row.locator("small").first()).toHaveText(C.own(dmy(today)));
    // the history, from the sheet again
    await row.click();
    await expect(sheet.locator(".cm-h").first()).toContainText("20 %");
    await expect(sheet.locator(".cm-h").first()).toContainText(C.period(dmy(today), null));
    await sheet.getByRole("button", { name: A.cancel }).click();
    await expect(sheet).toHaveCount(0);
    await expectNoSideScroll(page);
  });
});

/**
 * Round 20 (the design board «Invoice companies»): «Компании» in
 * «Настройки» and «От кого» on a draft. The companies are the salon's, the
 * same for every test, so this runs once (Android, phone width), and puts
 * them back as it found them for the tests after it: the demo company is
 * the default again, and the second one ends switched off, its invoice kept.
 */
test.describe("invoice companies", () => {
  test.use(asOwner);
  test.describe.configure({ mode: "serial" });
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== "android", "the companies are the whole salon's: one run");
  });

  const C = I.co;
  const DEMO_CO = "Näidis Salong OÜ";
  const SECOND = "Teine Salong OÜ";
  const companies = (page: Page) => page.getByRole("region", { name: C.title });
  const company = (page: Page, name: string) => companies(page).getByRole("listitem").filter({ hasText: name });

  test("owner adds a second company and makes it default", async ({ page }) => {
    await page.goto("/admin/invoices/settings");
    await hydrated(page);
    await expect(companies(page).getByRole("listitem")).toHaveCount(1);
    await expect(company(page, DEMO_CO).locator(".inv-st")).toHaveText(C.isDefault);
    // the default one's cards are open under the list, as the one company's were
    await expect(page.getByRole("heading", { level: 2, name: I.company })).toBeVisible();
    await expect(page.getByLabel(I.issuerName, { exact: true })).toHaveValue(DEMO_CO);

    // «+ Добавить компанию»: the same cards, empty
    await companies(page).getByRole("button", { name: C.add }).click();
    await expect(page.getByRole("heading", { level: 2, name: C.newTitle })).toBeVisible();
    await expect(page.getByLabel(I.issuerName, { exact: true })).toHaveValue("");
    await page.getByLabel(I.issuerName, { exact: true }).fill(SECOND);
    await page.getByLabel(I.regCode, { exact: true }).fill("00000019");
    await page.getByLabel(I.address, { exact: true }).fill("Teine 2, 10145 Tallinn");
    await page.getByLabel(I.iban, { exact: true }).fill("EE000000000000000019");
    await page.getByLabel(I.prefix, { exact: true }).fill("TS-");
    await page.getByRole("button", { name: I.createIssuer }).click();

    // two rows; the new one: not VAT-registered, its own series, not the default
    await expect(companies(page).getByRole("listitem")).toHaveCount(2);
    await expect(company(page, SECOND)).toContainText([C.regCode("00000019"), C.noVat, C.next("TS-1")].join(" · "));
    await expect(company(page, SECOND).locator(".inv-st")).toHaveCount(0);
    // its own cards stay open, now with the last number of its series
    await expect(page.getByRole("heading", { level: 2, name: I.company })).toBeVisible();
    await expect(page.getByLabel(I.issuerName, { exact: true })).toHaveValue(SECOND);
    await expect(page.getByRole("heading", { level: 2, name: I.last })).toBeVisible();
    await expectNoSideScroll(page);
    await shot(page, "companies");

    // «Сделать основной»: the badge moves; the default one has no «Выключить»
    await company(page, SECOND).getByRole("button", { name: C.makeDefault }).click();
    await expect(company(page, SECOND).locator(".inv-st")).toHaveText(C.isDefault);
    await expect(company(page, DEMO_CO).locator(".inv-st")).toHaveCount(0);
    await expect(company(page, SECOND).getByRole("button", { name: C.off })).toHaveCount(0);
    await expect(company(page, DEMO_CO).getByRole("button", { name: C.off })).toBeVisible();
    // «Изменить» opens that company's cards
    await company(page, DEMO_CO).getByRole("button", { name: C.edit }).click();
    await expect(page.getByLabel(I.issuerName, { exact: true })).toHaveValue(DEMO_CO);
    // back, for the tests after this one: their drafts start on the demo company
    await company(page, DEMO_CO).getByRole("button", { name: C.makeDefault }).click();
    await expect(company(page, DEMO_CO).locator(".inv-st")).toHaveText(C.isDefault);
    await expect(company(page, SECOND).locator(".inv-st")).toHaveCount(0);
    // still so after a reload
    await page.reload();
    await hydrated(page);
    await expect(company(page, DEMO_CO).locator(".inv-st")).toHaveText(C.isDefault);
    await expect(companies(page).getByRole("listitem")).toHaveCount(2);
  });

  test("owner switches a draft to the second company and issues it", async ({ page }) => {
    // Milena, whom no other invoice test bills: her month's draft, from the default company
    await newInvoiceFor(page, "Milena");
    await draftHead(page);
    const from = page.getByRole("group", { name: I.from, exact: true });
    await expect(from.getByRole("button")).toHaveText([DEMO_CO, SECOND]);
    await expect(from.getByRole("button", { name: DEMO_CO })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(C.fromHint)).toBeVisible();
    await expect(page.locator(".inv-from:visible")).toContainText(DEMO_CO);
    // (her rent at least) at the demo company's VAT
    const vat = lines(page).locator("label.n small");
    await expect(vat.first()).toHaveText(/%/);
    const n = await lines(page).count();
    const gross = await total(page).innerText();

    // one tap: the second company, its series, no VAT on any line; what she pays stays
    await from.getByRole("button", { name: SECOND }).click();
    await expect(from.getByRole("button", { name: SECOND })).toHaveAttribute("aria-pressed", "true");
    await expect(from.getByRole("button", { name: DEMO_CO })).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".inv-from:visible")).toContainText(SECOND);
    await expect(vat).toHaveText(Array<string>(n).fill(I.noVat));
    await expect(total(page)).toHaveText(gross);
    await expect(page.getByRole("heading", { level: 1 }).filter({ visible: true })).toHaveText(new RegExp(`^${I.one("")}(TEST-)?TS-1$`));
    await expectNoSideScroll(page);
    await shot(page, "draft-from");

    // issued: the number is the second company's; «От кого» is gone, the company stays as printed
    await page.getByRole("button", { name: I.preview }).click();
    await page.getByRole("dialog", { name: I.previewTitle }).getByRole("button", { name: I.issueSend }).click();
    await expect(banner(page).locator(".st-issued")).toHaveText(cap(I.status.issued));
    await expect(page.getByRole("heading", { level: 1 }).filter({ visible: true })).toHaveText(/(TEST-)?TS-1$/);
    await expect(page.getByRole("group", { name: I.from, exact: true })).toHaveCount(0);
    await expect(page.locator(".inv-from:visible")).toContainText(SECOND);

    // put back: the second company switched off, dimmed in the list; its invoice stays
    await page.goto("/admin/invoices/settings");
    await hydrated(page);
    await company(page, SECOND).getByRole("button", { name: C.off }).click();
    await expect(company(page, SECOND)).toContainText(C.offLine);
    await expect(company(page, SECOND).getByRole("button", { name: C.on })).toBeVisible();
    await expect(company(page, SECOND).getByRole("button", { name: C.makeDefault })).toHaveCount(0);
  });
});
