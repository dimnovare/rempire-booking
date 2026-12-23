/**
 * /admin/more «Ещё»: the last tab of a phone's bottom bar (docs/apps.md,
 * «One app for Renat»; design artifact 53PfD3DxCRkbDyjwLVvBHB, Dim
 * 25.11.2026). On top, who is signed in; then three groups, each entry
 * only with its right (src/lib/admin/app-nav.ts, moreOf):
 *
 *   - «Моё, как барбера», for a login linked to a barber: his time, a
 *     product sale, his sums with this month's amount. These are the barber
 *     app's own pages (/b), which open in this same frame with «Ещё» lit;
 *   - «Салон»: the sections that have no tab of their own, as tiles on one
 *     screen (round 22, board 17 «Phones»): «Продажа товара» first, which a
 *     wide screen has as a sidebar tile; «Запросы» with how many wait (the
 *     red dot on «Ещё» says the same); «Сотрудники», «Услуги», «Каталог
 *     товаров», «Счета» for a login linked to a barber, the salon's
 *     «Уведомления» with «письма и SMS клиентам» under it (apart from this
 *     phone's pushes), «Настройки» and «Отчёты». «Сотрудники», «Настройки» and
 *     «Отчёты» hold pages, as the sidebar's groups do: a tap opens them in a
 *     sheet from the bottom and the tiles stay where they are (Dim,
 *     19.12.2026, board «Ещё: how the groups open», A; group-tile.tsx);
 *   - «Мой вход», still a list: the logins and rights, this phone's pushes,
 *     the language.
 *
 * Under them, apart and in red, «Выйти на этом телефоне». On staging only,
 * just over it, «Сообщить о проблеме» in a list of its own (the testers'
 * reports, src/components/problem-report.tsx; gone in production). A wide
 * screen has every section in the sidebar and no link to this page.
 *
 * On top of it all, «Найти раздел» (round 22, board 18; find.tsx): typing
 * puts a list of the matching pages in the place of the rest, each with its
 * group, from every page this login may open here (find-list.ts).
 */
import Link from "next/link";
import { Suspense } from "react";
import { moreOf, type MineRow, type SalonRow, type SettingsRow } from "@/lib/admin/app-nav";
import { FAV_HREF } from "@/lib/admin/favourites";
import { requireAdmin } from "@/lib/auth/current";
import { monthStatement } from "@/lib/billing/statement";
import { dbConfigured, query } from "@/lib/db";
import { euroText } from "@/lib/money";
import { testRun } from "@/lib/test-run";
import { todayIn } from "@/lib/tz";
import { COPY, LANG_NAMES } from "../../copy";
import { Wait } from "../../lang";
import { getA } from "../../lang-server";
import { SwitchRow } from "../business-switch";
import { whoAmI } from "../who";
import { LangRow, LogoutButton, PushRow, ReportRow } from "./account-rows";
import { MoreFind } from "./find";
import { findList, MINE_HREF, MINE_ICON, REPORTS, SALON_HREF, TEAM } from "./find-list";
import { GroupTile } from "./group-tile";
import "./more.css";
import { RequestsRow } from "./requests-row";
import { SaleRow } from "./sale-row";
import { TileFace } from "./tile-face";

const MINE = MINE_HREF;
const HREF = SALON_HREF;

export default function MorePage() {
  return (
    <main className="adm-page adm-more">
      <Suspense fallback={<Wait />}>
        <Loaded />
      </Suspense>
    </main>
  );
}

async function Loaded() {
  const A = await getA();
  if (!dbConfigured()) return <p className="adm-wait">{A.noDb}</p>;
  const { user, business } = await requireAdmin();
  const M = A.more;
  const rows = moreOf(user);
  const who = await whoAmI(A, user);
  const has = (k: SalonRow) => rows.salon.includes(k);
  const month = new Intl.DateTimeFormat(A.intl, { timeZone: business.timezone, month: "long" }).format(Date.now());
  // «Мои расчёты»: this month's amount, as his page opens with it
  let money = month;
  if (user.staffId && rows.mine.includes("money")) {
    const st = await monthStatement(query, business, user.staffId, todayIn(business.timezone).slice(0, 7));
    money = (st.owedCents < 0 ? M.moneyBack : M.moneyHint)(month, euroText(Math.abs(st.owedCents)));
  }
  const mineWords: Record<MineRow, [string, string]> = { time: [M.time, M.timeHint], sell: [M.sell, M.sellHint], money: [M.money, money] };
  /** A section's tile: its icon, its name, a few words under it. */
  const tile = (k: Exclude<SalonRow, "sale" | "requests">, icon: string, label: string, hint?: string) => (
    <li key={k}>
      <Link className="adm-item mo-row mo-tile" href={HREF[k]} prefetch={false}>
        <TileFace icon={icon} label={label} hint={hint} />
      </Link>
    </li>
  );
  const reports = REPORTS.filter(has);
  const team = TEAM.filter(has);
  // under «Отчёты», the first of its own pages, as «Настройки» names its own
  const reportsHint = reports.slice(0, 3).map((k) => A.nav[k].toLocaleLowerCase(A.intl)).join(", ") + (reports.length > 3 ? "…" : "");

  return (
    <>
      {/* the page's name is for a screen reader and the browser tab: the head shows who is signed in */}
      <h1 className="sr">{M.title}</h1>
      <MoreFind pages={findList(user, A, Object.values(COPY))}>
        <div className="mo-who">
          <span className="mo-ava" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {who.photoUrl ? <img src={who.photoUrl} alt="" /> : who.name.charAt(0).toUpperCase()}
          </span>
          <div>
            <b>{who.name}</b>
            <span>{who.role}</span>
          </div>
        </div>

        {/* the business switch (docs/multi-business.md, M2): an owner always, anyone else with two businesses or more */}
        {(who.canAdd || who.places.length > 1) && (
          <ul className="mo-list">
            <li>
              <SwitchRow info={who} lang={A.lang} />
            </li>
          </ul>
        )}

        {rows.mine.length > 0 && (
          <section className="mo-group" aria-labelledby="mo-mine">
            <h2 id="mo-mine">{M.mineGroup}</h2>
            <ul className="mo-tiles">
              {rows.mine.map((k) => (
                <li key={k}>
                  {/* the barber app's half has its own root layout: a plain link */}
                  <a className="mo-row mo-tile" href={MINE[k]}>
                    <TileFace icon={MINE_ICON[k]} label={mineWords[k][0]} hint={mineWords[k][1]} />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}

        {(rows.salon.length > 0 || rows.settings.length > 0) && (
          <section className="mo-group" aria-labelledby="mo-salon">
            <h2 id="mo-salon">{M.salonGroup}</h2>
            <ul className="mo-tiles">
              {has("sale") && (
                <li>
                  <SaleRow />
                </li>
              )}
              {has("requests") && (
                <li>
                  <RequestsRow />
                </li>
              )}
              {team.length > 0 && (
                <li>
                  <GroupTile id="team" icon="staff" label={A.nav.team} hint={M.teamHint} pages={team.map((k) => ({ href: HREF[k], label: k === "staff" ? A.nav.staffList : A.nav.schedule }))} />
                </li>
              )}
              {has("services") && tile("services", "svc", A.nav.services)}
              {has("catalogue") && tile("catalogue", "box", A.nav.catalogue)}
              {has("invoices") && tile("invoices", "inv", A.nav.invoices)}
              {has("notifications") && tile("notifications", "bell", A.nav.notifications, M.notifySalonHint)}
              {rows.settings.length > 0 && (
                <li>
                  <GroupTile id="settings" icon="cog" label={A.nav.settings} hint={M.settingsHint} pages={rows.settings.map((k: SettingsRow) => ({ href: FAV_HREF[k], label: A.nav[k] }))} />
                </li>
              )}
              {reports.length > 0 && (
                <li>
                  <GroupTile id="reports" icon="rep" label={A.nav.reports} hint={reportsHint} pages={reports.map((k) => ({ href: HREF[k], label: A.nav[k] }))} />
                </li>
              )}
            </ul>
          </section>
        )}

        <section className="mo-group" aria-labelledby="mo-account">
          <h2 id="mo-account">{M.accountGroup}</h2>
          <ul className="mo-list">
            {rows.account.includes("account") && (
              <li>
                <Link className="mo-row" href="/admin/account" prefetch={false}>
                  <span className="tx">
                    <b>{M.access}</b>
                    <small>{M.accessHint}</small>
                  </span>
                </Link>
              </li>
            )}
            {rows.account.includes("notify") && (
              <li>
                <PushRow />
              </li>
            )}
            {rows.account.includes("language") && (
              <li>
                <LangRow current={LANG_NAMES[A.lang]} />
              </li>
            )}
          </ul>
        </section>
        {testRun() && (
          <ul className="mo-list">
            <li>
              <ReportRow />
            </li>
          </ul>
        )}
        {rows.account.includes("logout") && <LogoutButton />}
      </MoreFind>
    </>
  );
}
