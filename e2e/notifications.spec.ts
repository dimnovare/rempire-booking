import path from "node:path";
import type { Page } from "@playwright/test";
import { OUT } from "./env";
import { A, asOwner, demoId, expect, expectNoSideScroll, hydrated, postBooking, savedNow, smallTargets, tallinnDate, test } from "./helpers";

/**
 * «Настройки → Уведомления» (decision page round 11): the owner sees every
 * message the system sends, by who gets it, and opens one to change when
 * it goes and what its SMS says. The reminder's «SMS, push or both» moved
 * here from «Запросы». Since round 23 (board 1) a type's page has no save
 * bar: every change saves by itself, «Сохранено · Вернуть» on top; a push
 * to the team alone is one card, a client's type a card per channel.
 *
 * The database is shared with every other spec, and the reminder's
 * settings decide what app.spec.ts and visit.spec.ts see: so the tests
 * that save run on Android only, and each puts back what it changed. What
 * is typed saves itself now, so the typing is done on the review request,
 * which is off and sends nothing (tests/notifications.test.ts saves the
 * texts of the others).
 */
const N = A.notif;
const LIST = "/admin/notifications";
/** A client's type's card of one channel. */
const card = (page: Page, ch: string) => page.locator("section.ntf-ch", { has: page.locator(`#ntf-ch-${ch}`) });
/** «Вернуть», beside «Сохранено» on top. */
const putBack = (page: Page) => page.locator(".adm-savest:visible").getByRole("button", { name: A.auto.back, exact: true });

const shot = async (page: Page, name: string, wide = false) => {
  const file = wide ? `pc-notif-${name}.png` : `${test.info().project.name}-notif-${name}.png`;
  const body = await page.screenshot({ fullPage: true, path: path.join(OUT, "screens", file) });
  await test.info().attach(file, { body, contentType: "image/png" });
};

const open = async (page: Page, url: string, title: string) => {
  await page.goto(url);
  await expect(page.locator("h1.adm-h1:visible", { hasText: title })).toBeVisible();
  await hydrated(page);
};

const group = (page: Page, name: string) => page.locator(".ntf-group:visible", { has: page.locator(".ntf-group-name", { hasText: name }) });
const row = (page: Page, type: string) => page.locator(".ntf-row:visible", { has: page.locator(`a[href="${LIST}/${type}"]`) });

test.describe("«Уведомления» on a phone", () => {
  test.use(asOwner);

  test("every message by who gets it, with its switch, channels and timing; «Каналы отправки»", async ({ page }) => {
    await open(page, LIST, A.nav.notifications);
    await expect(page.getByRole("tab")).toHaveText([N.tabs.types, N.tabs.channels]);
    await expect(page.getByRole("tab", { name: N.tabs.types })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".ntf-group:visible .ntf-group-name")).toHaveText([N.groups.client, N.groups.salon, N.groups.staff]);
    await expect(page.getByRole("heading", { level: 2, name: N.groups.client })).toBeVisible();
    await expect(group(page, N.groups.client).locator(".ntf-row")).toHaveCount(7);
    await expect(group(page, N.groups.salon).locator(".ntf-row")).toHaveCount(6);
    await expect(group(page, N.groups.staff).locator(".ntf-row")).toHaveCount(5);
    await expect(group(page, N.groups.client).locator(".ntf-name b")).toHaveText(
      ["reminder", "confirmation", "moved", "cancelled", "birthday", "no_show", "review_request"].map((k) => N.types[k]),
    );
    // the review request waits to be switched on, three hours after the visit; «Новый отзыв» to the salon is on
    await expect(row(page, "review_request").getByRole("switch", { name: N.types.review_request })).not.toBeChecked();
    await expect(row(page, "review_request").locator(".ntf-name small")).toContainText(N.sub.review(N.dur(180)));
    await expect(row(page, "own_review").getByRole("switch", { name: N.types.own_review })).toBeChecked();
    await expect(group(page, N.groups.client).locator(".ntf-count")).toHaveText(N.count(6, 7));
    // the reminder: its channels and when each goes
    const reminder = row(page, "reminder");
    await expect(reminder.locator(".ntf-chip")).toHaveText([N.ch.sms, N.ch.email, N.ch.push]);
    await expect(reminder.locator(".ntf-name small")).toContainText(`${N.chLow.sms} ${N.lead(N.dur(120))}`);
    // the letter goes when the SMS does (Dim, round 19): the visit's own lead, the salon's two hours here
    await expect(reminder.locator(".ntf-name small")).toContainText(`${N.chLow.email} ${N.lead(N.dur(120))}`);
    await expect(row(page, "birthday").locator(".ntf-name small")).toHaveText(N.sub.birthday("10:00"));
    await expect(row(page, "confirmation").locator(".ntf-name small")).toHaveText(N.sub.confirmation);
    await expect(row(page, "day_plan").locator(".ntf-name small")).toHaveText(N.sub.plan("20:00"));
    await expect(reminder.getByRole("switch", { name: N.types.reminder })).toBeChecked();
    await expect(page.getByText(N.foot[0])).toBeVisible();
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
    await shot(page, "list");

    await page.getByRole("tab", { name: N.tabs.channels }).click();
    await expect(page.locator(".ntf-tr-card h2")).toHaveText([N.ch.sms, N.ch.whatsapp, N.ch.email, N.ch.push]);
    // the e2e server prints SMS and letters to its log
    await expect(page.locator(".ntf-tr-card .ntf-state").first()).toHaveText(N.tr.state.console);
    // no WHATSAPP_* here: no WhatsApp, everything by SMS (round 21)
    const wa = page.locator(".ntf-tr-card").nth(1);
    await expect(wa.locator(".ntf-state")).toHaveText(N.tr.waOff);
    await expect(wa).toContainText(N.tr.waNone);
    // push says how many of the team's phones take it
    const phones = await page.locator(".ntf-tr-card").nth(3).locator(".ntf-from").innerText();
    expect(Array.from({ length: 100 }, (_, n) => N.tr.phones(n))).toContain(phones);
    await expectNoSideScroll(page);
    await shot(page, "channels");
  });

  test("a type's page: a card per channel with when it goes, the SMS text with its variables and length, the preview; no save bar", async ({ page }) => {
    await open(page, LIST, A.nav.notifications);
    await row(page, "reminder").locator(".ntf-link").click();
    await expect(page.locator("h1.adm-h1:visible", { hasText: N.types.reminder })).toBeVisible();
    await hydrated(page);
    await expect(page.locator(".ntf-crumb")).toHaveText(`${N.groups.client} · ${N.chLow.sms}, ${N.chLow.email}, ${N.chLow.push}`);
    await expect(page.getByText(N.about.reminder)).toBeVisible();
    // every change saves by itself (round 23): no «Сохранить», no «Отмена», no bar at the bottom
    await expect(page.getByRole("button", { name: A.save, exact: true })).toHaveCount(0);
    await expect(page.locator(".ntf-bar")).toHaveCount(0);
    await expect(page.getByRole("switch", { name: N.types.reminder })).toBeChecked();

    // a card per channel, each with its own switch and when it goes; the push's is «SMS, push or both»
    await expect(page.locator("section.ntf-ch h2")).toHaveText([N.ch.sms, N.ch.email, N.pushTo.client]);
    await expect(card(page, "sms").getByRole("switch", { name: `${N.send}: ${N.ch.sms}` })).toBeChecked();
    await expect(card(page, "email").getByRole("switch", { name: `${N.send}: ${N.ch.email}` })).toBeChecked();
    await expect(card(page, "push").getByRole("switch")).toHaveCount(0);
    // one lead, on the SMS's card; the letter's card has no field of its own and says it goes with the SMS
    await expect(card(page, "sms").getByLabel(N.one.when)).toHaveValue("120");
    await expect(card(page, "email").getByRole("combobox")).toHaveCount(0);
    await expect(card(page, "email").locator(".ntf-ch-when")).toHaveText(N.leadLong(N.dur(120)));
    await expect(card(page, "email").getByText(N.emailWithSms)).toBeVisible();
    await expect(card(page, "push").locator(".ntf-ch-when")).toHaveText(N.sub.withSms);
    await expect(card(page, "push").getByRole("group", { name: N.mode }).getByRole("button")).toHaveText([N.modeBy.sms, N.modeBy.push, N.modeBy.both]);
    // the one line on messages already planned, under the cards
    await expect(page.locator(".ntf-later")).toHaveText(N.later.reminder);

    // the standard text on the SMS's card, drawn with the made-up visit: one SMS, the count under it
    const box = card(page, "sms").getByRole("textbox", { name: N.smsText });
    await expect(box).toHaveValue("{salon}: reminder of your visit on {date} at {time} with {master}. {address}. Change or cancel: {link}");
    await expect(page.locator(".ntf-bubble")).toContainText(/reminder of your visit on \d\d\.\d\d at 14:30/);
    await expect(card(page, "sms").locator(".ntf-meter")).toContainText(/ · 1 SMS$/);
    await expect(card(page, "sms").getByRole("button", { name: `{client} ${N.vars.client}` })).toBeVisible();
    await expect(page.getByRole("button", { name: N.standard })).toHaveCount(0);
    // the letter's own text, folded under the e-mail's card (typed, it saves: that is the review request's test)
    await expect(card(page, "email").locator("details.ntf-extra summary small")).toHaveText(N.extra.none);

    // the letter and the push in each language
    await page.getByRole("tab", { name: N.ch.email }).click();
    await expect(page.locator(".ntf-subj b")).toHaveText(/^Напоминание о записи в /);
    await page.locator(".ntf-preview").getByRole("button", { name: "EN", exact: true }).click();
    await expect(page.locator(".ntf-subj b")).toHaveText(/^Reminder: your /);
    await page.getByRole("tab", { name: N.ch.push }).click();
    await expect(page.locator(".ntf-preview .ntf-push p")).toHaveText(/^Reminder: your visit on \d\d\.\d\d at 14:30/);
    await expectNoSideScroll(page);
    await shot(page, "type");

    // back to the list
    await page.locator("a.ntf-back").click();
    await expect(page.locator("h1.adm-h1:visible", { hasText: A.nav.notifications })).toBeVisible();
  });

  test("a push to the team alone: one card, its switch, four facts, the push under them on a phone", async ({ page }) => {
    await open(page, `${LIST}/own_client`, N.types.own_client);
    await expect(page.locator(".ntf-crumb")).toHaveText(`${N.groups.salon} · ${N.chLow.push}`);
    await expect(page.getByRole("button", { name: A.save, exact: true })).toHaveCount(0);
    const one = page.locator(".ntf-one");
    await expect(one).toHaveCount(1);
    await expect(page.locator("section.ntf-ch")).toHaveCount(0);
    await expect(one.getByRole("switch", { name: N.types.own_client })).toBeChecked();
    await expect(one.locator(".ntf-on")).toHaveText(N.on);
    await expect(one.locator(".ntf-facts dt")).toHaveText([N.one.who, N.one.when, N.one.how, N.one.lang]);
    await expect(one.locator(".ntf-facts dd")).toHaveText([N.one.to.salon, N.one.now.own_client, N.one.byPush, N.one.inLang]);
    await expect(one.getByText(N.one.nothing)).toBeVisible();
    await expect(one.getByRole("heading", { name: N.one.onPhone })).toBeVisible();
    await expect(one.locator(".ntf-one-push b")).toHaveText(/\S/);
    await expect(page.locator(".ntf-later")).toHaveText(N.later.default);
    // a phone: the push under the facts, not beside them
    const facts = (await one.locator(".ntf-one-main").boundingBox())!;
    const phone = (await one.locator(".ntf-one-pv").boundingBox())!;
    expect(phone.y).toBeGreaterThanOrEqual(facts.y + facts.height - 1);
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
    await shot(page, "push-only");

    // a staff push each login has off until he switches it on says so under «Кому»; the evening plan has its hour
    await open(page, `${LIST}/own_plan`, N.types.own_plan);
    await expect(page.locator(".ntf-one .ntf-facts dd").first()).toContainText(N.one.to.salon);
    await expect(page.locator(".ntf-one .ntf-facts dd small")).toHaveText(N.loginsOff.charAt(0).toUpperCase() + N.loginsOff.slice(1));
    await expect(page.locator(".ntf-one").getByLabel(N.one.when)).toHaveValue("20:00");
    await expect(page.locator(".ntf-one").getByText(N.one.nothingButTime)).toBeVisible();
  });

  test("the salon's plan: its hour saves by itself, stays after a reload and is the one in the list; the barbers' keeps 20:00", async ({ page }, info) => {
    test.skip(info.project.name !== "android", "the salon's hour is shared by every spec: one browser changes it");
    await open(page, `${LIST}/own_plan`, N.types.own_plan);
    const when = page.locator(".ntf-one").getByLabel(N.one.when);
    await expect(when).toHaveValue("20:00");
    try {
      await when.selectOption("21:00");
      await savedNow(page);
      await page.reload();
      await hydrated(page);
      await expect(page.locator(".ntf-one").getByLabel(N.one.when)).toHaveValue("21:00");
      // the list says the new hour under the salon's plan; the barbers' plan is its own and stays at 20:00
      await open(page, LIST, A.nav.notifications);
      await expect(row(page, "own_plan").locator(".ntf-name small")).toHaveText(N.sub.plan("21:00"));
      await expect(row(page, "day_plan").locator(".ntf-name small")).toHaveText(N.sub.plan("20:00"));
    } finally {
      // back to 20:00 for every other test
      await open(page, `${LIST}/own_plan`, N.types.own_plan);
      const back = page.locator(".ntf-one").getByLabel(N.one.when);
      if ((await back.inputValue()) !== "20:00") {
        await back.selectOption("20:00");
        await savedNow(page);
      }
    }
  });

  test("«SMS, push or both» is here now, and no longer on «Запросы»; it saves by itself", async ({ page }, info) => {
    test.skip(info.project.name !== "android", "the reminder's switch is shared by every spec: one browser changes it");
    await open(page, "/admin/requests", A.req.title);
    await expect(page.getByRole("group", { name: N.mode })).toHaveCount(0);

    await open(page, `${LIST}/reminder`, N.types.reminder);
    const btn = (v: string) => page.getByRole("group", { name: N.mode }).getByRole("button", { name: N.modeBy[v], exact: true });
    await expect(btn("both")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(N.modeHint.both)).toBeVisible();
    try {
      await btn("push").click();
      await expect(page.getByText(N.modeHint.push)).toBeVisible();
      await savedNow(page);
      await page.reload();
      await hydrated(page);
      await expect(btn("push")).toHaveAttribute("aria-pressed", "true");
    } finally {
      // back to «both» for every other test
      if ((await btn("both").getAttribute("aria-pressed")) !== "true") {
        await btn("both").click();
        await savedNow(page);
      }
    }
  });

  test("a client's type saves while it is changed: a channel off is dimmed, «Вернуть» puts it back; the SMS text saves as it is typed, a wrong one is said beside it", async ({ page }, info) => {
    test.skip(info.project.name !== "android", "the salon's settings are shared: one browser changes them");
    // the review request: off until switched on, so nothing typed here reaches a client
    await open(page, `${LIST}/review_request`, N.types.review_request);
    await expect(page.getByRole("switch", { name: N.types.review_request })).not.toBeChecked();
    await expect(page.locator(".ntf-on")).toHaveText(N.sub.off.charAt(0).toUpperCase() + N.sub.off.slice(1));
    // the whole type off: its cards dimmed, and still there to change
    await expect(page.locator(".ntf-chans")).toHaveClass(/is-off/);
    await expect(card(page, "email")).toHaveCSS("opacity", "0.6");
    await expect(page.locator("section.ntf-ch h2")).toHaveText([N.ch.email, N.pushTo.client, N.ch.sms]);
    const sw = card(page, "email").getByRole("switch", { name: `${N.send}: ${N.ch.email}` });
    await expect(sw).toBeChecked();
    const STANDARD = "{salon}: thank you for your visit! How was it? Leave a review: {link}";
    const box = () => card(page, "sms").getByRole("textbox", { name: N.smsText });
    try {
      // a channel switched off: its card says so, the change saves by itself, «Вернуть» switches it back
      await sw.uncheck();
      await expect(card(page, "email")).toHaveClass(/is-off/);
      await savedNow(page);
      await putBack(page).click();
      await expect(sw).toBeChecked();
      await expect(card(page, "email")).not.toHaveClass(/is-off/);
      await savedNow(page);
      await page.reload();
      await hydrated(page);
      await expect(card(page, "email").getByRole("switch", { name: `${N.send}: ${N.ch.email}` })).toBeChecked();

      // its own words: a variable inserted where the cursor is, the preview and the count follow, and it saves
      await expect(box()).toHaveValue(STANDARD);
      await page.getByRole("tab", { name: N.ch.sms }).click();
      await box().fill("Thanks , see you again: {link}");
      await box().evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(7, 7));
      await card(page, "sms").getByRole("button", { name: `{client} ${N.vars.client}` }).click();
      await expect(box()).toHaveValue("Thanks {client}, see you again: {link}");
      await expect(page.locator(".ntf-bubble")).toContainText(/^Thanks Demo client, see you again: https?:\/\/\S+$/);
      await expect(card(page, "sms").locator(".ntf-meter")).toContainText(/ · 1 SMS$/);
      await expect(card(page, "sms").locator(".ntf-ch-h p")).toHaveText(N.chSub.smsOwn);
      await savedNow(page);
      // a variable this SMS does not know: said under the text, and not saved
      await box().fill("Thanks {nope}");
      await expect(card(page, "sms").locator(".adm-err")).toHaveText(N.bad.unknown("nope"));
      await expect(box()).toHaveAttribute("aria-invalid", "true");
      await page.reload();
      await hydrated(page);
      await expect(box()).toHaveValue("Thanks {client}, see you again: {link}");
    } finally {
      // «Стандартный текст» puts today's back, and that saves too
      const std = card(page, "sms").getByRole("button", { name: N.standard });
      if (await std.count()) {
        await std.click();
        await savedNow(page);
      }
      const back = card(page, "email").getByRole("switch", { name: `${N.send}: ${N.ch.email}` });
      if (!(await back.isChecked())) {
        await back.check();
        await savedNow(page);
      }
    }
    await page.reload();
    await hydrated(page);
    await expect(box()).toHaveValue(STANDARD);
  });

  test("a switch on the list saves by itself", async ({ page }, info) => {
    test.skip(info.project.name !== "android", "the salon's switches are shared: one browser changes them");
    await open(page, LIST, A.nav.notifications);
    // the evening plan for the salon: sent only at 20:00, so no other spec waits for it
    const plan = row(page, "own_plan");
    const sw = plan.getByRole("switch", { name: N.types.own_plan });
    await expect(sw).toBeChecked();
    await expect(group(page, N.groups.salon).locator(".ntf-count")).toHaveText(N.count(6, 6));
    try {
      await sw.uncheck();
      await expect(group(page, N.groups.salon).locator(".ntf-count")).toHaveText(N.count(5, 6));
      await expect(plan.getByRole("status")).toHaveText(A.saved);
      await page.reload();
      await hydrated(page);
      await expect(row(page, "own_plan").getByRole("switch")).not.toBeChecked();
      await expect(row(page, "own_plan")).toHaveClass(/is-off/);
    } finally {
      const back = row(page, "own_plan").getByRole("switch");
      if (!(await back.isChecked())) {
        await back.check();
        await expect(row(page, "own_plan").getByRole("status")).toHaveText(A.saved);
      }
    }
  });
});

test.describe("«Уведомления» on a wide screen", () => {
  test.use({ ...asOwner, viewport: { width: 1440, height: 900 } });
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== "android", "one wide run is enough");
  });

  test("two columns as the board, a row of its own in the sidebar; a client's type's channels side by side, the preview under them", async ({ page }) => {
    await open(page, "/admin/requests", A.req.title);
    const menu = page.getByRole("navigation", { name: A.sections });
    // on a page other than the journal the sidebar already shows the menu
    const all = page.locator(".sb").getByRole("button", { name: A.frame.all });
    if (await all.isVisible()) await all.click();
    // «Уведомления» is the salon's own row (Dim, round 13), no longer under «Настройки»
    await expect(menu.getByRole("link", { name: A.nav.notifications, exact: true })).toHaveAttribute("href", LIST);
    await menu.getByRole("link", { name: A.nav.notifications, exact: true }).click();
    await expect(page.locator("h1.adm-h1:visible", { hasText: A.nav.notifications })).toBeVisible();
    await hydrated(page);
    await expect(page.locator(".cb-crumb:visible")).toHaveText(N.crumb);
    // the client's on the left, the admin's and the barbers' on the right
    const box = async (name: string) => (await group(page, name).boundingBox())!;
    const [client, salon, staff] = [await box(N.groups.client), await box(N.groups.salon), await box(N.groups.staff)];
    expect(client.x).toBeLessThan(salon.x);
    expect(salon.x).toBe(staff.x);
    expect(salon.y).toBeLessThan(staff.y);
    await expectNoSideScroll(page);
    await shot(page, "list", true);

    await open(page, `${LIST}/birthday`, N.types.birthday);
    await expect(page.locator(".ntf-crumb")).toHaveText(`${N.groups.client} · ${N.chLow.email}, ${N.chLow.push}, ${N.chLow.sms}`);
    // one hour for the type, beside its switch; each card says when its channel goes by it
    await expect(page.locator(".ntf-typebar").getByLabel(N.when)).toHaveValue("10:00");
    await expect(card(page, "email").locator(".ntf-ch-when")).toHaveText(N.sub.at("10:00"));
    await expect(card(page, "sms").locator(".ntf-ch-when")).toHaveText(N.sub.smsFallback("10:00", N.dur(40)));
    // three cards in a row, as wide as each other; the line and the preview under them
    const boxes = await Promise.all(["email", "push", "sms"].map(async (ch) => (await card(page, ch).boundingBox())!));
    expect(boxes.map((b) => Math.round(b.y))).toEqual([Math.round(boxes[0].y), Math.round(boxes[0].y), Math.round(boxes[0].y)]);
    expect(boxes[0].x).toBeLessThan(boxes[1].x);
    expect(boxes[1].x).toBeLessThan(boxes[2].x);
    expect(Math.abs(boxes[0].width - boxes[2].width)).toBeLessThan(2);
    const bottom = Math.max(...boxes.map((b) => b.y + b.height));
    const later = (await page.locator(".ntf-later").boundingBox())!;
    const preview = (await page.locator(".ntf-preview").boundingBox())!;
    expect(later.y).toBeGreaterThanOrEqual(bottom - 1);
    expect(preview.y).toBeGreaterThan(later.y);
    await expect(page.locator(".ntf-later")).toHaveText(`${N.later.default} ${N.later.at}`);
    await page.getByRole("tab", { name: N.ch.email }).click();
    await expect(page.locator(".ntf-frame")).toBeVisible();
    await expectNoSideScroll(page);
    await shot(page, "type", true);

    // the reminder: SMS, e-mail and push side by side too, the SMS text on the SMS's card
    await open(page, `${LIST}/reminder`, N.types.reminder);
    const rem = await Promise.all(["sms", "email", "push"].map(async (ch) => (await card(page, ch).boundingBox())!));
    expect(Math.round(rem[1].y)).toBe(Math.round(rem[0].y));
    expect(Math.round(rem[2].y)).toBe(Math.round(rem[0].y));
    expect(rem[0].x).toBeLessThan(rem[1].x);
    expect(rem[1].x).toBeLessThan(rem[2].x);
    await expect(card(page, "sms").getByRole("textbox", { name: N.smsText })).toBeVisible();
    await shot(page, "reminder", true);
  });

  test("a push to the team alone: one card, the facts on the left and the phone at 320px on the right", async ({ page }) => {
    await open(page, `${LIST}/own_client`, N.types.own_client);
    const one = page.locator(".ntf-one");
    const facts = (await one.locator(".ntf-one-main").boundingBox())!;
    const phone = (await one.locator(".ntf-one-pv").boundingBox())!;
    expect(Math.round(phone.width)).toBe(320);
    expect(phone.x).toBeGreaterThan(facts.x + facts.width - 1);
    expect(Math.abs(phone.y - facts.y)).toBeLessThan(2);
    await expect(one.locator(".ntf-one-pv")).toHaveCSS("background-color", "rgb(238, 240, 244)");
    // the push in each language
    const body = one.locator(".ntf-one-push p").last();
    const ru = await body.innerText();
    await one.getByRole("button", { name: "EN", exact: true }).click();
    await expect(body).not.toHaveText(ru);
    await expectNoSideScroll(page);
    await shot(page, "push-only", true);
  });

  test("what a change did is said at the title's right end, with «Вернуть»", async ({ page }) => {
    // the review request is off and sends nothing: its channel switch is safe to change
    await open(page, `${LIST}/review_request`, N.types.review_request);
    const sw = card(page, "push").getByRole("switch", { name: `${N.send}: ${N.ch.push}` });
    await expect(sw).toBeChecked();
    try {
      await sw.uncheck();
      const status = page.locator(".ntf-titlerow .adm-savest.is-head [role=status]");
      await savedNow(page, status);
      const title = (await page.locator("h1.adm-h1:visible").boundingBox())!;
      const said = (await status.boundingBox())!;
      expect(said.x).toBeGreaterThan(title.x + title.width);
      await page.locator(".ntf-titlerow").getByRole("button", { name: A.auto.back, exact: true }).click();
      await expect(sw).toBeChecked();
      await savedNow(page, status);
    } finally {
      const back = card(page, "push").getByRole("switch", { name: `${N.send}: ${N.ch.push}` });
      if (!(await back.isChecked())) {
        await back.check();
        await savedNow(page);
      }
    }
  });

  test("the bell in the sidebar's head: a red dot for an online booking; its panel at the right edge, as the product we follow", async ({ page }) => {
    // booked online for a fake client through the booking's own API: Renat hears of it (own_online), phone or not
    const CLIENT = "Bell Test Client";
    const staff = demoId("staff", "milena");
    const service = demoId("service", "clip");
    const res = await page.request.get(`/api/slots?services=${service}&staff=${staff}&from=${tallinnDate(40)}&days=10`);
    expect(res.ok()).toBe(true);
    const day = ((await res.json()) as { days: { d: string; s: [number, string, number][] }[] }).days.find((d) => d.s.length > 0);
    expect(day).toBeTruthy();
    const slot = day!.s[Math.floor(day!.s.length / 2)];
    // (through the SMS code when the number is new: postBooking)
    const booked = await postBooking(page.request, "e2e-bell-online-0000", {
      serviceIds: [service],
      staffId: staff,
      startsAt: new Date(slot[0]).toISOString(),
      extraCents: slot[2],
      name: CLIENT,
      phone: "+372 5555 0788",
      locale: "ru",
      smsReminder: false,
    });
    expect([200, 201]).toContain(booked.status());

    await page.goto("/admin");
    await hydrated(page);
    const vw = page.viewportSize()!;
    const bell = page.locator(".sb-head").getByRole("button", { name: /^Уведомления/ });
    await expect(bell).toBeVisible();
    await expect(bell).toHaveAttribute("aria-haspopup", "dialog");
    await expect(bell).toHaveAttribute("aria-expanded", "false");
    // at the right end of the head row, the product's 24 × 47, the sidebar's soft grey
    const box = (await bell.boundingBox())!;
    expect([Math.round(box.width), Math.round(box.height)]).toEqual([24, 47]);
    expect(Math.round(box.x + box.width)).toBeGreaterThanOrEqual(200);
    expect(Math.round(box.x + box.width)).toBeLessThanOrEqual(220);
    await expect(bell).toHaveCSS("color", "rgb(198, 203, 211)");
    // the dot: something is unread, the product's red
    const dot = bell.locator(".bell-dot");
    await expect(dot).toBeVisible();
    await expect(dot).toHaveCSS("background-color", "rgb(247, 44, 50)");

    await bell.click();
    await expect(bell).toHaveAttribute("aria-expanded", "true");
    const panel = page.getByRole("dialog", { name: A.nav.notifications });
    await expect(panel.getByRole("heading", { name: A.nav.notifications, level: 2 })).toBeVisible();
    // over the right edge, top to bottom, 321px, white, square, no shade over the page; slid in
    await expect(panel).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
    const pbox = (await panel.boundingBox())!;
    expect([Math.round(pbox.x), Math.round(pbox.y), Math.round(pbox.width), Math.round(pbox.height)]).toEqual([vw.width - 321, 0, 321, vw.height]);
    await expect(panel).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(panel).toHaveCSS("border-radius", "0px");
    await expect(panel).toHaveCSS("animation-duration", "0.3s");
    await expect(page.locator(".adm-sheet-wrap, .iv-dlg-wrap")).toHaveCount(0);

    // «Записи»: its unread count, «Прочитать все», the newest rows in a light-blue box; «Остальные» below
    const visits = panel.getByRole("region", { name: A.bell.visits });
    await expect(visits.getByRole("heading", { name: A.bell.visits, level: 3 })).toHaveCSS("font-size", "16px");
    await expect(visits.locator(".bell-count")).toHaveText(/^(\d+|99\+)$/);
    await expect(visits.getByRole("button", { name: A.bell.readAll })).toBeVisible();
    await expect(visits.locator(".bell-mini")).toHaveCSS("background-color", "rgb(240, 246, 255)");
    expect(await visits.locator(".bell-mini li").count()).toBeLessThanOrEqual(3);
    const mini = visits.locator(".bell-mini-row").first();
    await expect(mini.locator(".bell-mini-title")).toHaveText("Новая онлайн-запись");
    await expect(mini).toHaveAttribute("href", `/admin?d=${day!.d}`);
    await expect(mini.locator("time")).toHaveText(/^\d\d:\d\d$/);
    await expect(mini.locator(".bell-new")).toHaveCSS("background-color", "rgb(233, 252, 83)");
    await expect(panel.getByRole("region", { name: A.bell.other })).toBeVisible();
    await expectNoSideScroll(page);
    await shot(page, "bell", true);

    // a click on the page and on the bell again leave it open; opening read nothing
    await page.locator(".sb-month-head span").click();
    await bell.click();
    await expect(panel).toBeVisible();
    await expect(dot).toBeVisible();

    // «Показать полностью»: «‹ Назад», the group's title, the filters, every row with its words
    await visits.getByRole("button", { name: A.bell.showAll }).click();
    await expect(panel.getByRole("button", { name: A.bell.back })).toBeVisible();
    await expect(panel.getByRole("heading", { name: A.bell.visits, level: 2 })).toHaveCSS("font-size", "20px");
    const chips = panel.getByRole("group", { name: A.bell.filterLabel }).getByRole("button");
    await expect(chips).toHaveText(Object.values(A.bell.filters));
    await expect(chips.first()).toHaveAttribute("aria-pressed", "true");
    await expect(chips.first()).toHaveCSS("background-color", "rgb(68, 73, 81)");
    const row = panel.locator(".bell-item", { hasText: CLIENT });
    await expect(row).toHaveCount(1);
    await expect(row).toHaveClass(/is-unread/);
    await expect(row.locator(".bell-ic")).toHaveCSS("border-radius", "50%");
    // the cancelled ones only: not this one
    await chips.filter({ hasText: A.bell.filters.cancelled }).click();
    await expect(chips.filter({ hasText: A.bell.filters.cancelled })).toHaveAttribute("aria-pressed", "true");
    await expect(panel.locator(".bell-item", { hasText: CLIENT })).toHaveCount(0);
    await chips.filter({ hasText: A.bell.filters.new }).click();
    await expect(row).toHaveCount(1);
    // on hover an unread row trades its dot for its «read» mark
    await row.hover();
    const mark = row.getByRole("button", { name: A.bell.read });
    await expect(mark).toHaveCSS("opacity", "1");
    await mark.click();
    await expect(row).not.toHaveClass(/is-unread/);
    await shot(page, "bell-all", true);

    // back, and «Прочитать все» of each group: the red dot goes
    await panel.getByRole("button", { name: A.bell.back }).click();
    await expect(visits).toBeVisible();
    for (const name of [A.bell.visits, A.bell.other]) {
      const readAll = panel.getByRole("region", { name }).getByRole("button", { name: A.bell.readAll });
      if (await readAll.count()) await readAll.click();
    }
    await expect(dot).toHaveCount(0);
    // this test's own row only: in a full run other tests' bookings may come in after «Прочитать все»
    await expect(visits.locator(`.bell-mini-row[href="/admin?d=${day!.d}"] .bell-new`)).toHaveCount(0);

    // Esc slides it out and gives the focus back
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(bell).toBeFocused();
    await expect(bell).toHaveAttribute("aria-expanded", "false");
    // a row clicked goes where the push's tap goes, and the panel closes
    await bell.press("Enter");
    await panel.getByRole("region", { name: A.bell.visits }).locator(".bell-mini-row").first().click();
    await expect(page).toHaveURL(/\/admin\?d=\d{4}-\d{2}-\d{2}$/);
    await expect(panel).toHaveCount(0);
    // still read after a reload
    await page.reload();
    await hydrated(page);
    await expect(bell).toBeVisible();
    await expect(bell.locator(".bell-dot")).toHaveCount(0);
  });
});
