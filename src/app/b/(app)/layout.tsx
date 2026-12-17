import Link from "next/link";
import { Suspense } from "react";
import { Logo, TowerMark } from "@/components/brand";
import { ProblemReport } from "@/components/problem-report";
import { barOf } from "@/lib/admin/app-nav";
import { can, canGroup } from "@/lib/auth/rights";
import { countWaitingRequests } from "@/lib/barber/requests";
import { dbKind, query } from "@/lib/db";
import { COPY as ADMIN_COPY } from "../../admin/copy";
import { Ava } from "../../admin/icons";
import { barberFrame } from "../frame-server";
import { barberLang, getB } from "../lang-server";
import { InstallBanner } from "./install-banner";
import { BNav } from "./nav";
import { OwnBar } from "./own-bar";
import { WideOwn } from "./wide-own";
import { BusinessGuard } from "../../admin/(app)/business-guard";
import { defaultSlug } from "@/lib/default-slug";

/** Another business's mark in the top bar: its logo, else its initial. */
function PlaceMark({ name, logo }: { name: string; logo: string | null }) {
  // eslint-disable-next-line @next/next/no-img-element
  if (logo) return <img src={logo} alt="" className="one-logo" />;
  return <b className="one-initial">{(name.trim().match(/[\p{L}\p{N}]/u)?.[0] ?? "•").toUpperCase()}</b>;
}

/**
 * The logged-in barber app: the barber's half of the one staff app
 * (docs/apps.md, «One app for Renat»). Each page checks the login itself
 * (requireStaff); who is logged in decides the bars around it
 * (../frame-server.ts):
 *
 *   - a barber: a thin bar on top (logo, his name) and his five sections at
 *     the bottom, as before;
 *   - an owner or the front desk looking at a barber's app (opened from
 *     «Барберы»): the barber's bars, and under the top one a line that says
 *     whose app this is and leads back to the salon;
 *   - an owner or the front desk on his own pages («Мой день», his time,
 *     his sums): the one app's frame, the same top bar and the same bottom
 *     bar as in the salon's half, so «Мой день» is a tab and not another
 *     app. On a wide screen these pages hand over to the salon's
 *     (wide-own.tsx).
 */
export default function BarberApp({ children }: { children: React.ReactNode }) {
  return (
    <div className="adm-app bx-app">
      <ProblemReport app="b" />
      <Suspense fallback={<header className="adm-top bx-top" />}>
        <Top />
      </Suspense>
      <InstallBanner />
      <div className="adm-main">{children}</div>
      <Suspense fallback={null}>
        <Bottom />
      </Suspense>
    </div>
  );
}

async function Top() {
  const [f, B] = await Promise.all([barberFrame(), getB()]);
  const demo = dbKind() === "pglite" ? <span className="adm-tag lime">{B.demo}</span> : null;
  // the one app's top bar: the mark and the name only, as in the salon's half
  // the business this device has open (docs/multi-business.md): REMPIRE keeps its tower, logo and name
  const open = f?.user.businesses?.find((m) => m.businessId === f.user.businessId);
  const own = !open || open.slug === defaultSlug();
  if (f && (f.kind === "own" || f.kind === "salon")) {
    const brand = (
      <>
        <span className="one-mark">{own ? <TowerMark /> : <PlaceMark name={open.name} logo={open.logo} />}</span>
        <span className="one-name">{own ? "REMPIRE" : open.name}</span>
      </>
    );
    return (
      <header className="adm-top bx-top one-top">
        {f.kind === "own" ? (
          <Link href="/b" className="one-brand" aria-label={own ? "REMPIRE" : open.name} prefetch={false}>
            {brand}
          </Link>
        ) : (
          <a href="/admin" className="one-brand" aria-label={own ? "REMPIRE" : open.name}>
            {brand}
          </a>
        )}
        {demo && <div className="adm-me">{demo}</div>}
      </header>
    );
  }
  return (
    <>
      <header className="adm-top bx-top">
        <Link href="/b" className="adm-brand" aria-label={own ? "REMPIRE" : open.name} prefetch={false}>
          {own ? <Logo /> : <span className="bx-place">{open.name}</span>}
        </Link>
        <div className="adm-me bx-who">
          {demo}
          {/* the barber whose app this is */}
          {f?.staff && (
            <span className="bx-me">
              <Ava src={f.staff.photoUrl} name={f.staff.name} className="bx-ava" />
              <b>{f.staff.name}</b>
            </span>
          )}
        </div>
      </header>
      {f?.kind === "support" && f.staff && (
        // an owner or the front desk in a barber's app: whose it is, and the way back (a salon page ends it: src/proxy.ts)
        <a className="bx-as" href={canGroup(f.user, "staff") ? `/admin/staff/${f.staff.id}` : "/admin"}>
          <span>{B.pick.viewing(f.staff.name)}</span>
          <b>{B.pick.back}</b>
        </a>
      )}
    </>
  );
}

async function Bottom() {
  const f = await barberFrame();
  const A = ADMIN_COPY[await barberLang()];
  // a save from a tab of the business this device has since left never lands in the new one (business-guard.tsx)
  const guard = f ? <BusinessGuard id={f.user.businessId} words={A.places} /> : null;
  if (!f || f.kind === "barber" || f.kind === "support")
    return (
      <>
        <BNav />
        {guard}
      </>
    );
  const waiting = await countWaitingRequests(query, f.user.businessId).catch(() => 0);
  return (
    <>
      <OwnBar label={A.sections} bar={barOf(f.user)} words={A.nav} waiting={waiting > 0 ? A.app.waiting(waiting) : null} />
      {f.kind === "own" && f.staff && (
        <WideOwn time={canGroup(f.user, "staff") ? `/admin/staff/${f.staff.id}` : "/admin"} money={can(f.user, "finance.invoices") ? `/admin/invoices/barber/${f.staff.id}` : null} />
      )}
      {guard}
    </>
  );
}
