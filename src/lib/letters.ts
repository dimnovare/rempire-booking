/**
 * The letters: to a client about a visit (confirmed, moved, cancelled, the
 * reminder, the review request), the birthday greeting and the invitation
 * after a missed visit, a message the salon wrote (on the client's card or
 * to many), the staff login code, an invoice to a barber's company.
 *
 * The look is the light design canvas Dim approved in round 13 (src/lib/
 * letter-kit.ts): the order of REMPIRE's letters today (what happened, the
 * buttons, who, when, what, where, the rules), in the booking's colours,
 * with our own words and icons. Never another system's name or logo.
 *
 * Each client letter can carry the salon's own text for its kind,
 * «Дополнительная информация в Email» on «Настройки → Уведомления»
 * (`extra`), under the visit's details. Every letter has a plain-text part
 * with the same words. Every value from the database goes through esc();
 * links are built here from the app's own address.
 *
 * Round 19 (Dim, decision page of 12.12.2026), in our own words:
 *   - the confirmation and the reminder greet the client by name when the
 *     caller hands one over (`greetName`; src/lib/outbox.ts decides whether
 *     this address may be told the name), and stay as they were without;
 *   - the reminder says how soon the visit is, from the visit's own lead
 *     (howSoon: «через 2 часа», «homme», «in 3 hours»); the subjects stay;
 *   - the barber is shown with his portrait where a mail client can load
 *     it (letter-kit photoSrc), with his initial where not;
 *   - «how to find us» has the salon's e-mail under the phone when one is
 *     set (locations.email, 050), and a chat with the salon's Instagram
 *     when that is set (locations.instagram; src/lib/instagram.ts): where a
 *     client with a question writes (Dim, 21.12.2026).
 */
import type { Business, BusinessKind } from "./availability";
import { brandOf, initialOf, rebrand } from "./brand";
import { linkBase } from "./business";
import type { Attachment, LetterBody } from "./email";
import { COPY, INTL, eur, pick, ruPlural, type Locale } from "./i18n";
import { visitIcsFor } from "./ics";
import { instagramChat, instagramHandle } from "./instagram";
import * as K from "./letter-kit";
import { addDays, localParts } from "./tz";
import type { VisitView } from "./visits";

export const esc = K.esc;

export type Letter = LetterBody & { subject: string; html: string };

const pad2 = (n: number) => String(n).padStart(2, "0");

/** A tap-to-call link for a phone inside a sentence. */
const telLink = (phone: string) => `<a href="tel:${esc(phone.replace(/[^\d+]/g, ""))}" style="color:${K.C.ink2};white-space:nowrap;">${esc(phone)}</a>`;
/** A sentence of escaped copy with the phone as a link in it. */
const withTel = (sentence: (p: string) => string, phone: string) => esc(sentence("\u0000")).replace("\u0000", telLink(phone));

/** «Вторник, 25 ноября» in the visit's timezone. */
function longDay(ms: number, L: Locale, tz: string) {
  const long = new Intl.DateTimeFormat(INTL[L], { weekday: "long", day: "numeric", month: "long", timeZone: tz }).format(ms);
  return long.charAt(0).toUpperCase() + long.slice(1);
}

/**
 * The day inside a sentence: «на пятницу, 27 ноября» (the weekdays in -а
 * take -у after «на»), «reede, 27. november», «Friday 27 November».
 */
function inSentence(dayLong: string, L: Locale) {
  if (L === "en") return dayLong;
  const low = dayLong.charAt(0).toLowerCase() + dayLong.slice(1);
  return L === "ru" ? low.replace(/^([а-яё]+)а(?=,)/, "$1у") : low;
}

/* ---------- the words every visit letter shares ---------- */

type LookCopy = {
  details: string;
  services: string;
  findUs: string;
  /** the label of the salon's e-mail in the plain-text part */
  email: string;
  /** the row to the salon's Instagram chat, and its label in the plain-text part */
  chat: string;
  openMap: string;
  cancel: string;
  move: string;
  priceNote: string;
  extraFee: string;
  auto: string;
  dur: (min: number) => string;
};

const hm = (min: number, h: string, m: string) => {
  const hours = Math.floor(min / 60);
  const rest = min % 60;
  return [hours ? `${hours} ${h}` : "", rest || !hours ? `${rest} ${m}` : ""].filter(Boolean).join(" ");
};

const LOOK: Record<Locale, LookCopy> = {
  ru: {
    details: "Детали записи",
    services: "Услуги",
    findUs: "Как нас найти",
    email: "E-mail",
    chat: "Написать нам в Instagram",
    openMap: "открыть карту",
    cancel: "Отменить",
    move: "Перенести",
    priceNote: "Цены по прайс-листу. Итоговую стоимость барбер назовёт на месте.",
    extraFee: "Доплата за время вне графика",
    auto: "Письмо отправлено автоматически, отвечать на него не нужно.",
    dur: (m) => hm(m, "ч", "мин"),
  },
  et: {
    details: "Broneeringu andmed",
    services: "Teenused",
    findUs: "Kuidas meid leida",
    email: "E-post",
    chat: "Kirjuta meile Instagramis",
    openMap: "ava kaart",
    cancel: "Tühista",
    move: "Muuda aega",
    priceNote: "Hinnad hinnakirja järgi. Lõpliku hinna ütleb meister kohapeal.",
    extraFee: "Lisatasu väljaspool tööaega",
    auto: "Kiri saadeti automaatselt, sellele pole vaja vastata.",
    dur: (m) => hm(m, "h", "min"),
  },
  en: {
    details: "Booking details",
    services: "Services",
    findUs: "How to find us",
    email: "E-mail",
    chat: "Message us on Instagram",
    openMap: "open map",
    cancel: "Cancel",
    move: "Reschedule",
    priceNote: "Prices as on the price list. Your barber confirms the final price at the salon.",
    extraFee: "Out-of-hours fee",
    auto: "This e-mail was sent automatically; there is no need to reply.",
    dur: (m) => hm(m, "h", "min"),
  },
};

/** The greeting by name, above the title of a confirmation and of a reminder. */
const HELLO: Record<Locale, (name: string) => string> = {
  ru: (n) => `Здравствуйте, ${n}!`,
  et: (n) => `Tere, ${n}!`,
  en: (n) => `Hello, ${n}!`,
};

/** How soon a visit is, in words: the day before, minutes, hours, days, or hours and minutes. */
type SoonCopy = { tomorrow: string; minutes: (n: number) => string; hours: (n: number) => string; days: (n: number) => string; mixed: (h: number, m: number) => string };

const SOON: Record<Locale, SoonCopy> = {
  ru: {
    tomorrow: "завтра",
    minutes: (n) => `через ${n} ${ruPlural(n, "минуту", "минуты", "минут")}`,
    hours: (n) => `через ${n} ${ruPlural(n, "час", "часа", "часов")}`,
    days: (n) => `через ${n} ${ruPlural(n, "день", "дня", "дней")}`,
    mixed: (h, m) => `через ${h} ч ${m} мин`,
  },
  et: {
    tomorrow: "homme",
    minutes: (n) => `${n} minuti pärast`,
    hours: (n) => `${n} tunni pärast`,
    days: (n) => `${n} päeva pärast`,
    mixed: (h, m) => `${h} h ${m} min pärast`,
  },
  en: {
    tomorrow: "tomorrow",
    minutes: (n) => `in ${n} ${n === 1 ? "minute" : "minutes"}`,
    hours: (n) => `in ${n} ${n === 1 ? "hour" : "hours"}`,
    days: (n) => `in ${n} ${n === 1 ? "day" : "days"}`,
    mixed: (h, m) => `in ${h} h ${m} min`,
  },
};

/**
 * «How soon» for the reminder, from the letter's lead in minutes
 * (settings.reminder_email_min, 12 hours: «через 12 часов»): 60 «через 1 час», 120 «через 2 часа», 180
 * «in 3 hours», 1440 «завтра» / «homme» / «tomorrow». Any other lead the
 * salon set reads sensibly too: minutes under an hour, whole hours, whole
 * days above a day, else hours and minutes. No lead (or not a positive
 * number): '' and the reminder keeps its plain title.
 */
export function howSoon(min: number | null | undefined, L: Locale): string {
  if (typeof min !== "number" || !Number.isFinite(min) || min < 1) return "";
  const m = Math.round(min);
  const k = SOON[L] ?? SOON.ru;
  if (m === 1440) return k.tomorrow;
  if (m < 60) return k.minutes(m);
  if (m % 1440 === 0) return k.days(m / 1440);
  if (m % 60 === 0) return k.hours(m / 60);
  return k.mixed(Math.floor(m / 60), m % 60);
}

/** One kind of visit letter: its subject, its pill, its title and lead. `day` is already in its sentence form. */
type VisitCopy = {
  subject: (day: string, time: string) => string;
  pill: string;
  title: (day: string, time: string, salon: string) => string;
  lead: (salon: string, phone: boolean) => string;
};

// ---- the booking confirmation (A6) ----------------------------------------

const CONFIRM: Record<Locale, VisitCopy & { cutoff: (span: string) => string; call: (phone: string) => string; hours: (h: number) => string; minutes: (m: number) => string }> = {
  ru: {
    subject: (d, t) => `Вы записаны в REMPIRE: ${d}, ${t}`,
    pill: "Запись подтверждена",
    title: (d, t) => `Вы записаны на ${d}, в\u00a0${t}`,
    lead: (s) => `Ждём вас в ${s}. Если планы изменятся, перенесите или отмените запись здесь.`,
    cutoff: (s) => `Перенести или отменить онлайн можно не позже чем за ${s} до визита.`,
    call: (p) => `Позже — по телефону ${p}.`,
    hours: (h) => `${h} ч`,
    minutes: (m) => `${m} мин`,
  },
  et: {
    subject: (d, t) => `Aeg on broneeritud: REMPIRE ${d} kell ${t}`,
    pill: "Broneering kinnitatud",
    title: (d, t) => `Sinu aeg on broneeritud: ${d} kell\u00a0${t}`,
    lead: () => "Ootame sind! Kui plaanid muutuvad, muuda või tühista aeg siin.",
    cutoff: (s) => `Veebis saab aega muuta või tühistada kuni ${s} enne külastust.`,
    call: (p) => `Hiljem helista: ${p}.`,
    hours: (h) => `${h} h`,
    minutes: (m) => `${m} min`,
  },
  en: {
    subject: (d, t) => `You're booked at REMPIRE: ${d}, ${t}`,
    pill: "Booking confirmed",
    title: (d, t) => `You're booked for ${d} at\u00a0${t}`,
    lead: (s) => `See you at ${s}. If your plans change, move or cancel your booking here.`,
    cutoff: (s) => `You can change or cancel online up to ${s} before your visit.`,
    call: (p) => `After that, please call ${p}.`,
    hours: (h) => `${h} h`,
    minutes: (m) => `${m} min`,
  },
};

// ---- a visit changed by the salon: moved or cancelled (A6) ----------------

const MOVED: Record<Locale, VisitCopy & { was: (when: string) => string }> = {
  ru: {
    subject: (d, t) => `Запись перенесена: ${d}, ${t}`,
    pill: "Запись перенесена",
    title: (d, t) => `Ваша запись перенесена на ${d}, в\u00a0${t}`,
    lead: () => "Мы изменили вашу запись. Новое время и детали — ниже.",
    was: (w) => `Было: ${w}`,
  },
  et: {
    subject: (d, t) => `Aeg on muudetud: REMPIRE ${d} kell ${t}`,
    pill: "Aeg on muudetud",
    title: (d, t) => `Sinu uus aeg: ${d} kell\u00a0${t}`,
    lead: () => "Muutsime sinu broneeringut. Uus aeg ja andmed on allpool.",
    was: (w) => `Enne: ${w}`,
  },
  en: {
    subject: (d, t) => `Your REMPIRE booking has moved: ${d}, ${t}`,
    pill: "Booking moved",
    title: (d, t) => `Your booking has moved to ${d} at\u00a0${t}`,
    lead: () => "We have changed your booking. The new time and the details are below.",
    was: (w) => `Was: ${w}`,
  },
};

const CANCELLED: Record<Locale, VisitCopy & { call: (phone: string) => string; why: string }> = {
  ru: {
    subject: (d, t) => `Запись отменена: ${d}, ${t}`,
    pill: "Запись отменена",
    title: (d, t) => `Ваша запись на ${d}, в\u00a0${t} отменена`,
    lead: (_, p) => `Выберите другое время, это займёт минуту.${p ? " Если отмена — ошибка, позвоните нам." : ""}`,
    call: (p) => `Вопросы — по телефону ${p}.`,
    why: "Письмо пришло, потому что у вас была запись в REMPIRE.",
  },
  et: {
    subject: (d, t) => `Aeg on tühistatud: REMPIRE ${d} kell ${t}`,
    pill: "Aeg on tühistatud",
    title: (d, t) => `Sinu aeg on tühistatud: ${d} kell\u00a0${t}`,
    lead: (_, p) => `Vali uus aeg, see võtab minuti.${p ? " Kui tühistamine oli viga, helista meile." : ""}`,
    call: (p) => `Küsimuste korral helista: ${p}.`,
    why: "Said selle kirja, sest sul oli aeg REMPIRE'is.",
  },
  en: {
    subject: (d, t) => `Your REMPIRE booking is cancelled: ${d}, ${t}`,
    pill: "Booking cancelled",
    title: (d, t) => `Your booking for ${d} at\u00a0${t} is cancelled`,
    lead: (_, p) => `Pick another time, it only takes a minute.${p ? " If this was a mistake, give us a call." : ""}`,
    call: (p) => `Questions? Call ${p}.`,
    why: "You get this e-mail because you had a booking at REMPIRE.",
  },
};

// ---- the reminder before a visit (at the visit's own lead, with the SMS) ----

/** `soon`: the title when the lead is known: the salon and howSoon's words. `title` stays for a visit with none. */
const REMINDER: Record<Locale, VisitCopy & { soon: (salon: string, how: string) => string }> = {
  ru: {
    subject: (d, t) => `Напоминание о записи в REMPIRE: ${d}, ${t}`,
    pill: "Напоминание",
    title: (_, __, s) => `Скоро ваш визит в\u00a0${s}`,
    soon: (s, how) => `Ваш визит в\u00a0${s} ${how}`,
    lead: () => "Напоминаем о вашей записи.",
  },
  et: {
    subject: (d, t) => `Meeldetuletus: REMPIRE ${d} kell ${t}`,
    pill: "Meeldetuletus",
    title: (_, __, s) => `Peagi näeme ${s}'is`,
    soon: (s, how) => `Näeme ${s}'is ${how}`,
    lead: () => "Tuletame meelde sinu broneeringut.",
  },
  en: {
    subject: (d, t) => `Reminder: your REMPIRE visit on ${d} at ${t}`,
    pill: "Reminder",
    title: (_, __, s) => `Your visit to ${s} is coming up`,
    soon: (s, how) => `Your visit to ${s} is ${how}`,
    lead: () => "A reminder of your booking.",
  },
};

export type VisitLetterKind = "confirmation" | "moved" | "cancelled" | "reminder";

/**
 * Another business than REMPIRE (docs/multi-business.md, M3): its client
 * pages are /<slug>/…, and its letters carry its initial on the disc, not
 * REMPIRE's mark. A business without a slug here is REMPIRE, as before.
 */
type LetterBiz = { name: string; slug?: string; kind?: BusinessKind };
const brandFor = (b: LetterBiz) => (b.slug ? brandOf({ slug: b.slug, name: b.name, kind: b.kind ?? "barber" }) : null);
export const clientHome = (origin: string, b: LetterBiz): string => `${origin}${b.slug ? linkBase({ slug: b.slug }) : ""}`;
const markOf = (b: LetterBiz): string | null => (b.slug && linkBase({ slug: b.slug }) ? initialOf(b.name) : null);

type VisitLetterOptions = {
  business: Pick<Business, "name" | "timezone" | "settings">;
  origin: string;
  token: string;
  locale: Locale;
  now?: number;
  /** moved: where the visit was before, for the «Было» line */
  from?: { startsAt: string; staffName?: string };
  /** the salon's own text for this kind of letter («Дополнительная информация в Email») */
  extra?: string | null;
  /**
   * The client's name for the greeting («Здравствуйте, {имя}!») of a
   * confirmation or a reminder; none: no greeting, the letter as before.
   * Whether this address may be told the name is the caller's to decide
   * (src/lib/outbox.ts greetingName): the card's name belongs to the phone,
   * and anyone can book with any phone and their own e-mail.
   */
  greetName?: string | null;
};

/** One e-mail address and nothing else, or '': what a mailto: link may carry. */
const mailOf = (s: string | null | undefined) => {
  const t = (s ?? "").trim();
  return t.length <= 200 && /^[^\s@<>"'\\,;:()[\]?&#%]+@[^\s@<>"'\\,;:()[\]?&#%]+\.[^\s@<>"'\\,;:()[\]?&#%]+$/.test(t) ? t : "";
};

export function confirmationLetter(v: VisitView, o: VisitLetterOptions): Letter & { attachments: Attachment[] } {
  return visitLetter("confirmation", v, o);
}

/** The pieces every letter about one visit draws from. */
function visitParts(v: VisitView, L: Locale, origin: string, tz: string, salon: string) {
  const c = COPY[L];
  const start = Date.parse(v.startsAt);
  const s = localParts(start, tz);
  const e = localParts(Date.parse(v.endsAt), tz);
  const dayLong = longDay(start, L, tz);
  const phone = v.location.phone;
  const place = [v.location.name, v.location.address].filter(Boolean).join(", ");
  const maps = v.location.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(v.location.address)}` : "";
  // the barber as he comes (staff.display_name, his full name), with his portrait or his initial
  const barber = K.discRow({ origin, disc: { initial: K.initial(v.staffName), photo: v.staffPhoto }, title: esc(v.staffName), sub: esc(c.barberK) });
  const mapRow = v.location.address
    ? K.discRow({ origin, disc: { icon: "pin" }, title: esc(v.location.name || salon), sub: `${esc(v.location.address)} · ${esc(LOOK[L].openMap)}`, href: maps })
    : "";
  const phoneRow = phone ? K.discRow({ origin, disc: { icon: "phone", px: 19 }, title: esc(phone), href: `tel:${phone.replace(/[^\d+]/g, "")}`, chevron: false, bold: false }) : "";
  // the salon's e-mail under the phone; none set, no row
  const mail = mailOf(v.location.email);
  const mailRow = mail ? K.discRow({ origin, disc: { icon: "mail", px: 19 }, title: esc(mail), href: `mailto:${mail}`, chevron: false, bold: false }) : "";
  // a question: a chat with the salon's Instagram under them; none set, no row
  const chat = instagramChat(v.location.instagram);
  const chatRow = chat
    ? K.discRow({ origin, disc: { icon: "chat", px: 19 }, title: esc(LOOK[L].chat), sub: esc(`@${instagramHandle(v.location.instagram)}`), href: chat, bold: false })
    : "";
  const foot = K.footLine(salon, v.location.address, v.location.website);
  return { c, start, s, e, dayLong, phone, place, maps, barber, mapRow, phoneRow, mail, mailRow, chat, chatRow, foot };
}

/**
 * The letter about one visit: its confirmation, its reminder, or that the
 * salon moved or cancelled it. All show the visit as it is now. The
 * confirmation and the reminder greet by name when the caller hands one
 * over (`greetName`, see below); the others never carry it. The reminder
 * carries no .ics: the confirmation brought it.
 */
export function visitLetter(kind: VisitLetterKind, v: VisitView, o: VisitLetterOptions): Letter & { attachments: Attachment[] } {
  const L = o.locale;
  // another business: its name and its staff word in the words written for REMPIRE (src/lib/brand.ts)
  const R = <T,>(x: T): T => rebrand(x, brandFor(o.business));
  const k = R(CONFIRM[L]);
  const look = R(LOOK[L]);
  const tz = o.business.timezone;
  const salon = o.business.name || "REMPIRE";
  const { c, start, s, e, dayLong, phone, place, barber, mapRow, phoneRow, mail, mailRow, chat, chatRow, foot } = visitParts(v, L, o.origin, tz, salon);
  const [, mm, dd] = s.date.split("-").map(Number);
  const short = `${pad2(dd)}.${pad2(mm)}`;
  const when = `${dayLong}, ${s.time}–${e.time}`;

  const home = clientHome(o.origin, o.business);
  const manage = `${home}/${L}/visit/${o.token}`;
  const ics = `${o.origin}/api/ics/${o.token}?lang=${L}`;
  const again = `${home}/${L}`;
  const services = v.services.map((x) => pick(x.name, L));
  const total = eur(v.totalCents);
  const extraFee = v.extraCents > 0 ? c.plusSpecial(eur(v.totalCents - v.extraCents), eur(v.extraCents)) : "";
  const cut = o.business.settings.cancel_cutoff_min;
  const span = cut >= 60 && cut % 60 === 0 ? k.hours(cut / 60) : k.minutes(cut);

  let fromWhen = "";
  if (kind === "moved" && o.from) {
    const f = Date.parse(o.from.startsAt);
    const at = `${longDay(f, L, tz)}, ${localParts(f, tz).time}`;
    fromWhen = o.from.staffName && o.from.staffName !== v.staffName ? `${at} · ${o.from.staffName}` : at;
  }
  const wasLine = fromWhen ? R(MOVED[L]).was(fromWhen) : "";

  const copy = kind === "moved" ? R(MOVED[L]) : kind === "cancelled" ? R(CANCELLED[L]) : kind === "reminder" ? R(REMINDER[L]) : R(CONFIRM[L]);
  const subject = copy.subject(short, s.time);
  // The reminder says how soon, from the salon's lead for the letter
  // (reminder_email_min, 12 hours); a visit booked with no reminder has the
  // plain title. A letter that goes
  // much later than planned (the provider was down, retries) keeps the plain
  // title: «через 2 часа» half an hour before the visit would be wrong, and
  // so would «завтра» once the visit's day has begun on the salon's clock.
  const leadMin = kind === "reminder" && v.reminderMin ? o.business.settings.reminder_email_min : null;
  const onTime = leadMin === null || o.now === undefined || start - o.now >= (leadMin * 60_000) / 2;
  const dayBefore = leadMin !== 1440 || o.now === undefined || addDays(localParts(o.now, tz).date, 1) === s.date;
  const soon = onTime && dayBefore ? howSoon(leadMin, L) : "";
  const title = soon ? R(REMINDER[L]).soon(salon, soon) : copy.title(inSentence(dayLong, L), s.time, salon);
  const lead = copy.lead(salon, !!phone);
  // The greeting by name: only these two kinds, and only with a name the caller chose to hand over.
  const who = kind === "confirmation" || kind === "reminder" ? (o.greetName ?? "").replace(/\s+/g, " ").trim().slice(0, 60) : "";
  const hello = who ? HELLO[L](who) : "";
  const extra = (o.extra ?? "").trim();
  // «Позже — по телефону» follows the cut-off line; with no cut-off it would hang alone, so the plain «Вопросы — по телефону» stands in.
  const rules = kind === "cancelled" ? [phone ? R(CANCELLED[L]).call(phone) : ""].filter(Boolean) : [cut > 0 ? k.cutoff(span) : "", phone ? (cut > 0 ? k.call : R(CANCELLED[L]).call)(phone) : ""].filter(Boolean);
  const rulesHtml = (kind === "cancelled" ? [] : [cut > 0 ? esc(k.cutoff(span)) : "", phone ? withTel(cut > 0 ? k.call : R(CANCELLED[L]).call, phone) : ""]).filter(Boolean).join(" ");

  const text = [
    ...(hello ? [hello] : []),
    title,
    "",
    lead,
    ...(wasLine ? [wasLine] : []),
    "",
    when,
    `${c.barberK}: ${v.staffName}`,
    `${look.services}: ${services.join(" + ")}`,
    ...(kind === "cancelled" ? [] : [`${c.total}: ${total}${extraFee ? ` (${extraFee})` : ""}`]),
    `${c.whereK}: ${place}`,
    ...(mail && kind !== "cancelled" ? [`${look.email}: ${mail}`] : []),
    ...(chat && kind !== "cancelled" ? [`${look.chat}: ${chat}`] : []),
    "",
    ...(kind === "cancelled" ? [`${c.again}: ${again}`] : [`${c.changeCancel}: ${manage}`, ...(kind === "reminder" ? [] : [`${c.addCal}: ${ics}`])]),
    ...(extra ? ["", extra] : []),
    ...(rules.length ? ["", rules.join(" ")] : []),
  ].join("\n");

  // The client's name is in the greeting only, and only when the caller
  // handed it over: the stored one belongs to the phone, and anyone can book
  // with any phone and any e-mail, so it would tell a stranger whose number
  // it is (src/lib/outbox.ts greetingName keeps it from him). Nothing else
  // the booker typed goes into the letter.
  const lines: [string, string][] = [...v.services.map((x): [string, string] => [pick(x.name, L), eur(x.priceCents)]), ...(v.extraCents > 0 ? [[look.extraFee, eur(v.extraCents)] as [string, string]] : [])];
  const priceList = (pad?: number) => K.prices(lines, [c.total, total], pad);
  const timeRow = K.discRow({ origin: o.origin, disc: { icon: "clock" }, title: esc(dayLong), sub: esc(`${s.time}–${e.time} · ${look.dur(Math.round((Date.parse(v.endsAt) - start) / 60_000))}`) });
  const rulesBlock = rulesHtml ? K.block(K.small(rulesHtml)) : "";

  let body: string[];
  if (kind === "reminder") {
    body = [
      K.intro({ origin: o.origin, pill: ["bell", copy.pill], hello, title }),
      K.block(K.timeBox({ origin: o.origin, day: dayLong, time: `${s.time}–${e.time}`, person: v.staffName, role: c.barberK, photo: v.staffPhoto })),
      K.block(priceList(8)),
      K.block(K.button({ origin: o.origin, href: manage, label: c.changeCancel, dark: true })),
      K.extraBlock(extra),
      ...(mapRow || phoneRow || mailRow || chatRow ? [K.block(K.divider()), K.block(K.stack([mapRow, phoneRow, mailRow, chatRow], 12))] : []),
      rulesBlock,
    ];
  } else if (kind === "cancelled") {
    body = [
      K.intro({ origin: o.origin, pill: ["off", copy.pill], title, lead: esc(lead) }),
      K.block(K.struck(when, `${services.join(" + ")} · ${v.staffName}`)),
      K.block(K.button({ origin: o.origin, href: again, label: c.again, dark: true })),
      K.extraBlock(extra),
      phoneRow ? K.block(phoneRow) : "",
    ];
  } else {
    const was = fromWhen ? esc(R(MOVED[L]).was("\u0000")).replace("\u0000", `<span style="text-decoration:line-through;">${esc(fromWhen)}</span>`) : undefined;
    body = [
      K.intro({ origin: o.origin, pill: [kind === "moved" ? "moved" : "ok", copy.pill], hello, title, lead: esc(lead), after: was }),
      K.block(
        K.buttonPair(o.origin, { href: manage, label: look.cancel, icon: "btn-cancel" }, { href: `${manage}/move`, label: look.move, icon: "btn-move" }) +
          K.space(8) +
          K.button({ origin: o.origin, href: ics, label: c.addCal, dark: true, icon: "btn-cal" }),
      ),
      K.block(K.divider()),
      K.block(K.h2(look.details) + K.space(16) + K.stack([barber, timeRow, priceList(), K.note(o.origin, look.priceNote)], 16)),
      K.extraBlock(extra),
      ...(mapRow || phoneRow || mailRow || chatRow ? [K.block(K.divider()), K.block(K.h2(look.findUs, 16) + K.stack([mapRow, phoneRow, mailRow, chatRow], 12))] : []),
      rulesBlock,
    ];
  }

  const html = K.layout({
    lang: L,
    title: subject,
    preheader: kind === "moved" && wasLine ? `${when} · ${wasLine}` : `${when} · ${v.staffName}`,
    origin: o.origin,
    salon,
    mark: markOf(o.business),
    address: v.location.address,
    body: body.filter(Boolean),
    footer: [esc(kind === "cancelled" ? R(CANCELLED[L]).why : look.auto), foot],
  });

  if (kind === "reminder") return { subject, text, html, attachments: [] };
  // a cancelled visit's file says METHOD:CANCEL, so a calendar app can drop it
  const calendar = visitIcsFor(v, { businessName: o.business.name, origin: home, token: o.token, locale: L, now: o.now });
  const method = v.status === "cancelled" ? "CANCEL" : "PUBLISH";
  return { subject, text, html, attachments: [{ filename: "rempire.ics", content: calendar, contentType: `text/calendar; charset=utf-8; method=${method}` }] };
}

// ---- the review request after a visit (round 13: built, off as today) ------

type ReviewCopy = { subject: string; pill: string; title: (salon: string) => string; lead: string; write: string; stars: string; why: string };

const REVIEW: Record<Locale, ReviewCopy> = {
  ru: {
    subject: "Как прошёл визит в REMPIRE?",
    pill: "Как всё прошло?",
    title: (s) => `Оцените визит в\u00a0${s}`,
    lead: "Спасибо, что выбрали нас. Расскажите, как всё прошло: это займёт минуту, а другим поможет выбрать барбера.",
    write: "Оставить отзыв",
    stars: "Оценка от 1 до 5",
    why: "Письмо пришло, потому что у вас была запись в REMPIRE.",
  },
  et: {
    subject: "Kuidas sulle REMPIRE'is meeldis?",
    pill: "Kuidas läks?",
    title: () => "Hinda oma külastust",
    lead: "Aitäh, et valisid meid. Kirjuta, kuidas läks: see võtab minuti ja aitab teistel meistrit valida.",
    write: "Kirjuta arvustus",
    stars: "Hinne 1 kuni 5",
    why: "Said selle kirja, sest sul oli aeg REMPIRE'is.",
  },
  en: {
    subject: "How was your visit to REMPIRE?",
    pill: "How was it?",
    title: (s) => `Rate your visit to ${s}`,
    lead: "Thank you for choosing us. Tell us how it went: it takes a minute and helps others choose a barber.",
    write: "Write a review",
    stars: "Rating from 1 to 5",
    why: "You get this e-mail because you had a booking at REMPIRE.",
  },
};

type InviteOptions = { business: Pick<Business, "name" | "timezone"> & { slug?: string; kind?: BusinessKind }; origin: string; locale: Locale; extra?: string | null };

/** Where a review is written: the salon's page, at its card «Оцените и напишите отзыв» (src/app/[biz]/[locale]/booking-flow.tsx). */
export const reviewFormUrl = (origin: string, locale: Locale) => `${origin}/${locale}/about#ab-reviews`;

/**
 * After a visit: who served him and when, five stars and the button, all
 * to the review form on the salon's page. No client name. The outbox
 * sends it as «review_request» (src/lib/outbox.ts), off until the salon
 * switches it on in «Уведомления».
 */
export function reviewLetter(v: VisitView, o: InviteOptions): Letter {
  const L = o.locale;
  const k = rebrand(REVIEW[L] ?? REVIEW.ru, brandFor(o.business));
  const salon = o.business.name || "REMPIRE";
  const { dayLong, foot } = visitParts(v, L, o.origin, o.business.timezone, salon);
  const services = v.services.map((x) => pick(x.name, L)).join(" + ");
  const url = reviewFormUrl(clientHome(o.origin, o.business), L);
  const extra = (o.extra ?? "").trim();
  const text = [k.title(salon), "", k.lead, "", `${v.staffName} · ${dayLong} · ${services}`, "", `${k.write}: ${url}`, ...(extra ? ["", extra] : [])].join("\n");
  const body = [
    K.intro({ origin: o.origin, pill: ["star", k.pill], title: k.title(salon), lead: esc(k.lead) }),
    K.block(K.discRow({ origin: o.origin, disc: { initial: K.initial(v.staffName), photo: v.staffPhoto }, title: esc(v.staffName), sub: esc(`${dayLong} · ${services}`) })),
    K.block(K.stars(o.origin, url, k.stars) + K.space(20) + K.button({ origin: o.origin, href: url, label: k.write, dark: true })),
    K.extraBlock(extra),
  ];
  const html = K.layout({
    lang: L,
    title: k.subject,
    preheader: `${dayLong} · ${v.staffName}`,
    origin: o.origin,
    salon,
    mark: markOf(o.business),
    address: v.location.address,
    body: body.filter(Boolean),
    footer: [esc(k.why), foot],
  });
  return { subject: k.subject, text, html };
}

// ---- «Приглашение недошедших»: the visit was marked «Не пришёл» (type 72) ----

type NoShowCopy = {
  subject: string;
  pill: string;
  heading: string;
  lead: (when: string) => string;
  book: string;
  call: (phone: string) => string;
  why: string;
};

const NO_SHOW: Record<Locale, NoShowCopy> = {
  ru: {
    subject: "Мы вас ждали в REMPIRE",
    pill: "Приглашение",
    heading: "Мы вас ждали",
    lead: (w) => `Вы не пришли на запись ${w}. Ничего страшного: выберите новое время, будем рады вас видеть.`,
    book: "Записаться снова",
    call: (p) => `Удобнее по телефону — ${p}.`,
    why: "Письмо пришло, потому что у вас была запись в REMPIRE.",
  },
  et: {
    subject: "Ootasime sind REMPIRE'is",
    pill: "Kutse",
    heading: "Ootasime sind",
    lead: (w) => `Sa ei jõudnud oma ajale ${w}. Pole hullu: vali uus aeg, ootame sind.`,
    book: "Broneeri uus aeg",
    call: (p) => `Telefoni teel: ${p}.`,
    why: "Said selle kirja, sest sul oli aeg REMPIRE'is.",
  },
  en: {
    subject: "We missed you at REMPIRE",
    pill: "Invitation",
    heading: "We missed you",
    lead: (w) => `You did not make it to your visit on ${w}. No problem: pick a new time, we would be glad to see you.`,
    book: "Book a new time",
    call: (p) => `Prefer to call? ${p}.`,
    why: "You get this e-mail because you had a booking at REMPIRE.",
  },
};

/**
 * The invitation after a missed visit: when it was, with whom, and the
 * booking page. No change link (the visit is over) and no client name.
 */
export function noShowLetter(v: VisitView, o: InviteOptions): Letter {
  const L = o.locale;
  const c = COPY[L];
  const k = rebrand(NO_SHOW[L] ?? NO_SHOW.ru, brandFor(o.business));
  const salon = o.business.name || "REMPIRE";
  const { s, dayLong, phone, place, barber, phoneRow, foot } = visitParts(v, L, o.origin, o.business.timezone, salon);
  // inside a sentence: «вторник, 17 ноября, 12:00»; English keeps its capital weekday
  const when = `${L === "en" ? dayLong : dayLong.charAt(0).toLowerCase() + dayLong.slice(1)}, ${s.time}`;
  const book = `${clientHome(o.origin, o.business)}/${L}`;
  const extra = (o.extra ?? "").trim();
  const text = [
    k.heading,
    "",
    k.lead(when),
    "",
    `${c.barberK}: ${v.staffName}`,
    `${c.whereK}: ${place}`,
    "",
    `${k.book}: ${book}`,
    ...(extra ? ["", extra] : []),
    ...(phone ? ["", k.call(phone)] : []),
  ].join("\n");
  const timeRow = K.discRow({ origin: o.origin, disc: { icon: "clock" }, title: esc(dayLong), sub: esc(s.time) });
  const body = [
    K.intro({ origin: o.origin, pill: ["cal", k.pill], title: k.heading, lead: esc(k.lead(when)) }),
    K.block(K.stack([barber, timeRow], 16)),
    K.block(K.button({ origin: o.origin, href: book, label: k.book, dark: true })),
    K.extraBlock(extra),
    phoneRow ? K.block(phoneRow) : "",
  ];
  const html = K.layout({
    lang: L,
    title: k.subject,
    preheader: `${dayLong}, ${s.time} · ${v.staffName}`,
    origin: o.origin,
    salon,
    mark: markOf(o.business),
    address: v.location.address,
    body: body.filter(Boolean),
    footer: [esc(k.why), foot],
  });
  return { subject: k.subject, text, html };
}

// ---- the birthday greeting (type 3: 10:00 on the day) --------------------

type BirthdayCopy = { subject: string; kicker: string; heading: string; lead: string; sign: string; book: string; why: string };

/**
 * Dim, 16.12.2026: «would be nice to be a bit more birthday like». A card:
 * the lime band, warm words and who they are from. Never an offer (a
 * discount, a gift, a free service): none has been decided.
 */
const BIRTHDAY: Record<Locale, BirthdayCopy> = {
  ru: {
    subject: "С днём рождения! 🎂 От всей команды REMPIRE",
    kicker: "Сегодня ваш день",
    heading: "С днём рождения!",
    lead: "Пусть новый год жизни будет щедрым на радость, удачу и хорошие новости. Спасибо, что вы с нами! Будем рады снова видеть вас в нашем кресле.",
    sign: "Ваша команда REMPIRE",
    book: "Записаться",
    why: "Письмо пришло, потому что вы клиент REMPIRE.",
  },
  et: {
    subject: "Palju õnne sünnipäevaks! 🎂 Kogu REMPIRE'i meeskonnalt",
    kicker: "Täna on sinu päev",
    heading: "Palju õnne sünnipäevaks!",
    lead: "Soovime sulle uueks eluaastaks rõõmu, õnne ja häid uudiseid. Aitäh, et oled meiega – ootame sind taas külla!",
    sign: "Sinu REMPIRE'i meeskond",
    book: "Broneeri aeg",
    why: "Said selle kirja, sest oled REMPIRE'i klient.",
  },
  en: {
    subject: "Happy birthday! 🎂 From all of us at REMPIRE",
    kicker: "Today is your day",
    heading: "Happy birthday!",
    lead: "Wishing you a year full of good news, good luck and plenty to smile about. Thank you for choosing us. We look forward to seeing you in the chair again.",
    sign: "The REMPIRE team",
    book: "Book a visit",
    why: "You get this e-mail because you are a REMPIRE client.",
  },
};

/** The words of a birthday letter or a message, centred under the band. */
const centred = (html: string, top = 0, weight = 400) => `<p style="margin:${top}px 0 0;${K.text(16, 24, K.C.ink, weight)}text-align:center;">${html}</p>`;

/** The birthday greeting: no name (the stored one may not be his), the booking page as the one thing to do. */
export function birthdayLetter(o: { locale: Locale; origin: string; business: Pick<Business, "name"> & { slug?: string; kind?: BusinessKind }; address?: string; website?: string; extra?: string | null }): Letter {
  const L = o.locale;
  const k = rebrand(BIRTHDAY[L] ?? BIRTHDAY.ru, brandFor(o.business));
  const salon = o.business.name || "REMPIRE";
  const book = `${clientHome(o.origin, o.business)}/${L}`;
  const extra = (o.extra ?? "").trim();
  const text = [k.heading, "", k.lead, "", k.sign, "", `${k.book}: ${book}`, ...(extra ? ["", extra] : [])].join("\n");
  const body = [
    K.festive({ mark: "🎂", kicker: k.kicker, title: k.heading }),
    K.block(centred(esc(k.lead)) + centred(esc(k.sign), 16, 700), 24),
    K.block(K.button({ origin: o.origin, href: book, label: k.book, dark: true })),
    K.extraBlock(extra),
  ];
  const html = K.layout({
    lang: L,
    title: k.subject,
    preheader: `${k.kicker}. ${k.lead}`,
    origin: o.origin,
    salon,
    mark: markOf(o.business),
    address: o.address ?? "",
    body: body.filter(Boolean),
    footer: [esc(k.why), K.footLine(o.business.name, o.address, o.website)],
  });
  return { subject: k.subject, text, html };
}

// ---- a message written by hand: on the client's card («manual») or to many («mass») ----

type MessageCopy = { title: string; book: string; why: string };

/** The line above the salon's words, which is the subject too when the sender gave none. */
const MESSAGE: Record<Locale, MessageCopy> = {
  ru: { title: "Сообщение от REMPIRE", book: "Записаться", why: "Письмо пришло, потому что вы клиент REMPIRE." },
  et: { title: "Sõnum REMPIRE'ilt", book: "Broneeri aeg", why: "Said selle kirja, sest oled REMPIRE'i klient." },
  en: { title: "A message from REMPIRE", book: "Book a visit", why: "You get this e-mail because you are a REMPIRE client." },
};

/**
 * A message the salon wrote (src/lib/admin/client-card.ts, client-bulk.ts)
 * in the frame of every other letter: REMPIRE on top, «Сообщение от
 * REMPIRE», the words as they were typed (escaped, their line breaks and
 * blank lines kept, their addresses links), the booking page, the salon in
 * the footer. The text part is the words alone. `subject`: the sender's
 * own, when he gave one.
 */
export function messageLetter(o: {
  locale: Locale;
  origin: string;
  text: string;
  subject?: string | null;
  business: Pick<Business, "name"> & { slug?: string; kind?: BusinessKind };
  address?: string;
  website?: string;
}): Letter {
  const L = o.locale;
  const k = rebrand(MESSAGE[L] ?? MESSAGE.ru, brandFor(o.business));
  const salon = o.business.name || "REMPIRE";
  const subject = (o.subject ?? "").trim() || k.title;
  const words = o.text.replace(/\r\n?/g, "\n").trim();
  const body = [
    K.intro({ origin: o.origin, title: k.title }),
    K.block(K.richText(words), 16),
    K.block(K.button({ origin: o.origin, href: `${clientHome(o.origin, o.business)}/${L}`, label: k.book, dark: true })),
  ];
  const html = K.layout({
    lang: L,
    title: subject,
    preheader: words.replace(/\s+/g, " ").slice(0, 140),
    origin: o.origin,
    salon,
    mark: markOf(o.business),
    address: o.address ?? "",
    body,
    footer: [esc(k.why), K.footLine(o.business.name, o.address, o.website)],
  });
  return { subject, text: words, html };
}

// ---- the staff login code (A4) ------------------------------------------

export function loginCodeLetter(code: string, ttlMin: number, origin: string): Letter {
  const subject = `${code} — код для входа в REMPIRE`;
  const text = [
    `Код для входа в REMPIRE: ${code}`,
    "",
    `Действует ${ttlMin} минут, один раз.`,
    "Если вы не запрашивали код, просто удалите это письмо.",
    "",
    `Your REMPIRE login code: ${code} (valid for ${ttlMin} minutes, once).`,
  ].join("\n");
  const body = [
    K.intro({ origin, pill: ["key", "Вход для команды"], title: "Ваш код" }),
    K.block(K.codeBox(code)),
    K.block(
      K.para(`Введите его на странице входа. Код действует ${ttlMin}&nbsp;минут и&nbsp;подходит один раз.`) +
        K.space(12) +
        K.small("Если вы не запрашивали код, просто удалите это письмо.") +
        K.space(12) +
        `<p lang="en" style="margin:0;${K.text(13, 19, K.C.ink2)}">${esc(`Your REMPIRE login code. Valid for ${ttlMin} minutes, once.`)}</p>`,
    ),
  ];
  const html = K.layout({
    lang: "ru",
    title: subject,
    preheader: `Действует ${ttlMin} минут.`,
    origin,
    salon: "REMPIRE",
    address: "",
    body,
    footer: ["Письмо отправлено автоматически, отвечать на него не нужно.", "REMPIRE · Tallinn"],
  });
  return { subject, text, html };
}

// ---- an invoice to a barber's company (Phase C, C5) ---------------------

type InvoiceCopy = {
  subject: (n: string, credit: boolean) => string;
  heading: (credit: boolean) => string;
  lead: (credit: boolean) => string;
  number: string;
  period: string;
  total: (credit: boolean) => string;
  due: string;
  footer: string;
};

const INVOICE: Record<Locale, InvoiceCopy> = {
  et: {
    subject: (n, c) => `${c ? "Kreeditarve" : "Arve"} ${n} · REMPIRE`,
    heading: (c) => (c ? "Kreeditarve" : "Arve"),
    lead: (c) => (c ? "Kreeditarve on lisatud PDF-failina." : "Arve on lisatud PDF-failina. Palume tasuda maksetähtajaks."),
    number: "Arve nr",
    period: "Periood",
    total: (c) => (c ? "Tagastatav summa" : "Kokku tasuda"),
    due: "Maksetähtaeg",
    footer: "Kiri saadeti automaatselt. Küsimuste korral vasta sellele kirjale või kirjuta salongi.",
  },
  en: {
    subject: (n, c) => `${c ? "Credit note" : "Invoice"} ${n} · REMPIRE`,
    heading: (c) => (c ? "Credit note" : "Invoice"),
    lead: (c) => (c ? "The credit note is attached as a PDF." : "The invoice is attached as a PDF. Please pay by the due date."),
    number: "Invoice no",
    period: "Period",
    total: (c) => (c ? "Amount credited" : "Total due"),
    due: "Due date",
    footer: "Sent automatically. With questions, reply to this letter or write to the salon.",
  },
  ru: {
    subject: (n, c) => `${c ? "Кредит-счёт" : "Счёт"} ${n} · REMPIRE`,
    heading: (c) => (c ? "Кредит-счёт" : "Счёт"),
    lead: (c) => (c ? "Кредит-счёт во вложении, в PDF." : "Счёт во вложении, в PDF. Просим оплатить до срока."),
    number: "№ счёта",
    period: "Период",
    total: (c) => (c ? "Сумма к возврату" : "Итого к оплате"),
    due: "Срок оплаты",
    footer: "Письмо отправлено автоматически. С вопросами ответьте на него или напишите в салон.",
  },
};

const dmy = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
};
const eurComma = (cents: number) => `${cents < 0 ? "-" : ""}${Math.floor(Math.abs(cents) / 100)},${String(Math.abs(cents) % 100).padStart(2, "0")} €`;

/** The invoice letter: number, period, total and due date; the PDF goes along. */
export function invoiceLetter(
  inv: { kind: "invoice" | "credit"; number: string; periodFrom: string; periodTo: string; dueOn: string | null; grossCents: number; sellerName: string },
  o: { locale: Locale; origin: string; pdf: { filename: string; content: Uint8Array } },
): Letter & { attachments: Attachment[] } {
  const L = o.locale;
  const k = INVOICE[L] ?? INVOICE.et;
  const credit = inv.kind === "credit";
  const subject = k.subject(inv.number, credit);
  const period = inv.periodFrom === inv.periodTo ? dmy(inv.periodFrom) : `${dmy(inv.periodFrom)}–${dmy(inv.periodTo)}`;
  const rows: [string, string][] = [
    [k.number, esc(inv.number)],
    [k.period, esc(period)],
    [k.total(credit), esc(eurComma(inv.grossCents))],
    ...(!credit && inv.dueOn ? ([[k.due, esc(dmy(inv.dueOn))]] as [string, string][]) : []),
  ];
  const text = [`${k.heading(credit)} ${inv.number}`, "", k.lead(credit), "", ...rows.map(([a, b]) => `${a}: ${b.replace(/&[^;]+;/g, "")}`), "", inv.sellerName].join("\n");
  const body = [K.intro({ origin: o.origin, title: `${k.heading(credit)} ${inv.number}`, lead: esc(k.lead(credit)) }), K.block(K.facts(rows))];
  const html = K.layout({
    lang: L,
    title: subject,
    preheader: `${period} · ${eurComma(inv.grossCents)}`,
    origin: o.origin,
    salon: "REMPIRE",
    address: "",
    body,
    footer: [esc(inv.sellerName), esc(k.footer)],
  });
  return { subject, text, html, attachments: [{ filename: o.pdf.filename, content: o.pdf.content, contentType: "application/pdf" }] };
}

// ---- a letter's subject alone (the report «Сообщения») ---------------------

/**
 * The subject a letter of this outbox kind has, in its language, from the
 * same words the letters use: what the report «Сообщения» shows for an
 * e-mail. A visit's letters need its start (`startsAt`, on the salon's
 * clock `tz`), an invoice its number. Null: a kind we write no letter for,
 * or what its subject needs is missing. The login code's letter is never
 * named here: its subject carries the code.
 */
export function letterSubject(kind: string, locale: Locale, o: { startsAt?: string | null; tz?: string; number?: string | null; credit?: boolean } = {}): string | null {
  const L: Locale = locale === "et" || locale === "en" ? locale : "ru";
  if (kind === "birthday") return BIRTHDAY[L].subject;
  if (kind === "no_show") return NO_SHOW[L].subject;
  if (kind === "review" || kind === "review_request") return REVIEW[L].subject;
  if (kind === "invoice") return o.number ? (INVOICE[L] ?? INVOICE.et).subject(o.number, o.credit === true) : null;
  const copy = kind === "confirmation" ? CONFIRM[L] : kind === "moved" ? MOVED[L] : kind === "cancelled" ? CANCELLED[L] : kind === "reminder_email" ? REMINDER[L] : null;
  if (!copy || !o.startsAt || Number.isNaN(Date.parse(o.startsAt))) return null;
  const s = localParts(Date.parse(o.startsAt), o.tz || "Europe/Tallinn");
  const [, mm, dd] = s.date.split("-").map(Number);
  return copy.subject(`${pad2(dd)}.${pad2(mm)}`, s.time);
}

// ---- the salon's SMS codes for the day used up (src/lib/booking-code.ts) --

/**
 * To the salon's owner logins, once a day at most, when the 60 SMS codes for
 * new numbers in 24 hours are used up (security review, 13.12.2026): from
 * then on a new number cannot book online until the codes free up, so the
 * owner should know, and may switch the check off. Plain text, in the
 * login's own language; never a client's number.
 */
export function codeCapLetter(locale: Locale, salon: string, cap: number, link: string): { subject: string; text: string } {
  const name = salon.trim() || "REMPIRE";
  if (locale === "et")
    return {
      subject: `${name}: uute numbrite SMS-koodid on tänaseks otsas`,
      text: [
        `Viimase 24 tunni jooksul saatis veebibroneering uutele numbritele ${cap} SMS-koodi: see on päevane piir.`,
        "",
        "Kuni see vabaneb, ei saa uus number veebis broneerida: leht palub helistada salongi. Andmebaasis olevad kliendid broneerivad nagu tavaliselt.",
        "",
        "Kui uusi kliente polnud nii palju, võib keegi koode meelega ära kulutada. Numbri kontrolli saab välja lülitada: «Seaded → Veebibroneering → Numbri kontroll». Siis saavad kõik veebis broneerida, ilma koodita.",
        link,
        "",
        "See kiri tuleb kõige rohkem kord päevas.",
      ].join("\n"),
    };
  if (locale === "en")
    return {
      subject: `${name}: the SMS codes for new numbers are used up for today`,
      text: [
        `In the last 24 hours online booking sent ${cap} SMS codes to new numbers: the daily limit.`,
        "",
        "Until it frees up, a new number cannot book online: the page asks to call the salon. Clients already in the base book as usual.",
        "",
        "If there were not that many new clients, someone may be using up the codes on purpose. The number check can be switched off in «Settings → Online booking → Phone check»: then everybody can book online, without a code.",
        link,
        "",
        "This letter comes once a day at most.",
      ].join("\n"),
    };
  return {
    subject: `${name}: коды по SMS для новых номеров на сегодня закончились`,
    text: [
      `За последние 24 часа онлайн-запись отправила ${cap} кодов по SMS на новые номера: это дневной предел.`,
      "",
      "Пока он не освободится, новый номер не может записаться онлайн: страница просит позвонить в салон. Клиенты, которые уже есть в базе, записываются как обычно.",
      "",
      "Если стольких новых клиентов не было, возможно, кто-то нарочно тратит коды. Проверку номера можно отключить: «Настройки → Онлайн-запись → Проверка номера». Тогда онлайн смогут записаться все, без кода.",
      link,
      "",
      "Это письмо приходит не чаще раза в день.",
    ].join("\n"),
  };
}
