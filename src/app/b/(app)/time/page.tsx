/**
 * /b/time «Моё время» (B4): the barber's breaks, days off and special time
 * ahead, his weekly hours, his prices, and what he asked Renat lately; on
 * top, a month calendar with his special days and the salon's holidays
 * (round 20, board 6).
 *
 * /b/time?special=2027-02-14   the special-time sheet open on that day (the
 *                              holiday reminder's tap, src/lib/holidays.ts)
 */
import { Suspense } from "react";
import { requireStaff } from "@/lib/auth/current";
import { myTime, whoOf } from "@/lib/barber/requests";
import { dbConfigured, query } from "@/lib/db";
import { holidaysBetween } from "@/lib/holidays";
import { addDays, isLocalDate, todayIn } from "@/lib/tz";
import { Wait } from "../../lang";
import { getB } from "../../lang-server";
import { Title } from "../title";
import { TimeView } from "./time-view";

export default function TimePage({ searchParams }: PageProps<"/b/time">) {
  return (
    <Suspense fallback={<Wait />}>
      <Time searchParams={searchParams} />
    </Suspense>
  );
}

async function Time({ searchParams }: { searchParams: PageProps<"/b/time">["searchParams"] }) {
  const B = await getB();
  if (!dbConfigured()) return <p className="adm-wait">{B.noDb}</p>;
  const { user, business, staff, viewing } = await requireStaff();
  const now = Date.now();
  // what a change does (at once, or a request) is this login's rights
  const today = todayIn(business.timezone, now);
  const [data, holidays, sp] = await Promise.all([
    myTime(query, business, staff.id, now, whoOf(user, staff, viewing)),
    // the calendar's months: this one and as far ahead as special time may be set
    holidaysBetween(query, business.id, `${today.slice(0, 7)}-01`, addDays(today, 366)),
    searchParams,
  ]);
  const want = typeof sp.special === "string" && isLocalDate(sp.special) && sp.special >= today && sp.special <= addDays(today, 366) ? sp.special : null;
  return (
    <>
      <Title text={B.time.title} />
      <TimeView
        key={staff.id}
        data={data}
        tz={business.timezone}
        today={today}
        viewing={viewing}
        holidays={holidays.map((h) => ({ day: h.day, name: h.name }))}
        special={want}
      />
    </>
  );
}
