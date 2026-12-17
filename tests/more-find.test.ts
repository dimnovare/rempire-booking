/**
 * «Найти раздел» on a phone's «Ещё» (round 22, board 18): what it looks
 * through for a login (src/app/admin/(app)/more/find-list.ts) and how it
 * finds (src/lib/admin/more-find.ts): any part of a page's name or its
 * group, ё = е, and never a page the login cannot open.
 */
import { describe, expect, it } from "vitest";
import { findList, type FindEntry } from "@/app/admin/(app)/more/find-list";
import { INV_PAGES } from "@/app/admin/(app)/invoices/common";
import { en } from "@/app/admin/copy.en";
import { ru } from "@/app/admin/copy.ru";
import { barOf, moreOf, offFor, TAB_HREF } from "@/lib/admin/app-nav";
import { findKey, findPages, findQuery } from "@/lib/admin/more-find";
import { normalizeRights, toRights } from "@/lib/auth/rights";
import { groupKey, presetRights } from "@/lib/auth/rights-catalogue";
import { legacyHolder } from "@/lib/auth/rights-store";
import type { Holder } from "@/lib/auth/rights";

const RENAT = "11111111-1111-4111-8111-111111111111";
const owner = legacyHolder("owner", "u", null);
const ownerBarber = legacyHolder("owner", "u", RENAT);
const desk = legacyHolder("admin", "u", null);
/** The owner's own set without these switches (a group's switch by `groupKey`). */
function ownerWithout(off: string[], staffId: string | null = null): Holder {
  const full = presetRights("OW");
  return { role: "owner", staffId, rights: toRights(normalizeRights({ preset: "OW", on: full.on.filter((k) => !off.includes(k)), values: full.values })) };
}
const reception: Holder = { role: "admin", staffId: null, rights: toRights(normalizeRights({ preset: "RC", ...presetRights("RC") })) };

const names = (hits: { page: FindEntry }[]) => hits.map((h) => h.page.name);
const hrefs = (list: FindEntry[]) => list.map((e) => e.href).filter((h): h is string => !!h);

describe("how it finds", () => {
  it("any part of the name or the group, whatever the case, ё as е", () => {
    expect(findKey("Счёт")).toBe("счет");
    expect(findQuery("  СЧЁТ  ")).toBe("счет");
    expect(findQuery("рабочий   стол")).toBe("рабочий стол");
    const pages = [
      { name: "Счета", group: "вкладка внизу" },
      { name: "Рабочий стол", group: "Счета" },
      { name: "Записи", group: "Отчёты" },
    ];
    for (const q of ["счёт", "счет", "СЧЕТ", "ЧЁТА"]) expect(names(findPages(pages, q) as never)).toEqual(["Счета", "Рабочий стол"]);
    // the place found, for the bold part: in the name, in the group, or both
    expect(findPages(pages, "счёт")[0]).toMatchObject({ name: [0, 4], group: null });
    expect(findPages(pages, "счёт")[1]).toMatchObject({ name: null, group: [0, 4] });
    expect(findPages(pages, "отчёт")[0]).toMatchObject({ name: null, group: [0, 5] });
    expect(findPages(pages, "стол")[0]).toMatchObject({ name: [8, 12] });
    // nothing typed finds nothing (the tiles stay); nothing that matches is an empty list
    expect(findPages(pages, "   ")).toEqual([]);
    expect(findPages(pages, "касса")).toEqual([]);
  });

  it("those found by their name come before those found by their group alone, each in the list's order", () => {
    const pages = [
      { name: "Рабочий стол", group: "Счета" },
      { name: "Отчёты", group: "Счета" },
      { name: "Записи", group: "Отчёты" },
      { name: "Основные показатели", group: "Отчёты · вкладка внизу" },
    ];
    expect(names(findPages(pages, "отчёт") as never)).toEqual(["Отчёты", "Записи", "Основные показатели"]);
  });
});

describe("what a login looks through", () => {
  it("the owner (not linked): the board's «счёт» finds «Счета» (the tab) and its six pages", () => {
    const list = findList(owner, ru);
    const hits = findPages(list, "счёт");
    expect(names(hits)).toEqual(["Счета", "Рабочий стол", "Получатели", "Товары и услуги", "Процент с продаж", "Отчёты", "Настройки"]);
    expect(hits.map((h) => h.page.group)).toEqual(["вкладка внизу", "Счета", "Счета", "Счета", "Счета", "Счета", "Счета"]);
    expect(hits[0].page.href).toBe("/admin/invoices");
    // «Счета» is listed once: the tab, not also the first page of its own menu
    expect(list.filter((e) => e.href === "/admin/invoices")).toHaveLength(1);
    // «касса» finds nothing
    expect(findPages(list, "касса")).toEqual([]);
  });

  it("every tile, fold, tab, «Мой вход» and «Счета» page, each once, and nothing «Ещё» does not offer", () => {
    for (const who of [owner, ownerBarber, desk, reception, ownerWithout(["finance.invoices"]), ownerWithout([groupKey("staff")], RENAT)]) {
      const list = findList(who, ru);
      const ids = list.map((e) => e.id);
      expect(new Set(ids).size).toBe(ids.length);
      const rows = moreOf(who);
      const off = offFor(who);
      // the tabs
      for (const k of barOf(who)) if (k !== "more") expect(hrefs(list)).toContain(TAB_HREF[k]);
      expect(hrefs(list)).not.toContain("/admin/more");
      // the tiles and the folds of «Салон», «Моё», «Мой вход»
      expect(ids.includes("sale")).toBe(rows.salon.includes("sale"));
      expect(hrefs(list).includes("/admin/requests")).toBe(rows.salon.includes("requests"));
      expect(hrefs(list).includes("/admin/records")).toBe(rows.salon.includes("records"));
      expect(hrefs(list).includes("/admin/changes")).toBe(rows.salon.includes("changes"));
      expect(hrefs(list).includes("/admin/staff")).toBe(rows.salon.includes("staff"));
      expect(hrefs(list).includes("/admin/settings/brand")).toBe(rows.settings.includes("brand"));
      expect(hrefs(list).includes("/b/time")).toBe(rows.mine.includes("time"));
      expect(ids).toEqual(expect.arrayContaining(["/admin/account", "/b/more", "language"]));
      // «Счета»: its pages only with the right to the section, «Процент с продаж» only the owner's
      for (const p of INV_PAGES) expect(hrefs(list).includes(p.href)).toBe(!off.includes("invoices") && (!p.owner || !off.includes("commission")));
    }
  });

  it("a login never finds a page it cannot open: no «Счета» without «Счета и компании», no «Процент с продаж» but the owner's", () => {
    const noInvoices = findList(ownerWithout(["finance.invoices"]), ru);
    expect(findPages(noInvoices, "счёт")).toEqual([]);
    expect(hrefs(noInvoices).some((h) => h.startsWith("/admin/invoices"))).toBe(false);
    expect(names(findPages(findList(desk, ru), "счёт"))).toEqual(["Счета", "Рабочий стол", "Получатели", "Товары и услуги", "Отчёты", "Настройки"]);
    expect(findPages(findList(desk, ru), "процент")).toEqual([]);
    // «Ресепшн»: no money, no setup, no change log
    const rc = findList(reception, ru);
    for (const q of ["счёт", "настройки", "изменения", "сотрудники", "услуги"]) expect(findPages(rc, q), q).toEqual([]);
    expect(names(findPages(rc, "запис"))).toEqual(["Записи"]);
  });

  it("«Отчёты», the tab, is the page «Основные показатели»: found by either word", () => {
    const list = findList(owner, ru);
    const kpi = list.find((e) => e.href === "/admin/analytics")!;
    expect(kpi).toMatchObject({ name: "Основные показатели", group: "Отчёты · вкладка внизу" });
    expect(names(findPages(list, "показат"))).toEqual(["Основные показатели"]);
    expect(findPages(list, "отчёт").map((h) => `${h.page.name} / ${h.page.group}`)).toEqual([
      "Отчёты / Счета",
      "Основные показатели / Отчёты · вкладка внизу",
      "Записи / Отчёты",
      "Отзывы / Отчёты",
      "Визиты / Отчёты",
      "Сообщения / Отчёты",
      "Изменения данных / Отчёты",
    ]);
  });

  it("linked to a barber: «Моё, как барбера» and «Мой день»; «Счета» a tile of «Салон», its pages under «Счета»", () => {
    const list = findList(ownerBarber, ru);
    // «Моё время» by its name, then the two others by their group «Моё, как барбера»
    expect(findPages(list, "моё").map((h) => h.page.href)).toEqual(["/b/time", "/b/sell", "/b/money"]);
    expect(list.find((e) => e.href === "/b")).toMatchObject({ name: "Мой день", group: "вкладка внизу" });
    expect(list.find((e) => e.href === "/admin/invoices")).toMatchObject({ name: "Счета", group: "Салон" });
    expect(list.find((e) => e.href === "/b/money")).toMatchObject({ name: "Мои расчёты", group: "Моё, как барбера" });
    // «Продажа товара» and «Язык» open over the page
    expect(list.find((e) => e.id === "sale")).toMatchObject({ href: null, open: "sale" });
    expect(list.find((e) => e.id === "language")).toMatchObject({ href: null, open: "language" });
  });

  it("in the login's own language", () => {
    const list = findList(owner, en);
    expect(names(findPages(list, "invoic"))).toEqual(["Invoices", "Dashboard", "Receivers", "Products and services", "Sales commission", "Reports", "Settings"]);
    expect(findPages(list, "receiv")[0].page).toMatchObject({ href: "/admin/invoices/receivers", group: en.nav.invoices });
  });
});
