/**
 * /b: the barber's day (B2).
 * /b?d=2026-11-17   that day; the week strip switches within its week
 *                   without a round trip (the whole week is loaded).
 * The day is the journal's grid, his one column (day-view.tsx).
 *
 * The week is cut to what the login may see before it leaves the server
 * (barberDaysFor): its column, its history limit, phones and notes by its
 * rights.
 *
 * «Мой день | Весь салон» (round 20): a barber whose login sees a colleague
 * has the switch; the salon's week is loaded only while this device has
 * «Весь салон» chosen (SALON_COOKIE), and cut the same way first
 * (src/lib/barber/salon.ts): only the columns it sees, no phones.
 */
import { cookies } from "next/headers";
import { Suspense } from "react";
import { loadCalendar } from "@/lib/admin/calendar";
import { weekStart } from "@/lib/admin/grid";
import { requireStaff } from "@/lib/auth/current";
import { SALON_COOKIE } from "@/lib/auth/side";
import { barberOffers } from "@/lib/barber/book";
import { barberDaysFor, barberMay, loadBarberDays } from "@/lib/barber/day";
import { salonBarbers, salonDayFor, salonOffered } from "@/lib/barber/salon";
import { dbConfigured, query } from "@/lib/db";
import { isLocalDate, todayIn } from "@/lib/tz";
import { Wait } from "../lang";
import { getB } from "../lang-server";
import { DayView } from "./day-view";
import { NoRights } from "./may";

export default function DayPage({ searchParams }: PageProps<"/b">) {
  return (
    <Suspense fallback={<Wait />}>
      <Day searchParams={searchParams} />
    </Suspense>
  );
}

async function Day({ searchParams }: { searchParams: PageProps<"/b">["searchParams"] }) {
  const B = await getB();
  if (!dbConfigured()) return <p className="adm-wait">{B.noDb}</p>;
  const { user, business, staff } = await requireStaff();
  const sp = await searchParams;
  const tz = business.timezone;
  const now = Date.now();
  const today = todayIn(tz, now);
  const may = barberMay(user, staff.id, today);
  if (!may.see) return <NoRights />;
  const asked = isLocalDate(sp.d) ? sp.d : today;
  // a day before the login's history limit opens as the earliest day it may see
  const date = may.from && asked < may.from ? may.from : asked;
  const from = weekStart(date);
  const salonOk = salonOffered(user, staff.id);
  const salonOn = salonOk && (await cookies()).get(SALON_COOKIE)?.value === "1";
  const [all, offers, barbers, cal] = await Promise.all([
    loadBarberDays(query, business, staff.id, from, 7),
    barberOffers(query, business.id, staff.id),
    salonBarbers(query, business.id, user),
    salonOn ? loadCalendar(query, business, from, 7) : null,
  ]);
  const days = barberDaysFor(user, staff.id, all, today);
  const salon = salonOk ? { on: salonOn, days: cal ? cal.dates.map((d) => salonDayFor(user, staff.id, cal, d, today)) : null } : null;
  return (
    <DayView
      // a new week (or barber) starts fresh: scroll, the open sheet
      key={`${staff.id}:${from}`}
      days={days}
      date={date}
      today={today}
      now={now}
      tz={tz}
      step={business.settings.slot_step_min}
      offers={offers}
      barbers={barbers}
      may={may}
      // an owner or the front desk on his own column: «Мой день», a tab of the one app (docs/apps.md)
      own={user.role !== "staff" && staff.id === user.staffId}
      me={{ id: staff.id, name: staff.name, photoUrl: staff.photoUrl }}
      salon={salon}
    />
  );
}
