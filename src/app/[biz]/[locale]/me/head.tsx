/**
 * The header of «Мои записи» and its pages: back, the salon, the language,
 * as every step of the booking after the first has it (booking-flow.tsx).
 */
import { ChevronIcon, LogoMark } from "@/components/brand";
import type { Business } from "@/lib/availability";
import { initialOf } from "@/lib/brand";
import { linkBase } from "@/lib/business";
import { photoOk } from "@/lib/catalog";
import { query } from "@/lib/db";
import { COPY, type Locale } from "@/lib/i18n";
import { VisitLang } from "../visit/[token]/visit-lang";

export type MeSalon = { name: string; address: string; phone: string; logo: string };

/** The salon's name, address, phone and logo, as the booking page shows them. */
export async function meSalon(business: Pick<Business, "id" | "name">): Promise<MeSalon> {
  const [l] = await query<{ name: string; address: string; phone: string; logo: string | null }>(
    "select name, address, phone, logo from locations where business_id = $1 and active order by sort, name limit 1",
    [business.id],
  );
  return { name: l?.name.trim() || business.name, address: l?.address ?? "", phone: l?.phone ?? "", logo: photoOk(l?.logo) ? (l?.logo ?? "") : "" };
}

export function MeHead({ business, salon, locale, path, back }: { business: Business; salon: MeSalon; locale: Locale; path: string; back: string }) {
  const c = COPY[locale];
  const base = linkBase(business);
  return (
    <header className="hd">
      <a className="rbtn" href={back} aria-label={c.back}>
        <ChevronIcon dir="left" />
      </a>
      <LogoMark src={salon.logo} alt={salon.name} initial={base ? initialOf(salon.name) : ""} />
      <a className="hd-co" href={`${base}/${locale}`}>
        <b>{salon.name}</b>
        <span className="sub">{salon.address}</span>
      </a>
      <VisitLang locale={locale} base={base} path={path} label={c.lang} close={c.close} />
    </header>
  );
}
