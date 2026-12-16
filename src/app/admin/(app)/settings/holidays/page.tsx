/**
 * /admin/settings/holidays «Праздники», a page of «Настройки» (round 20,
 * board 6): Estonia's public holidays and the salon's own days, a year at
 * a time (this year and the next). Each is switched on or off; Renat adds
 * a day with a name and deletes only those he added (src/lib/holidays.ts).
 * A day that is on is ringed in the barbers' «Моё время», named in the day
 * headers, and brings each barber a reminder 30 days ahead. Round 21: the
 * year's calendar beside the list, today ringed in it.
 * Only a login with the group «Настройки» and its «Доступ к системным
 * настройкам» (holidaysMay); anyone else gets NoRights.
 *
 * /admin/settings/holidays?y=2027   next year
 */
import { connection } from "next/server";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth/current";
import { dbConfigured, query } from "@/lib/db";
import { holidaysMay, listYear } from "@/lib/holidays";
import { todayIn } from "@/lib/tz";
import { Wait } from "../../../lang";
import { getA } from "../../../lang-server";
import { NoRights } from "../../no-rights";
import { HolidaysView } from "./holidays-view";

export default function HolidaysPage({ searchParams }: PageProps<"/admin/settings/holidays">) {
  return (
    <main className="adm-page adm-wide adm-loc">
      <Suspense fallback={<Wait />}>
        <Loaded searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Loaded({ searchParams }: { searchParams: PageProps<"/admin/settings/holidays">["searchParams"] }) {
  // a login and the salon's list as they are now: always at request time
  await connection();
  const A = await getA();
  if (!dbConfigured()) return <p className="adm-wait">{A.noDb}</p>;
  const { user, business } = await requireAdmin();
  if (!holidaysMay(user)) return <NoRights />;
  const sp = await searchParams;
  const today = todayIn(business.timezone);
  const thisYear = Number(today.slice(0, 4));
  const year = Number(sp.y) === thisYear + 1 ? thisYear + 1 : thisYear;
  const list = await listYear(query, business.id, year);
  return <HolidaysView key={year} year={year} years={[thisYear, thisYear + 1]} list={list} today={today} />;
}
