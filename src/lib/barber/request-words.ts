/**
 * A barber's change to his time or prices (B4), in words: one line in the
 * reader's language, for Renat's «Запросы», the barber's own list and the
 * push about it. Pure: the push builds it when it goes, in that login's
 * language, and the pages in theirs.
 */
import type { Locale } from "../i18n";
import { extraText } from "../slots";
import { isoWeekday, localParts } from "../tz";

type Text3 = { ru?: string; et?: string; en?: string };
export type OffKind = "block" | "vacation" | "sick";
/** weekday (1 = Monday … 7) → spans «HH:MM» */
export type WeekHours = Record<string, [string, string][]>;

/** A vacation or sick days, at most this many days at once. */
export const MAX_OFF_DAYS = 92;
/** Special time repeats on the same weekday at most this many weeks. */
export const MAX_WEEKS = 12;
/** Spans a day in his weekly hours (a break is the gap between two). */
export const MAX_SPANS = 3;

/**
 * What a barber asked for or did; moments are epoch milliseconds. Special
 * time has its extra as an amount (extraCents) or a percent of the visit's
 * price (extraPct), never both; a request kept from before the percent
 * (19.11.2026) has no extraPct, which reads as an amount.
 */
export type RequestWhat =
  | { kind: "time_off"; action: "add" | "remove"; offKind: OffKind; from: number; to: number }
  | { kind: "special"; action: "add" | "remove"; from: number; to: number; extraCents: number; extraPct?: number; weeks?: number }
  | { kind: "hours"; days: WeekHours }
  | { kind: "price"; serviceId: string; service: Text3; fromCents: number; toCents: number; fromMin: number; toMin: number };

const W = {
  ru: {
    days: ["пн", "вт", "ср", "чт", "пт", "сб", "вс"],
    off: { block: "Перерыв", vacation: "Отпуск", sick: "Больничный" },
    removed: "Убрано",
    special: "Особое время",
    weeks: (n: number) => `${n} нед. подряд`,
    hours: "Часы работы",
    price: "Цена",
    dayOff: "выходной",
    min: "мин",
  },
  et: {
    days: ["E", "T", "K", "N", "R", "L", "P"],
    off: { block: "Paus", vacation: "Puhkus", sick: "Haigus" },
    removed: "Eemaldatud",
    special: "Eriaeg",
    weeks: (n: number) => `${n} nädalat järjest`,
    hours: "Tööaeg",
    price: "Hind",
    dayOff: "vaba",
    min: "min",
  },
  en: {
    days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
    off: { block: "Break", vacation: "Vacation", sick: "Sick days" },
    removed: "Removed",
    special: "Special time",
    weeks: (n: number) => `${n} weeks in a row`,
    hours: "Working hours",
    price: "Price",
    dayOff: "off",
    min: "min",
  },
} satisfies Record<Locale, unknown>;

const DAY = 86_400_000;
/** A service's name in this language, or the first one it has. */
export const pick = (t: Text3 | undefined, l: Locale) => t?.[l] || t?.ru || t?.et || t?.en || "";
/** «45 €», «45.50 €» */
export const euro = (cents: number) => {
  const e = cents / 100;
  return `${Number.isInteger(e) ? e : e.toFixed(2)} €`;
};
const dm = (date: string) => `${Number(date.slice(8, 10))}.${date.slice(5, 7)}`;

/** «ср 18.11» on the salon's clock. */
function dayWords(ms: number, tz: string, l: Locale): string {
  const p = localParts(ms, tz);
  return `${W[l].days[isoWeekday(p.date) - 1]} ${dm(p.date)}`;
}

/** «ср 18.11, 13:00–14:00», or across midnight «ср 18.11, 22:00 – чт 19.11, 02:00». */
function span(from: number, to: number, tz: string, l: Locale): string {
  const a = localParts(from, tz);
  const b = localParts(to, tz);
  if (a.date === b.date || (b.time === "00:00" && to - from <= DAY)) return `${dayWords(from, tz, l)}, ${a.time}–${b.time === "00:00" ? "24:00" : b.time}`;
  return `${dayWords(from, tz, l)}, ${a.time} – ${dayWords(to, tz, l)}, ${b.time}`;
}

/** Whole days, the last one inclusive: «1.12–14.12», or one day «ср 1.12». */
function days(from: number, to: number, tz: string, l: Locale): string {
  const first = localParts(from, tz).date;
  const last = localParts(to - 1, tz).date;
  return first === last ? dayWords(from, tz, l) : `${dm(first)}–${dm(last)}`;
}

/**
 * The week in groups of days with the same hours: [«пн–пт», «10:00–20:00»],
 * [«вс», «выходной»]. With `was`, a group is `changed` when any of its days
 * had other hours there («Запросы» shows «Было / Станет», the change bold).
 */
export function weekGroups(week: WeekHours, l: Locale, was?: WeekHours): { days: string; hours: string; changed: boolean }[] {
  const w = W[l];
  const lineOf = (x: WeekHours, wd: number) => (x[String(wd)] ?? []).map(([a, b]) => `${a}–${b}`).join(", ") || w.dayOff;
  const line = (wd: number) => lineOf(week, wd);
  const out: { days: string; hours: string; changed: boolean }[] = [];
  for (let wd = 1; wd <= 7; ) {
    let end = wd;
    while (end < 7 && line(end + 1) === line(wd)) end++;
    let changed = false;
    if (was) for (let d = wd; d <= end; d++) if (lineOf(was, d) !== line(d)) changed = true;
    out.push({ days: end === wd ? w.days[wd - 1] : `${w.days[wd - 1]}–${w.days[end - 1]}`, hours: line(wd), changed });
    wd = end + 1;
  }
  return out;
}

/** «пн–пт 10:00–20:00, сб 11:00–18:00, вс выходной»: the same days run together. */
export function weekWords(week: WeekHours, l: Locale): string {
  return weekGroups(week, l).map((g) => `${g.days} ${g.hours}`).join(", ");
}

/** One line for a request, in this language, on the salon's clock. */
export function requestWords(what: RequestWhat, tz: string, l: Locale): string {
  const w = W[l];
  switch (what.kind) {
    case "time_off": {
      const when = what.offKind === "block" ? span(what.from, what.to, tz, l) : days(what.from, what.to, tz, l);
      const line = `${w.off[what.offKind] ?? what.offKind} · ${when}`;
      return what.action === "remove" ? `${w.removed}: ${line}` : line;
    }
    case "special": {
      const weeks = what.weeks && what.weeks > 1 ? ` · ${w.weeks(what.weeks)}` : "";
      // «+15 €» or «+50 %»: the same in every language
      const line = `${w.special} ${extraText(what)} · ${span(what.from, what.to, tz, l)}${weeks}`;
      return what.action === "remove" ? `${w.removed}: ${line}` : line;
    }
    case "hours":
      return `${w.hours}: ${weekWords(what.days, l)}`;
    case "price": {
      const parts = [what.fromCents !== what.toCents ? `${euro(what.fromCents)} → ${euro(what.toCents)}` : euro(what.toCents)];
      if (what.fromMin !== what.toMin) parts.push(`${what.fromMin} → ${what.toMin} ${w.min}`);
      return `${pick(what.service, l)}: ${parts.join(", ")}`;
    }
  }
}

/**
 * A request as «Запросы» shows it: the kind as a tag («Отпуск», «Цена») and
 * the rest of the line («1.12–14.12», «Стрижка»). `days`: whole days of a
 * vacation or sick days, for «14 дней».
 */
export function requestParts(what: RequestWhat, tz: string, l: Locale): { tag: string; line: string; days?: number } {
  const w = W[l];
  const removed = (tag: string) => `${w.removed}: ${tag.toLocaleLowerCase(l)}`;
  switch (what.kind) {
    case "time_off": {
      const tag = w.off[what.offKind] ?? what.offKind;
      if (what.offKind === "block") return { tag: what.action === "remove" ? removed(tag) : tag, line: span(what.from, what.to, tz, l) };
      const first = localParts(what.from, tz).date;
      const last = localParts(what.to - 1, tz).date;
      const n = Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / DAY) + 1;
      return { tag: what.action === "remove" ? removed(tag) : tag, line: days(what.from, what.to, tz, l), days: n };
    }
    case "special": {
      const weeks = what.weeks && what.weeks > 1 ? ` · ${w.weeks(what.weeks)}` : "";
      return { tag: what.action === "remove" ? removed(w.special) : w.special, line: `${extraText(what)} · ${span(what.from, what.to, tz, l)}${weeks}` };
    }
    case "hours":
      return { tag: w.hours, line: weekWords(what.days, l) };
    case "price":
      return { tag: w.price, line: pick(what.service, l) };
  }
}

/** Is this a RequestWhat (read back from jsonb)? */
export function isRequestWhat(x: unknown): x is RequestWhat {
  const k = (x as { kind?: unknown })?.kind;
  return k === "time_off" || k === "special" || k === "hours" || k === "price";
}

/* ---------- «Запросы»' filter ---------- */

/** The kind chips over «Запросы»: what a barber asks for, in the words a salon uses. */
export const REQUEST_KINDS = ["off", "break", "special", "hours", "price"] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

/** A request's chip: a break is a time_off of its own kind; vacation and sick days are «off». */
export const requestKind = (w: RequestWhat): RequestKind => (w.kind === "time_off" ? (w.offKind === "block" ? "break" : "off") : w.kind);

/**
 * What «Запросы» shows for the barbers and the kinds picked: any of each
 * (Dim, 19.12.2026: every filter takes several), none picked is every one;
 * a barber and a kind together.
 */
export function requestsPicked<T extends { staffId: string; what: RequestWhat }>(rows: readonly T[], staffIds: readonly string[], kinds: readonly RequestKind[]): T[] {
  return rows.filter((r) => (!staffIds.length || staffIds.includes(r.staffId)) && (!kinds.length || kinds.includes(requestKind(r.what))));
}
