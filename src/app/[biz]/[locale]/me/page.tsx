/**
 * /{locale}/me: «Мои записи» (docs/client-app.md; Dim, 29.12.2026, board 2).
 * Nobody signed in in this browser: his number, then the code (sign-in.tsx).
 * Signed in: every visit of that number, those the salon wrote in too, each
 * with «Перенести» and «Отменить»; the past ones with «Повторить»; and the
 * way to this phone's notifications.
 *
 * What may be changed, and the question to call first when it is late, are
 * the visit page's own rules (src/lib/visits.ts canChange, src/lib/late.ts,
 * change-buttons.tsx).
 */
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ChevronIcon } from "@/components/brand";
import { brandOf, rebrand } from "@/lib/brand";
import { isBookable, linkBase, requestBusiness } from "@/lib/business";
import { signedIn } from "@/lib/client-request";
import { clientPushTells } from "@/lib/client-push";
import { dbConfigured, dbKind, query } from "@/lib/db";
import { defaultSlug } from "@/lib/default-slug";
import { COPY, eur, INTL, isLocale, pick, type Locale } from "@/lib/i18n";
import { isLate } from "@/lib/late";
import { visitsOf, type MyVisit } from "@/lib/my-visits";
import { againUrl, canChange } from "@/lib/visits";
import { ChangeButtons } from "../visit/[token]/change-buttons";
import { changeWords } from "../visit/[token]/change-words";
import { StayFresh } from "../stay-fresh";
import { AheadList, VisitWhen } from "../visit-news";
import { cancelMine } from "./actions";
import { MeHead, meSalon } from "./head";
import { NotifyRow } from "./notify-row";
import { SignIn } from "./sign-in";
import "../booking-details.css";
import "./me.css";

export async function generateMetadata({ params }: PageProps<"/[biz]/[locale]/me">) {
  const { biz, locale } = await params;
  const title = COPY[isLocale(locale) ? locale : "ru"].me.title;
  return { title: biz === defaultSlug() ? `REMPIRE · ${title}` : title, robots: { index: false, follow: false } };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** «Стрижка ножницами» in the middle of a line; «SPA» stays */
const low = (s: string) => (/^\p{Lu}\p{Ll}/u.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

function Face({ v }: { v: MyVisit }) {
  return (
    <span className="ava" aria-hidden="true">
      {v.staffPhoto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={v.staffPhoto} alt="" width={96} height={96} decoding="async" />
      ) : (
        v.staffName.slice(0, 2).toUpperCase()
      )}
    </span>
  );
}

// The page waits and comes whole: no empty frame first (docs/client-app.md, «From page to page»).
export const instant = false;

export default async function MePage({ params, searchParams }: PageProps<"/[biz]/[locale]/me">) {
  await connection();
  const [{ biz, locale: raw }, sp] = await Promise.all([params, searchParams]);
  if (!isLocale(raw)) notFound();
  const locale: Locale = raw;
  const business = dbConfigured() ? await requestBusiness(biz) : null;
  if (!business || !isBookable(business)) notFound();
  const [salon, session, tells] = await Promise.all([meSalon(business), signedIn(business), clientPushTells(query, business.id)]);
  const c = rebrand(COPY[locale], brandOf(business));
  const base = `${linkBase(business)}/${locale}`;
  const api = business.slug === defaultSlug() ? "" : `?biz=${encodeURIComponent(business.slug)}`;
  const demo = dbKind() === "pglite" && <p className="demo">{c.demo}</p>;
  const head = <MeHead business={business} salon={salon} locale={locale} path="/me" back={base} />;

  if (!session) {
    return (
      <main className="app ground has-pay">
        {demo}
        {head}
        <SignIn locale={locale} slug={business.slug === defaultSlug() ? "" : business.slug} api={api} />
      </main>
    );
  }

  const { ahead, past } = await visitsOf(query, business, session.phone);
  const tz = business.timezone;
  const now = Date.now();
  const time = (iso: string) => new Intl.DateTimeFormat(INTL[locale], { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }).format(new Date(iso));
  const day = (iso: string) => cap(new Intl.DateTimeFormat(INTL[locale], { weekday: "long", day: "numeric", month: "long", timeZone: tz }).format(new Date(iso)));
  const year = (iso: string | number) => new Intl.DateTimeFormat("en", { year: "numeric", timeZone: tz }).format(new Date(iso));
  const pastDay = (iso: string) =>
    new Intl.DateTimeFormat(INTL[locale], { day: "numeric", month: "long", ...(year(iso) === year(now) ? {} : { year: "numeric" as const }), timeZone: tz }).format(new Date(iso));
  const names = (v: MyVisit) => v.services.map((s) => pick(s.name, locale)).filter(Boolean);
  const phone = salon.phone.replace(/[^\d+]/g, "");
  const words = { ...changeWords(c, Math.max(1, Math.round(business.settings.late_change_min / 60))), move: c.me.move, cancel: c.me.cancel };
  const asked = typeof sp.ask === "string" ? sp.ask : null;

  return (
    <main className="app ground">
      {demo}
      {head}
      <div className="blk top me-title">
        <h1 className="t1">{c.me.title}</h1>
      </div>
      <AheadList
        ids={ahead.map((v) => v.id)}
        none={
          <div className="blk">
            <p className="me-none">{c.me.none}</p>
            <a className="btn btn-primary" href={base}>
              {c.me.book}
            </a>
          </div>
        }
      >
        {ahead.map((v) => {
          const late = isLate(Date.parse(v.startsAt), business.settings, now);
          return (
            <section className="blk" key={v.id} aria-label={`${day(v.startsAt)}, ${time(v.startsAt)}`}>
              <div className="me-when">
                <VisitWhen on="list" id={v.id} lang={locale} day={day(v.startsAt)} from={time(v.startsAt)} to={time(v.endsAt)} />
                {v.bySalon && <span className="me-tag">{c.me.byBarber}</span>}
              </div>
              {/* the visit's own page: the calendar, the salon, the services with their prices */}
              <a className="sum-row me-open" href={`${base}/me/visit/${v.id}`}>
                <Face v={v} />
                <span className="cell-txt">
                  <span>{v.staffName}</span>
                  <span className="sub">
                    {/* the «€» never alone on the next line */}
                    {[...names(v), eur(v.totalCents).replace(" ", "\u00a0")].join(", ")}
                  </span>
                </span>
                <ChevronIcon dir="right" />
              </a>
              {canChange(v, business, now) && (
                <div className="me-acts">
                  <ChangeButtons
                    key={asked === v.id ? "ask" : ""}
                    cancel={cancelMine.bind(null, locale, biz, v.id, late)}
                    moveHref={`${base}/me/move/${v.id}`}
                    late={late}
                    phone={phone}
                    ask={late && asked === v.id ? "cancel" : null}
                    w={words}
                  />
                </div>
              )}
            </section>
          );
        })}
      </AheadList>
      {past.length > 0 && (
        <>
          <h2 className="t2 me-h">{c.me.past}</h2>
          <ul className="blk me-past">
            {past.map((v) => (
              <li key={v.id}>
                <Face v={v} />
                <span className="cell-txt">
                  <span>{pastDay(v.startsAt)}</span>
                  <span className="sub">{[v.staffName.split(/\s+/)[0], ...names(v).map(low)].join(", ")}</span>
                </span>
                <a className="btn btn-soft me-small" href={againUrl(business, locale, v.staffSlug, v.services.map((s) => s.serviceId))}>
                  {c.me.repeat}
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
      <NotifyRow href={`${base}/me/notifications`} api={api} offered={tells !== null} title={c.remind.title} on={c.me.notifyOn} off={c.me.notifyOff} />
      <StayFresh ask="/api/health" />
      <div className="tail" />
    </main>
  );
}
