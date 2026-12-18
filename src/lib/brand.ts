/**
 * A business's name, logo, colour and words (docs/multi-business.md, M3).
 *
 * Every text a client, a letter or an SMS shows was written for REMPIRE.
 * The default business (REMPIRE) gets them exactly as written: `rebrand`
 * returns its input untouched, byte for byte. Any other business gets them
 * through `rebrand`, which puts its own name where «REMPIRE» stands and its
 * staff word where «барбер» stands (a tattoo studio's «тату-мастер», a
 * salon's «мастер»), so a new business needs no code and never shows
 * REMPIRE (Dim, 24.11.2026: «A business need not be REMPIRE»).
 *
 * No Next.js here: pages, letters and tests call it alike.
 */
import type { Business, BusinessKind } from "./availability";
import { defaultSlug } from "./default-slug";
import type { Locale } from "./i18n";

export type StaffWord = { one: string; many: string };

export type Brand = {
  slug: string;
  name: string;
  /** the business's logo (its location's «Логотип»); null: the first letter of its name stands in */
  logoUrl: string | null;
  /** its one main colour (round 16, «look»); null: REMPIRE's yellow */
  colour: string | null;
  kind: BusinessKind;
  staffWord: Record<Locale, StaffWord>;
  /** REMPIRE itself: every text as it was written */
  isDefault: boolean;
};

/** The staff word by kind: «Барбер», «Тату-мастер», «Мастер». */
export const STAFF_WORDS: Record<BusinessKind, Record<Locale, StaffWord>> = {
  barber: { ru: { one: "Барбер", many: "Барберы" }, et: { one: "Barber", many: "Barberid" }, en: { one: "Barber", many: "Barbers" } },
  tattoo: { ru: { one: "Тату-мастер", many: "Тату-мастера" }, et: { one: "Tätoveerija", many: "Tätoveerijad" }, en: { one: "Tattoo artist", many: "Tattoo artists" } },
  beauty: { ru: { one: "Мастер", many: "Мастера" }, et: { one: "Meister", many: "Meistrid" }, en: { one: "Specialist", many: "Specialists" } },
  other: { ru: { one: "Мастер", many: "Мастера" }, et: { one: "Meister", many: "Meistrid" }, en: { one: "Specialist", many: "Specialists" } },
};

/** What the place is called in a sentence («барбершоп REMPIRE» → «тату-студия Ink»). */
const PLACE: Record<BusinessKind, Record<Locale, string>> = {
  barber: { ru: "барбершоп", et: "barbershop", en: "barbershop" },
  tattoo: { ru: "тату-студия", et: "tätoveerimisstuudio", en: "tattoo studio" },
  beauty: { ru: "салон красоты", et: "ilusalong", en: "beauty salon" },
  other: { ru: "салон", et: "salong", en: "salon" },
};

export function brandOf(
  business: Pick<Business, "slug" | "name" | "kind"> & Partial<Pick<Business, "brand_colour">>,
  logoUrl: string | null = null,
): Brand {
  const kind = business.kind ?? "barber";
  return {
    slug: business.slug,
    name: business.name,
    logoUrl,
    colour: business.brand_colour ?? null,
    kind,
    staffWord: STAFF_WORDS[kind],
    isDefault: business.slug === defaultSlug(),
  };
}

/** The default business's brand, for code that has no business at hand (REMPIRE's own pages). */
export const REMPIRE_BRAND: Brand = { slug: "rempire", name: "REMPIRE", logoUrl: null, colour: null, kind: "barber", staffWord: STAFF_WORDS.barber, isDefault: true };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const low = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const esc = (s: string) => s.replace(/[$]/g, "$$$$");

/**
 * The replacements for one business, longest first. Russian «барбер»,
 * «мастер» and «тату-мастер» decline alike (-а, -у, -ом, -е, -ов), so
 * the stem is swapped and the ending stays; only the plural «барберы» is
 * «мастера», swapped whole. Estonian «barber» declines
 * «barberi»; English needs only the word. A barbershop keeps «барбер».
 */
function swaps(b: Brand): [RegExp, string][] {
  const out: [RegExp, string][] = [];
  // the company behind REMPIRE, and the brand's own name in every case
  out.push([/Rempire OÜ/g, esc(b.name)]);
  out.push([/REMPIRE/g, esc(b.name)]);
  out.push([/Rempire/g, esc(b.name)]);
  if (b.kind === "barber") return out;
  const ru = STAFF_WORDS[b.kind].ru.one;
  const en = STAFF_WORDS[b.kind].en.one;
  const etGen = b.kind === "tattoo" ? "Tätoveerija" : "Meistri";
  for (const loc of ["ru", "et", "en"] as const) {
    const place = PLACE[b.kind][loc];
    // «барбершоп и тату-студия» first, then the shop alone
    out.push([loc === "ru" ? /барбершоп[а-я]* и тату-студи[а-я]+/g : loc === "et" ? /barbershop[a-z]* ja tätoveerimisstuudio[a-z]*/g : /barbershop and tattoo studio/g, place]);
  }
  out.push([/Барбершоп/g, cap(PLACE[b.kind].ru)]);
  out.push([/барбершоп/g, PLACE[b.kind].ru]);
  out.push([/Barbershop/g, cap(PLACE[b.kind].en)]);
  out.push([/barbershop/g, PLACE[b.kind].en]);
  // the one ending that differs: the plural «барберы» is «мастера», «тату-мастера»
  out.push([/Барберы/g, cap(STAFF_WORDS[b.kind].ru.many)]);
  out.push([/барберы/g, low(STAFF_WORDS[b.kind].ru.many)]);
  out.push([/Барбер/g, cap(ru)]);
  out.push([/барбер/g, low(ru)]);
  out.push([/Barberi/g, etGen]);
  out.push([/barberi/g, low(etGen)]);
  // «Barber» left in Estonian text reads as the English word
  out.push([/Barbers/g, cap(STAFF_WORDS[b.kind].en.many)]);
  out.push([/barbers/g, low(STAFF_WORDS[b.kind].en.many)]);
  out.push([/Barber/g, cap(en)]);
  out.push([/barber/g, low(en)]);
  return out;
}

/**
 * A text written for REMPIRE, for this business. REMPIRE's own: the text
 * itself, untouched. Any other: its name and words in, «REMPIRE» out.
 */
export function rebrand<T>(value: T, b: Brand | null | undefined): T {
  if (!b || b.isDefault) return value;
  const list = swaps(b);
  const one = (s: string) => list.reduce((acc, [re, to]) => acc.replace(re, to), s);
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return one(v);
    if (typeof v === "function") return (...args: unknown[]) => walk((v as (...a: unknown[]) => unknown)(...args));
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  return walk(value) as T;
}

/** The first letter of a name, for an icon or a mark when there is no logo. */
export const initialOf = (name: string) => (name.trim().match(/[\p{L}\p{N}]/u)?.[0] ?? "•").toUpperCase();
