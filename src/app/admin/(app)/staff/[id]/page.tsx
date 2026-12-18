import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { loadCalendar } from "@/lib/admin/calendar";
import { staffDetail } from "@/lib/admin/staff";
import { requireAdmin } from "@/lib/auth/current";
import { listUsers } from "@/lib/auth/login";
import { can, canGroup } from "@/lib/auth/rights";
import { receiverForStaff } from "@/lib/billing/parties";
import { dbConfigured, query } from "@/lib/db";
import { todayIn } from "@/lib/tz";
import type { Copy } from "../../../copy";
import { PrevIcon } from "../../../icons";
import { Wait } from "../../../lang";
import { getStaffA } from "../../../lang-server";
import { STAFF_WORDS } from "@/lib/brand";
import { NoRights } from "../../no-rights";
import { placesOfPerson } from "@/lib/admin/new-business";
import { AlsoWorks } from "./also-works";
import { BarberPage, type MoreLink } from "./barber";
import { ProfileForm } from "./forms";

export default function StaffDetailPage({ params }: PageProps<"/admin/staff/[id]">) {
  return (
    <Suspense
      fallback={
        <main className="adm-page adm-wide">
          <Wait />
        </main>
      }
    >
      <Detail params={params} />
    </Suspense>
  );
}

/** Back to the list: only a phone needs it, a wide screen has the list on the left. */
function BackToStaff({ A }: { A: Copy }) {
  return (
    <Link className="adm-back only-narrow" href="/admin/staff">
      <PrevIcon />
      {A.staff.title}
    </Link>
  );
}

async function Detail({ params }: { params: PageProps<"/admin/staff/[id]">["params"] }) {
  // the business's words: «Тату-мастера» in a tattoo studio, «Барберы» at REMPIRE
  const A = await getStaffA();
  if (!dbConfigured())
    return (
      <main className="adm-page">
        <p className="adm-wait">{A.noDb}</p>
      </main>
    );
  const { user, business } = await requireAdmin();
  const { id } = await params;
  // the section «Сотрудники»; a new barber is «Создание сотрудников»
  if (!canGroup(user, "staff") || (id === "new" && !can(user, "staff.create")))
    return (
      <main className="adm-page">
        <NoRights />
      </main>
    );
  if (id === "new") {
    // a new person's role is the business's staff word: «Барбер», «Тату-мастер», «Мастер»
    const w = STAFF_WORDS[business.kind ?? "barber"];
    return (
      <main className="adm-page adm-wide">
        <BackToStaff A={A} />
        <h1 className="adm-h1">{A.staff.add}</h1>
        <div className="adm-card-narrow">
          <ProfileForm id={null} initial={{ name: "", role: { ru: w.ru.one, et: w.et.one, en: w.en.one }, photoUrl: "", bookable: true, active: true, scheduleUntil: "" }} />
        </div>
      </main>
    );
  }
  const tz = business.timezone;
  const today = todayIn(tz);
  const d = await staffDetail(query, business, id, today);
  if (!d) notFound();
  // his own app is «Мой день»; another barber's opens with the right to see his column
  const app = d.id !== user.staffId && can(user, "journal.staff", { staffId: d.id });
  // «Ещё о нём»: what of his lives on other pages, each only where this login may go
  // (his login's rights: «Управлять правами пользователей»; «Процент с продаж»: the owner's own page
  // of «Счета», for the barbers who work; his receiver, where his chair rent is: «Счета и компании»)
  const owner = user.role === "owner" && can(user, "finance.invoices");
  const [day, users, receiver] = await Promise.all([
    loadCalendar(query, business, today, 1),
    can(user, "settings.users.rights") ? listUsers(query, business.id) : [],
    can(user, "finance.invoices") ? receiverForStaff(query, d.id) : null,
  ]);
  const login = users.find((u) => u.staffId === d.id);
  const links: MoreLink[] = [
    ...(login ? [{ kind: "access" as const, href: `/admin/account/${login.id}` }] : []),
    ...(owner && d.active ? [{ kind: "commission" as const, href: "/admin/invoices/commission" }] : []),
    ...(receiver ? [{ kind: "rent" as const, href: `/admin/invoices/receivers/${receiver.id}` }] : []),
  ];
  // under his name, as his line in the list: today's hours and visits (the switch says whether he works)
  const t = new Intl.DateTimeFormat(A.intl, { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const work = day.work[d.id]?.[today] ?? [];
  const visits = day.visits.filter((v) => v.staffId === d.id).length;
  const todayLine = d.active ? `${work.length ? A.staff.today(`${t.format(work[0][0])}–${t.format(work[work.length - 1][1])}`) : A.staff.todayOff}${visits > 0 ? ` · ${A.cal.visits(visits)}` : ""}` : null;
  // «Работает также в» (docs/multi-business.md, M6): an owner only; his other businesses where he is owner too
  let places: React.ReactNode = null;
  if (user.role === "owner") {
    const also = await placesOfPerson(query, d.id);
    const offer = user.businesses
      .filter((m) => m.role === "owner" && m.businessId !== business.id && !also.some((p) => p.active && p.businessId === m.businessId))
      .map((m) => ({ id: m.businessId, name: m.name }));
    if (also.length || offer.length) places = <AlsoWorks lang={A.lang} staffId={d.id} places={also} offer={offer} />;
  }
  return (
    <BarberPage key={d.id} d={d} tz={tz} today={today} back={<BackToStaff A={A} />} app={app} services={canGroup(user, "services")} todayLine={todayLine} links={links} places={places} />
  );
}
