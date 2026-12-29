import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { COPY } from "../src/lib/i18n";
import { localParts, zonedToUtc } from "../src/lib/tz";
import { addDays, DEMO, demoHours } from "../tools/demo-structure.mjs";
import { OUT } from "./env";
import { A, asOwner, demoId, expect, expectNoSideScroll, hydrated, logMark, nextWorkday, passBookingCode, savedNow, tallinnDate, test, toast, TZ } from "./helpers";

/**
 * The booking form after Dim's round 19 (12.12.2026, docs/client-flow.md):
 * «any available barber» picked from the start, a barber's link putting him
 * first, the «i» on every row opening the barber's own page, the pencils
 * of the details step changing one thing and coming straight back, the
 * barbers to choose from behind the barber's pencil, and the reminder as a
 * short list. Board 19 (Dim, 17.12.2026) at the end: the reminder as a
 * field (the page's own list on a computer, the OS one on a phone) with its
 * line, the whole consent row as the tick's target; the total and
 * «Записаться» as they were (Dim: «итог оставить как есть»).
 *
 * Fake clients only. Days two weeks and more ahead, so the visits the other
 * specs make stand in nobody's way; the one visit booked here (Milena's,
 * as in app.spec.ts) is cancelled at the end.
 */
const c = COPY.ru;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const FULL = (DEMO.staff as { slug: string; name: string }[]).map((s) => s.name);
const nameOf = (slug: string) => (DEMO.staff as { slug: string; name: string }[]).find((s) => s.slug === slug)!.name;
const serviceRu = (slug: string) => (DEMO.services as { slug: string; name: { ru: string } }[]).find((s) => s.slug === slug)!.name.ru;
const CLIP = serviceRu("clip");
const BEARD = serviceRu("beard");
const BUZZ = serviceRu("buzz");
const KID = serviceRu("kid");

const shot = async (page: Page, name: string) => {
  const body = await page.screenshot({ fullPage: true, path: path.join(OUT, "screens", `${test.info().project.name}-r19-${name}.png`) });
  await test.info().attach(`r19-${name}`, { body, contentType: "image/png" });
};

const cont = (page: Page) => page.getByRole("button", { name: new RegExp(`^${c.cont}`) });
const back = (page: Page) => page.locator("main.app:not(.ab-app)").getByRole("button", { name: c.back });
/** The barbers' names on a list, in its order (the «any» row has none). */
const listed = (page: Page) => page.locator("main.app:not(.ab-app) .cells .cell-txt > span:first-child");
const row = (page: Page, name: string) => page.locator("main.app:not(.ab-app) .cells .cell").filter({ hasText: name });
/** A barber's own page (and the salon's): the panel over the step. */
const over = (page: Page) => page.locator("main.ab-app");
const svc = (page: Page, name: string) => page.locator(".svc").filter({ has: page.locator(".svc-txt > span:first-child", { hasText: new RegExp(`^${esc(name)}$`) }) });
const details = (page: Page) => page.getByRole("heading", { level: 1, name: c.visitDetails });
/** On the details: who, and from when to when. */
const who = (page: Page) => page.locator(".sum-row").nth(0).locator(".cell-txt > span").first();
const when = (page: Page) => page.locator(".sum-row").nth(1).locator(".cell-txt > span").nth(1);
/** The reminder on a phone: the native list, named by its label (board 19). */
const remindList = (page: Page) => page.getByRole("combobox", { name: c.reminder });

/** The first day from `from` on that these demo barbers work and those do not (tools/demo-structure.mjs). */
function dayWhere(from: string, on: string[], off: string[] = []): string {
  for (let i = 0, d = from; i < 40; i++, d = addDays(d, 1)) {
    if (on.every((s) => demoHours(s, d).length > 0) && off.every((s) => demoHours(s, d).length === 0)) return d;
  }
  throw new Error(`no day from ${from} with ${on.join(", ")} at work and ${off.join(", ")} off`);
}

/** On the time step: that day in the calendar, whichever month it is in. */
async function pickDate(page: Page, date: string) {
  // the day's name as the page itself writes it
  const label = await page.evaluate((d) => new Intl.DateTimeFormat("ru-RU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`)), date);
  const month = page.locator(".cal-month");
  await expect(month).toBeVisible();
  if ((await month.getAttribute("aria-expanded")) !== "true") await month.click();
  const day = page.locator(".cal-grid").getByRole("button", { name: label, exact: true });
  for (let i = 0; i < 3 && (await day.count()) === 0; i++) await page.getByRole("button", { name: c.nextMonth }).click();
  await expect(day).toBeEnabled();
  await day.click();
  await expect(day).toHaveAttribute("aria-pressed", "true");
}

/** From the start to the details: this barber's link (none: «any», as picked from the start), these services, that day, its first free time. */
async function toDetails(page: Page, o: { b?: string; services: string[]; date: string }) {
  await page.goto(o.b ? `/ru?b=${o.b}` : "/ru");
  await hydrated(page);
  await cont(page).click();
  await expect(page.getByRole("heading", { level: 1, name: c.chooseServices })).toBeVisible();
  for (const name of o.services) await svc(page, name).click();
  await expect(page.locator(".basket")).toContainText(c.nServices(o.services.length));
  await cont(page).click();
  await pickDate(page, o.date);
  await page.locator(".slots .slot:not([disabled])").first().click();
  await cont(page).click();
  await expect(details(page)).toBeVisible();
}

const FORM = { name: "Round Nineteen Client", email: "round19@example.test", comment: "E2E: карандаши" };
/** The form filled in, the reminder set to the day before, the box ticked. */
async function fillForm(page: Page, phone: string) {
  await page.locator("#f-name").fill(FORM.name);
  await page.locator("#f-phone").fill(phone);
  await page.locator("#f-email").fill(FORM.email);
  await page.locator("#f-comment").fill(FORM.comment);
  await remindList(page).selectOption("1440");
  await page.locator("#f-consent").click();
  await expect(page.locator("#f-consent")).toHaveAttribute("aria-checked", "true");
}
/** …and still as filled in. */
async function formKept(page: Page, phone: string) {
  await expect(page.locator("#f-name")).toHaveValue(FORM.name);
  await expect(page.locator("#f-phone")).toHaveValue(phone);
  await expect(page.locator("#f-email")).toHaveValue(FORM.email);
  await expect(page.locator("#f-comment")).toHaveValue(FORM.comment);
  await expect(remindList(page)).toHaveValue("1440");
  await expect(page.locator("#f-consent")).toHaveAttribute("aria-checked", "true");
}

test.describe("the booking form, round 19", () => {
  test("«any» is picked from the start; a barber's link puts him first; the barber of last time stays in his place", async ({ page }) => {
    await page.goto("/ru");
    await hydrated(page);
    // nobody has to be picked to go on, as in the widget
    await expect(page.getByRole("radio", { name: c.anyBarber })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("radio", { checked: true })).toHaveCount(1);
    await expect(cont(page)).toBeEnabled();
    // name and surname, in the salon's order; every row has its «i»
    await expect(listed(page)).toHaveText(FULL);
    for (const name of FULL) await expect(row(page, name).getByRole("button", { name: c.about(name) })).toBeVisible();
    await expectNoSideScroll(page);
    await shot(page, "1-start");
    // «Продолжить» goes on with «any»: every service, a price range where the barbers differ
    await cont(page).click();
    await expect(page.getByRole("heading", { level: 1, name: c.chooseServices })).toBeVisible();
    await expect(page.locator(".svc")).toHaveCount(DEMO.services.length);

    // a barber's own link: he is picked, and first among the barbers, right under «any»; the others keep their order
    await page.goto("/ru?b=valentin");
    await hydrated(page);
    const valentin = nameOf("valentin");
    await expect(page.getByRole("radio", { name: new RegExp(`^${valentin}`) })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("radio", { name: c.anyBarber })).toHaveAttribute("aria-checked", "false");
    await expect(listed(page)).toHaveText([valentin, ...FULL.filter((n) => n !== valentin)]);
    await expect(page.locator("main.app .cells .cell").first()).toContainText(c.anyBarber);
    await expect(cont(page)).toBeEnabled();
    await shot(page, "1-link");

    // the barber this device booked last is picked too, but stays where he is in the list
    await page.evaluate((v) => localStorage.setItem("rempire-booking:last", v), JSON.stringify({ barber: demoId("staff", "slava"), services: [] }));
    await page.goto("/ru");
    await hydrated(page);
    await expect(page.getByRole("radio", { name: new RegExp(`^${nameOf("slava")}`) })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("radio", { name: c.anyBarber })).toHaveAttribute("aria-checked", "false");
    await expect(listed(page)).toHaveText(FULL);
    // and a link wins over him
    await page.goto("/ru?b=milena");
    await hydrated(page);
    await expect(page.getByRole("radio", { name: new RegExp(`^${nameOf("milena")}`) })).toHaveAttribute("aria-checked", "true");
    await expect(listed(page).first()).toHaveText(nameOf("milena"));
  });

  test("the «i» on a row opens the barber's own page: back, the phone's back, Escape, a reload, its own address; «Выбрать барбера»", async ({ page }) => {
    const milena = nameOf("milena");
    await page.goto("/ru");
    await hydrated(page);
    await row(page, milena).getByRole("button", { name: c.about(milena) }).click();
    await expect(page).toHaveURL(/\/ru\/barber\/milena$/);
    const p = over(page);
    // the photo, the name, the role; no stars without a review; «Отзывы» with the card to write one
    await expect(p.getByRole("heading", { level: 1, name: milena })).toBeVisible();
    await expect(p.locator(".bp-ava img")).toBeVisible();
    await expect(p.locator(".bp-role")).toHaveText(c.barberK);
    await expect(p.locator(".bp-rating")).toHaveCount(0);
    await expect(p.getByRole("heading", { level: 2, name: c.salon.reviews, exact: true })).toBeVisible();
    await expect(p.getByText(c.salon.noneYet)).toBeVisible();
    await expect(p.locator(".rv")).toHaveCount(0);
    const card = p.getByRole("region", { name: c.salon.rate });
    await expect(card.getByRole("button")).toHaveCount(5);
    // the step under it is out of sight, its button too; «Выбрать барбера» instead
    await expect(page.getByRole("radio")).toHaveCount(0);
    await expect(cont(page)).toHaveCount(0);
    const choose = page.getByRole("button", { name: c.pickThis, exact: true });
    await expect(choose).toBeVisible();
    await expectNoSideScroll(page);
    await shot(page, "2-barber-page");

    // a star opens the sheet with him already chosen under «О ком отзыв»; closed, nothing is sent
    await card.getByRole("button", { name: c.salon.rateN(5) }).click();
    const sheet = page.getByRole("dialog", { name: c.salon.yours });
    await expect(sheet.getByRole("radio", { name: milena, exact: true })).toHaveAttribute("aria-checked", "true");
    await expect(sheet.getByRole("radio", { name: c.salon.whomSalon, exact: true })).toHaveAttribute("aria-checked", "false");
    await expectNoSideScroll(page);
    await shot(page, "2-barber-review");
    // Escape closes the sheet alone, not the page under it
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(p.getByRole("heading", { level: 1, name: milena })).toBeVisible();

    // back: the list as it was, «any» still picked
    await p.getByRole("button", { name: c.back }).click();
    await expect(page).toHaveURL(/\/ru$/);
    await expect(over(page)).toHaveCount(0);
    await expect(page.getByRole("radio", { name: c.anyBarber })).toHaveAttribute("aria-checked", "true");

    // the phone's back closes it too, forward opens it again, Escape closes it
    await row(page, milena).getByRole("button", { name: c.about(milena) }).click();
    await expect(over(page)).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/ru$/);
    await expect(over(page)).toHaveCount(0);
    await page.goForward();
    await expect(over(page).getByRole("heading", { level: 1, name: milena })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(over(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/ru$/);

    // a reload keeps it open, the booking start under it; «Выбрать барбера» picks him there
    await row(page, milena).getByRole("button", { name: c.about(milena) }).click();
    await expect(page).toHaveURL(/\/ru\/barber\/milena$/);
    await page.reload();
    await hydrated(page);
    await expect(over(page).getByRole("heading", { level: 1, name: milena })).toBeVisible();
    await page.getByRole("button", { name: c.pickThis, exact: true }).click();
    await expect(page).toHaveURL(/\/ru$/);
    await expect(over(page)).toHaveCount(0);
    await expect(page.getByRole("radio", { name: new RegExp(`^${milena}`) })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("radio", { name: c.anyBarber })).toHaveAttribute("aria-checked", "false");
    await expect(cont(page)).toBeEnabled();

    // its own address, in Estonian; choosing there picks him on the start
    const e = COPY.et;
    const slava = nameOf("slava");
    await page.goto("/et/barber/slava");
    await hydrated(page);
    await expect(over(page).getByRole("heading", { level: 1, name: slava })).toBeVisible();
    await expect(over(page).getByText(e.salon.noneYet)).toBeVisible();
    await page.getByRole("button", { name: e.pickThis, exact: true }).click();
    await expect(page).toHaveURL(/\/et$/);
    await expect(page.getByRole("radio", { name: new RegExp(`^${slava}`) })).toHaveAttribute("aria-checked", "true");

    // a barber who is not booked online (an old link): the booking start
    await page.goto("/ru/barber/nobody-here");
    await expect(page).toHaveURL(/\/ru$/);
    await hydrated(page);
    await expect(over(page)).toHaveCount(0);
    await expect(listed(page)).toHaveText(FULL);
  });

  test("the details' pencils on the services and on the time change one thing and come straight back, the form as it was", async ({ page }, info) => {
    const phone = `+372 5555 04${info.project.name === "iphone" ? "72" : "71"}`;
    const day = dayWhere(tallinnDate(14), ["slava"]);
    await toDetails(page, { b: "slava", services: [CLIP], date: day });
    await fillForm(page, phone);
    await expect(page.locator(".sum-svc")).toHaveCount(1);
    const t0 = await when(page).innerText();

    // the services: the ticks as they are; one more, «Продолжить»: the details, the same start, a later end
    await page.getByRole("button", { name: c.editServices }).click();
    await expect(page.getByRole("heading", { level: 1, name: c.chooseServices })).toBeVisible();
    await expect(svc(page, CLIP)).toHaveAttribute("aria-checked", "true");
    await expect(svc(page, BEARD)).toHaveAttribute("aria-checked", "false");
    await svc(page, BEARD).click();
    await expect(page.locator(".basket")).toContainText(c.nServices(2));
    await cont(page).click();
    await expect(details(page)).toBeVisible();
    await expect(page.locator(".sum-svc")).toHaveCount(2);
    const t1 = await when(page).innerText();
    expect(t1.slice(0, 5)).toBe(t0.slice(0, 5));
    expect(t1).not.toBe(t0);
    await expect(who(page)).toHaveText(nameOf("slava"));
    await formKept(page, phone);
    await shot(page, "3-details");

    // «Назад» there instead: the services as they were
    await page.getByRole("button", { name: c.editServices }).click();
    await svc(page, BEARD).click();
    await expect(page.locator(".basket")).toContainText(c.nServices(1));
    await back(page).click();
    await expect(details(page)).toBeVisible();
    await expect(page.locator(".sum-svc")).toHaveCount(2);
    await expect(when(page)).toHaveText(t1);
    await formKept(page, phone);

    // the time: the one chosen is marked; another one, «Продолжить»: the details
    await page.getByRole("button", { name: c.editTime }).click();
    await expect(page.locator(".slots .slot[aria-pressed=true]")).toHaveCount(1);
    await page.locator(".slots .slot:not([disabled])").last().click();
    await cont(page).click();
    await expect(details(page)).toBeVisible();
    const t2 = await when(page).innerText();
    expect(t2).not.toBe(t1);
    await expect(page.locator(".sum-svc")).toHaveCount(2);
    await formKept(page, phone);
    // «Назад» there instead: the time as it was
    await page.getByRole("button", { name: c.editTime }).click();
    await page.locator(".slots .slot:not([disabled])").first().click();
    await back(page).click();
    await expect(details(page)).toBeVisible();
    await expect(when(page)).toHaveText(t2);

    // a third service does not fit the day's last time: the time step, one line saying why, nothing picked
    await page.getByRole("button", { name: c.editServices }).click();
    await svc(page, BUZZ).click();
    await expect(page.locator(".basket")).toContainText(c.nServices(3));
    await cont(page).click();
    await expect(page.locator(".refit")).toHaveText(c.refit);
    await expect(page.locator(".slots .slot").first()).toBeVisible();
    await expect(page.locator(".slots .slot[aria-pressed=true]")).toHaveCount(0);
    await expect(cont(page)).toHaveCount(0);
    await expectNoSideScroll(page);
    await shot(page, "3-refit");
    // «Назад»: the services, still three; «Назад» again: the details as they were
    await back(page).click();
    await expect(page.getByRole("heading", { level: 1, name: c.chooseServices })).toBeVisible();
    await expect(svc(page, BUZZ)).toHaveAttribute("aria-checked", "true");
    await back(page).click();
    await expect(details(page)).toBeVisible();
    await expect(page.locator(".sum-svc")).toHaveCount(2);
    await expect(when(page)).toHaveText(t2);
    await formKept(page, phone);
    // once more, and a time picked there: the details with the three services
    await page.getByRole("button", { name: c.editServices }).click();
    await svc(page, BUZZ).click();
    await cont(page).click();
    await expect(page.locator(".refit")).toBeVisible();
    await page.locator(".slots .slot:not([disabled])").first().click();
    await cont(page).click();
    await expect(details(page)).toBeVisible();
    await expect(page.locator(".refit")).toHaveCount(0);
    await expect(page.locator(".sum-svc")).toHaveCount(3);
    expect(await when(page).innerText()).not.toBe(t2);
    await formKept(page, phone);
    await expectNoSideScroll(page);
    // nothing was booked: the form is left as it is
  });

  test("the details' pencil on the barber: who does these services, each at his price; who is not free then is grey; «Продолжить» comes back with him", async ({ page }, info) => {
    const phone = `+372 5555 04${info.project.name === "iphone" ? "74" : "73"}`;
    const milena = nameOf("milena");
    // «any», a cut, on a day Milena is off and Valentin does not open an hour before the others (his Wednesdays):
    // the first free time is then another barber's too
    const opens = (slug: string, d: string) => demoHours(slug, d)[0]?.[0];
    let day = dayWhere(tallinnDate(14), ["renat", "slava"], ["milena"]);
    for (let i = 0; i < 5 && opens("valentin", day) < opens("renat", day); i++) day = dayWhere(addDays(day, 1), ["renat", "slava"], ["milena"]);
    await toDetails(page, { services: [CLIP], date: day });
    await fillForm(page, phone);
    const first = (await who(page).innerText()).replace(` (${c.firstFree})`, "");
    await expect(who(page)).toHaveText(`${first} (${c.firstFree})`);
    expect(FULL).toContain(first);
    const t0 = await when(page).innerText();

    await page.getByRole("button", { name: c.editBarber }).click();
    await expect(page.getByRole("heading", { level: 1, name: c.chooseBarber })).toBeVisible();
    // everyone who cuts, each with his price and his «i»; the one «any» gave is ticked
    await expect(listed(page)).toHaveText(FULL);
    for (const name of FULL) {
      await expect(row(page, name).locator(".cell-price")).toHaveText(/^\d+([.,]\d+)? €$/);
      await expect(row(page, name).getByRole("button", { name: c.about(name) })).toBeVisible();
    }
    await expect(row(page, first).getByRole("radio")).toHaveAttribute("aria-checked", "true");
    // Milena does not work that day: grey, said why, not to be ticked
    await expect(row(page, milena)).toHaveClass(/\boff\b/);
    await expect(row(page, milena)).toContainText(c.busyThen);
    await expect(row(page, milena).getByRole("radio")).toBeDisabled();
    // the usual bar: how many services, how long, how much
    const bar = page.locator(".basket");
    await expect(bar).toContainText(c.nServices(1));
    await expect(bar.locator(".pr")).toHaveText(await row(page, first).locator(".cell-price").innerText());
    await expectNoSideScroll(page);
    await shot(page, "4-pick");

    // another barber who is free then; his «i» opens his page, and «Выбрать барбера» ticks him here
    const other = page.locator("main.app:not(.ab-app) .cells .cell").filter({ has: page.locator('[role="radio"][aria-checked="false"]:not([disabled])') }).first();
    const name = await other.locator(".cell-txt > span").first().innerText();
    const price = await other.locator(".cell-price").innerText();
    expect(name).not.toBe(first);
    await other.getByRole("button", { name: c.about(name) }).click();
    await expect(page).toHaveURL(/\/ru\/barber\/[a-z]+$/);
    await expect(over(page).getByRole("heading", { level: 1, name })).toBeVisible();
    await page.getByRole("button", { name: c.pickThis, exact: true }).click();
    await expect(over(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: c.chooseBarber })).toBeVisible();
    await expect(row(page, name).getByRole("radio")).toHaveAttribute("aria-checked", "true");
    await expect(row(page, first).getByRole("radio")).toHaveAttribute("aria-checked", "false");
    await expect(bar.locator(".pr")).toHaveText(price);
    // Milena's page from here: she cannot be chosen for this time
    await row(page, milena).getByRole("button", { name: c.about(milena) }).click();
    await expect(over(page).getByRole("heading", { level: 1, name: milena })).toBeVisible();
    await expect(page.locator(".cta .btn")).toHaveText(c.busyThen);
    await expect(page.locator(".cta .btn")).toBeDisabled();
    await over(page).getByRole("button", { name: c.back }).click();
    await expect(over(page)).toHaveCount(0);
    await expect(row(page, name).getByRole("radio")).toHaveAttribute("aria-checked", "true");

    // «Продолжить»: the details with him, at the same time, at his price; the form as it was
    await cont(page).click();
    await expect(details(page)).toBeVisible();
    await expect(who(page)).toHaveText(name);
    expect((await when(page).innerText()).slice(0, 5)).toBe(t0.slice(0, 5));
    await expect(page.locator(".sum-total")).toContainText(price);
    await formKept(page, phone);

    // the pencil again: he is the one ticked; «Назад» leaves him
    await page.getByRole("button", { name: c.editBarber }).click();
    await expect(row(page, name).getByRole("radio")).toHaveAttribute("aria-checked", "true");
    await back(page).click();
    await expect(details(page)).toBeVisible();
    await expect(who(page)).toHaveText(name);
    await formKept(page, phone);

    // only those who do every chosen service: a child's cut is Milena's and Valentin's
    const thu = dayWhere(tallinnDate(14), ["milena"]);
    await toDetails(page, { b: "milena", services: [KID], date: thu });
    await page.getByRole("button", { name: c.editBarber }).click();
    await expect(page.getByRole("heading", { level: 1, name: c.chooseBarber })).toBeVisible();
    await expect(listed(page)).toHaveText([milena, nameOf("valentin")]);
    await expect(row(page, milena).getByRole("radio")).toHaveAttribute("aria-checked", "true");
    await back(page).click();
    await expect(details(page)).toBeVisible();
    await expect(who(page)).toHaveText(milena);
  });

  test("the reminder is a short list with the salon's own picked; the confirmation names the lead chosen", async ({ page }, info) => {
    const phone = `+372 5555 04${info.project.name === "iphone" ? "76" : "75"}`;
    const day = dayWhere(tallinnDate(16), ["milena"]);
    await toDetails(page, { b: "milena", services: [CLIP], date: day });
    // an hour, two, three, the day before, none; the salon's two hours to start with
    const list = remindList(page);
    await expect(list.getByRole("option")).toHaveText([c.remindAt(60), c.remindAt(120), c.remindAt(180), c.remindAt(1440), c.remindNone]);
    await expect(list).toHaveValue("120");
    await expect(list.locator("option:checked")).toHaveText("За 2 часа до визита");
    await fillForm(page, phone);
    await expect(list.locator("option:checked")).toHaveText("За день до визита");
    await expectNoSideScroll(page);
    await shot(page, "5-reminder");
    const from = logMark();
    await page.getByRole("button", { name: c.book, exact: true }).click();
    // a number new to the salon: the SMS code first (e2e/booking-code.spec.ts)
    await passBookingCode(page, phone, from, c);
    await expect(page.getByRole("heading", { level: 1, name: c.booked })).toBeVisible();
    // «Напомним по SMS за день до визита.»
    await expect(page.locator(".lead")).toContainText(c.smsAt(1440));
    await expect(who(page)).toHaveText(nameOf("milena"));

    // and cancelled, so Milena's day is as the other specs expect it
    await page.getByRole("button", { name: c.cancel }).click();
    await page.getByRole("button", { name: c.cancelYes }).click();
    await expect(page.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);
  });

  test("review of round 19: «Продолжить» on the barber «any» gave makes him the choice; a reminder whose time has passed is not offered, and the confirmation says what goes", async ({ page }, info) => {
    const phone = `+372 5555 04${info.project.name === "iphone" ? "78" : "77"}`;
    // «any», a cut, on a day Renat and Slava both work
    const day = dayWhere(tallinnDate(info.project.name === "iphone" ? 22 : 20), ["renat", "slava"]);
    await toDetails(page, { services: [CLIP], date: day });
    await fillForm(page, phone);
    const first = (await who(page).innerText()).replace(` (${c.firstFree})`, "");
    await expect(who(page)).toHaveText(`${first} (${c.firstFree})`);

    // the pencil, he is ticked; «Продолжить» as he is: now he is the client's choice, not «any»
    await page.getByRole("button", { name: c.editBarber }).click();
    await expect(row(page, first).getByRole("radio")).toHaveAttribute("aria-checked", "true");
    await cont(page).click();
    await expect(details(page)).toBeVisible();
    await expect(who(page)).toHaveText(first);
    await formKept(page, phone);

    // this phone's clock 100 minutes before the visit: the day before, three hours and two are past
    // or too close; one hour is offered and picked; «no reminder» stays
    const start = zonedToUtc(day, (await when(page).innerText()).slice(0, 5), "Europe/Tallinn");
    await page.clock.setFixedTime(start - 100 * 60_000);
    await page.locator("#f-comment").fill("E2E: the reminder soon");
    const list = remindList(page);
    await expect(list.getByRole("option")).toHaveText([c.remindAt(60), c.remindNone]);
    await expect(list).toHaveValue("60");
    // an hour before: none is ahead any more, so no row; the salon's own lead goes, its SMS at once
    await page.clock.setFixedTime(start - 60 * 60_000);
    await page.locator("#f-comment").fill("E2E: the reminder now");
    await expect(remindList(page)).toHaveCount(0);
    await shot(page, "6-no-reminder");
    const from = logMark();
    await page.getByRole("button", { name: c.book, exact: true }).click();
    await passBookingCode(page, phone, from, c);
    await expect(page.getByRole("heading", { level: 1, name: c.booked })).toBeVisible();
    await expect(page.locator(".lead")).toContainText(c.smsSoon);
    // booked with him
    await expect(who(page)).toHaveText(first);

    // and cancelled, so the day is as the other specs expect it
    // an hour to go: this screen too asks to call the salon first, as the visit's page does (Renat, 23.12.2026)
    await page.getByRole("button", { name: c.cancel }).click();
    await expect(page.getByRole("heading", { name: c.lateTitle(2) })).toBeVisible();
    await expect(page.locator('form.taken a[href^="tel:"]')).toHaveText(c.callSalon);
    await expect(page.getByText(c.anyTime)).toHaveCount(0);
    await shot(page, "7-booked-late");
    await page.getByRole("button", { name: c.cancelAnyway }).click();
    await expect(page.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);
  });
});

test.describe("the booking form, round 19: with the owner's hand", () => {
  test.use(asOwner);
  const V = A.reviews;

  test("a review written on a barber's page is about him; approved, it is on his page with his stars; then hidden again", async ({ page }, info) => {
    // Slava on Android, Renat on the iPhone: nobody else's stars are looked at meanwhile
    const slug = info.project.name === "iphone" ? "renat" : "slava";
    const name = nameOf(slug);
    const signed = `Тест Барбер ${info.project.name}`;
    const words = `Проверка отзыва о барбере e2e ${info.project.name}.`;
    // as from another address than salon-review.spec.ts: the server takes three reviews an hour from one
    await page.route("**/api/salon/reviews", async (r) => {
      if (r.request().method() !== "POST") return r.continue();
      await r.continue({ headers: { ...r.request().headers(), "x-real-ip": "203.0.113.19" } });
    });
    await page.goto(`/ru/barber/${slug}`);
    await hydrated(page);
    const p = over(page);
    await expect(p.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(p.getByText(c.salon.noneYet)).toBeVisible();
    await p.getByRole("region", { name: c.salon.rate }).getByRole("button", { name: c.salon.rateN(5) }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("radio", { name, exact: true })).toHaveAttribute("aria-checked", "true");
    await sheet.getByLabel(c.salon.name, { exact: true }).fill(signed);
    await sheet.getByLabel(c.salon.text, { exact: true }).fill(words);
    // a person takes a few seconds to write: one sent sooner is taken for a bot's and dropped
    await page.waitForTimeout(2600);
    await sheet.getByRole("button", { name: c.salon.send }).click();
    await expect(sheet.getByRole("heading", { name: c.salon.thanks })).toBeVisible();
    await sheet.getByRole("button", { name: c.salon.done }).click();
    await expect(sheet).toHaveCount(0);
    await expect(p.getByRole("region", { name: c.salon.rate }).getByText(c.salon.sent)).toBeVisible();

    // «Отзывы»: approved by the owner
    await page.goto("/admin/reviews");
    await expect(page.locator("h1.adm-h1:visible", { hasText: V.title })).toBeVisible();
    await hydrated(page);
    await page.getByRole("button", { name: V.showWaiting }).click();
    const item = page.locator(".rv-item:visible, .rv-table tbody tr:visible").filter({ hasText: words });
    await expect(item).toHaveCount(1);
    await expect(item).toContainText(name);
    await item.getByRole("button", { name: new RegExp(`^${esc(V.approveFor(signed, ""))}`) }).click();
    await expect(toast(page)).toContainText(V.approved);

    // his page: five stars and «1 отзыв» under his name, the review itself, without «about whom»
    await page.goto(`/ru/barber/${slug}`);
    await hydrated(page);
    await expect(p.locator(".bp-rating")).toContainText(c.nReviews(1));
    await expect(p.getByText(c.salon.noneYet)).toHaveCount(0);
    await expect(p.locator(".rv")).toHaveCount(1);
    await expect(p.locator(".rv").first()).toContainText(signed);
    await expect(p.locator(".rv").first()).toContainText(words);
    await expect(p.locator(".rv").first().getByRole("img", { name: c.rated("5") })).toBeVisible();
    await expect(p.locator(".rv-about")).toHaveCount(0);
    await expect(p.getByRole("button", { name: c.salon.more })).toHaveCount(0);
    await expectNoSideScroll(page);
    await shot(page, "6-barber-reviews");
    // his row on the list has the stars now
    await p.getByRole("button", { name: c.back }).click();
    await expect(page.getByRole("radio", { name: new RegExp(`^${name}.*${c.nReviews(1)}`) })).toBeVisible();

    // and off again: the reviews as the other specs know them
    await page.goto("/admin/reviews");
    await hydrated(page);
    const again = page.locator(".rv-item:visible, .rv-table tbody tr:visible").filter({ hasText: words });
    await again.getByRole("button", { name: new RegExp(`^${esc(V.hideFor(signed, ""))}`) }).click();
    await expect(toast(page)).toContainText(V.hidden);
    await page.goto(`/ru/barber/${slug}`);
    await hydrated(page);
    await expect(over(page).getByText(c.salon.noneYet)).toBeVisible();
    await expect(over(page).locator(".rv")).toHaveCount(0);
  });

  test("with «Любой специалист» off nobody is picked and «Продолжить» waits for a barber", async ({ page }) => {
    const O = A.online;
    const saved = () => savedNow(page);
    const flip = async (on: boolean) => {
      await page.goto("/admin/settings/online");
      await expect(page.locator("h1.adm-h1:visible", { hasText: A.nav.online })).toBeVisible();
      await hydrated(page);
      const sw = page.getByRole("switch", { name: O.any });
      if ((await sw.isChecked()) === on) return;
      await sw.setChecked(on);
      await saved();
    };
    await flip(false);
    try {
      await page.goto("/ru");
      await hydrated(page);
      await expect(page.getByRole("radio", { name: c.anyBarber })).toHaveCount(0);
      await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
      await expect(cont(page)).toBeDisabled();
      // solid over the list: the rows never show through its words (real phones, 23.11)
      await expect.poll(() => cont(page).evaluate((b) => getComputedStyle(b).backgroundColor)).toBe("rgb(240, 240, 240)");
      await page.getByRole("radio", { name: new RegExp(`^${nameOf("milena")}`) }).click();
      await expect(cont(page)).toBeEnabled();
    } finally {
      await flip(true);
    }
    await page.goto("/ru");
    await hydrated(page);
    await expect(page.getByRole("radio", { name: c.anyBarber })).toHaveAttribute("aria-checked", "true");
  });
});

/** The line under the reminder for a visit at `start`, seen at `now` (board 19): by SMS, as the e2e server has no WhatsApp. */
function remindLine(start: number, min: number, now: number): string {
  const at = start - min * 60_000;
  const day = localParts(at, TZ).date;
  const today = localParts(now, TZ).date;
  const rel = day === today ? c.today : day === addDays(today, 1) ? c.tomorrow : "";
  const date = rel || new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
  return c.remindLine(false, date, localParts(at, TZ).time, rel !== "");
}
/** The line itself. */
const remindHint = (page: Page) => page.locator(".rmd .hint");
/** The consent's tick, named by its words. */
const tick = (page: Page) => page.getByRole("checkbox", { name: c.consent[0].trim() });
/**
 * «Записаться», stopped before the server: what the page sent. The stand-in answers 503, so nothing is
 * booked and the step stays, with its «try again» line.
 */
async function sentBooking(page: Page): Promise<Record<string, unknown>> {
  const sent: Record<string, unknown>[] = [];
  await page.route(
    "**/api/bookings",
    async (r) => {
      sent.push(r.request().postDataJSON());
      await r.fulfill({ status: 503, contentType: "application/json", body: "{}" });
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: c.book, exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: c.errGeneric })).toBeVisible();
  expect(sent).toHaveLength(1);
  return sent[0];
}

test.describe("the details step, board 19", () => {
  test("the reminder on a phone: the OS list in the field's box; «За день» only a day or more ahead; the line says when, or that none comes; the lead is sent", async ({ page }, info) => {
    const day = dayWhere(tallinnDate(info.project.name === "iphone" ? 17 : 15), ["milena"]);
    await toDetails(page, { b: "milena", services: [CLIP], date: day });
    const list = remindList(page);
    // the native list, dressed as the step's other fields: its label above, a 50 px rounded box
    const look = await list.evaluate((el) => ({ h: el.getBoundingClientRect().height, r: getComputedStyle(el).borderTopLeftRadius }));
    expect(look.h).toBeGreaterThanOrEqual(44);
    expect(look.r).toBe("12px");
    const start = zonedToUtc(day, (await when(page).innerText()).slice(0, 5), TZ);

    // a day and an hour ahead: «the day before» is offered; the salon's two hours picked, its line under it
    let now = start - 25 * 3600_000;
    await page.clock.setFixedTime(now);
    await page.locator("#f-comment").fill("E2E: board 19, a day ahead");
    await expect(list.getByRole("option")).toHaveText([c.remindAt(60), c.remindAt(120), c.remindAt(180), c.remindAt(1440), c.remindNone]);
    await expect(list).toHaveValue("120");
    await expect(remindHint(page)).toHaveText(remindLine(start, 120, now));
    await list.selectOption("1440");
    await expect(remindHint(page)).toHaveText(remindLine(start, 1440, now));
    await shot(page, "b19-phone-day-ahead");

    // less than a day ahead: no «day before» any more
    now = start - 23 * 3600_000;
    await page.clock.setFixedTime(now);
    await page.locator("#f-comment").fill("E2E: board 19, less than a day");
    await expect(list.getByRole("option")).toHaveText([c.remindAt(60), c.remindAt(120), c.remindAt(180), c.remindNone]);
    // «Не напоминать»: the line says none comes
    await list.selectOption("off");
    await expect(remindHint(page)).toHaveText(c.remindOff);
    await list.selectOption("60");
    await expect(remindHint(page)).toHaveText(remindLine(start, 60, now));

    // «Записаться» sends the lead picked, as before
    await page.locator("#f-name").fill("Board Nineteen Phone");
    await page.locator("#f-phone").fill(`+372 5555 049${info.project.name === "iphone" ? "2" : "1"}`);
    await tick(page).click();
    const body = await sentBooking(page);
    expect(body.reminderMin).toBe(60);
  });

  test("the whole consent row ticks the box; the policy's link only opens the policy", async ({ page }, info) => {
    const day = dayWhere(tallinnDate(info.project.name === "iphone" ? 18 : 16), ["milena"]);
    await toDetails(page, { b: "milena", services: [CLIP], date: day });
    await expectNoSideScroll(page);

    // the consent: after a hairline, one row of 48 px or more; a press anywhere in it ticks the box
    const row = page.locator(".ag");
    const rb = (await row.boundingBox())!;
    expect(rb.height).toBeGreaterThanOrEqual(48);
    await expect(tick(page)).toHaveAttribute("aria-checked", "false");
    // the row's far end, above the words: neither the box nor the words, still the row
    await row.click({ position: { x: rb.width - 4, y: 4 } });
    await expect(tick(page)).toHaveAttribute("aria-checked", "true");
    // the words untick it, the box ticks it again
    await page.locator("#f-consent-words").click({ position: { x: 4, y: 4 } });
    await expect(tick(page)).toHaveAttribute("aria-checked", "false");
    await tick(page).click();
    await expect(tick(page)).toHaveAttribute("aria-checked", "true");
    // the policy's link only opens the policy, in a new tab
    const [tab] = await Promise.all([page.context().waitForEvent("page"), row.getByRole("link", { name: c.consent[1] }).click()]);
    await tab.close();
    await expect(tick(page)).toHaveAttribute("aria-checked", "true");
    await shot(page, "b19-phone-end");
  });
});

test.describe("the details step, board 19, on a computer", () => {
  test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

  test("the reminder opens the page's own list: rounded, the lead ticked, arrows, Enter, Space, Esc, type-ahead, a click elsewhere; «За 1 час» is sent as 60", async ({ page }, info) => {
    const day = dayWhere(tallinnDate(info.project.name === "iphone" ? 19 : 17), ["milena"]);
    await toDetails(page, { b: "milena", services: [CLIP], date: day });
    const trigger = page.getByRole("button", { name: new RegExp(`^${c.reminder}`) });
    const list = page.getByRole("listbox", { name: c.reminder });
    // no OS list here: a box that opens a list of the page's own
    await expect(remindList(page)).toHaveCount(0);
    await expect(trigger).toHaveAttribute("aria-haspopup", "listbox");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(trigger).toContainText(c.remindAt(120));
    // the field's box; focused, the inputs' rounded ring, never the square outline
    await trigger.focus();
    const look = await trigger.evaluate((el) => {
      const s = getComputedStyle(el);
      return { h: el.getBoundingClientRect().height, r: s.borderTopLeftRadius, outline: s.outlineStyle, ring: s.boxShadow };
    });
    expect(look).toMatchObject({ h: 50, r: "12px", outline: "none" });
    expect(look.ring).not.toBe("none");

    // a click opens it: every lead a visit days ahead allows, the salon's own ticked; a rounded panel
    await trigger.click();
    await expect(list).toBeVisible();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(list.getByRole("option")).toHaveText([c.remindAt(60), c.remindAt(120), c.remindAt(180), c.remindAt(1440), c.remindNone]);
    await expect(list.getByRole("option", { selected: true })).toHaveText(c.remindAt(120));
    const panel = await list.evaluate((el) => ({ r: getComputedStyle(el).borderTopLeftRadius, outline: getComputedStyle(el).outlineStyle, row: getComputedStyle(el.querySelector("[role=option]")!).borderTopLeftRadius }));
    expect(panel).toEqual({ r: "16px", outline: "none", row: "10px" });
    // (the window alone: a full-page picture resizes it, and the list closes as the focus leaves it)
    await test.info().attach("r19-b19-desk-open", { body: await page.screenshot(), contentType: "image/png" });
    await expect(list).toBeVisible();
    // Esc: closed, nothing changed, the focus back on the box
    await page.keyboard.press("Escape");
    await expect(list).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(trigger).toContainText(c.remindAt(120));
    // ↓ opens it on the chosen lead; ↓ moves; Enter picks and closes
    await page.keyboard.press("ArrowDown");
    await expect(list).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(list).toHaveCount(0);
    await expect(trigger).toContainText(c.remindAt(180));
    // ↓ ↑ ↑ and Space: one hour; the list stays closed
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press(" ");
    await expect(trigger).toContainText(c.remindAt(60));
    await expect(list).toHaveCount(0);
    // type-ahead: «н» is «Не напоминать»; the line says none comes (a Russian layout's key: Playwright types
    // letters off the US layout as text alone, with no keydown, so the key is dispatched as one)
    await trigger.dispatchEvent("keydown", { key: "н" });
    await expect(list).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(trigger).toContainText(c.remindNone);
    await expect(remindHint(page)).toHaveText(c.remindOff);
    // a click elsewhere closes it, nothing changed
    await trigger.click();
    await expect(list).toBeVisible();
    await page.mouse.click(40, 400);
    await expect(list).toHaveCount(0);
    await expect(trigger).toContainText(c.remindNone);

    // «За 1 час» with the mouse: the line says when the SMS comes
    await trigger.click();
    await list.getByRole("option", { name: c.remindAt(60), exact: true }).click();
    await expect(list).toHaveCount(0);
    await expect(trigger).toContainText(c.remindAt(60));
    const start = zonedToUtc(day, (await when(page).innerText()).slice(0, 5), TZ);
    await expect(remindHint(page)).toHaveText(remindLine(start, 60, Date.now()));

    await page.locator("#f-name").fill("Board Nineteen Desk");
    await page.locator("#f-phone").fill(`+372 5555 049${info.project.name === "iphone" ? "4" : "3"}`);
    await tick(page).click();
    await expectNoSideScroll(page);
    await shot(page, "b19-desk");
    // «Записаться» sends 60
    const body = await sentBooking(page);
    expect(body.reminderMin).toBe(60);
  });
});

test.describe("a visit booked from the salon's website", () => {
  test("the tab goes away 15 seconds after the client was last busy: a mouse wheel counts as a tap does", async ({ page }) => {
    // the website the tab goes back to when the browser does not let it close, answered here
    await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (r) => r.fulfill({ contentType: "text/html", body: "<title>website</title>" }));
    const left = () => page.evaluate(() => (window as unknown as { __closed?: number }).__closed ?? 0);
    await page.addInitScript(() => {
      window.close = () => void ((window as unknown as { __closed?: number }).__closed = ((window as unknown as { __closed?: number }).__closed ?? 0) + 1);
    });
    const phone = test.info().project.name === "iphone" ? "+372 5555 0797" : "+372 5555 0796";
    await page.goto("/ru?from=site");
    await expect(page).toHaveURL(/\/ru$/);
    await toDetails(page, { services: [KID], date: nextWorkday("milena", 6) });
    await fillForm(page, phone);
    const from = logMark();
    await page.getByRole("button", { name: c.book, exact: true }).click();
    await page.clock.install();
    await passBookingCode(page, phone, from, c);
    await expect(page.getByRole("heading", { level: 1, name: c.booked })).toBeVisible();
    // still reading: a wheel turned at the tenth second starts the wait again
    await page.clock.runFor(10_000);
    await page.evaluate(() => window.dispatchEvent(new WheelEvent("wheel", { deltaY: 120 })));
    await page.clock.runFor(10_000);
    expect(await left()).toBe(0);
    // the page's own scroll, a trackpad's or a finger's
    await page.evaluate(() => document.dispatchEvent(new Event("scroll")));
    await page.clock.runFor(10_000);
    expect(await left()).toBe(0);
    await page.clock.runFor(5_300);
    expect(await left()).toBe(1);
  });
});
