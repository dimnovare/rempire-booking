/**
 * /{locale}/me/notifications: this phone's notifications (docs/client-app.md;
 * board 2, screen 5): its three switches, and the number signed in with
 * «Выйти». «Настроить» on the visit page leads here too, so it works without
 * a sign-in: then the switches are this phone's alone, and the second block
 * offers to sign in.
 */
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { brandOf, rebrand } from "@/lib/brand";
import { isBookable, linkBase, requestBusiness } from "@/lib/business";
import { signedIn } from "@/lib/client-request";
import { clientPushTells } from "@/lib/client-push";
import { dbConfigured, dbKind, query } from "@/lib/db";
import { defaultSlug } from "@/lib/default-slug";
import { COPY, isLocale } from "@/lib/i18n";
import { phoneText } from "@/lib/phone";
import { pushPublicKey } from "@/lib/push";
import { MeHead, meSalon } from "../head";
import { Settings } from "./settings";
import "../me.css";

export async function generateMetadata({ params }: PageProps<"/[biz]/[locale]/me/notifications">) {
  const { biz, locale } = await params;
  const title = COPY[isLocale(locale) ? locale : "ru"].remind.title;
  return { title: biz === defaultSlug() ? `REMPIRE · ${title}` : title, robots: { index: false, follow: false } };
}

export default function NotificationsPage({ params }: PageProps<"/[biz]/[locale]/me/notifications">) {
  return (
    <Suspense
      fallback={
        <main className="app ground">
          <p className="wait" />
        </main>
      }
    >
      <Notifications params={params} />
    </Suspense>
  );
}

async function Notifications({ params }: Pick<PageProps<"/[biz]/[locale]/me/notifications">, "params">) {
  await connection();
  const { biz, locale } = await params;
  if (!isLocale(locale)) notFound();
  const business = dbConfigured() ? await requestBusiness(biz) : null;
  if (!business || !isBookable(business)) notFound();
  const [salon, session, tells] = await Promise.all([meSalon(business), signedIn(business), clientPushTells(query, business.id)]);
  const c = rebrand(COPY[locale], brandOf(business));
  const own = business.slug === defaultSlug();
  const base = `${linkBase(business)}/${locale}`;
  return (
    <main className="app ground">
      {dbKind() === "pglite" && <p className="demo">{c.demo}</p>}
      <MeHead business={business} salon={salon} locale={locale} path="/me/notifications" back={session ? `${base}/me` : base} />
      <Settings
        slug={own ? "" : business.slug}
        api={own ? "" : `?biz=${encodeURIComponent(business.slug)}`}
        me={`${base}/me`}
        home={base}
        publicKey={tells ? pushPublicKey() : ""}
        tells={tells}
        phone={session ? phoneText(session.phone) : ""}
        remind={c.remind}
        install={c.install}
        c={c.me}
      />
      <div className="tail" />
    </main>
  );
}
