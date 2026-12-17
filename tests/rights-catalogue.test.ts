/**
 * The catalogue of rights (src/lib/auth/rights-catalogue.ts) against the
 * list it was made from (docs/altegio-rights.md): every right, in the same
 * order, with the same Russian words, the same nesting and the same roles;
 * the counts per group; and each preset's totals as the list gives them.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { can, canGroup, normalizeRights, toRights, type Holder } from "@/lib/auth/rights";
import { GROUP_KEYS, GROUP_TOTALS, GROUPS, groupKey, isRoleCode, LIST_CODES, OUR_RIGHTS, OWNER_ROLE_RIGHTS, presetRights, PRESETS, RIGHTS, rightDef, rightsOf, ROLE_CODES, type GroupKey, type RoleCode } from "@/lib/auth/rights-catalogue";

/** The list's sizes: 13 groups and the 4 single rights. */
const SIZES: Record<GroupKey, number> = { journal: 8, visit: 31, finance: 38, goods: 39, staff: 8, services: 12, notify: 3, settings: 10, clients: 26, reports: 25, loyalty: 8, licence: 1, online: 1, single: 4 };
/** A group's rights as the list has them: ours (OUR_RIGHTS, «Счета и компании» since round 20) left out. */
const listed = (g: GroupKey) => rightsOf(g).filter((r) => !(OUR_RIGHTS as readonly string[]).includes(r.key));

type DocRight = { n: number; depth: number; ru: string; on: RoleCode[] | null };

/** The rights of the document, by group in its own order: «N. ↳ Русский — English — … On: AD MG OW.» */
function docRights(): DocRight[][] {
  const text = readFileSync(path.join(__dirname, "..", "docs", "altegio-rights.md"), "utf8").replace(/\r\n/g, "\n");
  const groups: DocRight[][] = [];
  let cur: DocRight[] | null = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("## ")) {
      // «## 1. Журнал записей / Appointment Calendar (8)» … «## 13. …», then «## Single rights (4)»
      cur = /^## (\d+\. .+|Single rights) \(\d+\)$/.test(line) ? [] : null;
      if (cur) groups.push(cur);
      continue;
    }
    if (!cur) continue;
    const m = /^(\d+)\. (↳*) ?(.+)$/.exec(line);
    if (!m) continue;
    const ru = m[3].split(" — ")[0].trim();
    // «On: AD MG OW.» names the roles; «On: all except SP» and the like are checked by the totals instead
    const on = /On: ((?:[A-Z]{2} ?)+)\./.exec(line);
    cur.push({ n: Number(m[1]), depth: m[2].length, ru, on: on ? (on[1].trim().split(" ") as RoleCode[]) : /On: nobody\./.test(line) || /Off for every role\./.test(line) ? [] : null });
  }
  return groups;
}

describe("the catalogue is the list", () => {
  it("has the list's counts: 8, 31, 38, 39, 8, 12, 3, 10, 26, 25, 8, 1, 1, and the 4 single rights", () => {
    for (const g of GROUP_KEYS) {
      expect(listed(g).length, g).toBe(SIZES[g]);
      // the screen's «N из M прав» counts ours too
      expect(GROUPS[g].size, g).toBe(rightsOf(g).length);
    }
    expect(RIGHTS.length - OUR_RIGHTS.length).toBe(214);
    expect(RIGHTS.filter((r) => r.group !== "single").length - OUR_RIGHTS.length).toBe(210);
  });

  it("ours, not the list's: «Счета и компании», the last right of «Финансы» (round 20)", () => {
    expect(OUR_RIGHTS).toEqual(["finance.invoices"]);
    const r = rightDef("finance.invoices")!;
    expect(rightsOf("finance").at(-1)?.key).toBe("finance.invoices");
    expect([r.ru, r.et, r.en]).toEqual(["Счета и компании", "Arved ja ettevõtted", "Invoices and companies"]);
    expect(r).toMatchObject({ group: "finance", parent: null, built: true, value: null, period: false });
    // «Администратор» too: every admin login opened «Счета» before round 20 (054 keeps it so)
    expect([...r.on].sort()).toEqual(["AC", "AD", "MG", "OW"]);
    expect(RIGHTS.length).toBe(215);
    expect(GROUPS.finance.size).toBe(39);
  });

  it("every key is there once, and a nested right follows its parent in its own group", () => {
    const keys = RIGHTS.map((r) => r.key as string);
    expect(new Set(keys).size).toBe(keys.length);
    const seen = new Set<string>();
    for (const r of RIGHTS) {
      expect(r.key.startsWith(`${r.group}.`), r.key).toBe(true);
      if (r.parent) {
        expect(seen.has(r.parent), `${r.key} after ${r.parent}`).toBe(true);
        expect(rightDef(r.parent)?.group, r.key).toBe(r.group);
        // a right that works is never nested under one that does not
        if (r.built) expect(rightDef(r.parent)?.built, r.key).toBe(true);
      }
      seen.add(r.key);
    }
  });

  it("every right has its words in three languages, and a role's name too", () => {
    for (const r of RIGHTS) for (const l of ["ru", "et", "en"] as const) expect(r[l].trim().length, `${r.key} ${l}`).toBeGreaterThan(1);
    for (const c of ROLE_CODES) for (const l of ["ru", "et", "en"] as const) expect(PRESETS[c][l].length).toBeGreaterThan(1);
    expect(LIST_CODES.map((c) => PRESETS[c].ru)).toEqual(["Менеджер системы", "Только просмотр", "Специалист", "Администратор", "Колл-центр", "Бухгалтер", "Менеджер", "Владелец"]);
    // and ours, «Ресепшн» (round 20), right after «Администратор»
    expect(ROLE_CODES.map((c) => PRESETS[c].ru)).toEqual(["Менеджер системы", "Только просмотр", "Специалист", "Администратор", "Ресепшн", "Колл-центр", "Бухгалтер", "Менеджер", "Владелец"]);
  });

  it("is the document, right by right: the same order, Russian words, nesting and roles", () => {
    const doc = docRights();
    expect(doc.map((g) => g.length)).toEqual(GROUP_KEYS.map((g) => SIZES[g]));
    GROUP_KEYS.forEach((g, gi) => {
      const ours = listed(g);
      doc[gi].forEach((d, i) => {
        const r = ours[i];
        expect(d.n, `${g} #${i + 1}`).toBe(i + 1);
        expect(r.ru, `${r.key}`).toBe(d.ru);
        // the eight fields of a product (goods 30–37) are listed without arrows, under «Доступ к изменению товаров»
        if (!r.key.startsWith("goods.manage.edit.")) expect(r.depth, `${r.key} depth`).toBe(d.depth);
        if (d.on) expect([...r.on].sort(), `${r.key} roles`).toEqual([...d.on].sort());
      });
    });
  });

  it("the built ones are the 71 our system has a function for", () => {
    const built = (g: GroupKey) => rightsOf(g).filter((r) => r.built).length;
    // settings: «Доступ к настройкам локации» since «Бренд», «Контакты», «Галерея» (20.11.2026)
    // notify: «SMS-» and «Email-уведомления» since «Уведомления» (20.11.2026), «Типы уведомлений» its door (round 13)
    // services: «Категория услуги» its own since round 13
    // reports: «Записи» (3), «Отзывы» (2), «Основные показатели» and «Визиты» with its phones (3), «Сообщения» with its phones (2)
    // finance: ours, «Счета и компании», the door of «Счета» (round 20); the list's 38 stay locked
    expect(Object.fromEntries(GROUP_KEYS.map((g) => [g, built(g)]))).toEqual({ journal: 6, visit: 15, finance: 1, goods: 0, staff: 4, services: 8, notify: 3, settings: 7, clients: 16, reports: 10, loyalty: 0, licence: 0, online: 0, single: 1 });
    expect(listed("finance").filter((r) => r.built)).toEqual([]);
    expect(RIGHTS.filter((r) => r.built).length).toBe(71);
    // a group's switch does something exactly where a right inside it works; but «Онлайн-запись», whose own switch
    // is the list's right on the online-booking settings, the door of «Настройки → Онлайн-запись» (round 15)
    for (const g of GROUP_KEYS) expect(GROUPS[g].built, g).toBe(built(g) > 0 || g === "online");
    expect(GROUPS.online.built).toBe(true);
    expect(rightsOf("online").map((r) => [r.key, r.built])).toEqual([["online.personal_data", false]]);
  });

  it("«Журнал изменений данных» is the owner's role alone, not a switch; the list's «Товары» reads as the stock (round 22)", () => {
    // the page «Изменения» opens for an owner's login whatever the switch says (changesMay): the row stays locked,
    // so the switch hands nothing out, and the rights screen names it «только у владельца»
    expect(OWNER_ROLE_RIGHTS).toEqual(["reports.changes"]);
    for (const k of OWNER_ROLE_RIGHTS) expect(rightDef(k)?.built, k).toBe(false);
    const owner: Holder = { role: "owner", staffId: null, rights: toRights(normalizeRights({ preset: "OW", ...presetRights("OW") })) };
    expect(can(owner, "reports.changes")).toBe(false);
    // its 39 rights are stores, moves, stocktakes and stock reports: «Склад», so it does not read as «the catalogue is missing»
    expect([GROUPS.goods.ru, GROUPS.goods.et, GROUPS.goods.en]).toEqual(["Склад", "Ladu", "Inventory"]);
    expect(GROUPS.goods.built).toBe(false);
  });
});

describe("the eight presets", () => {
  it("each preset's totals are the list's group totals for that role", () => {
    for (const role of LIST_CODES) {
      const on = new Set(presetRights(role).on);
      for (const g of GROUP_KEYS) {
        expect(listed(g).filter((r) => on.has(r.key)).length, `${role} ${g}`).toBe(GROUP_TOTALS[g][role]);
      }
    }
  });

  it("«Счета и компании» is on for «Владелец», «Менеджер» and «Бухгалтер» only", () => {
    expect(ROLE_CODES.filter((role) => presetRights(role).on.includes("finance.invoices"))).toEqual(["AD", "AC", "MG", "OW"]);
  });

  it("a group's switch is on wherever the list has the group on, also with no right in it", () => {
    const on = (role: RoleCode, g: GroupKey) => presetRights(role).on.includes(groupKey(g));
    // «AC off» for the journal, «SP off» for goods; «SM 0/12 (group on)» for services; «AD 0/10» for settings; «MG 0 of 1» for the licence
    expect(on("AC", "journal")).toBe(false);
    expect(on("SP", "goods")).toBe(false);
    expect(on("SM", "services")).toBe(true);
    expect(on("AD", "settings")).toBe(true);
    expect(on("MG", "licence")).toBe(true);
    expect(on("SM", "online")).toBe(true);
    expect(on("SP", "visit")).toBe(true);
  });

  it("a preset is a set as it is stored: nothing in it is under a switch that is off", () => {
    for (const role of ROLE_CODES) {
      const p = presetRights(role);
      const n = normalizeRights({ preset: role, ...p });
      expect([...n.on].sort(), role).toEqual([...p.on].sort());
      expect(n.values, role).toEqual(p.values);
    }
  });

  it("values start wide, but «Специалист» starts with no past days", () => {
    expect(presetRights("OW").values).toMatchObject({ "journal.staff": "all", "journal.history": null, "clients.show": "all", "visit.edit": "all" });
    expect(presetRights("SP").values["journal.history"]).toBe(0);
  });

  it("the preset says which side of the app opens", () => {
    expect(ROLE_CODES.map((c) => PRESETS[c].role)).toEqual(["admin", "admin", "staff", "admin", "admin", "admin", "admin", "admin", "owner"]);
  });
});

describe("«Ресепшн»: the shared desk computer every barber uses (round 20)", () => {
  const rc = presetRights("RC");
  const ad = presetRights("AD");
  const on = new Set(rc.on);
  const desk: Holder = { role: "admin", staffId: null, rights: toRights(normalizeRights({ preset: "RC", ...rc })) };
  const OFF_GROUPS = ["finance", "staff", "services", "notify", "settings", "online", "licence"] as const;
  /** The reports that show sums: «Основные показатели» and the sales reports. */
  const MONEY_REPORTS = ["reports.dashboard", "reports.receptionists", "reports.sales_staff", "reports.sales_staff_time", "reports.sales_services", "reports.sales_clients"];
  const OTHER = "22222222-2222-4222-8222-222222222222";

  it("is listed right after «Администратор», is ours and not the list's, and opens the salon's side", () => {
    expect(ROLE_CODES.indexOf("RC")).toBe(ROLE_CODES.indexOf("AD") + 1);
    expect(PRESETS.RC).toEqual({ ru: "Ресепшн", et: "Vastuvõtt", en: "Reception", role: "admin" });
    expect(LIST_CODES).not.toContain("RC");
    expect(isRoleCode("RC")).toBe(true);
  });

  it("has the journal, the visit window and the sale exactly as «Администратор» has them", () => {
    for (const g of ["journal", "visit"] as const) {
      expect(on.has(groupKey(g)), g).toBe(true);
      expect(rightsOf(g).filter((r) => on.has(r.key)).map((r) => r.key), g).toEqual(rightsOf(g).filter((r) => ad.on.includes(r.key)).map((r) => r.key));
    }
    for (const k of ["visit.sell", "visit.sell.create", "visit.sell.edit", "visit.create", "visit.edit", "journal.staff", "journal.phones"]) expect(on.has(k), k).toBe(true);
    expect(rc.values).toEqual(ad.values);
  });

  it("has nothing in finance, staff, services, notify, settings, online, licence, and neither the client export nor a report of sums", () => {
    for (const g of OFF_GROUPS) {
      expect(on.has(groupKey(g)), g).toBe(false);
      expect(rightsOf(g).filter((r) => on.has(r.key)).map((r) => r.key), g).toEqual([]);
    }
    for (const k of ["clients.export", ...MONEY_REPORTS]) expect(on.has(k), k).toBe(false);
  });

  it("is «Администратор» less exactly those: derived from it, so it follows the catalogue", () => {
    expect(rc.on.every((k) => ad.on.includes(k))).toBe(true);
    const gone = ad.on.filter((k) => !on.has(k));
    const why = (k: string) => (k.startsWith("group:") ? (OFF_GROUPS as readonly string[]).includes(k.slice(6)) : (OFF_GROUPS as readonly string[]).includes(rightDef(k)!.group) || ["clients.export", "reports.bookings.export", ...MONEY_REPORTS].includes(k));
    expect(gone.filter((k) => !why(k))).toEqual([]);
    // a shared computer exports no list of bookings either (Claude's call, 14.12)
    expect(on.has("reports.bookings.export")).toBe(false);
    // the client base and the list of bookings stay, as the front desk has them
    for (const k of [groupKey("clients"), "clients.show", "clients.card_contacts", "clients.edit", groupKey("reports"), "reports.bookings", "reports.visits"]) expect(on.has(k), k).toBe(true);
  });

  it("the door says the same: the whole salon to book and sell, no money and no setup", () => {
    expect(can(desk, "journal.staff", { staffId: OTHER })).toBe(true);
    expect(can(desk, "visit.create")).toBe(true);
    expect(can(desk, "visit.sell.create")).toBe(true);
    expect(can(desk, "clients.show", { staffIds: [OTHER] })).toBe(true);
    for (const k of ["clients.export", "reports.dashboard", "staff.edit", "staff.schedule", "services.edit", "services.staff", "notify.types", "notify.sms", "settings.users", "settings.location", "settings.system"] as const) expect(can(desk, k), k).toBe(false);
    for (const g of ["staff", "services", "online", "notify", "settings"] as const) expect(canGroup(desk, g), g).toBe(false);
  });
});
