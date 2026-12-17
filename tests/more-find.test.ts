/**
 * «Найти раздел» on a phone's «Ещё» (round 22, board 18; forgiving since
 * Dim's review): what it looks through for a login
 * (src/app/admin/(app)/more/find-list.ts) and how it finds
 * (src/lib/admin/more-find.ts): the name, then the group, directly; then
 * the guesses (a page's own words, its other names, the other keyboard, a
 * slip), precise, and never a page the login cannot open.
 */
import { describe, expect, it } from "vitest";
import { findList, type FindEntry } from "@/app/admin/(app)/more/find-list";
import { INV_PAGES } from "@/app/admin/(app)/invoices/common";
import { en } from "@/app/admin/copy.en";
import { et } from "@/app/admin/copy.et";
import { ru } from "@/app/admin/copy.ru";
import { barOf, moreOf, offFor, TAB_HREF } from "@/lib/admin/app-nav";
import { editDistance, FIND_MAX, FIND_NEAR, findPages, findQuery, otherLayout, readText, slipOf, type Findable } from "@/lib/admin/more-find";
import { FIND_SYNONYMS } from "@/lib/admin/more-synonyms";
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
const ALL = [ru, et, en];

const names = (hits: readonly { page: Findable }[]) => hits.map((h) => h.page.name);
const hrefs = (list: FindEntry[]) => list.map((e) => e.href).filter((h): h is string => !!h);
/** What a question finds directly, and what it guesses, by name. */
const direct = (list: readonly Findable[], q: string) => names(findPages(list, q).direct);
const maybe = (list: readonly Findable[], q: string) => names(findPages(list, q).maybe);
/** Both, as the page lists them. */
const every = (list: readonly FindEntry[], q: string) => {
  const r = findPages(list, q);
  return [...r.direct, ...r.maybe];
};
/** The owner's list as the page builds it: in Russian, with the names in Estonian and English. */
const ownerList = () => findList(owner, ru, ALL);

describe("how it reads what is typed", () => {
  it("any case, ё as е, the Estonian letters as plain ones, punctuation and extra spaces ignored", () => {
    expect(findQuery("  СЧЁТ  ")).toBe("счет");
    expect(findQuery("рабочий   стол")).toBe("рабочий стол");
    expect(findQuery("«Бренд, и — фото!»")).toBe("бренд и фото");
    expect(findQuery("Töötajad")).toBe("tootajad");
    // where each letter was, so the bold part lands on the text as shown
    expect(readText("Бренд и фото").key).toBe("бренд и фото");
    expect(readText("  А,  б ")).toEqual({ key: "а б", at: [2, 3, 6] });
  });

  it("the other keyboard: Latin read as Russian, Russian as Latin", () => {
    expect(otherLayout("cxtn")).toBe("счет");
    expect(otherLayout("CXTN")).toBe("счет");
    expect(otherLayout("yfcnhjqrb")).toBe("настройки");
    expect(otherLayout("ltymub")).toBe("деньги");
    expect(otherLayout("ghfplybrb")).toBe("праздники");
    expect(otherLayout("ыуеештпы")).toBe("settings");
    expect(otherLayout("123")).toBe(null);
  });

  it("a slip: a letter wrong, missing, extra, or two swapped, each counts one; none under 4 letters", () => {
    expect(editDistance("счот", "счет")).toBe(1);
    expect(editDistance("клеинты", "клиенты")).toBe(1);
    expect(editDistance("уведомленя", "уведомления")).toBe(1);
    expect(editDistance("настроики", "настройки")).toBe(1);
    expect(editDistance("abc", "xyz")).toBe(3);
    expect(editDistance("abcdef", "uvwxyz", 1)).toBe(2);
    expect([slipOf("сч"), slipOf("счо"), slipOf("счот"), slipOf("счотаа"), slipOf("клеинты")]).toEqual([0, 0, 1, 1, 2]);
  });
});

describe("how it finds", () => {
  const pages: Findable[] = [
    { name: "Счета", group: "вкладка внизу" },
    { name: "Рабочий стол", group: "Счета" },
    { name: "Записи", group: "Отчёты" },
    { name: "Мои расчёты", group: "Моё, как барбера" },
  ];

  it("the name, then the group; whatever the case, ё as е; the bold part where it was found", () => {
    for (const q of ["счёт", "счет", "СЧЕТ", " счёт! "]) expect(direct(pages, q), q).toEqual(["Счета", "Мои расчёты", "Рабочий стол"]);
    const r = findPages(pages, "счёт").direct;
    expect(r[0]).toMatchObject({ why: "name", name: [0, 4], group: null });
    // inside a word
    expect(r[1]).toMatchObject({ why: "name", name: [6, 10] });
    expect(r[2]).toMatchObject({ why: "group", name: null, group: [0, 4] });
    expect(findPages(pages, "стол").direct[0]).toMatchObject({ name: [8, 12] });
    // nothing typed finds nothing (the tiles stay)
    expect(findPages(pages, "   ")).toEqual({ direct: [], maybe: [], near: false });
  });

  it("best first: the name as typed or its start, a word's start, inside a word, the group", () => {
    const list: Findable[] = [
      { name: "Отчёты по сменам", group: "Касса" },
      { name: "Мои расчёты", group: "Салон" },
      { name: "Счета", group: "Салон" },
      { name: "Рабочий стол", group: "Счета" },
      { name: "Счёт-фактура", group: "Салон" },
    ];
    // «счета»: the page called so before any page that only holds «счет» inside a word
    expect(direct(list, "счета")).toEqual(["Счета", "Рабочий стол"]);
    expect(direct(list, "счёт")).toEqual(["Счета", "Счёт-фактура", "Мои расчёты", "Рабочий стол"]);
    // a word's start; each word typed may start a word of the name
    expect(direct(list, "смен")).toEqual(["Отчёты по сменам"]);
    expect(direct(list, "отч смен")).toEqual(["Отчёты по сменам"]);
    expect(direct(list, "фактур")).toEqual(["Счёт-фактура"]);
  });

  it("under 3 letters only the starts of words: nothing inside, no guesses, nothing offered", () => {
    const list: Findable[] = [
      { name: "Каталог товаров", group: "Салон", words: ["склад"] },
      { name: "Мои расчёты", group: "Моё, как барбера", alts: ["Minu arveldused"] },
      { name: "Клиенты", group: "вкладка внизу" },
    ];
    expect(findPages(list, "ка")).toMatchObject({ direct: [{ page: list[0] }, { page: list[1], why: "group" }], maybe: [] });
    // «чё» is inside «расчёты» only: under 3 letters that is no answer
    expect(findPages(list, "чё")).toEqual({ direct: [], maybe: [], near: false });
    // «ск» starts «склад», a page's own word: no guesses under 3 letters
    expect(findPages(list, "ск")).toEqual({ direct: [], maybe: [], near: false });
    expect(findPages(list, "zz")).toEqual({ direct: [], maybe: [], near: false });
  });

  it("guesses come apart, with what led to them: a page's own word, its other names, the other keyboard, a slip", () => {
    const list: Findable[] = [
      { name: "Счета", group: "вкладка внизу", alts: ["Invoices", "Arved"], words: ["деньги", "касса"] },
      { name: "Настройки", group: "Счета", alts: ["Settings", "Seaded"] },
      { name: "Клиенты", group: "вкладка внизу", alts: ["Clients", "Kliendid"] },
    ];
    expect(findPages(list, "деньги")).toMatchObject({ direct: [], maybe: [{ page: list[0], why: "word", note: "деньги" }], near: false });
    expect(findPages(list, "settin")).toMatchObject({ direct: [], maybe: [{ page: list[1], why: "lang", note: "Settings" }] });
    expect(findPages(list, "kliendid")).toMatchObject({ maybe: [{ page: list[2], why: "lang", note: "Kliendid" }] });
    // the other keyboard: said once for all («счет»), not on each page
    const cx = findPages(list, "cxtn");
    expect(cx).toMatchObject({ layout: "счет", maybe: [{ page: list[0], why: "layout", name: [0, 4] }, { page: list[1], why: "layout", group: [0, 4] }] });
    expect(cx.maybe.map((h) => h.note)).toEqual([undefined, undefined]);
    // the other keyboard reads a page's own word: that word is the one said
    const lt = findPages(list, "ltymub");
    expect(lt).toMatchObject({ layout: "деньги", maybe: [{ page: list[0], why: "layout" }] });
    expect(lt.maybe[0].note).toBeUndefined();
    // the other keyboard reads another of its names: that name beside the page
    expect(findPages(list, "ыуеешт")).toMatchObject({ layout: "settin", maybe: [{ page: list[1], why: "layout", note: "Settings" }] });
    // no other keyboard, nothing said
    expect(findPages(list, "деньги").layout).toBeUndefined();
    expect(findPages(list, "zzz").layout).toBeUndefined();
    expect(findPages(list, "клеинты")).toMatchObject({ maybe: [{ page: list[2], why: "typo" }] });
    // a slip at the start of a longer word: «счот» is «счет…»
    expect(maybe(list, "счот")[0]).toBe("Счета");
  });

  it("a name found as typed brings no near-misses of other words", () => {
    const list: Findable[] = [
      { name: "Получатели", group: "Счета" },
      { name: "Клиенты", group: "вкладка внизу", words: ["покупатели"] },
    ];
    // «покупат» is two letters off «получат»: a slip, but «Получатели» is found as it is typed
    expect(findPages(list, "получат")).toMatchObject({ direct: [{ page: list[0] }], maybe: [] });
    expect(maybe(list, "покупат")[0]).toBe("Клиенты");
  });

  it("nothing at all: the nearest pages instead, the list's order between equals", () => {
    const list: Findable[] = ["Журнал", "Клиенты", "Отзывы", "Счета", "Записи"].map((name) => ({ name, group: "вкладка внизу" }));
    const r = findPages(list, "zzz");
    expect(r.near).toBe(true);
    expect(r.direct).toEqual([]);
    expect(names(r.maybe)).toEqual(["Журнал", "Клиенты", "Отзывы", "Счета"]);
    expect(r.maybe).toHaveLength(FIND_NEAR);
    // the nearest first: «отзиф» is nearest to «Отзывы»
    expect(findPages(list, "отзиф").maybe[0].page.name).toBe("Отзывы");
  });

  it("at most FIND_MAX pages, the direct ones first", () => {
    const list: Findable[] = Array.from({ length: 12 }, (_, i) => ({ name: "Страница " + i, group: "Счета", words: ["деньги"] }));
    const r = findPages(list, "стран");
    expect(r.direct).toHaveLength(FIND_MAX);
    expect(r.maybe).toEqual([]);
    expect(findPages(list, "деньги").maybe).toHaveLength(FIND_MAX);
  });
});

describe("what a login looks through", () => {
  it("the owner (not linked): the board's «счёт» finds «Счета» (the tab) and its six pages", () => {
    const list = ownerList();
    const hits = findPages(list, "счёт").direct;
    expect(names(hits)).toEqual(["Счета", "Рабочий стол", "Получатели", "Товары и услуги", "Процент с продаж", "Отчёты", "Настройки"]);
    expect(hits.map((h) => h.page.group)).toEqual(["вкладка внизу", "Счета", "Счета", "Счета", "Счета", "Счета", "Счета"]);
    expect(hits[0].page.href).toBe("/admin/invoices");
    // «Счета» is listed once: the tab, not also the first page of its own menu
    expect(list.filter((e) => e.href === "/admin/invoices")).toHaveLength(1);
    // with its names in the other languages, and its own words
    expect(list.find((e) => e.href === "/admin/invoices")).toMatchObject({ alts: ["Arved", "Invoices"], words: expect.arrayContaining(["деньги", "raha", "money"]) });
  });

  it("Dim's examples: slips, the other keyboard, the other languages", () => {
    const list = ownerList();
    const first = (q: string) => every(list, q)[0]?.page.href;
    expect(first("счот")).toBe("/admin/invoices");
    expect(first("настроики")).toBe("/admin/invoices/settings");
    expect(maybe(list, "настроики")).toEqual(["Настройки", "Бренд и фото", "Контакты", "Онлайн-запись", "Праздники"]);
    expect(first("клеинты")).toBe("/admin/clients");
    expect(maybe(list, "клеинты")).toEqual(["Клиенты"]);
    expect(first("уведомленя")).toBe("/admin/notifications");
    expect(maybe(list, "уведомленя")).toEqual(["Уведомления"]);
    expect(first("cxtn")).toBe("/admin/invoices");
    expect(findPages(list, "cxtn").layout).toBe("счет");
    expect(findPages(list, "cxtn").maybe[0]).toMatchObject({ why: "layout", name: [0, 4] });
    expect(first("yfcnhjqrb")).toBe("/admin/invoices/settings");
    expect(first("ghfplybrb")).toBe("/admin/settings/holidays");
    // typed in Estonian or English: found by the page's name there
    expect(first("arved")).toBe("/admin/invoices");
    expect(first("clients")).toBe("/admin/clients");
    expect(first("töögraaf")).toBe("/admin/schedule");
    expect(first("toograafik")).toBe("/admin/schedule");
    expect(findPages(list, "settings").maybe.map((h) => h.page.href)).toEqual([
      "/admin/invoices/settings",
      "/admin/settings/brand",
      "/admin/settings/contacts",
      "/admin/settings/online",
      "/admin/settings/holidays",
    ]);
  });

  it("the hand-made words lead to their pages, and say which word did", () => {
    const list = ownerList();
    const to = (q: string) => findPages(list, q).maybe.map((h) => h.page.id);
    expect(to("деньги")).toEqual(["/admin/invoices"]);
    expect(findPages(list, "деньги").maybe[0]).toMatchObject({ why: "word", note: "деньги" });
    // «Счета» is a tab of the owner's, before the tiles
    expect(to("касса")).toEqual(["/admin/invoices", "sale"]);
    expect(direct(list, "фото")).toEqual(["Бренд и фото"]);
    expect(to("логотип")).toEqual(["/admin/settings/brand"]);
    for (const q of ["смс", "sms", "письма"]) expect(to(q), q).toEqual(["/admin/notifications", "/admin/messages"]);
    for (const q of ["пароль", "права", "логин"]) expect(to(q), q).toEqual(["/admin/account"]);
    // «вход» is the group «Мой вход» itself: found directly, «Доступ» first
    expect(direct(list, "вход")).toEqual(["Доступ", "Пуш на этом телефоне", "Язык"]);
    expect(to("отпуск")).toEqual(["/admin/schedule", "/admin/settings/holidays"]);
    expect(to("больничный")).toEqual(["/admin/schedule"]);
    expect(to("выходной")).toEqual(["/admin/schedule", "/admin/settings/holidays"]);
    for (const q of ["цены", "прайс"]) expect(to(q), q).toEqual(["/admin/services", "/admin/catalogue", "/admin/invoices/items"]);
    expect(to("мастер")).toEqual(["/admin/staff"]);
    // «сотрудник» starts the group «Сотрудники»: found directly
    expect(direct(list, "сотрудник")).toEqual(["Список", "График работы"]);
    // «барбер» also starts «процент барбера», a word of «Процент с продаж»
    expect(to("барбер")).toEqual(["/admin/staff", "/admin/invoices/commission"]);
    expect(direct(list, "отзывы")).toEqual(["Отзывы"]);
    expect(to("история")).toEqual(["/admin/changes"]);
    expect(to("кто изменил")).toEqual(["/admin/changes"]);
    // in Estonian and English too
    expect(to("money")).toEqual(["/admin/invoices"]);
    expect(to("puhkus")).toEqual(["/admin/schedule", "/admin/settings/holidays"]);
    expect(to("password")).toEqual(["/admin/account"]);
    // every word leads to a page «Ещё» has, and every page's words are in all three languages
    const ids = new Set(findList(ownerBarber, ru).map((e) => e.id));
    for (const id of Object.keys(FIND_SYNONYMS)) expect(ids.has(id), id).toBe(true);
    for (const [id, w] of Object.entries(FIND_SYNONYMS)) for (const l of ["ru", "et", "en"] as const) expect(w[l].length, `${id} ${l}`).toBeGreaterThan(0);
  });

  it("precise: «счета» ranks «Счета» above «Мои расчёты»; 2 letters bring no guesses; a word found brings no slips", () => {
    const list = findList(ownerBarber, ru, ALL);
    expect(direct(list, "счета")[0]).toBe("Счета");
    expect(direct(list, "счета")).not.toContain("Мои расчёты");
    const both = direct(list, "счёт");
    expect(both.indexOf("Счета")).toBeLessThan(both.indexOf("Мои расчёты"));
    for (const q of ["сч", "cx", "ка", "zz", "ыу", "мо"]) {
      const r = findPages(list, q);
      expect(r.maybe, q).toEqual([]);
      expect(r.near, q).toBe(false);
    }
    expect(names(every(list, "получат"))).toEqual(["Получатели"]);
    expect(names(every(list, "клиенты"))).toEqual(["Клиенты"]);
  });

  it("nothing: «zzz» offers the four nearest pages, the list's own first", () => {
    const r = findPages(ownerList(), "zzz");
    expect(r.near).toBe(true);
    expect(names(r.maybe)).toEqual(["Журнал", "Клиенты", "Основные показатели", "Счета"]);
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
      // with the other languages' names: the same pages, in the same order
      expect(findList(who, ru, ALL).map((e) => e.id)).toEqual(ids);
    }
  });

  it("a login never finds a page it cannot open, not even as a guess", () => {
    const noInvoices = findList(ownerWithout(["finance.invoices"]), ru, ALL);
    expect(hrefs(noInvoices).some((h) => h.startsWith("/admin/invoices"))).toBe(false);
    for (const q of ["счёт", "счот", "cxtn", "деньги", "invoices", "arved", "zzz"]) expect(every(noInvoices, q).some((h) => h.page.href?.startsWith("/admin/invoices")), q).toBe(false);
    expect(direct(findList(desk, ru), "счёт")).toEqual(["Счета", "Рабочий стол", "Получатели", "Товары и услуги", "Отчёты", "Настройки"]);
    expect(direct(findList(desk, ru), "процент")).toEqual([]);
    expect(every(findList(desk, ru, ALL), "комиссия").some((h) => h.page.href === "/admin/invoices/commission")).toBe(false);
    // «Ресепшн»: no money, no setup, no change log, whatever is typed
    const rc = findList(reception, ru, ALL);
    const closed = ["/admin/invoices", "/admin/settings/brand", "/admin/settings/holidays", "/admin/changes", "/admin/staff", "/admin/services"];
    for (const h of closed) expect(hrefs(rc)).not.toContain(h);
    for (const q of ["счёт", "настройки", "изменения", "сотрудники", "услуги", "деньги", "история", "мастер", "логотип", "отпуск", "zzz", "yfcnhjqrb", "счот"]) {
      for (const h of every(rc, q)) expect(closed, q).not.toContain(h.page.href);
    }
    expect(direct(rc, "запис")).toEqual(["Записи"]);
  });

  it("«Отчёты», the tab, is the page «Основные показатели»: found by either word", () => {
    const list = ownerList();
    const kpi = list.find((e) => e.href === "/admin/analytics")!;
    expect(kpi).toMatchObject({ name: "Основные показатели", group: "Отчёты · вкладка внизу", wide: "Отчёты" });
    // a wide screen has no bottom bar: a tab says nothing there; the other pages say their group on both
    expect(list.find((e) => e.href === "/admin/invoices")).toMatchObject({ group: "вкладка внизу", wide: "" });
    expect(list.find((e) => e.href === "/admin/invoices/receivers")!.wide).toBeUndefined();
    for (const e of list) if (e.group.includes(ru.more.findTab)) expect(e.wide, e.name).toBeDefined();
    expect(direct(list, "показат")).toEqual(["Основные показатели"]);
    expect(findPages(list, "отчёт").direct.map((h) => `${h.page.name} / ${h.page.group}`)).toEqual([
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
    const list = findList(ownerBarber, ru, ALL);
    // «Моё время» by its name, then the two others by their group «Моё, как барбера»
    expect(findPages(list, "моё").direct.map((h) => h.page.href)).toEqual(["/b/time", "/b/sell", "/b/money"]);
    expect(list.find((e) => e.href === "/b")).toMatchObject({ name: "Мой день", group: "вкладка внизу" });
    expect(list.find((e) => e.href === "/admin/invoices")).toMatchObject({ name: "Счета", group: "Салон" });
    expect(list.find((e) => e.href === "/b/money")).toMatchObject({ name: "Мои расчёты", group: "Моё, как барбера" });
    // «деньги»: his own month first, then the invoices
    expect(findPages(list, "деньги").maybe.map((h) => h.page.href)).toEqual(["/b/money", "/admin/invoices"]);
    // «Продажа товара» and «Язык» open over the page
    expect(list.find((e) => e.id === "sale")).toMatchObject({ href: null, open: "sale" });
    expect(list.find((e) => e.id === "language")).toMatchObject({ href: null, open: "language", alts: ["Keel", "Language"] });
  });

  it("in the login's own language; the Russian names a guess there", () => {
    const list = findList(owner, en, ALL);
    expect(direct(list, "invoic")).toEqual(["Invoices", "Dashboard", "Receivers", "Products and services", "Sales commission", "Reports", "Settings"]);
    expect(findPages(list, "receiv").direct[0].page).toMatchObject({ href: "/admin/invoices/receivers", group: en.nav.invoices });
    expect(findPages(list, "клиенты")).toMatchObject({ direct: [], maybe: [{ why: "lang", note: "Клиенты", page: { href: "/admin/clients" } }] });
    expect(findPages(list, "money").maybe.map((h) => h.page.href)).toEqual(["/admin/invoices"]);
  });
});
