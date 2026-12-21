/**
 * /{locale}/privacy: the privacy policy for clients (docs/launch.md, B6), in
 * the look of the booking pages (globals.css). The text is
 * src/lib/privacy-content.ts; the salon's phone in the controller's card is
 * the live one from «Настройки → Контакты», streamed in, so the policy
 * itself is prerendered and still reads when the database does not.
 *
 * Opened in a new tab from the tick in the booking form and from the
 * salon's page (booking-flow.tsx). No cookie banner: the client pages set
 * no cookies (the policy's own section «device» says what they keep).
 * Indexing follows the one switch, src/lib/indexing.ts.
 */
import type { Metadata } from "next";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { Fragment, Suspense, type ReactNode } from "react";
import { LogoMark } from "@/components/brand";
import { brandOf, initialOf, rebrand } from "@/lib/brand";
import { defaultBusiness, requestBusiness } from "@/lib/business";
import { defaultSlug } from "@/lib/default-slug";
import { loadCatalog } from "@/lib/catalog";
import { dbConfigured, query } from "@/lib/db";
import { COPY, isLocale, LOCALES, type Locale } from "@/lib/i18n";
import { robotsMeta } from "@/lib/indexing";
import { CONTROLLER, controllerAddress, PRIVACY, PRIVACY_SECTIONS, PRIVACY_TODO, PROCESSORS, type PrivacyBlock, type PrivacyCopy } from "@/lib/privacy-content";
import "./privacy.css";

type Params = { params: Promise<{ biz: string; locale: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { biz, locale: raw } = await params;
  const p = PRIVACY[isLocale(raw) ? raw : "ru"];
  if (biz !== defaultSlug()) return { title: p.toc, robots: robotsMeta() };
  return { title: p.metaTitle, description: p.metaDescription, robots: robotsMeta() };
}

/**
 * Whose policy it is: REMPIRE's company as written (CONTROLLER), or another
 * business's own, from its invoice company (docs/multi-business.md, M3:
 * «The privacy page reads the business's legal name, registry code and
 * address from its invoice issuer»).
 */
/** email: where a client writes about their data; '' and the card keeps the marker */
type Who = { slug: string; name: string; base: string; logo: string; initial: string; company: string; regCode: string; address: string | null; email: string; businessId: string | null };

export default async function PrivacyPage({ params }: Params) {
  const { biz, locale } = await params;
  if (!isLocale(locale)) notFound();
  if (biz !== defaultSlug())
    return (
      <Suspense fallback={<main className="app" />}>
        <OtherPrivacy biz={biz} locale={locale} />
      </Suspense>
    );
  const who: Who = { slug: biz, name: "REMPIRE", base: "", logo: "", initial: "", company: CONTROLLER.name, regCode: CONTROLLER.regCode, address: null, email: CONTROLLER.email, businessId: null };
  return <PrivacyView locale={locale} p={PRIVACY[locale]} who={who} />;
}

async function OtherPrivacy({ biz, locale }: { biz: string; locale: Locale }) {
  await connection();
  const b = await requestBusiness(biz);
  if (!b) notFound();
  const { location } = await loadCatalog(query, b.id);
  const name = location.name.trim() || b.name;
  // its own company, else the one step 2 of «Добавить бизнес» named («Как у REMPIRE»)
  const [own] = await query<{ legal_name: string; reg_code: string; address: string }>(
    `select legal_name, reg_code, address from invoice_issuers
      where business_id in ($1, coalesce((select issuer_from from businesses where id = $1), $1)) and active
      order by (business_id = $1) desc, is_default desc, created_at limit 1`,
    [b.id],
  );
  const def = own ? null : await defaultBusiness();
  const brand = brandOf(b, location.logo || null);
  const who: Who = {
    slug: biz,
    name,
    base: `/${biz}`,
    logo: location.logo,
    initial: initialOf(name),
    company: own?.legal_name ?? (def ? CONTROLLER.name : name),
    regCode: own?.reg_code ?? (def ? CONTROLLER.regCode : ""),
    address: own?.address ?? location.address ?? "",
    // REMPIRE's company («Как у REMPIRE»): REMPIRE's mailbox; a company of its own has to name one
    email: own ? "" : def ? CONTROLLER.email : "",
    businessId: b.id,
  };
  // its company where REMPIRE's stands; a line about REMPIRE's own shop is not this business's
  const p = rebrand(JSON.parse(JSON.stringify(PRIVACY[locale]).replaceAll("Rempire OÜ", who.company.replace(/["\\]/g, ""))) as PrivacyCopy, brand);
  const sections = Object.fromEntries(
    Object.entries(p.sections).map(([id, s]) => [id, { ...s, blocks: s.blocks.filter((x) => !("p" in x && /rempire/i.test(x.p))) }]),
  ) as unknown as PrivacyCopy["sections"];
  return <PrivacyView locale={locale} p={{ ...p, sections }} who={who} />;
}

function PrivacyView({ locale, p, who }: { locale: Locale; p: PrivacyCopy; who: Who }) {
  const c = COPY[locale];
  return (
    <main className="app">
      <header className="hd plain">
        <span className="hd-gap" />
        {who.base ? <LogoMark src={who.logo} alt={who.name} initial={who.initial} /> : <LogoMark />}
        <a className="hd-co" href={`${who.base}/${locale}`}>
          <b>{who.name}</b>
          {!who.base && <span className="sub">{c.loc}</span>}
        </a>
        <nav className="langs" aria-label={c.lang}>
          {LOCALES.map((l) => (
            <a key={l} className="rbtn" href={`${who.base}/${l}/privacy`} hrefLang={l} lang={l} aria-current={l === locale ? "true" : undefined}>
              {l.toUpperCase()}
            </a>
          ))}
        </nav>
      </header>
      <article className="pp" aria-labelledby="pp-title">
        <h1 className="t1" id="pp-title">
          {p.title}
        </h1>
        <p className="lead">{p.lead}</p>
        <p className="pp-since">
          <Rich text={p.since} />
        </p>
        <nav className="pp-toc" aria-labelledby="pp-toc">
          <h2 id="pp-toc">{p.toc}</h2>
          <ol>
            {PRIVACY_SECTIONS.map((id) => (
              <li key={id}>
                <a href={`#${id}`}>{p.sections[id].title}</a>
              </li>
            ))}
          </ol>
        </nav>
        {PRIVACY_SECTIONS.map((id) => (
          <section key={id} id={id} className="pp-sec" aria-labelledby={`pp-${id}`}>
            <h2 className="pp-h" id={`pp-${id}`}>
              {p.sections[id].title}
            </h2>
            {p.sections[id].blocks.map((b, i) => (
              <Block key={i} b={b} p={p} locale={locale} who={who} />
            ))}
          </section>
        ))}
      </article>
    </main>
  );
}

function Block({ b, p, locale, who }: { b: PrivacyBlock; p: PrivacyCopy; locale: Locale; who: Who }) {
  if ("h" in b) return <h3 className="pp-h3">{b.h}</h3>;
  if ("p" in b)
    return (
      <p>
        <Rich text={b.p} />
      </p>
    );
  if ("list" in b)
    return (
      <ul>
        {b.list.map((t, i) => (
          <li key={i}>
            <Rich text={t} />
          </li>
        ))}
      </ul>
    );
  if (b.slot === "controller") return <Controller p={p} locale={locale} who={who} />;
  return (
    <ul className="pp-procs">
      {PROCESSORS.map((id) => {
        const x = p.processors[id];
        return (
          <li key={id}>
            <b>{x.name}</b>
            <span className="pp-where">
              <Rich text={x.where} />
            </span>
            <p>
              <Rich text={x.what} />
            </p>
          </li>
        );
      })}
    </ul>
  );
}

/** Rempire OÜ: name, code, address, the salon's phone, the e-mail. */
function Controller({ p, locale, who }: { p: PrivacyCopy; locale: Locale; who: Who }) {
  const k = p.controller;
  return (
    <div className="pp-card" role="group" aria-label={k.label}>
      <dl>
        <div>
          <dt>{k.company}</dt>
          <dd>{who.company}</dd>
        </div>
        <div>
          <dt>{k.reg}</dt>
          <dd>{who.regCode}</dd>
        </div>
        <div>
          <dt>{k.address}</dt>
          <dd>{who.address ?? controllerAddress(locale)}</dd>
        </div>
        <div>
          <dt>{k.phone}</dt>
          <dd>
            <Suspense fallback={<span className="pp-wait">…</span>}>
              <SalonPhones todo={k.phoneTodo} businessId={who.businessId} />
            </Suspense>
          </dd>
        </div>
        <div>
          <dt>{k.email}</dt>
          <dd>{who.email ? <a href={`mailto:${who.email}`}>{who.email}</a> : <Rich text={k.emailTodo} />}</dd>
        </div>
      </dl>
    </div>
  );
}

/** The numbers «Контакты» on the salon's page shows, the main one first; the marker when there are none or no database. */
async function SalonPhones({ todo, businessId }: { todo: string; businessId: string | null }) {
  await connection();
  const phones = await salonPhones(businessId);
  if (!phones.length) return <Rich text={todo} />;
  return (
    <ul className="pp-phones">
      {phones.map((x) => (
        <li key={x.number}>
          <a href={`tel:${x.number.replace(/[^\d+]/g, "")}`}>{x.number}</a>
          {x.label && <span className="pp-where"> · {x.label}</span>}
        </li>
      ))}
    </ul>
  );
}

async function salonPhones(businessId: string | null): Promise<{ number: string; label: string }[]> {
  if (!dbConfigured()) return [];
  try {
    const business = businessId ? { id: businessId } : await defaultBusiness();
    if (!business) return [];
    const { location: l } = await loadCatalog(query, business.id);
    return l.phones.length ? l.phones : /\d/.test(l.phone) ? [{ number: l.phone, label: "" }] : [];
  } catch {
    // the policy must read without the database: the card says «[to confirm]» instead
    return [];
  }
}

/** Plain text with its «[to confirm …]» markers highlighted and «www.…» addresses as links. */
const RICH = new RegExp(`(${PRIVACY_TODO.source}|\\bwww\\.[a-z0-9-]+(?:\\.[a-z0-9-]+)+)`, "i");

function Rich({ text }: { text: string }) {
  const parts = text.split(RICH);
  const out: ReactNode[] = parts.map((s, i) => {
    if (i % 2 === 0) return <Fragment key={i}>{s}</Fragment>;
    if (s.startsWith("["))
      return (
        <mark key={i} className="pp-todo">
          {s}
        </mark>
      );
    return (
      <a key={i} href={`https://${s}`} target="_blank" rel="noreferrer">
        {s}
      </a>
    );
  });
  return <>{out}</>;
}
