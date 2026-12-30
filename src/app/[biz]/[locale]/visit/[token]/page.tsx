/**
 * The client's own link from the confirmation: see the visit, add it to the
 * calendar, move it to another time, or cancel it. A client moves or cancels
 * at any time before the visit, as in Altegio (Renat, 19.11.2026). In the
 * last two hours he is asked to call the salon and warn his barber first, and
 * may still do it here (Renat, 23.12.2026; change-buttons.tsx, src/lib/late.ts);
 * a salon that sets a cutoff still gets «call the salon» inside it.
 *
 * In Altegio's layout (Dim, 12.12, built in round 20, boards 8 and 9): the
 * date and time on a dark band, the barber's photo over its edge with his
 * stars, our buttons, the reminder, the services, then the salon (map,
 * address, phone, e-mail, site) and, last and quiet, «Keep REMPIRE on your
 * phone». One «EN» button opens the booking's language sheet. Cancelled:
 * a grey band; over: «Book again» first; just moved: «Moved» on the band.
 *
 * Dim, 17.12.2026: nothing on the grey ground but the headings. The salon
 * is one white card as «Услуги» is, under a heading like its: the map, then
 * a row each for the address (into the maps app), the phone, the e-mail and
 * the site, thin lines between, each row one tap target as wide as the card.
 */
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { AtIcon, ChatIcon, ChevronIcon, GlobeIcon, LogoMark, PhoneIcon, PinIcon, StarIcon } from "@/components/brand";
import { OsmMap } from "@/components/osm-map";
import { businessOfVisitToken, defaultBusiness, linkBase } from "@/lib/business";
import { defaultSlug } from "@/lib/default-slug";
import { brandOf, initialOf, rebrand } from "@/lib/brand";
import { clientPushTells } from "@/lib/client-push";
import { signedIn } from "@/lib/client-request";
import { dbConfigured, dbKind, query } from "@/lib/db";
import { COPY, eur, INTL, isLocale, pick, type Locale } from "@/lib/i18n";
import { instagramChat, instagramHandle } from "@/lib/instagram";
import { isLate } from "@/lib/late";
import { isHisVisit } from "@/lib/my-visits";
import { pushPublicKey } from "@/lib/push";
import { staffRatings } from "@/lib/reviews";
import { SALON_FALLBACK } from "@/lib/salon-fallback";
import { canChange, findVisit } from "@/lib/visits";
import { cancelVisit } from "./actions";
import { ChangeButtons } from "./change-buttons";
import { changeWords } from "./change-words";
import { VisitLang } from "./visit-lang";
import { AddToCalendar } from "../../add-to-calendar";
import { InstallOffer } from "../../install-offer";
import { KeepVisit, RemindMe } from "../../remind-me";
import { StayFresh } from "../../stay-fresh";
import { TellVisit, VisitWhen } from "../../visit-news";
import "../../salon-page.css";
import "./visit-page.css";

export async function generateMetadata({ params }: PageProps<"/[biz]/[locale]/visit/[token]">) {
  const { biz } = await params;
  // another business's visit page never names REMPIRE
  return { title: biz === defaultSlug() ? "REMPIRE · Visit" : "Visit", referrer: "no-referrer" as const };
}

// The page waits and comes whole: no empty frame first (docs/client-app.md, «From page to page»).
export const instant = false;

export default function VisitPage({ params, searchParams }: PageProps<"/[biz]/[locale]/visit/[token]">) {
  return (
    <main className="app ground">
      <Visit params={params} searchParams={searchParams} />
    </main>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const http = (u: string) => /^https?:\/\//i.test(u);

async function Visit({ params, searchParams }: Pick<PageProps<"/[biz]/[locale]/visit/[token]">, "params" | "searchParams">) {
  await connection();
  const [{ biz, locale: raw, token }, sp] = await Promise.all([params, searchParams]);
  if (!isLocale(raw)) notFound();
  const locale: Locale = raw;
  // the visit's own business, whatever the address; an unknown token: the address's (REMPIRE's on its old links)
  const business = dbConfigured() ? ((await businessOfVisitToken(token)) ?? (biz === defaultSlug() ? await defaultBusiness() : null)) : null;
  // a visit of another business under this address: its own address instead
  if (business && business.slug !== biz) redirect(`${linkBase(business)}/${locale}/visit/${token}${sp.moved ? "?moved=1" : ""}`);
  const base = linkBase(business);
  const brand = business ? brandOf(business) : null;
  const c = rebrand(COPY[locale], brand);
  const v = business ? await findVisit(query, business.id, token) : null;
  const lang = <VisitLang locale={locale} base={base} path={`/visit/${token}`} label={c.lang} close={c.close} />;

  if (!v || !business) {
    // an old or mistyped link: book anew, or call the salon (round 18, 26.11.2026)
    const main = business ? await query<{ phone: string }>("select phone from locations where business_id = $1 and active order by sort, name limit 1", [business.id]) : [];
    const tel = (main[0]?.phone || (base ? "" : SALON_FALLBACK.phone)).replace(/\s/g, "");
    return (
      <>
        {dbKind() === "pglite" && <p className="demo">{c.demo}</p>}
        <header className="hd plain">
          <span className="hd-gap" />
          {base ? <LogoMark alt={business?.name ?? ""} initial={initialOf(business?.name ?? "•")} /> : <LogoMark />}
          <a className="hd-co" href={`${base}/${locale}`}>
            <b>{business?.name ?? (biz === defaultSlug() ? "REMPIRE" : "")}</b>
          </a>
          {lang}
        </header>
        <div className="blk top">
          <p className="lead">{c.notFound}</p>
          <a className="btn btn-primary" href={`${base}/${locale}`}>
            {c.again}
          </a>
          <a className="btn btn-soft" href={`tel:${tel}`}>
            {c.callSalon}
          </a>
        </div>
      </>
    );
  }

  const tz = business.timezone;
  const start = Date.parse(v.startsAt);
  const end = Date.parse(v.endsAt);
  const time = (ms: number) => new Intl.DateTimeFormat(INTL[locale], { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }).format(ms);
  const longDate = new Intl.DateTimeFormat(INTL[locale], { weekday: "long", day: "numeric", month: "long", timeZone: tz }).format(start);
  const when = { day: cap(longDate), from: time(start), to: time(end) };
  const cancelled = v.status === "cancelled";
  const past = end < Date.now();
  const changeable = canChange(v, business);
  const hours = Math.round(business.settings.cancel_cutoff_min / 60);
  // the last two hours: his page asks him to call first; `ask` sent him back here to be asked
  const late = changeable && isLate(start, business.settings);
  const ask = late && (sp.ask === "move" || sp.ask === "cancel") ? sp.ask : null;
  const lateHours = Math.max(1, Math.round(business.settings.late_change_min / 60));
  const L = v.location;
  const phone = L.phone.replace(/[^\d+]/g, "");
  // straight after a move from this link (?moved=1): say so
  const moved = sp.moved === "1" && !cancelled && !past;
  const chip = cancelled ? c.cancelled : past ? c.overChip : moved ? c.movedChip : null;
  // the barber's stars, as the booking screen draws them: whole stars and the count; none without reviews
  const rated = (await staffRatings(query, business.id)).get(v.staffId);
  const stars = rated && rated.count > 0 ? rated : null;
  const salonName = L.name || business.name;
  const maps = `https://www.google.com/maps/search/?api=1&query=${L.pin ? `${L.pin.lat},${L.pin.lng}` : encodeURIComponent(L.address)}`;
  const site = L.website?.trim() ?? "";
  // a question: a chat with the salon's Instagram (src/lib/instagram.ts; Dim, 21.12.2026)
  const insta = instagramHandle(L.instagram);
  // notifications on this phone: what the salon sends, while the visit is ahead
  const tells = !cancelled && !past ? await clientPushTells(query, business.id) : null;
  // a client signed in with this visit's number came here from «Мои записи» or can go there: the way back
  const session = await signedIn(business);
  const his = !!session && (await isHisVisit(query, business, session.phone, v.id));

  return (
    <>
      {dbKind() === "pglite" && <p className="demo">{c.demo}</p>}
      <header className={`vb${cancelled ? " off" : ""}`}>
        <div className="vb-top">
          {his && (
            <a className="vb-back" href={`${base}/${locale}/me`} aria-label={c.me.title}>
              <ChevronIcon dir="left" />
            </a>
          )}
          <LogoMark size={32} src={L.logo} alt={business.name} initial={base ? initialOf(L.name.trim() || business.name) : ""} />
          <a className="vb-co" href={`${base}/${locale}`}>
            {business.name}
          </a>
          {lang}
        </div>
        <div className="vb-row">
          <VisitWhen on="visit" id={v.id} lang={locale} {...when} />
          {chip && <span className="vb-chip">{chip}</span>}
        </div>
        <div className="vb-stars">
          {stars && (
            <span
              className="stars"
              role="img"
              aria-label={`${c.rated(new Intl.NumberFormat(INTL[locale], { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(stars.rating))}, ${c.nReviews(stars.count)}`}
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <StarIcon key={n} on={n <= Math.round(stars.rating)} />
              ))}
              <span className="tiny">{c.nReviews(stars.count)}</span>
            </span>
          )}
        </div>
      </header>

      <div className="vp">
        <div className="vp-who">
          {/* the barber's face as on the booking screen; the initials without a photo */}
          <span className="vp-face" aria-hidden="true">
            {v.staffPhoto ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={v.staffPhoto} alt="" width={192} height={192} decoding="async" />
            ) : (
              v.staffName.slice(0, 2).toUpperCase()
            )}
          </span>
          <span className="cell-txt">
            <b>{v.staffName}</b>
            <span className="sub">{pick(v.staffRole, locale) || c.barberK}</span>
          </span>
        </div>

        <div className="vp-card btns">
          {cancelled || past ? (
            <>
              <p className="vp-line">{cancelled ? c.cancelledLead : c.past}</p>
              <a className="btn btn-primary" href={`${base}/${locale}`}>
                {c.again}
              </a>
            </>
          ) : (
            <>
              <AddToCalendar
                token={token}
                lang={locale}
                label={c.addCal}
                title={`${business.name}: ${v.services.map((s) => pick(s.name, locale)).join(" + ")}`}
                start={start}
                end={end}
                place={[L.name, L.address].filter(Boolean).join(", ")}
                who={`${c.barberK}: ${v.staffName}`}
                change={c.changeCancel}
                page={`${base}/${locale}/visit/${token}`}
              />
              {changeable ? (
                <>
                  <ChangeButtons
                    // the panel he was sent back for opens even when the page is already here
                    key={ask ?? ""}
                    cancel={cancelVisit.bind(null, locale, token, late)}
                    moveHref={`${base}/${locale}/visit/${encodeURIComponent(token)}/move`}
                    late={late}
                    phone={phone}
                    ask={ask}
                    w={changeWords(c, lateHours)}
                  />
                  {!late && <p className="note">{hours > 0 ? c.cutoff(hours) : c.anyTime}</p>}
                </>
              ) : (
                <>
                  <p className="note">{c.tooLate(hours)}</p>
                  {phone && (
                    <a className="btn btn-soft" href={`tel:${phone}`}>
                      {c.callSalon}
                    </a>
                  )}
                </>
              )}
            </>
          )}
        </div>
        {/* «Включить уведомления» on this phone, while the visit is ahead */}
        {tells && <RemindMe token={token} publicKey={pushPublicKey()} tells={tells} settings={`${base}/${locale}/me/notifications`} c={c.remind} install={c.install} />}
        {!cancelled && !past && <KeepVisit token={token} />}
        <StayFresh ask={`/api/visit/${token}`} />
        <TellVisit id={v.id} now={["booked", "pending", "arrived"].includes(v.status) && !past ? { start, end, staffId: v.staffId, services: v.services.map((s) => s.serviceId), lang: locale, ...when } : null} />

        <h2 className="vp-h">{c.services}</h2>
        <div className="vp-card vp-svcs">
          {v.services.map((s, i) => (
            <div className="vp-svc" key={i}>
              <span>{pick(s.name, locale)}</span>
              <span>{eur(s.priceCents)}</span>
            </div>
          ))}
          {v.extraCents > 0 && (
            <div className="vp-svc">
              <span>{c.special}</span>
              <span>+{eur(v.extraCents)}</span>
            </div>
          )}
          <div className="vp-svc vp-total">
            <span>{c.total}</span>
            <span>{eur(v.totalCents)}</span>
          </div>
        </div>

        {/* the salon, as at the foot of Altegio's page: a heading like «Услуги», then one white card */}
        {(L.pin || L.address || phone || L.email || insta || site) && (
          <>
            <h2 className="vp-h" id="vp-salon">{salonName}</h2>
            <section className="vp-card vp-salon" aria-labelledby="vp-salon">
              {L.pin && (
                <div className="ab-map vp-map">
                  {/* our own picture of OpenStreetMap's tiles (src/components/osm-map.tsx); the whole map is one tap into the phone's maps app */}
                  <OsmMap pin={L.pin} zoom={16} lazy label={c.salon.map} />
                  <a className="ab-map-open" href={maps} target="_blank" rel="noreferrer" aria-label={`${c.salon.openMap}: ${L.address || salonName}`}>
                    <span>{c.salon.openMap}</span>
                  </a>
                </div>
              )}
              {L.address && (
                <a className="vp-row vp-addr" href={maps} target="_blank" rel="noreferrer">
                  <PinIcon />
                  <span className="vp-row-txt">
                    <span>{L.address}</span>
                    {/* no map to tap: the row says where it leads */}
                    {!L.pin && <span className="sub">{c.salon.openMap}</span>}
                  </span>
                </a>
              )}
              {phone && (
                <a className="vp-row" href={`tel:${phone}`}>
                  <PhoneIcon />
                  <span className="vp-row-txt">{L.phone}</span>
                </a>
              )}
              {L.email && (
                <a className="vp-row" href={`mailto:${L.email}`}>
                  <AtIcon />
                  <span className="vp-row-txt">{L.email}</span>
                </a>
              )}
              {insta && (
                <a className="vp-row" href={instagramChat(insta)} target="_blank" rel="noreferrer">
                  <ChatIcon />
                  <span className="vp-row-txt">
                    <span>{c.salon.chat}</span>
                    <span className="sub">@{insta}</span>
                  </span>
                </a>
              )}
              {site && (
                <a className="vp-row" href={http(site) ? site : `https://${site}`} target="_blank" rel="noreferrer">
                  <GlobeIcon />
                  <span className="vp-row-txt">{site.replace(/^https?:\/\//i, "").replace(/\/$/, "")}</span>
                </a>
              )}
            </section>
          </>
        )}
        {/* last and quiet: an extra, never in the way (round 20) */}
        <InstallOffer c={c.install} iosShown={!!tells} />
      </div>
      <div className="tail" />
    </>
  );
}
