/**
 * What «Найти раздел» on a phone's «Ещё» looks through (round 22, board 18):
 * every page this login may open from here, each with the group it is in.
 *
 *   - the tabs of the bottom bar («вкладка внизу», on a phone only: a wide
 *     screen has no bottom bar, `wide`): «Отчёты» is the page «Основные
 *     показатели», so it is found by either word;
 *   - «Моё, как барбера», for a login linked to a barber;
 *   - the tiles of «Салон» and the pages folded in «Сотрудники»,
 *     «Настройки» and «Отчёты»;
 *   - «Мой вход»: «Доступ», this phone's pushes, the language;
 *   - the pages of «Счета» (its own menu, invoices/side.tsx), with the
 *     right to the section; «Процент с продаж» the owner's alone.
 *
 * Each page also carries its name and group in the panel's other two
 * languages and its own words (src/lib/admin/more-synonyms.ts), for the
 * search's guesses (Dim's review of board 18).
 *
 * Every list is the one that draws the page (src/lib/admin/app-nav.ts:
 * barOf, moreOf, offFor; invoices/common.tsx, INV_PAGES), so a login never
 * finds a page it cannot open. A page is listed once: «Счета» is the tab (or
 * the tile), not also the first page of its own menu.
 *
 * No hooks and no database: the server page builds it, the tests read it.
 */
import { barOf, moreOf, offFor, TAB_HREF, type BarKey, type MineRow, type SalonRow } from "@/lib/admin/app-nav";
import { FAV_HREF } from "@/lib/admin/favourites";
import type { Findable } from "@/lib/admin/more-find";
import { synonymsOf } from "@/lib/admin/more-synonyms";
import type { Holder } from "@/lib/auth/rights";
import type { Copy } from "../../copy";
import { INV_PAGES } from "../invoices/common";

/** A tile's or a fold's page: where it goes. */
export const SALON_HREF: Record<Exclude<SalonRow, "sale" | "requests">, string> = {
  staff: "/admin/staff",
  schedule: "/admin/schedule",
  services: "/admin/services",
  catalogue: "/admin/catalogue",
  analytics: "/admin/analytics",
  records: "/admin/records",
  reviews: "/admin/reviews",
  visits: "/admin/dashboard",
  messages: "/admin/messages",
  changes: "/admin/changes",
  invoices: "/admin/invoices",
  notifications: "/admin/notifications",
};
export const MINE_HREF: Record<MineRow, string> = { time: "/b/time", sell: "/b/sell", money: "/b/money" };
export const MINE_ICON: Record<MineRow, string> = { time: "sched", sell: "bag", money: "inv" };
/** «Отчёты» and «Сотрудники» as the sidebar folds them; «Настройки» is moreOf's own group. */
export const REPORTS = ["analytics", "records", "reviews", "visits", "messages", "changes"] as const;
export const TEAM = ["staff", "schedule"] as const;
const TAB_ICON: Record<Exclude<BarKey, "more">, string> = { mine: "me", calendar: "cal", clients: "cli", reports: "rep", invoices: "inv" };

export type FindEntry = Findable & {
  /** the page's address, or the row's own name for one that opens over the page */
  id: string;
  /** a SectionIcon's name */
  icon: string;
  /** null: «Продажа товара» and «Язык» open over the page */
  href: string | null;
  open?: "sale" | "language";
  /**
   * The group as a wide screen shows it, where it differs: there is no
   * bottom bar there, so a tab says nothing («») and «Основные показатели»
   * says «Отчёты». Unset: the group, as on a phone.
   */
  wide?: string;
};

/**
 * Every page this login may open from «Ещё», in the page's own order, in the
 * login's words; with its names in `others` (the other languages' copy) and
 * its own words.
 */
export function findList(user: Holder, A: Copy, others: readonly Copy[] = []): FindEntry[] {
  const list = pagesIn(user, A);
  const alt = others.filter((C) => C !== A).map((C) => new Map(pagesIn(user, C).map((e) => [e.id, e])));
  const other = (pick: (e: FindEntry) => string, own: string) => [...new Set(alt.map((m) => m.get(own)).filter((e): e is FindEntry => !!e).map(pick))];
  return list.map((e) => {
    const alts = other((x) => x.name, e.id).filter((n) => n !== e.name);
    const altGroups = other((x) => x.group, e.id).filter((n) => n !== e.group);
    const words = synonymsOf(e.id);
    return { ...e, ...(alts.length ? { alts } : {}), ...(altGroups.length ? { altGroups } : {}), ...(words.length ? { words } : {}) };
  });
}

/** The pages in one language's words. */
function pagesIn(user: Holder, A: Copy): FindEntry[] {
  const M = A.more;
  const off = offFor(user);
  const rows = moreOf(user);
  const out: FindEntry[] = [];
  const add = (e: FindEntry) => {
    if (!out.some((x) => x.id === e.id)) out.push(e);
  };

  // the tabs, «Ещё» itself aside
  for (const k of barOf(user)) {
    if (k === "more") continue;
    const word = A.nav[k];
    const name = k === "reports" ? A.nav.analytics : word;
    add({ id: TAB_HREF[k], href: TAB_HREF[k], name, group: name === word ? M.findTab : M.findTabOf(word), wide: name === word ? "" : word, icon: TAB_ICON[k] });
  }

  // «Моё, как барбера»
  const mine: Record<MineRow, string> = { time: M.time, sell: M.sell, money: M.money };
  for (const k of rows.mine) add({ id: MINE_HREF[k], href: MINE_HREF[k], name: mine[k], group: M.mineGroup, icon: MINE_ICON[k] });

  // «Салон»: the tiles and their folds, in the page's order
  const has = (k: SalonRow) => rows.salon.includes(k);
  const tile = (k: Exclude<SalonRow, "sale" | "requests">, icon: string, name: string, group = M.salonGroup) => {
    if (has(k)) add({ id: SALON_HREF[k], href: SALON_HREF[k], name, group, icon });
  };
  if (has("sale")) add({ id: "sale", href: null, open: "sale", name: A.sale.title, group: M.salonGroup, icon: "bag" });
  if (has("requests")) add({ id: "/admin/requests", href: "/admin/requests", name: A.nav.requests, group: M.salonGroup, icon: "req" });
  tile("staff", "staff", A.nav.staffList, A.nav.team);
  tile("schedule", "sched", A.nav.schedule, A.nav.team);
  tile("services", "svc", A.nav.services);
  tile("catalogue", "box", A.nav.catalogue);
  tile("invoices", "inv", A.nav.invoices);
  tile("notifications", "bell", A.nav.notifications);
  for (const k of rows.settings) add({ id: FAV_HREF[k], href: FAV_HREF[k], name: A.nav[k], group: A.nav.settings, icon: "cog" });
  for (const k of REPORTS) tile(k, "rep", A.nav[k], A.nav.reports);

  // «Мой вход»
  if (rows.account.includes("account")) add({ id: "/admin/account", href: "/admin/account", name: M.access, group: M.accountGroup, icon: "key" });
  if (rows.account.includes("notify")) add({ id: "/b/more", href: "/b/more", name: M.notify, group: M.accountGroup, icon: "bell" });
  if (rows.account.includes("language")) add({ id: "language", href: null, open: "language", name: M.language, group: M.accountGroup, icon: "cog" });

  // «Счета»: its own pages, with the right to the section; «Процент с продаж» the owner's
  if (!off.includes("invoices"))
    for (const p of INV_PAGES) {
      if (p.owner && off.includes("commission")) continue;
      add({ id: p.href, href: p.href, name: A.inv.menu[p.key], group: A.nav.invoices, icon: "inv" });
    }
  return out;
}
