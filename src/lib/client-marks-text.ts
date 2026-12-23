/**
 * The words of a client's marks (src/lib/client-marks.ts): the blacklist
 * and how often he did not come, cancelled or moved. One set for the admin
 * and the barber app; both copies take it as `marks`, so another business's
 * staff word is put in as in the rest of their words.
 */
import type { Locale } from "./i18n";

export type MarkWords = {
  /** the tag on a visit, and the band's title */
  listed: string;
  add: string;
  lead: string;
  reason: string;
  hint: string;
  go: string;
  no: string;
  by: (name: string, date: string) => string;
  /** the button's full name; on it, the short one */
  remove: string;
  removeShort: string;
  removeSure: string;
  removeYes: string;
  keep: string;
  added: string;
  removed: string;
  /** what the counts are, for a screen reader */
  counts: string;
  noShow: (n: number) => string;
  cancelled: (n: number) => string;
  moved: (n: number) => string;
  late: (n: number) => string;
  /** after a cancel or a move in the visit's history */
  lateWord: string;
};

export const MARK_WORDS: Record<Locale, MarkWords> = {
  ru: {
    listed: "В чёрном списке",
    add: "Добавить в чёрный список",
    lead: "Увидят все барберы. Клиенту ничего не приходит, онлайн-запись для него работает как раньше.",
    reason: "Причина",
    hint: "Не пришёл два раза, не предупредил",
    go: "Добавить",
    no: "Не надо",
    by: (name, date) => (name ? `Добавил: ${name}, ${date}` : `Добавлен ${date}`),
    remove: "Убрать из списка",
    removeShort: "Убрать",
    removeSure: "Убрать из чёрного списка?",
    removeYes: "Да, убрать",
    keep: "Оставить",
    added: "Клиент в чёрном списке",
    removed: "Клиент убран из чёрного списка",
    counts: "Раньше",
    noShow: (n) => `Не пришёл: ${n}`,
    cancelled: (n) => `Отменял: ${n}`,
    moved: (n) => `Переносил: ${n}`,
    late: (n) => `Поздно: ${n}`,
    lateWord: "поздно",
  },
  et: {
    listed: "Mustas nimekirjas",
    add: "Lisa musta nimekirja",
    lead: "Näevad kõik barberid. Klient teadet ei saa ja saab veebis broneerida nagu enne.",
    reason: "Põhjus",
    hint: "Ei tulnud kaks korda, ei andnud teada",
    go: "Lisa",
    no: "Loobu",
    by: (name, date) => (name ? `Lisas: ${name}, ${date}` : `Lisatud ${date}`),
    remove: "Eemalda nimekirjast",
    removeShort: "Eemalda",
    removeSure: "Kas eemaldada mustast nimekirjast?",
    removeYes: "Jah, eemalda",
    keep: "Jäta alles",
    added: "Klient on mustas nimekirjas",
    removed: "Klient on mustast nimekirjast eemaldatud",
    counts: "Varem",
    noShow: (n) => `Ei tulnud: ${n}`,
    cancelled: (n) => `Tühistas: ${n}`,
    moved: (n) => `Muutis aega: ${n}`,
    late: (n) => `Hilja: ${n}`,
    lateWord: "hilja",
  },
  en: {
    listed: "On the blacklist",
    add: "Add to the blacklist",
    lead: "Every barber will see it. The client is not told and can book online as before.",
    reason: "Reason",
    hint: "Did not come twice, gave no notice",
    go: "Add",
    no: "Not now",
    by: (name, date) => (name ? `Added by ${name}, ${date}` : `Added ${date}`),
    remove: "Take off the list",
    removeShort: "Take off",
    removeSure: "Take off the blacklist?",
    removeYes: "Yes, take off",
    keep: "Keep",
    added: "The client is on the blacklist",
    removed: "The client is off the blacklist",
    counts: "Before",
    noShow: (n) => `No-shows: ${n}`,
    cancelled: (n) => `Cancelled: ${n}`,
    moved: (n) => `Moved: ${n}`,
    late: (n) => `Late: ${n}`,
    lateWord: "late",
  },
};
