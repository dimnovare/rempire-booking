import { Suspense } from "react";
import { loadCalendar } from "@/lib/admin/calendar";
import { listStaff } from "@/lib/admin/staff";
import { requireAdmin } from "@/lib/auth/current";
import { can, canGroup } from "@/lib/auth/rights";
import { dbConfigured, query } from "@/lib/db";
import { todayIn } from "@/lib/tz";
import { StaffWords } from "../../lang";
import { getStaffA } from "../../lang-server";
import { StaffRail, type RailItem } from "./rail";

/**
 * «Барберы»: the list (the whole page on a phone; from 900px the table of
 * table.tsx on /admin/staff, a rail on the left of a barber's page) and the
 * barber beside it. In another business, in its words: a tattoo studio's
 * «Тату-мастера» (../../staff-words.ts).
 */
export default function StaffLayout({ children }: { children: React.ReactNode }) {
  return (
    <StaffWords>
      <div className="adm-split">
        <Suspense fallback={<aside className="adm-rail" />}>
          <Rail />
        </Suspense>
        {children}
      </div>
    </StaffWords>
  );
}

/** Each barber with today at a glance: hours and how many visits. */
async function Rail() {
  if (!dbConfigured()) return null;
  const { user, business } = await requireAdmin();
  // the section «Сотрудники» itself: without it there is no list (the page says so)
  if (!canGroup(user, "staff")) return null;
  const tz = business.timezone;
  const today = todayIn(tz);
  const [A, staff, day] = await Promise.all([getStaffA(), listStaff(query, business.id), loadCalendar(query, business, today, 1)]);
  const t = new Intl.DateTimeFormat(A.intl, { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const items: RailItem[] = staff.map((s) => {
    const work = day.work[s.id]?.[today] ?? [];
    const visits = day.visits.filter((v) => v.staffId === s.id).length;
    const hours = work.length ? A.staff.today(`${t.format(work[0][0])}–${t.format(work[work.length - 1][1])}`) : A.staff.todayOff;
    return {
      id: s.id,
      name: s.name,
      photoUrl: s.photoUrl ?? null,
      active: s.active,
      line: s.active ? `${hours}${visits > 0 ? ` · ${A.cal.visits(visits)}` : ""}` : A.staff.off,
      services: s.services,
      hidden: s.active && !s.bookable,
      role: A.pick(s.role),
      bookable: s.bookable,
      scheduleUntil: s.scheduleUntil,
    };
  });
  // the table's switch «Онлайн-запись» is «Редактирование сотрудников», as the profile's own
  return <StaffRail items={items} today={today} mayEdit={can(user, "staff.edit")} />;
}
