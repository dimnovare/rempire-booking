#!/usr/bin/env node
/**
 * Altegio's clients and upcoming visits into our database (docs/launch.md,
 * B1 and «Altegio import»; docs/move-log.md, D5).
 *
 *   DATABASE_URL=<db> node tools/import-altegio.mjs import --clients <clients.json> --visits <visits.json> --from YYYY-MM-DD [--lengths <lengths.json>] [--dry-run] [--details] [--business rempire] [--default-locale en]
 *   DATABASE_URL=<db> node tools/import-altegio.mjs undo --dry-run [--business rempire]
 *   DATABASE_URL=<db> node tools/import-altegio.mjs undo --yes-remove-import [--business rempire]
 *   node tools/import-altegio.mjs import … --dry-run --local-demo
 *
 * The two files are Altegio's Excel exports («Клиенты», «Записи») as plain
 * rows, made by tools/altegio-xls-to-json.py. They hold real people's names
 * and phones and this repository is public: the tool refuses a file inside
 * it, and prints counts only. Names, phones and e-mails are printed with
 * --details alone.
 *
 * Rules:
 * - One transaction, all or nothing. --dry-run does everything and rolls
 *   back. --local-demo (a dry run only) needs no database: an in-memory
 *   PGlite, migrated and seeded with the demo salon (tools/seed-demo.mjs).
 * - A header row that is not the layout below is refused, and so are a
 *   missing --from, an unknown business and a file that is not
 *   {"format": "altegio-xls-rows", "version": 1}.
 * - Phones: the cell's digits with a «+» must pass clients.phone_e164's
 *   check, else the row is skipped. Nothing is guessed in silence: 7 or 8
 *   digits with no «+» or «00» are an Estonian number and get 372, and are
 *   counted; a cell that looks like two numbers (a «/», «,» or «;» between
 *   two groups of digits, two local numbers side by side, more than 15
 *   digits) is refused and counted; every number that is not Estonian is
 *   counted by its country code, so a dry run shows a +55 that should not
 *   be there.
 * - An odd number, Estonia's 372 with anything but 7 or 8 digits after it,
 *   is no phone anybody answers (Dim, 26.12.2026): its client is left out
 *   and counted. Unless a visit to come has that number or his second
 *   phone: the desk has to see who is coming.
 * - Clients whose last visit («Последний визит») is more than KEEP_YEARS
 *   (3) years before the run's own day on the salon's clock are left out
 *   and counted: the privacy page keeps a client's card 3 years after his
 *   last visit (src/lib/privacy-content.ts). Unless a visit to come in the
 *   visits file (not deleted, on --from or later) has his phone or his
 *   second phone: he is a client today. An empty last visit is imported;
 *   one that is no date is imported and counted.
 * - Clients: a client the database has already (by his phone) is left
 *   exactly as he is; of two rows with one phone the first wins. No
 *   name, or an e-mail address for a name: the phone stands in, as when the
 *   salon books a client by phone alone (src/lib/admin/visits.ts). Nobody
 *   is imported as open to advertising (clients.marketing_opt_out: a mass
 *   message skips him, src/lib/admin/client-bulk.ts); the channels stay on,
 *   so the reminder of his own visit reaches him.
 * - Visits: a row with only the service columns filled is one more service
 *   of the visit above. Deleted visits, and starts before --from 00:00 on
 *   the salon's clock, are left out. Time a barber blocked (no client) and
 *   a client's visit with no service are listed to enter by hand. An
 *   unknown barber or service stops the run with the whole list (a dry run
 *   lists them and goes on), and so does a row that is not understood, if
 *   it matters: one that is deleted or starts before --from is left out
 *   and counted, whatever is wrong with it. A visits file of exactly 5 000
 *   rows was cut by Altegio (newest first): the report warns and shows the
 *   earliest start in it.
 * - Whose visit: the card with the row's phone, else the one card that has
 *   it as its second phone (two such cards: listed to enter by hand), else
 *   a new card from the row. The row's name and address do not choose the
 *   card; the report counts the visits whose row names somebody else.
 * - A visit's lines: our service, the barber's own time for it (the
 *   shortest any barber has when he does not offer it), the price of the
 *   export. Starts are the truth and never move: a visit that would run
 *   into the barber's next imported one ends where that one starts; one
 *   that clashes with a visit or time off already in the database is not
 *   imported, and listed.
 * - How long a visit is: Altegio's export does not say, and a barber may
 *   have made one longer or shorter there (a 45-minute service that takes
 *   the whole afternoon). --lengths is a file of {barber, date, time,
 *   minutes}, no client in it, taken from Altegio's own page of coming
 *   visits. A visit found in it is that long, and its services keep their
 *   own times. The report lists the visits it has no length for (they take
 *   their services' time) and the lengths no visit was found for. With no
 *   file every visit takes its services' time, and the report says so.
 * - Nothing is sent for an imported visit by the import itself: no
 *   confirmation of ours, no push. Its SMS reminder is planned as any
 *   visit's is, by the cron from appointments.reminder_min
 *   (src/lib/outbox.ts), and carries a change-or-cancel link of its own.
 *   The lead is the salon's own (settings.reminder_min), the one a client
 *   who picks no other gets; the e-mail reminder goes at the same moment.
 * - The SMS code for new numbers (051, src/lib/booking-code.ts): an
 *   imported client is a client of the salon (clients.source «import»), so
 *   his numbers are known and he books online without a code; an imported
 *   visit is never «phone_unconfirmed» (the column's default stands).
 * - Altegio confirmed the visit by e-mail to the address in its row when it
 *   was booked there. The import records that as one outbox row
 *   (confirmation, e-mail, sent, provider «altegio», dated «Создал →
 *   Дата»), which is what the e-mail reminder and the «moved», «cancelled»,
 *   no-show and review letters look for; but only when the address is the
 *   card's own: the same as the card's e-mail, or the first address of its
 *   visits' rows, which a card the import made with no e-mail takes. Never a
 *   placeholder: an address that 5 or more clients have in the two files
 *   (a card's own two phones are one client). Fewer is a family or one
 *   person's two numbers: the address is each card's own, as Altegio has
 *   it. Every other visit gets the SMS only, and is counted. The admin
 *   shows the row as «Подтверждение отправил Altegio», and the messages
 *   report leaves it out. Such a letter greets the client by the card's
 *   name when this run made the card too (src/lib/outbox.ts greetingName:
 *   card and visit written in one transaction have one created_at); a
 *   card from an earlier run is greeted by name once a visit took place.
 * - A second run adds nothing: a visit's key is «import:» and the sha-256
 *   of its barber, start and phone. A real run refuses while a visit to
 *   come from an earlier run is not in the file any more (moved, cancelled
 *   or deleted in Altegio since): run undo first. A dry run counts them.
 * - `undo` takes the import out again (the dress rehearsal): every imported
 *   visit nobody has touched since, then every imported client nothing
 *   hangs on. What it keeps is counted, with the reason. A real undo is
 *   asked for with --yes-remove-import, and is refused once an imported
 *   visit has started: the salon is live then.
 * - What it says about the database is what it knows: «nothing was written»
 *   only before a commit, «was written» after one, and neither when the
 *   commit itself failed.
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { migrate, newPglite, sslFor } from "./migrate.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..");

export const FILE_FORMAT = "altegio-xls-rows";
export const FILE_VERSION = 1;
/** The file of the visits' real lengths (--lengths). */
export const LENGTHS_FORMAT = "altegio-visit-lengths";
/** What a visit's length may be, as src/lib/visit-length.ts has it. */
export const LENGTH_MIN = 5;
export const LENGTH_MAX = 720;
/** audit.actor of the import's own rows (src/lib/admin/change-log.ts shows it as «Импорт из Altegio»). */
export const ACTOR = "altegio-import";
/** notifications.provider of the confirmation Altegio sent: the app reads it as «not a letter of ours» (src/lib/admin/client-card.ts). */
export const SENT_BY = "altegio";
const KEY_PREFIX = "import:";

/** The clients file: one header row, in this order. */
export const CLIENT_COLUMNS = [
  "Имя", "Сотовый", "Email", "Категория", "Дата рождения", "Потратил, €", "Оплатил, €", "Пол", "Карта", "Скидка",
  "Последний визит", "Первый визит", "Количество посещений", "Комментарий", "Дополнительный телефон",
  "Согласен на получение рассылок", "Согласен на обработку персональных данных",
];
/** The visits file: two header rows. */
export const VISIT_COLUMNS = [
  ["Сотрудник", "", "Клиент", "", "", "Время визита", "Создал", "", "Статус", "Источник", "Информация", "", "", "Услуги", "", "", "", "Оплачено полностью", "Комментарий", "Категория"],
  ["Имя", "Специализация", "Имя", "Сотовый", "Email", "", "Имя", "Дата", "", "", "Статус", "Имя", "Дата", "Категория", "Название", "Стоимость, €", "Стоимость с учетом скидки, €", "", "", ""],
];
const C = { name: 0, phone: 1, email: 2, birthday: 4, lastVisit: 10, note: 13, phone2: 14, mailings: 15 };
const V = { staff: 0, client: 2, phone: 3, email: 4, start: 5, created: 7, status: 8, source: 9, deleted: 10, service: 14, price: 15, priceNet: 16, comment: 18 };
/** a visit's own columns, and the four a second service fills alone */
const VISIT_OWN = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 17, 18, 19];
const VISIT_LINE = [13, 14, 15, 16];
const DELETED = "удалена";
/** Altegio cuts one export at this many rows, newest first. */
export const EXPORT_MAX = 5000;
/**
 * An address that this many clients or more have in the two files is a placeholder (typed at the desk for whoever gave
 * none): nobody's own, so no card takes it and no confirmation is recorded for it. Fewer clients with one address are a
 * family or one person's two numbers, and Altegio writes to each of them. In the real exports (13.12.2026) every such
 * group was small, nearly all of two or three clients and none a placeholder: counting any shared address as nobody's
 * took the e-mail from a fifth of the visits to come.
 */
export const PLACEHOLDER_FROM = 5;
/** Altegio's status of a visit still to come; any other on an imported visit is counted: it comes in as «booked» all the same */
const WAITING = "ожидание клиента";

// the same rules as the app's, each tested against it (tests/import-altegio.test.ts)
const PHONE_RE = /^\+[1-9][0-9]{6,14}$/; // clients.phone_e164 (db/migrations/001_core.sql)
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/; // src/lib/booking.ts
const ANON_NAME = "—"; // src/lib/client-anon.ts: nobody's name
const NAME_MAX = 120; // clients.name
const NOTE_MAX = 1000; // the card's note (src/lib/barber/clients.ts)
const COMMENT_MAX = 1000; // appointments.client_comment
const VISIT_NOTE_MAX = 2000; // src/lib/admin/visits.ts
const LOCALES = ["ru", "et", "en"];
const MIN = 60_000;

/** A refusal, printed as it is: it never holds a client's name, phone or e-mail unless --details asked. */
export class Refused extends Error {}

const USAGE = [
  "Usage:",
  "  node tools/import-altegio.mjs import --clients <clients.json> --visits <visits.json> --from YYYY-MM-DD [--lengths <lengths.json>] [--dry-run] [--details] [--business <slug>] [--default-locale ru|et|en]",
  "  node tools/import-altegio.mjs undo --dry-run [--business <slug>]",
  "  node tools/import-altegio.mjs undo --yes-remove-import [--business <slug>]   (the dress rehearsal only: refused once an imported visit has started)",
  "  node tools/import-altegio.mjs import … --dry-run --local-demo   (no database: the demo salon in memory)",
].join("\n");

/* ---------- cells ---------- */

const NUL_RE = new RegExp(String.fromCharCode(0), "g");

/** A cell as text: trimmed, one kind of line end, nothing Postgres refuses. */
function text(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  const s = String(v).replace(NUL_RE, "").replace(/\r\n?/g, "\n").trim();
  return typeof s.toWellFormed === "function" ? s.toWellFormed() : s;
}
/** The same on one line. */
const line = (v) => text(v).replace(/\s+/g, " ");
const empty = (v) => text(v) === "";
/** At most `max` characters, as Postgres counts them. */
const cut = (s, max) => (s.length <= max ? s : Array.from(s).slice(0, max).join("").trim());
const fold = (s) => line(s).normalize("NFC").toLowerCase();
const two = (n) => String(n).padStart(2, "0");
const sha256 = (s) => createHash("sha256").update(s).digest("hex");

/** Two numbers in one cell: digits, then «/», «,», «;», «|», a backslash or a new line, then digits again; or a second «+». */
const TWO_NUMBERS_RE = /\d[^\d+]*[/,;|\\\n][^\d]*\d|\+[^+]*\+/;

/**
 * A phone cell read (xlrd gives a number, 37255500001.0):
 *   phone    E.164, or null;
 *   assumed  7 or 8 digits with no country code: Estonia's 372 was put in
 *            front (never before a leading 0, which is another country's
 *            own prefix);
 *   why      for a null: «empty», «two» (the cell looks like two numbers:
 *            a separator between two groups of digits, two local numbers
 *            side by side, or more than 15 digits), or «invalid» (it does
 *            not pass clients.phone_e164's check).
 * A number that starts with «+» or «00» is taken as written.
 */
export function readPhone(v) {
  const no = (why) => ({ phone: null, assumed: false, why });
  let s;
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v <= 0 || Math.abs(v - Math.round(v)) > 1e-6) return no("invalid");
    s = Math.round(v).toFixed(0);
  } else {
    s = text(v).replace(/^(\d+)[.,]0+$/, "$1");
    if (!s) return no("empty");
    if (TWO_NUMBERS_RE.test(s)) return no("two");
  }
  let digits = s.replace(/\D/g, "");
  let abroad = /^[\s(]*\+/.test(s);
  if (digits.startsWith("00")) {
    digits = digits.slice(2);
    abroad = true;
  }
  if (digits.length > 15) return no("two");
  // «5550001 5550002»: two local numbers with a space between them, not one number of 14 digits
  if (!abroad && typeof v !== "number" && /^\d{7,8}\s+\d{7,8}$/.test(s)) return no("two");
  const assumed = !abroad && (digits.length === 7 || digits.length === 8) && digits[0] !== "0";
  const phone = `+${assumed ? "372" : ""}${digits}`;
  return PHONE_RE.test(phone) ? { phone, assumed, why: null } : no("invalid");
}

/** A phone cell as E.164, or null. */
export const phoneOf = (v) => readPhone(v).phone;

// E.164: «1» and «7» are whole codes, these are the two-digit ones, every other code has three digits
const CODES_2 = new Set("20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 56 57 58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98".split(" "));
// the ones a salon in Tallinn is likely to meet, and the ones a number with no code turns into by mistake
const CODE_NAMES = {
  1: "USA/Canada", 7: "Russia/Kazakhstan", 30: "Greece", 31: "Netherlands", 32: "Belgium", 33: "France", 34: "Spain", 39: "Italy", 41: "Switzerland", 43: "Austria",
  44: "UK", 45: "Denmark", 46: "Sweden", 47: "Norway", 48: "Poland", 49: "Germany", 55: "Brazil", 61: "Australia", 86: "China", 90: "Turkey", 91: "India",
  351: "Portugal", 353: "Ireland", 358: "Finland", 370: "Lithuania", 371: "Latvia", 372: "Estonia", 373: "Moldova", 374: "Armenia", 375: "Belarus", 380: "Ukraine",
  420: "Czechia", 972: "Israel", 994: "Azerbaijan", 995: "Georgia",
};

/** The country code an E.164 number starts with: «372» of +37255500001. */
export function countryCode(phone) {
  const d = phone.slice(1);
  if (d[0] === "1" || d[0] === "7") return d[0];
  return CODES_2.has(d.slice(0, 2)) ? d.slice(0, 2) : d.slice(0, 3);
}

/** Count a number under its country code, Estonia's apart: «not Estonian, by country code» of the report. */
function countCountry(counts, phone) {
  const code = countryCode(phone);
  if (code !== "372") counts[code] = (counts[code] ?? 0) + 1;
}
const countriesText = (counts) =>
  Object.entries(counts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([code, n]) => `+${code}${CODE_NAMES[code] ? ` ${CODE_NAMES[code]}` : ""} ${n}`)
    .join(", ");

/** Estonia's code with anything but 7 or 8 digits after it: no such phone. Its client comes over only with a visit to come. */
export const oddNumber = (phone) => phone.startsWith("+372") && !/^\+372\d{7,8}$/.test(phone);

const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/**
 * A birthday cell as the card keeps it (src/lib/birthday.ts): day, month
 * and the year, or null for a year nobody knows. `bad`: not a birthday.
 */
export function birthdayOf(v, today) {
  let y;
  let m;
  let d;
  if (typeof v === "number") {
    // a date cell left as Excel's day number (the helper writes a date as text)
    if (!Number.isFinite(v) || v < 1 || v > 100_000) return { value: null, bad: true };
    const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86_400_000);
    [y, m, d] = [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
  } else {
    const s = text(v);
    if (!s) return { value: null, bad: false };
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/.exec(s);
    const dmy = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?\.?$/.exec(s);
    if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    else if (dmy) [d, m, y] = [Number(dmy[1]), Number(dmy[2]), dmy[3] ? Number(dmy[3]) : 0];
    else return { value: null, bad: true };
  }
  if (m < 1 || m > 12 || d < 1 || d > MONTH_DAYS[m - 1]) return { value: null, bad: true };
  if (!y) return { value: { day: d, month: m, year: null }, bad: false };
  if (y < 1900 || (m === 2 && d === 29 && !leap(y)) || `${y}-${two(m)}-${two(d)}` > today) return { value: null, bad: true };
  return { value: { day: d, month: m, year: y }, bad: false };
}

/**
 * How long a client's card is kept after his last visit, in years: the
 * privacy page's promise (src/lib/privacy-content.ts, «3 года после
 * последнего визита»). An older client is not brought over at all.
 */
export const KEEP_YEARS = 3;

/**
 * A «Последний визит» cell as a day, «2023-12-20»; null when it is empty.
 * `bad`: something is there and it is no date. Altegio writes «20.12.2023»,
 * maybe with a time; a date cell comes from the helper as «2023-12-20
 * 14:30:00», and one it could not show as Excel's day number.
 */
export function lastVisitOf(v) {
  let y;
  let m;
  let d;
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v < 1 || v > 100_000) return { day: null, bad: true };
    const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86_400_000);
    [y, m, d] = [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
  } else {
    const s = line(v);
    if (!s) return { day: null, bad: false };
    const time = String.raw`(?:,?\s+\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?`;
    const dmy = new RegExp(String.raw`^(\d{1,2})\.(\d{1,2})\.(\d{4})${time}$`).exec(s);
    const iso = new RegExp(String.raw`^(\d{4})-(\d{1,2})-(\d{1,2})(?:T\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?|${time})$`).exec(s);
    if (dmy) [d, m, y] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
    else if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    else return { day: null, bad: true };
  }
  if (y < 1900 || m < 1 || m > 12 || d < 1 || d > MONTH_DAYS[m - 1] || (m === 2 && d === 29 && !leap(y))) return { day: null, bad: true };
  return { day: `${y}-${two(m)}-${two(d)}`, bad: false };
}

/** The same day `years` earlier: «2026-12-21» → «2023-12-21»; a 29 February becomes the 28th. */
export function yearsBefore(day, years) {
  const [y, m, d] = day.split("-").map(Number);
  const year = y - years;
  return `${year}-${two(m)}-${two(m === 2 && d === 29 && !leap(year) ? 28 : d)}`;
}

/**
 * The phones of the visits to come in the visits file: not deleted, on
 * --from or later, whatever the import then makes of each (imported, or
 * listed to enter by hand: the desk needs the card for those too). Their
 * clients are the salon's today, however long ago Altegio last saw them.
 * @param {{visits: {deleted: boolean, early: boolean, phoneCell: unknown}[]} | null} booked what readVisits returned
 */
export function comingPhones(booked) {
  const out = new Set();
  for (const v of booked?.visits ?? []) {
    if (v.deleted || v.early) continue;
    const phone = readPhone(v.phoneCell).phone;
    if (phone) out.add(phone);
  }
  return out;
}

/** A price cell in euros as cents; null when it is no amount. */
function centsOf(v) {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null;
  const s = text(v).replace(/\s/g, "").replace(",", ".");
  return /^\d+(\.\d+)?$/.test(s) ? Math.round(Number(s) * 100) : null;
}

/** «2027-01-04 10:30:00» as a local day and time; null when it is neither. */
function startOf(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/.exec(text(v));
  if (!m) return null;
  const [y, mo, d, h, mi] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0)];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d || h > 23 || mi > 59) return null;
  return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${two(h)}:${two(mi)}` };
}

const isDay = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && startOf(s) !== null;

/* ---------- the salon's clock (as src/lib/tz.ts) ---------- */

const zoneFormat = new Map();
function zoneParts(at, tz) {
  let f = zoneFormat.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    zoneFormat.set(tz, f);
  }
  const p = {};
  for (const x of f.formatToParts(new Date(at))) p[x.type] = Number(x.value);
  return p;
}
const offsetMin = (at, tz) => {
  const p = zoneParts(at, tz);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at / 1000) * 1000) / MIN);
};

/**
 * The moment a clock in `tz` shows `date time`. A time the spring change
 * skips moves forward by the gap; one the autumn hour has twice is the first.
 */
export function zonedToUtc(date, time, tz) {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const offs = [offsetMin(wall - 86_400_000, tz), offsetMin(wall + 86_400_000, tz), offsetMin(wall, tz)];
  const hits = [...new Set(offs)]
    .map((o) => wall - o * MIN)
    .filter((at) => {
      const p = zoneParts(at, tz);
      return p.year === y && p.month === mo && p.day === d && p.hour === h && p.minute === mi;
    })
    .sort((a, b) => a - b);
  return hits.length ? hits[0] : wall - Math.min(...offs) * MIN;
}

/** What a clock in `tz` shows at this moment: «2027-01-04 10:30». */
function wallClock(at, tz) {
  const p = zoneParts(at, tz);
  return `${p.year}-${two(p.month)}-${two(p.day)} ${two(p.hour)}:${two(p.minute)}`;
}

/**
 * The salon's reminder lead, as src/lib/settings.ts reads it (15 minutes to 48 hours, else 2 hours): the one a visit
 * gets when its client picks no other. The SMS and the e-mail reminder of the visit both go then (src/lib/outbox.ts).
 */
export function reminderMin(settings) {
  let s = settings;
  if (typeof s === "string") {
    try {
      s = JSON.parse(s);
    } catch {
      s = null;
    }
  }
  const v = s && typeof s === "object" ? s.reminder_min : null;
  return typeof v === "number" && Number.isInteger(v) && v >= 15 && v <= 48 * 60 ? v : 120;
}

/* ---------- the files ---------- */

/** A path with every link and junction followed; of a file that is not there yet, its folder's. */
function realPath(p) {
  const full = path.resolve(p);
  try {
    return fs.realpathSync.native(full);
  } catch {
    const dir = path.dirname(full);
    return dir === full ? full : path.join(realPath(dir), path.basename(full));
  }
}
const within = (root, file) => {
  const rel = path.relative(root, file);
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

/**
 * The file stays outside the repo: it is public. Inside is the path as it
 * is written, and the real one behind a link or a junction (git adds what a
 * junction in the repo leads to; a link outside it that leads in is in it).
 */
export function outsideRepo(file, repo = REPO) {
  return !within(path.resolve(repo), path.resolve(file)) && !within(realPath(repo), realPath(file));
}

/** A file of real visits: outside the repository, and JSON. */
function readJson(file, repo, made) {
  const name = path.basename(file);
  if (!outsideRepo(file, repo)) throw new Refused(`${name} is inside this repository. The exports hold real clients and the repository is public: keep them outside it.`);
  let body;
  try {
    body = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw new Refused(`Cannot read ${name}: ${err && err.code === "ENOENT" ? "no such file" : "it is not JSON"}.${made}`);
  }
  return { body, name };
}

/** The rows of one export, as tools/altegio-xls-to-json.py wrote them. */
export function readRowsFile(file, repo = REPO) {
  const { body, name } = readJson(file, repo, " Make it with tools/altegio-xls-to-json.py.");
  return rowsOf(body, name);
}

/** The visits' real lengths (--lengths). */
export function readLengthsFile(file, repo = REPO) {
  const { body, name } = readJson(file, repo, "");
  return lengthsOf(body, name);
}

/** The lengths of a parsed file, or the refusal: a wrong length would leave a barber's time open, or close it. */
export function lengthsOf(body, name = "the lengths file") {
  const ok = body && typeof body === "object" && body.format === LENGTHS_FORMAT && body.version === FILE_VERSION && Array.isArray(body.visits);
  if (!ok) throw new Refused(`${name} is not {"format": "${LENGTHS_FORMAT}", "version": ${FILE_VERSION}, "visits": [{"barber", "date", "time", "minutes"}]}.`);
  const seen = new Map();
  for (const [i, x] of body.visits.entries()) {
    const good = x && typeof x.barber === "string" && line(x.barber) && isDay(x.date) && /^([01]\d|2[0-3]):[0-5]\d$/.test(x.time) && Number.isInteger(x.minutes) && x.minutes >= LENGTH_MIN && x.minutes <= LENGTH_MAX;
    if (!good) throw new Refused(`${name}: visit ${i + 1} is not {barber, date YYYY-MM-DD, time HH:MM, minutes ${LENGTH_MIN}–${LENGTH_MAX}}.`);
    const key = `${line(x.barber)}|${x.date} ${x.time}`;
    if (seen.has(key) && seen.get(key) !== x.minutes) throw new Refused(`${name}: ${line(x.barber)} · ${x.date} ${x.time} is there twice, with different lengths.`);
    seen.set(key, x.minutes);
  }
  return body.visits;
}

/** The rows of a parsed file, or the refusal. */
export function rowsOf(body, name = "the file") {
  const ok = body && typeof body === "object" && !Array.isArray(body) && body.format === FILE_FORMAT && body.version === FILE_VERSION && Array.isArray(body.rows) && body.rows.every(Array.isArray);
  if (!ok) throw new Refused(`${name} is not {"format": "${FILE_FORMAT}", "version": ${FILE_VERSION}, "rows": [[…]]}. Make it with tools/altegio-xls-to-json.py.`);
  return body.rows;
}

const colName = (i) => (i < 26 ? String.fromCharCode(65 + i) : `column ${i + 1}`);

/**
 * The header rows are exactly the layout, or the first cell that is not is
 * named. What it holds instead is shown with --details only: in a file with
 * no header it is a client.
 */
function checkHeader(what, rows, expected, details) {
  for (const [r, want] of expected.entries()) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    for (let i = 0; i < Math.max(want.length, row.length); i++) {
      const w = want[i] ?? "";
      const got = line(row[i]);
      if (got === w) continue;
      throw new Refused(
        `The ${what} is not the layout this import knows: header row ${r + 1}, column ${i + 1} (${colName(i)}) should be ${w ? `«${w}»` : "empty"}` +
          `${details ? `, and is ${got ? `«${got}»` : "empty"}` : ""}. Nothing was read.`,
      );
    }
  }
}

/** One person as a row of `clients`. `name` is his own, or empty. */
function personOf(p, defaultLocale) {
  const own = line(p.name);
  const named = own !== "" && own !== ANON_NAME && !EMAIL_RE.test(own);
  return {
    // no name of his own: his phone, as when the salon books a client by phone alone
    name: named ? cut(own, NAME_MAX) : p.phone,
    named,
    phone: p.phone,
    email: p.email ?? null,
    // Cyrillic letters in his name: Russian
    locale: named && /[Ѐ-ӿ]/.test(own) ? "ru" : defaultLocale,
    note: p.note ?? "",
    phone2: p.phone2 ?? null,
    bd: p.birthday?.day ?? null,
    bm: p.birthday?.month ?? null,
    byear: p.birthday?.year ?? null,
  };
}

function emailOf(v) {
  const s = text(v);
  if (!s) return { email: null, bad: false };
  const ok = s.length <= 254 && EMAIL_RE.test(s);
  return { email: ok ? s.toLowerCase() : null, bad: !ok };
}

/** What --details shows of a row: never printed without it. */
const shown = (...parts) => parts.map(text).filter(Boolean).join(", ");

/**
 * The clients file as rows of `clients`, and what was left out. Pure: no
 * database. `row` is the row's number in the sheet.
 *
 * A client whose last visit is more than KEEP_YEARS before the salon's day
 * (`timezone`'s clock at `now`) is left out, unless `coming` (the phones of
 * the visits to come, comingPhones) has his phone or his second phone.
 * So is a client whose number is odd (oddNumber), unless `coming` has it.
 * `left`: the phone and address of each one left out, so that an address
 * many clients share is still counted as theirs (PLACEHOLDER_FROM).
 * @param {unknown[][]} rows
 * @param {{defaultLocale?: string, details?: boolean, now?: number, timezone?: string, coming?: Set<string> | null}} [opts]
 */
export function readClients(rows, opts = {}) {
  checkHeader("clients file", rows, [CLIENT_COLUMNS], opts.details);
  const defaultLocale = opts.defaultLocale ?? "en";
  const now = opts.now ?? Date.now();
  // no birthday is after today, wherever the salon is
  const today = new Date(now + 14 * 3_600_000).toISOString().slice(0, 10);
  // the run's own day on the salon's clock, and the last visit that is still within KEEP_YEARS of it
  const salonDay = wallClock(now, opts.timezone ?? "Europe/Tallinn").slice(0, 10);
  const keepFrom = yearsBefore(salonDay, KEEP_YEARS);
  const coming = opts.coming ?? new Set();
  const list = [];
  const left = [];
  const seen = new Set();
  const n = {
    read: 0, noPhone: [], badPhone: [], twoPhones: [], twice: [], odd: [], oddKept: [], assumed: [], assumed2: [], countries: {}, noEmail: 0, badEmail: [], noName: [], badPhone2: [], badBirthday: [], mailings: [], noteCut: 0,
    // the 3-year rule: left out, kept for a visit to come, and a last visit that is no date (imported)
    old: [], oldKept: [], badLastVisit: [], keepFrom,
    // Altegio cuts an export at 5 000 rows
    cut: rows.length - 1 === EXPORT_MAX,
  };
  for (let i = 1; i < rows.length; i++) {
    const r = Array.isArray(rows[i]) ? rows[i] : [];
    if (r.every(empty)) continue;
    n.read++;
    const row = i + 1;
    const who = { row, pd: shown(r[C.name], r[C.phone]) };
    const read = readPhone(r[C.phone]);
    const phone = read.phone;
    if (!phone) {
      (read.why === "empty" ? n.noPhone : read.why === "two" ? n.twoPhones : n.badPhone).push(who);
      continue;
    }
    if (seen.has(phone)) {
      n.twice.push(who);
      continue;
    }
    // a row left out below does not take its phone: a later row with it may still come in
    const last = lastVisitOf(r[C.lastVisit]);
    const odd = oddNumber(phone);
    // the privacy page's promise
    const old = last.day !== null && last.day < keepFrom;
    if (odd || old) {
      const phone2 = readPhone(r[C.phone2]).phone;
      if (!coming.has(phone) && !(phone2 && coming.has(phone2))) {
        (odd ? n.odd : n.old).push(who);
        left.push({ phone, email: emailOf(r[C.email]).email });
        continue;
      }
      if (odd) n.oddKept.push(who);
      if (old) n.oldKept.push(who);
    }
    if (last.bad) n.badLastVisit.push({ row, pd: shown(r[C.lastVisit]) });
    seen.add(phone);
    if (read.assumed) n.assumed.push(who);
    countCountry(n.countries, phone);
    const mail = emailOf(r[C.email]);
    if (mail.bad) n.badEmail.push({ row, pd: shown(r[C.email]) });
    else if (!mail.email) n.noEmail++;
    const second = readPhone(r[C.phone2]);
    const phone2 = second.phone;
    if (!empty(r[C.phone2]) && !phone2) n.badPhone2.push({ row, pd: shown(r[C.phone2]) });
    if (second.assumed) n.assumed2.push({ row, pd: shown(r[C.phone2]) });
    const born = birthdayOf(r[C.birthday], today);
    if (born.bad) n.badBirthday.push({ row, pd: "" });
    const note = text(r[C.note]);
    if (Array.from(note).length > NOTE_MAX) n.noteCut++;
    const p = personOf({ name: r[C.name], phone, email: mail.email, note: cut(note, NOTE_MAX), phone2: phone2 === phone ? null : phone2, birthday: born.value }, defaultLocale);
    if (!p.named) n.noName.push({ row, pd: shown(r[C.name], phone) });
    if (fold(r[C.mailings]) === "да") n.mailings.push(who);
    list.push({ ...p, row });
  }
  return { list, left, n };
}

/**
 * The visits file as visits with their service lines. Pure: no database.
 * `unread`: rows the import does not understand; a real run stops on them.
 * Only a row that matters can be one: a visit that is not deleted and
 * starts on `from` or later (or whose start cannot be read at all). A row
 * it does not understand that is deleted («Удалена») or starts before
 * `from` is left out as those visits are, and listed in `ignored`.
 * `earliest`: the earliest start in the file; `cut`: the file has exactly
 * Altegio's 5 000 rows.
 * @param {unknown[][]} rows
 * @param {{details?: boolean, from?: string}} [opts]
 */
export function readVisits(rows, opts = {}) {
  checkHeader("visits file", rows, VISIT_COLUMNS, opts.details);
  const visits = [];
  const unread = [];
  const ignored = [];
  let earliest = null;
  // the visit the rows below belong to; `drop`: a row not understood, its service rows go with it
  let cur = null;
  for (let i = VISIT_COLUMNS.length; i < rows.length; i++) {
    const r = Array.isArray(rows[i]) ? rows[i] : [];
    if (r.every(empty)) continue;
    const row = i + 1;
    const hasLine = VISIT_LINE.some((k) => !empty(r[k]));
    const service = hasLine ? { row, name: line(r[V.service]), cents: centsOf(r[V.priceNet]) ?? centsOf(r[V.price]) } : null;
    if (VISIT_OWN.every((k) => empty(r[k]))) {
      // only the service columns: one more service of the visit above
      if (!cur) unread.push({ row, why: "a service row with no visit above it" });
      else if (cur.drop) continue;
      else if (service.name) cur.lines.push(service);
      else if (cur.deleted || cur.early) ignored.push({ row, why: "a service with no name (column O)" });
      else unread.push({ row, why: "a service with no name (column O)" });
      continue;
    }
    cur = { drop: true };
    const staffName = line(r[V.staff]);
    const at = startOf(r[V.start]);
    const mark = fold(r[V.deleted]);
    const start = at ? `${at.date} ${at.time}` : null;
    if (start && (earliest === null || start < earliest)) earliest = start;
    // before --from 00:00 on the salon's clock: the day alone says it
    const early = !!at && typeof opts.from === "string" && at.date < opts.from;
    const why = !staffName
      ? "no barber (column A)"
      : !at
        ? "the start (column F) is not «YYYY-MM-DD HH:MM:SS»"
        : mark && mark !== DELETED
          ? "column K is neither empty nor «Удалена»"
          : service && !service.name && mark !== DELETED
            ? "a service with no name (column O)"
            : null;
    if (why) {
      (mark === DELETED || early ? ignored : unread).push({ row, why });
      continue;
    }
    cur = {
      row,
      staffName,
      clientName: line(r[V.client]),
      phoneCell: r[V.phone],
      email: text(r[V.email]),
      created: text(r[V.created]),
      date: at.date,
      time: at.time,
      early,
      status: line(r[V.status]),
      source: line(r[V.source]),
      deleted: mark === DELETED,
      comment: text(r[V.comment]),
      lines: service && service.name ? [service] : [],
    };
    visits.push(cur);
  }
  return { visits, unread, ignored, earliest, cut: rows.length - VISIT_COLUMNS.length === EXPORT_MAX };
}

/** Did the client book it himself? Altegio's «Источник» for its booking form and its client app. */
export function selfBooked(source) {
  const s = fold(source).replace(/^["«“”']+/, "");
  return s.startsWith("company form") || s.startsWith("приложение altegio.me");
}

/**
 * A barber of ours for a name of the export: the whole name, else the one
 * barber with that first name.
 * @param {{id: string, display_name: string, active?: boolean}[]} staff
 * @param {string} name
 */
export function matchStaff(staff, name) {
  const want = fold(name);
  if (!want) return null;
  const one = (found) => (found.length === 1 ? found[0] : found.filter((s) => s.active).length === 1 ? found.find((s) => s.active) : null);
  const whole = staff.filter((s) => fold(s.display_name) === want);
  if (whole.length) return one(whole) ?? null;
  const first = want.split(" ")[0];
  return one(staff.filter((s) => fold(s.display_name).split(" ")[0] === first)) ?? null;
}

const l10n = (name) => (typeof name === "string" ? JSON.parse(name) : name) ?? {};

/**
 * A service of ours for a Russian name of the export.
 * @param {{id: string, name: unknown, active?: boolean}[]} services
 * @param {string} name
 */
export function matchService(services, name) {
  const want = fold(name);
  if (!want) return null;
  const found = services.filter((s) => fold(l10n(s.name).ru) === want);
  return (found.length === 1 ? found[0] : found.filter((s) => s.active).length === 1 ? found.find((s) => s.active) : null) ?? null;
}

/** One «Book» intention of the import: the same visit in a second run is found, not added. */
export const visitKey = (staffName, date, time, phone) => KEY_PREFIX + sha256(`${line(staffName)}|${date} ${time}|${phone}`);

/* ---------- the import ---------- */

const querier = (db) => async (sql, params) => ((await db.query(sql, params)) || {}).rows || [];
const at = (v) => (v instanceof Date ? v.getTime() : Date.parse(String(v)));

/** Add clients, 500 to a statement; the ones the database had already are not in the answer. */
async function addClients(q, businessId, list) {
  const added = [];
  for (let i = 0; i < list.length; i += 500) {
    const chunk = list.slice(i, i + 500).map((c) => ({ name: c.name, phone: c.phone, email: c.email, locale: c.locale, note: c.note, phone2: c.phone2, bd: c.bd, bm: c.bm, byear: c.byear }));
    const rows = await q(
      `insert into clients (business_id, name, phone_e164, email, locale, staff_note, source, phone2_e164, birth_day, birth_month, birth_year, marketing_opt_out)
       select $1::uuid, x.name, x.phone, x.email, x.locale, x.note, 'import', x.phone2, x.bd, x.bm, x.byear, true
         from jsonb_to_recordset($2::jsonb) as x(name text, phone text, email text, locale text, note text, phone2 text, bd smallint, bm smallint, byear smallint)
       on conflict (business_id, phone_e164) do nothing
       returning id, phone_e164, locale, email, name`,
      [businessId, JSON.stringify(chunk)],
    );
    added.push(...rows);
  }
  return added;
}

/**
 * Import the two exports' rows. `db` is a pg client or a PGlite: anything
 * with query(sql, params) → { rows }. Returns the report (formatImport
 * prints it); a real run that must stop throws Refused with the list.
 * @param {{query: Function}} db
 * @param {{clients?: unknown[][] | null, visits?: unknown[][] | null, lengths?: {barber: string, date: string, time: string, minutes: number}[] | null}} input
 * @param {{business?: string, from?: string, dryRun?: boolean, defaultLocale?: string, details?: boolean, now?: number}} [opts]
 */
export async function importAltegio(db, input, opts = {}) {
  const o = { business: opts.business || "rempire", from: opts.from, dryRun: opts.dryRun === true, defaultLocale: opts.defaultLocale || "en", details: opts.details === true, now: opts.now ?? Date.now() };
  if (!LOCALES.includes(o.defaultLocale)) throw new Refused(`--default-locale is one of ${LOCALES.join(", ")}.`);
  if (input.visits && !o.from) throw new Refused("Say from which day on visits are imported: --from YYYY-MM-DD, the salon's own day.");
  if (input.visits && !isDay(o.from)) throw new Refused("--from is a day: YYYY-MM-DD.");
  // the layout first: a wrong file is refused before the database is asked anything
  if (input.clients) checkHeader("clients file", input.clients, [CLIENT_COLUMNS], o.details);
  const booked = input.visits ? readVisits(input.visits, o) : null;
  const q = querier(db);
  await q("begin");
  try {
    const [biz] = await q("select id, timezone, settings from businesses where slug = $1", [o.business]);
    if (!biz) throw new Refused(`No business «${o.business}» in this database.`);
    // the clients once the salon's clock is known: the 3-year rule counts back from its day, and spares a client with a visit to come
    const people = input.clients ? readClients(input.clients, { ...o, timezone: biz.timezone, coming: comingPhones(booked) }) : null;
    // one change at a time per barber, as a booking takes it (src/lib/booking.ts): nothing is booked under the import
    await q("select id from staff where business_id = $1 order by id for update", [biz.id]);
    /** @type {{dryRun: boolean, business: string, timezone: string, from: string | null, clients: any, visits: any, stops: string[]}} */
    const report = { dryRun: o.dryRun, business: o.business, timezone: biz.timezone, from: o.from ?? null, clients: null, visits: null, stops: [] };
    // the cards this run makes: only they take anything from a visit's row
    const fresh = new Set();
    if (people) report.clients = await importClients(q, biz, people, fresh);
    if (booked) report.visits = await importVisits(q, biz, booked, people, { ...o, lengths: input.lengths ?? null }, report, fresh);
    if (report.stops.length && !o.dryRun) {
      throw new Refused(["The import stopped and nothing was written:", ...report.stops.map((s) => `  ${s}`), "Put that right (names: in the admin or in the file; an earlier run's visits: undo), then run it again. A --dry-run lists everything at once."].join("\n"));
    }
    await finish(q, o.dryRun, "the import was written");
    return report;
  } catch (err) {
    // after a commit that failed too: if the connection still stands, nothing is left half open
    await q("rollback").catch(() => {});
    throw err;
  }
}

/** A commit that failed is neither «written» nor «nothing was written»: nobody knows. Its own class, so no caller says either. */
export class Unsure extends Refused {}

/** End the transaction. A failed rollback changed nothing; a failed commit is said as it is. */
async function finish(q, dryRun, what) {
  if (dryRun) return q("rollback");
  try {
    await q("commit");
  } catch (err) {
    throw new Unsure(`The commit failed, so it is not known whether ${what}: ${String((err && err.message) || err).split("\n")[0]}\nLook before running anything again: undo --dry-run counts what is there.`);
  }
}

async function importClients(q, biz, people, fresh) {
  const added = await addClients(q, biz.id, people.list);
  for (const r of added) fresh.add(r.id);
  const byLocale = { ru: 0, et: 0, en: 0 };
  const got = new Set(added.map((r) => r.phone_e164));
  for (const c of people.list) if (got.has(c.phone)) byLocale[c.locale]++;
  return { ...people.n, imported: added.length, already: people.list.length - added.length, byLocale, fromVisits: 0, fromVisitsOdd: 0 };
}

async function importVisits(q, biz, booked, people, o, report, fresh) {
  const tz = biz.timezone;
  const fromAt = zonedToUtc(o.from, "00:00", tz);
  const R = {
    read: booked.visits.length,
    unread: booked.unread,
    // rows not understood that are deleted or before --from: left out, never a reason to stop
    ignored: booked.ignored,
    // exactly Altegio's 5 000 rows: the file was cut, newest first. `covered`: its earliest start is before --from, so nothing from --from on is missing
    cut: booked.cut ? { earliest: booked.earliest, covered: booked.earliest !== null && booked.earliest.slice(0, 10) < o.from } : null,
    // the clients' phones in the visits that are read as a client's: 372 put in front, and the other countries
    phones: { assumed: 0, countries: {} },
    secondPhone: 0,
    otherName: [],
    deleted: 0,
    before: 0,
    imported: 0,
    perBarber: {},
    already: 0,
    twice: [],
    blocked: [],
    byHand: [],
    shortened: 0,
    // the real lengths (--lengths); null: no file, every visit takes its services' time
    lengths: o.lengths ? { used: 0, longer: 0, shorter: 0, none: [], unused: [] } : null,
    clashes: [],
    notHis: 0,
    noPrice: 0,
    otherStatus: {},
    unknownStaff: {},
    unknownServices: {},
    // Altegio's confirmation by e-mail, recorded with the visit: how many, and why not
    mail: { recorded: 0, given: 0, undated: 0, none: 0, bad: [], other: [], shared: [] },
    stale: [],
    first: null,
    last: null,
  };
  const staff = await q("select id, display_name, location_id, active from staff where business_id = $1", [biz.id]);
  const services = await q("select id, name, duration_min, buffer_after_min, active from services where business_id = $1", [biz.id]);
  const offers = await q(
    `select ss.staff_id, ss.service_id, coalesce(ss.duration_min, sv.duration_min) as duration_min
       from staff_services ss join services sv on sv.id = ss.service_id join staff s on s.id = ss.staff_id
      where s.business_id = $1 and ss.active`,
    [biz.id],
  );
  const own = new Map(offers.map((x) => [`${x.staff_id}:${x.service_id}`, x.duration_min]));
  const shortest = new Map();
  for (const x of offers) shortest.set(x.service_id, Math.min(shortest.get(x.service_id) ?? Infinity, x.duration_min));

  // the real lengths, by our barber and the start
  const lengths = new Map();
  for (const x of o.lengths ?? []) {
    const barber = matchStaff(staff, line(x.barber));
    const start = zonedToUtc(x.date, x.time, tz);
    if (start >= fromAt) lengths.set(`${barber?.id ?? line(x.barber)}|${start}`, { ...x, used: false });
  }

  // which visits are a client's, with a barber and services of ours
  const ready = [];
  for (const v of booked.visits) {
    if (v.deleted) {
      R.deleted++;
      continue;
    }
    const start = zonedToUtc(v.date, v.time, tz);
    if (start < fromAt) {
      R.before++;
      continue;
    }
    const where = { barber: v.staffName, start: `${v.date} ${v.time}`, row: v.row };
    const pd = shown(v.clientName, v.phoneCell);
    if (!v.clientName && empty(v.phoneCell) && !v.email) {
      R.blocked.push({ ...where, comment: v.comment });
      continue;
    }
    if (!v.lines.length) {
      R.byHand.push({ ...where, why: "no service in the export", pd });
      continue;
    }
    const read = readPhone(v.phoneCell);
    const phone = read.phone;
    if (!phone) {
      R.byHand.push({ ...where, why: read.why === "empty" ? "the client has no phone" : read.why === "two" ? "the phone cell looks like two numbers" : "the client's phone is not valid", pd });
      continue;
    }
    const barber = matchStaff(staff, v.staffName);
    if (!barber) R.unknownStaff[v.staffName] = (R.unknownStaff[v.staffName] ?? 0) + 1;
    const lines = [];
    let notHis = false;
    for (const l of v.lines) {
      const sv = matchService(services, l.name);
      if (!sv) {
        R.unknownServices[l.name] = (R.unknownServices[l.name] ?? 0) + 1;
        continue;
      }
      if (!barber) continue;
      const his = own.get(`${barber.id}:${sv.id}`);
      if (his === undefined) notHis = true;
      // his own time for it; a service he does not offer here: the shortest any barber has
      const duration = his ?? (shortest.has(sv.id) ? shortest.get(sv.id) : sv.duration_min);
      lines.push({ service_id: sv.id, name: l10n(sv.name), duration_min: duration, price_cents: l.cents ?? 0, buffer: sv.buffer_after_min, priced: l.cents !== null });
    }
    if (!barber || lines.length !== v.lines.length) continue;
    // the end and the chair's time as a booking counts them (src/lib/booking.ts): the lines' minutes, then the longest tidy-up
    // (a length from Altegio stands for the sum; the lines keep their own times, as after a change of ours: src/lib/visit-length.ts)
    const usual = lines.reduce((sum, l) => sum + l.duration_min, 0);
    const real = lengths.get(`${barber.id}|${start}`);
    if (real) {
      real.used = true;
      R.lengths.used++;
      if (real.minutes > usual) R.lengths.longer++;
      if (real.minutes < usual) R.lengths.shorter++;
    } else if (R.lengths) R.lengths.none.push(where);
    const end = start + (real?.minutes ?? usual) * MIN;
    ready.push({ v, where, pd, phone, assumed: read.assumed, barber, lines, notHis, start, end, blocked: end + Math.max(0, ...lines.map((l) => l.buffer)) * MIN, cut: false });
  }
  for (const x of lengths.values()) if (!x.used) R.lengths.unused.push({ barber: line(x.barber), start: `${x.date} ${x.time}` });
  // each client's phone once: how many got Estonia's code, and the other countries
  const guessed = new Map();
  for (const c of ready) guessed.set(c.phone, guessed.get(c.phone) === true || c.assumed);
  for (const [phone, assumed] of guessed) {
    if (assumed) R.phones.assumed++;
    countCountry(R.phones.countries, phone);
  }
  const unknown = (what, names) => {
    const list = Object.entries(names);
    if (list.length) report.stops.push(`${what} not found here: ${list.map(([name, count]) => `«${name}» (${count})`).join(", ")}`);
  };
  unknown("barbers", R.unknownStaff);
  unknown("services", R.unknownServices);
  if (R.unread.length) report.stops.push(`rows of the visits file not understood: ${R.unread.map((u) => `row ${u.row} (${u.why})`).join("; ")}`);

  // the card each phone belongs to: the client with that phone, else the one client who has it as his second phone. A client
  // merged into another: the visit is the other's. One object per card, whichever phone led to it. Every phone of the two
  // files is asked for, not only the visits to import: whose an address is (below) is counted by card.
  const rowPhones = booked.visits.map((v) => readPhone(v.phoneCell).phone);
  const phones = [...new Set([...ready.map((c) => c.phone), ...(people?.list ?? []).map((c) => c.phone), ...rowPhones.filter(Boolean)])];
  const cards = new Map();
  const cardOf = (r) => {
    // own: a card the import made, in this run or an earlier one (the clients first, the visits in a second run)
    if (!cards.has(r.id)) cards.set(r.id, { id: r.id, locale: r.locale, email: r.email ? String(r.email).toLowerCase() : null, name: r.name, own: r.source === "import" });
    return cards.get(r.id);
  };
  const known = new Map();
  for (const r of await q(
    `select c.phone_e164 as phone, t.id, t.locale, t.email, t.name, t.source from clients c join clients t on t.id = coalesce(c.merged_into, c.id)
      where c.business_id = $1 and c.phone_e164 = any($2::text[])`,
    [biz.id, phones],
  )) {
    known.set(r.phone, cardOf(r));
  }
  const seconds = new Map();
  for (const r of await q(
    `select c.phone2_e164 as phone, t.id, t.locale, t.email, t.name, t.source from clients c join clients t on t.id = coalesce(c.merged_into, c.id)
      where c.business_id = $1 and c.phone2_e164 = any($2::text[]) order by t.id`,
    [biz.id, phones.filter((x) => !known.has(x))],
  )) {
    seconds.set(r.phone, [...(seconds.get(r.phone) ?? []).filter((x) => x.id !== r.id), r]);
  }
  // two clients with one second phone, and nobody with it as his own: whose visit it is cannot be told
  const nobodys = new Set();
  const bySecond = new Set();
  for (const [phone, owners] of seconds) {
    if (owners.length > 1) nobodys.add(phone);
    else {
      known.set(phone, cardOf(owners[0]));
      bySecond.add(phone);
    }
  }

  // each barber's visits from the last to the first, so a visit knows the next one that is in; of two at one start, the file's first
  const columns = new Map();
  for (const c of ready) {
    if (nobodys.has(c.phone)) R.byHand.push({ ...c.where, why: "the phone is the second phone of more than one client here", pd: c.pd });
    else columns.set(c.barber.id, [...(columns.get(c.barber.id) ?? []), c]);
  }
  for (const list of columns.values()) list.sort((a, b) => b.start - a.start || a.v.row - b.v.row);

  // what the database holds already: the keys of an earlier run, the clients, the taken time
  const have = new Set((await q("select idempotency_key from appointments where business_id = $1 and idempotency_key like $2", [biz.id, `${KEY_PREFIX}%`])).map((r) => r.idempotency_key));
  // a visit to come that an earlier run brought in and this file does not have (moved, cancelled or deleted in Altegio since): the
  // journal would keep a time the client no longer has. One that started, or was cancelled here since, is the salon's own by now.
  const inFile = new Set(ready.map((c) => visitKey(c.v.staffName, c.v.date, c.v.time, c.phone)));
  for (const a of await q(
    `select a.idempotency_key, a.starts_at, s.display_name from appointments a join staff s on s.id = a.staff_id
      where a.business_id = $1 and a.source = 'import' and a.idempotency_key like $2 and a.status <> 'cancelled' and a.starts_at > $3
      order by a.starts_at, a.id`,
    [biz.id, `${KEY_PREFIX}%`, new Date(o.now)],
  )) {
    if (!inFile.has(a.idempotency_key)) R.stale.push({ barber: a.display_name, start: wallClock(at(a.starts_at), tz) });
  }
  if (R.stale.length) {
    const n = R.stale.length;
    report.stops.push(`${n} visit${n > 1 ? "s" : ""} to come from an earlier run ${n > 1 ? "are" : "is"} not in this file any more: run undo first, then import again`);
  }
  const busy = new Map();
  const take = (staffId, x) => busy.set(staffId, [...(busy.get(staffId) ?? []), x]);
  for (const a of await q("select staff_id, starts_at, blocked_until from appointments where business_id = $1 and status <> 'cancelled' and blocked_until > $2", [biz.id, new Date(fromAt)])) {
    take(a.staff_id, { from: at(a.starts_at), to: at(a.blocked_until), off: false, why: "overlaps a visit already in the database" });
  }
  // time off as the admin's own check reads it (src/lib/admin/visits.ts): against the visit, not its tidy-up
  for (const t of await q("select t.staff_id, t.starts_at, t.ends_at from time_off t join staff s on s.id = t.staff_id where s.business_id = $1 and t.status <> 'declined' and t.ends_at > $2", [biz.id, new Date(fromAt)])) {
    take(t.staff_id, { from: at(t.starts_at), to: at(t.ends_at), off: true, why: "falls in his time off" });
  }

  // an address that PLACEHOLDER_FROM clients or more have in the two files is a placeholder, nobody's own: no card takes it
  // from a visit's row, and no confirmation is recorded for it. Fewer (a family, one person's two numbers): it is each
  // card's own, and the rule at the insert below decides. A card's own two phones are one client.
  const owners = new Map();
  const owns = (email, phone) => {
    if (email && phone) owners.set(email, (owners.get(email) ?? new Set()).add(known.get(phone)?.id ?? phone));
  };
  // the clients left out (the 3-year rule, an odd number) still count: they are in the file, and an address they share is no one's own
  for (const c of [...(people?.list ?? []), ...(people?.left ?? [])]) owns(c.email, c.phone);
  booked.visits.forEach((v, i) => owns(emailOf(v.email).email, rowPhones[i]));
  const shared = new Set([...owners].filter(([, set]) => set.size >= PLACEHOLDER_FROM).map(([email]) => email));

  // what a card this run makes takes from its visits' rows: the first name and the first address of its own in the file
  const strangers = new Map();
  for (const c of ready) {
    const s = strangers.get(c.phone) ?? { name: "", email: null };
    const mail = emailOf(c.v.email).email;
    strangers.set(c.phone, { name: s.name || c.v.clientName, email: s.email ?? (mail && !shared.has(mail) ? mail : null) });
  }
  const lead = reminderMin(biz.settings);
  const done = new Set();
  // per barber: the nearest later start with a visit that is in (imported now, or by an earlier run), and this start once one is
  const neighbours = new Map();
  for (const c of [...columns.values()].flat()) {
    const n = neighbours.get(c.barber.id) ?? { later: null, here: null };
    neighbours.set(c.barber.id, n);
    if (n.here !== null && c.start < n.here) {
      n.later = n.here;
      n.here = null;
    }
    const key = visitKey(c.v.staffName, c.v.date, c.v.time, c.phone);
    if (have.has(key)) {
      R.already++;
      n.here = c.start;
      continue;
    }
    if (done.has(key)) {
      R.twice.push({ ...c.where, pd: c.pd });
      continue;
    }
    // starts are the truth and never move: a visit that would run into his next one ends where that one starts
    if (n.later !== null && c.blocked > n.later) {
      c.blocked = n.later;
      c.end = Math.min(c.end, n.later);
      c.cut = true;
    }
    const clash = (busy.get(c.barber.id) ?? []).find((x) => x.from < (x.off ? c.end : c.blocked) && x.to > c.start);
    if (clash) {
      R.clashes.push({ ...c.where, why: clash.why, pd: c.pd });
      continue;
    }
    let client = known.get(c.phone);
    if (!client) {
      // a phone the clients file does not have: the client comes from the visit's own row
      const [made] = await addClients(q, biz.id, [personOf({ ...strangers.get(c.phone), phone: c.phone }, o.defaultLocale)]);
      if (made) fresh.add(made.id);
      client = cardOf(made ?? (await q("select id, locale, email, name, source from clients where business_id = $1 and phone_e164 = $2", [biz.id, c.phone]))[0]);
      known.set(c.phone, client);
      if (report.clients) {
        report.clients.fromVisits++;
        if (oddNumber(c.phone)) report.clients.fromVisitsOdd++;
      }
    }
    // the client booked it himself: the words are his comment; otherwise the salon's note
    const self = selfBooked(c.v.source);
    // a change-or-cancel link as a booking has: only its hash is kept, and each reminder mints its own (src/lib/visits.ts)
    const token = randomBytes(24).toString("base64url");
    const [row] = await q(
      `insert into appointments (business_id, location_id, staff_id, client_id, starts_at, ends_at, blocked_until, status, source, any_staff,
                                 client_comment, staff_note, reminder_min, total_cents, locale, manage_token_hash, idempotency_key)
       values ($1, $2, $3, $4, $5, $6, $7, 'booked', 'import', false, $8, $9, $10, $11, $12, $13, $14) returning id`,
      [
        biz.id,
        c.barber.location_id,
        c.barber.id,
        client.id,
        new Date(c.start),
        new Date(c.end),
        new Date(c.blocked),
        self ? cut(c.v.comment, COMMENT_MAX) : "",
        self ? "" : cut(c.v.comment, VISIT_NOTE_MAX),
        lead,
        c.lines.reduce((sum, l) => sum + l.price_cents, 0),
        client.locale,
        sha256(token),
        key,
      ],
    );
    await q(
      `insert into appointment_services (appointment_id, position, service_id, name, duration_min, price_cents)
       select $1::uuid, x.pos, x.service_id, x.name, x.duration_min, x.price_cents
         from jsonb_to_recordset($2::jsonb) as x(pos smallint, service_id uuid, name jsonb, duration_min int, price_cents int)`,
      [row.id, JSON.stringify(c.lines.map((l, pos) => ({ pos, service_id: l.service_id, name: l.name, duration_min: l.duration_min, price_cents: l.price_cents })))],
    );
    // the visit's history says where it came from; no confirmation of ours is queued and no push
    await q("insert into audit (actor, entity, entity_id, action, after) values ($1, 'appointment', $2, 'import', $3::jsonb)", [
      ACTOR,
      row.id,
      JSON.stringify({ source: "altegio", staff_id: c.barber.id, starts_at: new Date(c.start).toISOString() }),
    ]);
    // Altegio confirmed it by e-mail to the address in the row, when it was booked there. Kept as the outbox keeps a
    // confirmation that went (sent, never claimed again), so the letters about this visit go to that address
    // (src/lib/outbox.ts, src/lib/booking.ts queueChangeLetter); the provider says it was not a letter of ours.
    //
    // A visit lands on the card that owns its phone, whatever name and address its row has. So the address counts only
    // when it is that card's own: the same as the card's, or the first of its visits' addresses, taken by a card the
    // import made with none (a card that was here before the import is left as it is). A placeholder (PLACEHOLDER_FROM
    // clients or more) is nobody's own. Anything else: no row, the SMS only.
    const mail = emailOf(c.v.email);
    if (mail.email && !shared.has(mail.email) && !client.email && (fresh.has(client.id) || client.own)) {
      const first = strangers.get(c.phone).email;
      if (first) {
        await q("update clients set email = $2 where id = $1 and email is null", [client.id, first]);
        client.email = first;
        R.mail.given++;
      }
    }
    if (mail.email && shared.has(mail.email)) R.mail.shared.push({ row: c.v.row });
    else if (mail.email && mail.email !== client.email) R.mail.other.push({ row: c.v.row });
    else if (mail.email) {
      const made = startOf(c.v.created);
      const madeAt = made ? zonedToUtc(made.date, made.time, tz) : null;
      // no date, or one still to come: now (a reminder whose time has passed by now is then not sent late)
      const sentAt = madeAt !== null && madeAt <= o.now ? madeAt : o.now;
      await q(
        `insert into notifications (business_id, appointment_id, channel, kind, recipient, locale, status, provider, send_at, sent_at, created_at)
         values ($1, $2, 'email', 'confirmation', $3, $4, 'sent', $5, $6, $6, $6)`,
        [biz.id, row.id, mail.email, client.locale, SENT_BY, new Date(sentAt)],
      );
      R.mail.recorded++;
      if (sentAt !== madeAt) R.mail.undated++;
    } else if (mail.bad) R.mail.bad.push({ row: c.v.row });
    else R.mail.none++;
    done.add(key);
    n.here = c.start;
    take(c.barber.id, { from: c.start, to: c.blocked, off: false, why: "is at the time of another imported visit of his" });
    R.imported++;
    R.perBarber[c.barber.display_name] = (R.perBarber[c.barber.display_name] ?? 0) + 1;
    if (bySecond.has(c.phone)) R.secondPhone++;
    // the row's own name against the card's: the same check the card's name went through, so a nameless row is no difference
    const named = personOf({ name: c.v.clientName, phone: c.phone }, o.defaultLocale);
    if (named.named && fold(named.name) !== fold(client.name)) R.otherName.push({ row: c.v.row, pd: `«${named.name}» in the row, «${line(client.name)}» on the card` });
    if (c.cut) R.shortened++;
    if (c.notHis) R.notHis++;
    R.noPrice += c.lines.filter((l) => !l.priced).length;
    if (c.v.status && fold(c.v.status) !== WAITING) R.otherStatus[c.v.status] = (R.otherStatus[c.v.status] ?? 0) + 1;
    if (!R.first || c.where.start < R.first) R.first = c.where.start;
    if (!R.last || c.where.start > R.last) R.last = c.where.start;
  }
  for (const list of [R.blocked, R.byHand, R.clashes, R.twice]) list.sort((a, b) => a.start.localeCompare(b.start) || a.row - b.row);
  for (const list of [R.otherName, R.mail.bad, R.mail.other, R.mail.shared]) list.sort((a, b) => a.row - b.row);
  return R;
}

/* ---------- undo ---------- */

/**
 * A message that left the app: one a provider took, or one being sent now.
 * One only printed (provider «console»: a local run, or the test run before
 * ALLOW_INDEXING=yes, src/lib/sms.ts) reached nobody and does not count.
 * Neither does the confirmation Altegio sent, which the import itself wrote
 * down: it goes with its visit.
 */
const WENT_OUT = `(n.status = 'sending' or (n.status = 'sent' and coalesce(n.provider, '') not in ('console', '${SENT_BY}')))`;

const STARTED = (n) =>
  `${n} imported visit${n > 1 ? "s have" : " has"} already started: the salon is live, and undo is the dress rehearsal's tool. Move or cancel what is wrong in the journal.`;

/** Why an imported visit stays: the first of these that holds. */
const VISIT_KEPT = [
  ["status", "its status changed (came, did not come, cancelled, confirmed)"],
  ["edited", "moved or edited since the import"],
  ["history", "has a history here besides the import"],
  ["message", "a message about it went out"],
  ["push", "the client turned notifications on for it"],
  ["review", "a review names it"],
  ["rebooked", "another visit was rebooked from it"],
];
/** Why an imported client stays: the first of these that holds. */
const CLIENT_KEPT = [
  ["visit", "has a visit (one kept above, or one not from the import)"],
  ["sale", "has a product sale"],
  ["merged", "was merged with another client"],
  ["edited", "his card was changed since the import"],
  ["card", "has comments, files or a photo"],
  ["message", "a message to him went out"],
  ["history", "has a history here"],
  ["review", "wrote a review"],
];

/** What a real undo is asked with: nobody removes a salon's visits by a slip of the hand. */
export const UNDO_FLAG = "--yes-remove-import";

/**
 * Take the import out again: the dress rehearsal's tool. Returns, for
 * visits and for clients: found, removed, and what stays, by reason; and
 * `started`, the imported visits whose start has passed. A real run needs
 * `yes` (the command line's --yes-remove-import), and is refused once an
 * imported visit has started: the salon is live then, and what is wrong is
 * put right in the journal. A dry run only counts.
 * @param {{query: Function}} db
 * @param {{business?: string, dryRun?: boolean, yes?: boolean, now?: number}} [opts]
 */
export async function undoAltegio(db, opts = {}) {
  const o = { business: opts.business || "rempire", dryRun: opts.dryRun === true, yes: opts.yes === true, now: opts.now ?? Date.now() };
  if (!o.dryRun && !o.yes) throw new Refused(`undo removes the imported visits and clients for good. Say so to do it: undo ${UNDO_FLAG}. undo --dry-run only counts. Nothing was removed.`);
  const q = querier(db);
  await q("begin");
  try {
    const [biz] = await q("select id from businesses where slug = $1", [o.business]);
    if (!biz) throw new Refused(`No business «${o.business}» in this database.`);
    await q("select id from staff where business_id = $1 order by id for update", [biz.id]);
    const [{ n: started }] = await q("select count(*)::int as n from appointments where business_id = $1 and source = 'import' and starts_at <= $2", [biz.id, new Date(o.now)]);
    if (started && !o.dryRun) throw new Refused(`${STARTED(started)} Nothing was removed.`);
    const sort = (rows, reasons) => {
      /** @type {Record<string, number>} */
      const kept = {};
      const go = [];
      for (const r of rows) {
        const why = reasons.find(([k]) => r[k] === true);
        if (why) kept[why[1]] = (kept[why[1]] ?? 0) + 1;
        else go.push(r.id);
      }
      return { found: rows.length, removed: go.length, kept, go };
    };
    const visits = sort(
      await q(
        `select a.id,
                (a.status <> 'booked' or a.confirmed_at is not null or a.cancelled_at is not null) as status,
                (a.updated_at <> a.created_at) as edited,
                exists (select 1 from audit au where au.entity = 'appointment' and au.entity_id = a.id and au.actor <> $2) as history,
                exists (select 1 from notifications n where n.appointment_id = a.id and ${WENT_OUT}) as message,
                exists (select 1 from client_push_subscriptions p where p.appointment_id = a.id) as push,
                exists (select 1 from reviews r where r.appointment_id = a.id) as review,
                exists (select 1 from appointments x where x.rebooked_from = a.id) as rebooked
           from appointments a where a.business_id = $1 and a.source = 'import' for update of a`,
        [biz.id, ACTOR],
      ),
      VISIT_KEPT,
    );
    if (visits.go.length) {
      // its notices (planned, only printed, or Altegio's confirmation), its lines and its history line go with it; its links and bell rows by the database's own cascade
      await q("delete from notifications where appointment_id = any($1::uuid[])", [visits.go]);
      await q("delete from appointment_services where appointment_id = any($1::uuid[])", [visits.go]);
      await q("delete from audit where entity = 'appointment' and entity_id = any($1::uuid[])", [visits.go]);
      await q("delete from appointments where id = any($1::uuid[])", [visits.go]);
    }
    const clients = sort(
      await q(
        `select c.id,
                exists (select 1 from appointments a where a.client_id = c.id) as visit,
                exists (select 1 from product_sales s where s.client_id = c.id) as sale,
                (c.merged_into is not null or exists (select 1 from clients m where m.merged_into = c.id)) as merged,
                (c.updated_at <> c.created_at or c.anonymised_at is not null or c.mass_sent_at is not null) as edited,
                (exists (select 1 from client_comments x where x.client_id = c.id) or exists (select 1 from client_files x where x.client_id = c.id)
                 or exists (select 1 from client_photo x where x.client_id = c.id)) as card,
                exists (select 1 from notifications n where n.client_id = c.id and ${WENT_OUT}) as message,
                exists (select 1 from audit au where au.entity = 'client' and au.entity_id = c.id) as history,
                exists (select 1 from reviews r where r.client_id = c.id) as review
           from clients c where c.business_id = $1 and c.source = 'import' for update of c`,
        [biz.id],
      ),
      CLIENT_KEPT,
    );
    if (clients.go.length) {
      // a greeting planned for him that never went goes with him
      await q("delete from notifications where client_id = any($1::uuid[])", [clients.go]);
      await q("delete from clients where id = any($1::uuid[])", [clients.go]);
    }
    await finish(q, o.dryRun, "the import was removed");
    const plain = (x) => ({ found: x.found, removed: x.removed, kept: x.kept });
    return { dryRun: o.dryRun, business: o.business, started, visits: plain(visits), clients: plain(clients) };
  } catch (err) {
    await q("rollback").catch(() => {});
    throw err;
  }
}

/* ---------- the report ---------- */

/** How many of the earlier run's visits the report names. */
const STALE_SHOWN = 30;
const count = (label, n) => `  ${label.padEnd(52)} ${String(n).padStart(6)}`;
const rowsText = (list) => {
  const rows = list.map((x) => x.row);
  return rows.length ? ` (file row${rows.length > 1 ? "s" : ""} ${rows.slice(0, 40).join(", ")}${rows.length > 40 ? `, and ${rows.length - 40} more` : ""})` : "";
};

/**
 * The import's report as lines, counts first. Without `details` no line
 * holds a client's name, phone or e-mail.
 * @param {any} r what importAltegio returned
 * @param {{details?: boolean}} [opts]
 */
export function formatImport(r, opts = {}) {
  const details = opts.details === true;
  /** @type {string[]} */
  const out = [];
  const some = (label, list, note = "") => {
    out.push(count(label, list.length) + note + rowsText(list));
    if (details) for (const x of list) if (x.pd) out.push(`      row ${x.row}: ${x.pd}`);
  };
  out.push(r.dryRun ? "DRY RUN: everything was done and rolled back. Nothing was written." : "IMPORTED.");
  out.push(`Business «${r.business}», ${r.timezone}${r.from ? `; visits from ${r.from} 00:00` : ""}.`);
  const c = r.clients;
  if (c) {
    out.push("", "CLIENTS");
    if (c.cut) out.push("  WARNING: the clients file has exactly 5 000 rows. Altegio cuts an export at 5 000 rows: this is probably not the whole list.");
    out.push(count("rows read", c.read));
    out.push(count("imported", c.imported));
    out.push(count("already in the database (left as they are)", c.already));
    out.push(count("skipped", c.noPhone.length + c.badPhone.length + c.twoPhones.length + c.twice.length));
    some("  phone not valid", c.badPhone);
    some("  two numbers in one cell", c.twoPhones);
    some("  no phone", c.noPhone);
    some("  the same phone again in the file", c.twice);
    some(`last visit over ${KEEP_YEARS} years ago (privacy: left out)`, c.old, ` · before ${c.keepFrom}`);
    if (c.oldKept.length) some(`  over ${KEEP_YEARS} years, kept: a visit to come has his phone`, c.oldKept);
    if (c.badLastVisit.length) some("last visit is no date: imported", c.badLastVisit);
    some("odd numbers (372 and not 7–8 digits): left out", c.odd);
    if (c.oddKept.length) some("  odd numbers, kept: a visit to come has his phone", c.oddKept);
    some("no country code (7–8 digits): read as +372", c.assumed);
    if (c.assumed2.length) some("  the same for a second phone", c.assumed2);
    out.push(`  not Estonian, by country code: ${countriesText(c.countries) || "none"}`);
    out.push(count("without an e-mail", c.noEmail));
    some("e-mail not valid, left empty", c.badEmail);
    some("no name: the phone stands in", c.noName);
    some("second phone not valid, left empty", c.badPhone2);
    some("birthday not valid, left empty", c.badBirthday);
    if (c.noteCut) out.push(count(`comment cut to ${NOTE_MAX} characters`, c.noteCut));
    some("«Да» to mailings in Altegio", c.mailings);
    out.push("  Everyone is imported as «no advertising»; reminders of their own visits stay on.");
    out.push(`  language of the imported: ${LOCALES.map((l) => `${l} ${c.byLocale[l]}`).join(", ")}`);
    if (r.visits) out.push(count("made from a visit's row (not in the clients file)", c.fromVisits));
    if (c.fromVisitsOdd) out.push(count("  of them odd numbers", c.fromVisitsOdd));
  }
  const v = r.visits;
  if (v) {
    const list = (label, items, tail) => {
      out.push(count(label, items.length));
      for (const x of items) out.push(`      ${x.barber} · ${x.start}${tail ? tail(x) : ""}${details && x.pd ? ` · ${x.pd}` : ""}`);
    };
    const names = (o) => (Object.keys(o).length ? ` ${Object.entries(o).map(([name, n]) => `«${name}» (${n})`).join(", ")}` : "");
    out.push("", "VISITS");
    if (v.cut) {
      out.push("  WARNING: the visits file has exactly 5 000 rows. Altegio cut the file at 5 000 rows, newest first: check that the earliest visit in the file is before --from.");
      out.push(`  earliest start in the file: ${v.cut.earliest ?? "—"}${v.cut.covered ? ` (before ${r.from}: nothing from then on is missing)` : ` (NOT before ${r.from}: visits from then on may be missing; export a shorter period)`}`);
    }
    out.push(count("read", v.read));
    out.push(count("deleted in Altegio (left out)", v.deleted));
    out.push(count(`before ${r.from} (left out)`, v.before));
    out.push(count("imported", v.imported));
    for (const [name, n] of Object.entries(v.perBarber).sort((a, b) => a[0].localeCompare(b[0]))) out.push(count(`  ${name}`, n));
    if (v.already) out.push(count("already there from an earlier run", v.already));
    if (v.ignored.length) out.push(count("not understood, deleted or before --from: left out", v.ignored.length) + rowsText(v.ignored));
    // a barber's note on his blocked time is free text and may name a client: shown when asked
    list("blocked time, enter by hand", v.blocked, (x) => (!x.comment ? "" : details ? ` · «${line(x.comment)}»` : " · has a comment (shown with --details)"));
    list("enter by hand", v.byHand, (x) => ` · ${x.why}`);
    if (v.lengths) {
      out.push(count("as long as in Altegio (--lengths)", v.lengths.used) + `: ${v.lengths.longer} longer than the services' time, ${v.lengths.shorter} shorter`);
      list("  no length for it: takes its services' time", v.lengths.none);
      if (v.lengths.unused.length) list("  a length, and no such visit in the visits file", v.lengths.unused);
    } else out.push("  NO LENGTHS FILE (--lengths). Every visit is as long as its services are here; one made longer in Altegio leaves its time open for others.");
    out.push(count("shortened to fit before the next visit", v.shortened));
    list("clashes, not imported", v.clashes, (x) => ` · ${x.why}`);
    if (v.twice.length) list("the same visit again in the file", v.twice);
    if (v.stale.length) {
      out.push(count("from an earlier run, not in this file any more", v.stale.length));
      for (const x of v.stale.slice(0, STALE_SHOWN)) out.push(`      ${x.barber} · ${x.start}`);
      if (v.stale.length > STALE_SHOWN) out.push(`      and ${v.stale.length - STALE_SHOWN} more`);
    }
    // whose visit it is: by the phone alone
    out.push(count("clients' phones with no country code: read as +372", v.phones.assumed));
    out.push(`  clients' phones not Estonian, by country code: ${countriesText(v.phones.countries) || "none"}`);
    if (v.secondPhone) out.push(count("on the card that has the phone as its second", v.secondPhone));
    some("the row's name is not the card's name", v.otherName);
    out.push(count("Altegio's e-mail confirmation recorded", v.mail.recorded));
    if (v.mail.undated) out.push(count("  of them dated now (no «Создал → Дата»)", v.mail.undated));
    if (v.mail.given) out.push(count("  cards with no e-mail that took the row's", v.mail.given));
    out.push(count("no e-mail in the row: SMS reminder only", v.mail.none));
    if (v.mail.bad.length) out.push(count("e-mail in the row not valid: SMS reminder only", v.mail.bad.length) + rowsText(v.mail.bad));
    out.push(count("row's e-mail is not the card's: SMS reminder only", v.mail.other.length) + rowsText(v.mail.other));
    out.push(count(`e-mail of ${PLACEHOLDER_FROM} or more clients (a placeholder): SMS only`, v.mail.shared.length) + rowsText(v.mail.shared));
    out.push(count("service not in his list (shortest time used)", v.notHis));
    if (v.noPrice) out.push(count("service lines with no price (0 €)", v.noPrice));
    const other = Object.values(v.otherStatus).reduce((sum, n) => sum + n, 0);
    if (other) out.push(count("imported as booked, though Altegio's status is", other) + names(v.otherStatus));
    out.push(count("unknown barbers", Object.keys(v.unknownStaff).length) + names(v.unknownStaff));
    out.push(count("unknown services", Object.keys(v.unknownServices).length) + names(v.unknownServices));
    if (v.unread.length) {
      out.push(count("rows not understood", v.unread.length));
      for (const u of v.unread) out.push(`      row ${u.row}: ${u.why}`);
    }
    out.push(`  first imported start: ${v.first ?? "—"}`, `  last imported start:  ${v.last ?? "—"}`);
  }
  if (r.stops.length) {
    out.push("", "A REAL RUN WOULD STOP and write nothing:");
    for (const s of r.stops) out.push(`  ${s}`);
  }
  return out;
}

/**
 * The undo's report as lines.
 * @param {any} r what undoAltegio returned
 */
export function formatUndo(r) {
  const out = [r.dryRun ? "DRY RUN: nothing was removed." : "REMOVED."];
  for (const [what, x] of [["VISITS", r.visits], ["CLIENTS", r.clients]]) {
    out.push("", `${what} with source «import» in «${r.business}»`);
    out.push(count("found", x.found));
    out.push(count(r.dryRun ? "would be removed" : "removed", x.removed));
    out.push(count("kept", x.found - x.removed));
    for (const [why, n] of Object.entries(x.kept)) out.push(count(`  ${why}`, n));
  }
  if (r.dryRun && r.started) out.push("", "A REAL RUN WOULD REFUSE and remove nothing:", `  ${STARTED(r.started)}`);
  else if (r.dryRun && r.visits.found + r.clients.found > 0) out.push("", `To remove them: undo ${UNDO_FLAG}`);
  return out;
}

/* ---------- the command line ---------- */

const VALUE_FLAGS = ["--clients", "--visits", "--lengths", "--from", "--business", "--default-locale"];
const SWITCHES = ["--dry-run", "--details", "--local-demo", UNDO_FLAG];

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  /** @type {Record<string, any>} */
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const eq = rest[i].indexOf("=");
    const name = eq > 0 ? rest[i].slice(0, eq) : rest[i];
    if (VALUE_FLAGS.includes(name)) {
      const value = eq > 0 ? rest[i].slice(eq + 1) : rest[++i];
      if (value === undefined || value === "" || value.startsWith("--")) throw new Refused(`${name} needs a value.\n${USAGE}`);
      flags[name] = value;
    } else if (SWITCHES.includes(rest[i])) flags[rest[i]] = true;
    else throw new Refused(`Unknown option ${name.startsWith("--") ? name : "(a word with no option before it)"}.\n${USAGE}`);
  }
  return { cmd, flags };
}

async function connect(env) {
  const url = env.DATABASE_URL;
  if (!url) throw new Refused("DATABASE_URL is not set. For a rehearsal with no database: import … --dry-run --local-demo.");
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: url, ssl: sslFor(url, env) });
  await client.connect();
  return client;
}

/** A throwaway salon in memory: migrated and seeded as the tests' is. */
async function localDemo() {
  const db = await newPglite();
  await migrate(db);
  const { seedDemo } = await import("./seed-demo.mjs");
  await seedDemo(db);
  return db;
}

const closeOf = (db) => (typeof db.end === "function" ? db.end() : typeof db.close === "function" ? db.close() : undefined);

const firstLine = (err) => String((err && err.message) || err).split("\n")[0];

/**
 * Do the work on a database, then say it. Once a real run has committed,
 * nothing that goes wrong afterwards (printing the report, closing the
 * connection) may read as «nothing was written»: `done` is what to say then.
 */
async function onDatabase(db, mine, log, real, done, work, print) {
  let committed = false;
  try {
    const report = await work();
    committed = real;
    print(report);
    return report;
  } catch (err) {
    if (committed) throw new Refused(`${done} Then the report failed: ${firstLine(err)}`);
    throw err;
  } finally {
    if (mine) {
      try {
        await closeOf(db);
      } catch (err) {
        log(`${committed ? `${done} ` : ""}Closing the database connection failed afterwards: ${firstLine(err)}`);
      }
    }
  }
}

/**
 * The command line. `deps.db` hands in a database that stays open (the
 * tests); `deps.connect` makes the one this run opens and closes;
 * `deps.repo` is the folder the files must stay out of.
 * @param {string[]} argv
 * @param {(line: string) => void} [log]
 * @param {{db?: {query: Function}, connect?: Function, env?: Record<string, string | undefined>, repo?: string}} [deps]
 */
export async function run(argv, log = console.log, deps = {}) {
  const env = deps.env ?? process.env;
  const { cmd, flags } = parseArgs(argv);
  const business = flags["--business"] || "rempire";
  const dryRun = flags["--dry-run"] === true;
  const details = flags["--details"] === true;
  const open = async () => (flags["--local-demo"] ? localDemo() : (deps.db ?? (deps.connect ?? connect)(env)));
  if (flags["--local-demo"] && (cmd !== "import" || !dryRun)) throw new Refused("--local-demo is a rehearsal of the import on a throwaway database: use it with import --dry-run.");
  if (cmd === "import") {
    if (!flags["--from"]) throw new Refused("Say from which day on visits are imported: --from YYYY-MM-DD, the salon's own day.");
    if (!isDay(flags["--from"])) throw new Refused("--from is a day: YYYY-MM-DD.");
    if (!flags["--clients"] || !flags["--visits"]) throw new Refused(`Both files are needed: --clients <clients.json> --visits <visits.json>.\n${USAGE}`);
    const defaultLocale = flags["--default-locale"] || "en";
    if (!LOCALES.includes(defaultLocale)) throw new Refused(`--default-locale is one of ${LOCALES.join(", ")}.`);
    if (flags[UNDO_FLAG]) throw new Refused(`import takes no ${UNDO_FLAG}.\n${USAGE}`);
    const input = { clients: readRowsFile(flags["--clients"], deps.repo), visits: readRowsFile(flags["--visits"], deps.repo), lengths: flags["--lengths"] ? readLengthsFile(flags["--lengths"], deps.repo) : null };
    const db = await open();
    const report = await onDatabase(
      db,
      db !== deps.db,
      log,
      !dryRun,
      "The import was written (committed).",
      () => importAltegio(db, input, { business, from: flags["--from"], dryRun, defaultLocale, details }),
      (r) => {
        for (const l of formatImport(r, { details })) log(l);
      },
    );
    return { report, code: report.stops.length ? 1 : 0 };
  }
  if (cmd === "undo") {
    for (const f of ["--clients", "--visits", "--lengths", "--from", "--default-locale", "--details"]) if (flags[f]) throw new Refused(`undo takes no ${f}.\n${USAGE}`);
    if (dryRun && flags[UNDO_FLAG]) throw new Refused(`undo is either --dry-run or ${UNDO_FLAG}, not both.\n${USAGE}`);
    if (!dryRun && !flags[UNDO_FLAG]) throw new Refused(`undo removes the imported visits and clients for good. Say so to do it: undo ${UNDO_FLAG}. undo --dry-run only counts. Nothing was removed.`);
    const db = await open();
    const report = await onDatabase(
      db,
      db !== deps.db,
      log,
      !dryRun,
      "The import was removed (committed).",
      () => undoAltegio(db, { business, dryRun, yes: flags[UNDO_FLAG] === true }),
      (r) => {
        for (const l of formatUndo(r)) log(l);
      },
    );
    return { report, code: dryRun && report.started ? 1 : 0 };
  }
  throw new Refused(USAGE);
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  run(process.argv.slice(2)).then(
    (r) => {
      process.exitCode = r.code;
    },
    (err) => {
      // a refusal is ours and safe to show; a database's own words may quote a row: their first line only, unless --details
      const message = String((err && err.message) || err);
      console.error(err instanceof Refused || process.argv.includes("--details") ? message : `Failed, nothing was written: ${message.split("\n")[0]}`);
      process.exit(1);
    },
  );
}
