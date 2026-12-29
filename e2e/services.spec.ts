import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { eur } from "../src/app/admin/copy.shared";
import { DEMO } from "../tools/demo-structure.mjs";
import { OUT } from "./env";
import { A, asOwner, demoId, expect, expectNoSideScroll, hydrated, smallTargets, still, test } from "./helpers";

/**
 * «Услуги» as the table of the admin we follow (Dim, decisions round 11;
 * the boards «Услуги, таблица» and «Услуга, окно»), on the demo's eight
 * services and five barbers (tools/demo-structure.mjs): fake, as everything
 * here. Every change a test makes it puts back, as the next spec sees the
 * same database. Its screenshots are e2e/.out/screens/pc-services*.png and
 * <phone>-services*.png.
 *
 * Round 22 (the board «Услуги»): one title; the barbers' range where the
 * row said «от» or «Индивидуально»; faces with «n из m»; «только в салоне»
 * beside a switch that is off; a click on a row shows the service in the
 * side panel, and the pencil (or the panel's button) opens its window.
 */
const S = A.services;
const name = (slug: string) => DEMO.services.find((s: { slug: string }) => s.slug === slug)!.name.ru as string;
const CLIP = name("clip");
const BUZZ = name("buzz");
const CUTBEARD = name("cutbeard");
const GREY = name("grey");
const KID = name("kid");
const FS = name("fs");

const shot = async (page: Page, what: string) => {
  const body = await page.screenshot({ path: path.join(OUT, "screens", `${test.info().project.name === "android" && page.viewportSize()!.width >= 900 ? "pc" : test.info().project.name}-services-${what}.png`) });
  await test.info().attach(`services-${what}`, { body, contentType: "image/png" });
};
/** A service's row in the table. */
const row = (page: Page, service: string) => page.locator(".sv-row:visible").filter({ has: page.getByRole("button", { name: service, exact: true }) });
/** A service's window: its name is its title. */
const win = (page: Page, title: string) => page.locator(".sv-win").and(page.getByRole("dialog", { name: title, exact: true }));
/** A service in the side panel (sheet.tsx): its name is its title too. */
const pane = (page: Page, title: string) => page.locator(".adm-sheet").and(page.getByRole("dialog", { name: title, exact: true }));
/** «30–35 €», as the table writes a range. */
const range = (from: number, to: number) => `${eur(from).replace(" €", "")}–${eur(to)}`;
const barber = (w: Locator, who: string) => w.locator(".sv-srow").filter({ hasText: who });

test.describe("«Услуги»", () => {
  test.use(asOwner);

  test.describe("on a wide screen", () => {
    test.use({ viewport: { width: 1440, height: 900 } });
    test.beforeEach(({}, info) => {
      test.skip(info.project.name !== "android", "one wide run is enough");
    });

    test("the table: the head, a category with its count, the columns, the sums of the barbers; search and fold", async ({ page }) => {
      await page.goto("/admin/services");
      await hydrated(page);
      // one title, «Услуги», with its count; no breadcrumb under it
      await expect(page.getByRole("heading", { level: 1, name: S.title, exact: true })).toBeVisible();
      await expect(page.locator(".sv-count")).toHaveText("8");
      await expect(page.locator(".adm-star:visible")).toHaveCount(1);
      await expect(page.locator(".sv-crumb")).toHaveCount(0);
      await expect(page.getByRole("searchbox", { name: S.search })).toBeVisible();
      const add = page.getByRole("button", { name: S.add });
      await expect(add).toHaveCSS("background-color", "rgb(233, 252, 83)");

      // one category, «Барберинг · 8 услуг», a grey head
      const head = page.locator(".sv-ghead:visible");
      await expect(head).toHaveCount(1);
      await expect(head).toHaveText(new RegExp(`^Барберинг\\s*· ${S.servicesN(8)}`));
      await expect(head).toHaveCSS("background-color", "rgb(240, 243, 248)");
      // 56px, its name in the middle as its pencil and chevron are
      const [hb, nb] = await Promise.all([head.boundingBox(), head.locator(".sv-gname").boundingBox()]);
      expect(Math.round(hb!.height)).toBe(56);
      expect(Math.abs(nb!.y + nb!.height / 2 - (hb!.y + hb!.height / 2))).toBeLessThan(2);
      await expect(page.locator(".sv-cols:visible [role=columnheader]")).toHaveText([S.cols.name, S.cols.online, S.cols.price, S.cols.time, S.cols.barbers, ""]);
      await expect(page.locator(".sv-row:visible")).toHaveCount(8);
      expect(Math.round((await row(page, CLIP).boundingBox())!.height)).toBe(52);

      // the barbers' sums: Renat's 35 € and Valentin's 30–35 € for the grey make the base's own range, so
      // nothing under it; Renat's 45 minutes for the cut make «45–60 мин», with «у каждого своя» under it
      await expect(row(page, GREY).locator(".sv-price")).toHaveText(range(3000, 3500));
      await expect(row(page, GREY).locator(".sv-sub")).toHaveCount(0);
      await expect(row(page, CLIP).locator(".sv-c-time > span")).toHaveText(S.minRange(45, 60));
      await expect(row(page, CLIP).locator(".sv-c-time .sv-sub")).toHaveText(S.eachOwn);
      await expect(row(page, BUZZ).locator(".sv-c-time")).toHaveText(A.mins(45));
      await expect(row(page, BUZZ).locator(".sv-price")).toHaveText(eur(3500));
      // five barbers cut: four faces and «5 из 5», the names on hover; the fathers and sons are Valentin's alone
      await expect(row(page, CLIP).locator(".sv-face")).toHaveCount(4);
      await expect(row(page, CLIP).locator(".sv-nofm")).toHaveText(S.nOfM(5, 5));
      await expect(row(page, CLIP).locator(".sv-faces")).toHaveAttribute("title", "Jevgeni Hair, Slava Krasytel, Renat Gayanov, Valentin Nachinov, Milena Orehhova");
      expect(await row(page, CLIP).locator(".sv-face").evaluateAll((fs) => fs.map((f) => f.getAttribute("title")))).toEqual(["Jevgeni Hair", "Slava Krasytel", "Renat Gayanov", "Valentin Nachinov"]);
      await expect(row(page, FS).locator(".sv-face")).toHaveCount(1);
      await expect(row(page, FS).locator(".sv-nofm")).toHaveText(S.nOfM(1, 5));
      expect((await row(page, CLIP).locator(".sv-face").first().boundingBox())!.height).toBe(24);
      // every switch is on: no «Вкл» beside it, and no «только в салоне»
      await expect(page.locator(".sv-row:visible .sv-onl")).toHaveText(Array(8).fill(""));
      await expectNoSideScroll(page);
      await shot(page, "table");

      // the search leaves out what does not match, across the languages
      const search = page.getByRole("searchbox", { name: S.search });
      await search.fill("бород");
      await expect(page.locator(".sv-row:visible")).toHaveCount(2);
      await search.fill("Isa ja poeg");
      await expect(page.locator(".sv-row:visible")).toHaveCount(1);
      await search.fill("нет такой");
      await expect(page.getByRole("status").filter({ hasText: S.nothing })).toBeVisible();
      await search.fill("");

      // the chevron folds the category, and it stays folded for this tab
      await page.getByRole("button", { name: S.fold("Барберинг") }).click();
      await expect(page.locator(".sv-row:visible")).toHaveCount(0);
      await page.reload();
      await hydrated(page);
      await expect(page.locator(".sv-row:visible")).toHaveCount(0);
      await page.getByRole("button", { name: S.unfold("Барберинг") }).click();
      await expect(page.locator(".sv-row:visible")).toHaveCount(8);

      // a small laptop: the columns give way, and the table scrolls inside its card, never the page
      await page.setViewportSize({ width: 1024, height: 768 });
      await expectNoSideScroll(page);
      await expect(row(page, CLIP).getByRole("button", { name: S.open(CLIP) })).toBeVisible();
    });

    test("the switch and the price in place write at once", async ({ page }) => {
      await page.goto("/admin/services");
      await hydrated(page);
      const sw = page.getByRole("switch", { name: S.onlineOf(KID) });
      await expect(sw).toBeChecked();
      await sw.click();
      await expect(sw).not.toBeChecked();
      // off: «только в салоне», in grey
      await expect(row(page, KID).locator(".sv-onl")).toHaveText(S.offline);
      await expect(row(page, KID).locator(".sv-onl > span")).toHaveCSS("color", "rgb(103, 107, 117)");
      await page.reload();
      await hydrated(page);
      await expect(page.getByRole("switch", { name: S.onlineOf(KID) })).not.toBeChecked();
      await page.getByRole("switch", { name: S.onlineOf(KID) }).click();
      await expect(page.getByRole("switch", { name: S.onlineOf(KID) })).toBeChecked();
      await expect(row(page, KID).locator(".sv-onl")).toHaveText("");
      await page.reload();
      await hydrated(page);
      await expect(page.getByRole("switch", { name: S.onlineOf(KID) })).toBeChecked();

      // the price: a dashed link; a click makes it a field with a lime frame; Enter saves, Escape drops
      const price = row(page, BUZZ).locator(".sv-price");
      await expect(price).toHaveCSS("border-bottom-style", "dashed");
      await price.click();
      const field = page.getByRole("textbox", { name: S.priceOf(BUZZ) });
      await expect(field).toHaveValue("35");
      await expect(row(page, BUZZ).locator(".sv-pin")).toHaveCSS("border-top-color", "rgb(127, 142, 0)");
      await field.fill("99");
      await field.press("Escape");
      await expect(price).toHaveText(eur(3500));
      await price.click();
      await field.fill("36");
      await field.press("Enter");
      // every barber had the base's price, so all follow it: one price still
      await expect(row(page, BUZZ).locator(".sv-price")).toHaveText(eur(3600));
      await page.reload();
      await hydrated(page);
      await expect(row(page, BUZZ).locator(".sv-price")).toHaveText(eur(3600));
      await row(page, BUZZ).locator(".sv-price").click();
      await page.getByRole("textbox", { name: S.priceOf(BUZZ) }).fill("abc");
      await page.getByRole("textbox", { name: S.priceOf(BUZZ) }).press("Enter");
      await expect(page.getByRole("alert").filter({ hasText: S.badPrice })).toBeVisible();
      await page.getByRole("textbox", { name: S.priceOf(BUZZ) }).fill("35");
      await page.getByRole("textbox", { name: S.priceOf(BUZZ) }).press("Enter");
      await expect(row(page, BUZZ).locator(".sv-price")).toHaveText(eur(3500));
    });

    test("a service's window: 900px from the right; the barbers' own prices and times; a save changes the row", async ({ page }) => {
      await page.goto("/admin/services");
      await hydrated(page);
      // the pencil opens the window itself
      await row(page, CUTBEARD).getByRole("button", { name: S.open(CUTBEARD) }).click();
      const w = win(page, CUTBEARD);
      await expect(w).toBeVisible();
      const box = (await w.boundingBox())!;
      expect([Math.round(box.width), Math.round(box.x + box.width), Math.round(box.height)]).toEqual([900, 1440, 900]);
      await expect(page.locator(".sv-wrap")).toHaveCSS("background-color", "rgba(43, 49, 52, 0.45)");
      await expect(row(page, CUTBEARD)).toHaveClass(/is-open/);
      await expect(w.locator(".sv-whead p")).toHaveText(S.subtitle("Барберинг", 5));
      await expect(w.getByRole("tab", { name: S.tabMain })).toHaveAttribute("aria-selected", "true");
      await expect(w.getByLabel(S.category)).toHaveValue(demoId("category", "barbering"));
      await expect(w.getByRole("textbox", { name: S.basePrice })).toHaveValue("60");
      await expect(w.getByRole("combobox", { name: S.hours })).toHaveValue("1");
      await expect(w.getByRole("combobox", { name: S.minutes })).toHaveValue("15");

      // five barbers; Valentin and Jevgeni take 90 minutes, their own
      await expect(w.locator(".sv-srow")).toHaveCount(5);
      for (const who of ["Valentin Nachinov", "Jevgeni Hair"]) await expect(barber(w, who).locator(".sv-own")).toHaveText([S.own]);
      for (const who of ["Renat Gayanov", "Slava Krasytel", "Milena Orehhova"]) await expect(barber(w, who).locator(".sv-own")).toHaveCount(0);
      await expect(w.getByRole("combobox", { name: S.timeFor("Valentin Nachinov") })).toHaveValue("90");
      await expect(w.locator(".sv-sum b")).toHaveText([eur(6000), S.minRange(75, 90)]);
      await shot(page, "window");

      // Milena's own price, and Slava does not do it
      await w.getByRole("textbox", { name: S.priceFor("Milena Orehhova") }).fill("65");
      await expect(barber(w, "Milena Orehhova").locator(".sv-own")).toHaveText([S.own]);
      await w.getByRole("switch", { name: S.doesOf("Slava Krasytel") }).click();
      await expect(barber(w, "Slava Krasytel")).toHaveClass(/is-off/);
      await expect(barber(w, "Slava Krasytel")).toContainText(S.doesNot);
      await expect(w.locator(".sv-whead p")).toHaveText(S.subtitle("Барберинг", 4));
      await expect(w.locator(".sv-sum b")).toHaveText([range(6000, 6500), S.minRange(75, 90)]);

      // Escape with changes asks first; «Вернуться» keeps the window
      await page.keyboard.press("Escape");
      const ask = page.getByRole("alertdialog", { name: S.unsaved });
      await expect(ask).toBeVisible();
      await ask.getByRole("button", { name: S.stay }).click();
      await expect(ask).toHaveCount(0);
      await expect(w).toBeVisible();

      await w.getByRole("button", { name: A.save, exact: true }).click();
      await expect(w).toHaveCount(0);
      // the row: the base price, and the barbers' range under it; four of five
      await expect(row(page, CUTBEARD).locator(".sv-price")).toHaveText(eur(6000));
      await expect(row(page, CUTBEARD).locator(".sv-c-price .sv-sub")).toHaveText(S.byBarbers(range(6000, 6500)));
      await expect(row(page, CUTBEARD).locator(".sv-face")).toHaveCount(4);
      await expect(row(page, CUTBEARD).locator(".sv-nofm")).toHaveText(S.nOfM(4, 5));

      // and back as it was
      await row(page, CUTBEARD).getByRole("button", { name: S.open(CUTBEARD) }).click();
      await expect(w).toBeVisible();
      await expect(w.getByRole("textbox", { name: S.priceFor("Milena Orehhova") })).toHaveValue("65");
      await expect(w.getByRole("textbox", { name: S.priceFor("Slava Krasytel") })).toBeDisabled();
      await w.getByRole("textbox", { name: S.priceFor("Milena Orehhova") }).fill("60");
      await w.getByRole("switch", { name: S.doesOf("Slava Krasytel") }).click();
      await w.getByRole("button", { name: A.save, exact: true }).click();
      await expect(w).toHaveCount(0);
      await expect(row(page, CUTBEARD).locator(".sv-price")).toHaveText(eur(6000));
      await expect(row(page, CUTBEARD).locator(".sv-c-price .sv-sub")).toHaveCount(0);
      await expect(row(page, CUTBEARD).locator(".sv-nofm")).toHaveText(S.nOfM(5, 5));
    });

    test("a click on a row shows the service in the side panel beside the table: who does it, each with his price and time", async ({ page }) => {
      await page.goto("/admin/services");
      await hydrated(page);
      await row(page, CUTBEARD).getByRole("button", { name: CUTBEARD, exact: true }).click();
      const p = pane(page, CUTBEARD);
      await expect(p).toBeVisible();
      // 400px on the right under the head; no backdrop, the table gives way and stays in use
      const box = (await p.boundingBox())!;
      expect([Math.round(box.width), Math.round(box.x + box.width)]).toEqual([400, 1440]);
      await expect(page.locator(".sv-page")).toHaveClass(/has-panel/);
      await expect(row(page, CUTBEARD)).toHaveClass(/is-open/);
      await expect(win(page, CUTBEARD)).toHaveCount(0);
      const card = (await page.locator(".sv-card").boundingBox())!;
      expect(card.x + card.width).toBeLessThanOrEqual(box.x);
      await expectNoSideScroll(page);

      // what it is, the sums with the base under them, and each barber with his own price and time
      await expect(p.locator(".sv-pmeta")).toContainText("Барберинг");
      await expect(p.locator(".sv-pmeta")).toContainText(S.onlineOn);
      await expect(p.locator(".sv-ptiles dt")).toHaveText([S.cols.price, S.cols.time]);
      await expect(p.locator(".sv-ptiles dd:not(.sv-pbase)")).toHaveText([eur(6000), S.minRange(75, 90)]);
      await expect(p.locator(".sv-ptiles .sv-pbase")).toHaveText([S.baseIs(A.mins(75))]);
      await expect(p.locator(".sv-phead")).toContainText(S.staffTitle);
      await expect(p.locator(".sv-phead")).toContainText(S.nOfM(5, 5));
      const li = p.locator(".sv-plist li");
      await expect(li).toHaveCount(5);
      const valentin = li.filter({ hasText: "Valentin Nachinov" });
      await expect(valentin).toContainText(A.mins(90));
      await expect(valentin.locator(".sv-own")).toHaveText([S.own]);
      await expect(li.filter({ hasText: "Renat Gayanov" }).locator(".sv-own")).toHaveCount(0);
      await expect(p.locator(".sv-pnot")).toHaveCount(0);
      await shot(page, "panel");

      // another row: the panel follows; who does not do it is named
      await row(page, KID).getByRole("button", { name: KID, exact: true }).click();
      const kid = pane(page, KID);
      await expect(kid).toBeVisible();
      await expect(pane(page, CUTBEARD)).toHaveCount(0);
      await expect(kid.locator(".sv-phead")).toContainText(S.nOfM(2, 5));
      await expect(kid.locator(".sv-pnot")).toHaveText(S.notDoing("Jevgeni Hair, Slava Krasytel, Renat Gayanov"));

      // «Изменить услугу» opens its full window; the panel steps aside meanwhile and comes back after
      const edit = kid.getByRole("button", { name: S.editFull });
      await expect(edit).toHaveCSS("background-color", "rgb(233, 252, 83)");
      await edit.click();
      const w = win(page, KID);
      await expect(w).toBeVisible();
      await expect(page.locator(".adm-sheet")).toHaveCount(0);
      await w.locator(".sv-seam").click();
      await expect(w).toHaveCount(0);
      await expect(pane(page, KID)).toBeVisible();
      // the pencil of another row: the window of that one, and then the panel shows it
      await row(page, BUZZ).getByRole("button", { name: S.open(BUZZ) }).click();
      await expect(win(page, BUZZ)).toBeVisible();
      await win(page, BUZZ).locator(".sv-seam").click();
      await expect(pane(page, BUZZ)).toBeVisible();
      // Escape closes it; the table has the whole page again
      await page.keyboard.press("Escape");
      await expect(page.locator(".adm-sheet")).toHaveCount(0);
      await expect(page.locator(".sv-page")).not.toHaveClass(/has-panel/);
    });

    test("«Добавить услугу» opens a new one; «?open=» opens a service; the round «›» closes it", async ({ page }) => {
      await page.goto("/admin/services");
      await hydrated(page);
      await page.getByRole("button", { name: S.add }).click();
      const fresh = win(page, S.newTitle);
      await expect(fresh).toBeVisible();
      // every barber does a new service at its base, in the first category
      await expect(fresh.getByRole("switch", { name: S.doesOf("Renat Gayanov") })).toBeChecked();
      await expect(fresh.locator(".sv-whead p")).toHaveText(S.subtitle("Барберинг", 5));
      await expect(fresh.getByText(S.range)).toBeVisible();
      await fresh.getByRole("button", { name: A.cancel }).click();
      await expect(fresh).toHaveCount(0);

      await page.goto(`/admin/services?open=${demoId("service", "fs")}`);
      await hydrated(page);
      const w = win(page, FS);
      await expect(w).toBeVisible();
      await expect(w.locator(".sv-whead p")).toHaveText(S.subtitle("Барберинг", 1));
      // the online tab: the switch and the names in the other languages
      await w.getByRole("tab", { name: S.tabOnline }).click();
      await expect(w.getByLabel(S.nameIn.et)).toHaveValue("Isa ja poeg");
      // nothing changed: «Сохранить» waits, and the seam closes it without asking
      await expect(w.getByRole("button", { name: A.save, exact: true })).toBeDisabled();
      const seam = w.locator(".sv-seam");
      await expect(seam).toHaveCSS("border-radius", "50%");
      await seam.click();
      await expect(w).toHaveCount(0);
      await expect(page).toHaveURL(/\/admin\/services$/);
    });

    test("the barber page shows his services and prices only; each opens its window", async ({ page }) => {
      await page.goto(`/admin/staff/${demoId("staff", "renat")}`);
      await hydrated(page);
      const part = page.getByRole("region", { name: A.staff.offersRow });
      await expect(part).toBeVisible();
      await expect(part.getByText(S.onStaff.hint)).toBeVisible();
      await expect(part.locator("input")).toHaveCount(0);
      // his cut takes 45 minutes, his own
      const clip = part.getByRole("link", { name: new RegExp(CLIP) });
      await expect(clip).toHaveAttribute("href", `/admin/services?open=${demoId("service", "clip")}`);
      await expect(clip).toContainText(A.mins(45));
      await expect(clip).toContainText(S.onStaff.own);
      await expect(clip).toContainText(eur(4000));
      await expect(part.getByRole("link", { name: S.onStaff.all })).toHaveAttribute("href", "/admin/services");
      await clip.click();
      await page.waitForURL((u) => u.pathname === "/admin/services");
      await expect(win(page, CLIP)).toBeVisible();
      await expect(win(page, CLIP).getByRole("combobox", { name: S.timeFor("Renat Gayanov") })).toHaveValue("45");
    });
  });

  test("on a phone: a row is the name with its price and time; a tap shows the service in a sheet, its button the window full-screen", async ({ page }) => {
    await page.goto("/admin/services");
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1, name: S.title })).toBeVisible();
    await expect(page.locator(".sv-cols:visible")).toHaveCount(0);
    await expect(row(page, CLIP).locator(".sv-c-name small")).toHaveText(`${eur(4000)} · ${S.minRange(45, 60)}`);
    await expect(row(page, GREY).locator(".sv-c-name small")).toHaveText(`${range(3000, 3500)} · ${A.mins(30)}`);
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
    await shot(page, "list");

    await row(page, CUTBEARD).getByRole("button", { name: CUTBEARD, exact: true }).click();
    const p = pane(page, CUTBEARD);
    await expect(p).toBeVisible();
    const vp0 = page.viewportSize()!;
    await still(page);
    const pb = (await p.boundingBox())!;
    expect(Math.round(pb.y + pb.height)).toBe(vp0.height);
    await expect(p.locator(".sv-plist li")).toHaveCount(5);
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
    await shot(page, "panel");
    await p.getByRole("button", { name: S.editFull }).click();
    const w = win(page, CUTBEARD);
    await expect(w).toBeVisible();
    const vp = page.viewportSize()!;
    const box = (await w.boundingBox())!;
    expect([Math.round(box.x), Math.round(box.width), Math.round(box.height)]).toEqual([0, vp.width, vp.height]);
    await expect(w.getByRole("switch", { name: S.doesOf("Milena Orehhova") })).toBeChecked();
    await expectNoSideScroll(page);
    expect(await smallTargets(page)).toEqual([]);
    await shot(page, "window");
    await w.getByRole("button", { name: A.close }).click();
    await expect(w).toHaveCount(0);
  });
});
