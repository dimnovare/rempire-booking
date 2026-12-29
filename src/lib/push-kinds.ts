/**
 * The kinds of push (B5, docs/phase-b.md) and their words. Pure: the outbox
 * builds the text at send time in the reader's language, from what the row
 * carries; the barber app lists the same kinds as switches.
 *
 * A lock screen is public: the text never carries a client's phone, and a
 * client «name» with three digits in a row (a phone typed as the name) is
 * left out.
 *
 * A cancelled visit says who cancelled it (Dim, round 19): «Клиент отменил
 * запись» for the client's own cancel, «Отменил: Слава (администратор)»
 * for a login of the admin or the barber app (src/lib/cancelled-by.ts).
 * The bell (src/lib/bell.ts) reads the same words.
 */
import { requestWords, isRequestWhat, type RequestWhat } from "./barber/request-words";
import { cancelledByText, type CancelledBy } from "./cancelled-by";
import { INTL, type Locale } from "./i18n";
import { localParts } from "./tz";

/** What a barber gets about his own column. */
export const STAFF_KINDS = ["visit_new", "visit_moved", "visit_cancelled", "day_plan", "request_answer", "holiday_ahead"] as const;
/** What Renat and the front desk get about the salon. */
export const OWNER_KINDS = ["own_online", "own_client", "own_barber", "own_request", "own_review", "own_plan"] as const;
export type PushKind = (typeof STAFF_KINDS)[number] | (typeof OWNER_KINDS)[number];

/**
 * On until switched off, or off until switched on. Renat's, as he answered
 * question 4 «Уведомления тебе» (18.11.2026): a new online booking and a
 * client's move or cancel on; a barber's cancel, the barbers' requests and
 * the evening plan off. Each stays a switch in his settings.
 */
export const DEFAULT_ON: Record<PushKind, boolean> = {
  visit_new: true,
  visit_moved: true,
  visit_cancelled: true,
  day_plan: true,
  request_answer: true,
  // a holiday a month ahead: «make the day special?» (round 20, board 6)
  holiday_ahead: true,
  own_online: true,
  own_client: true,
  own_barber: false,
  own_request: false,
  // a client's new review, waiting for the salon's OK (Dim, rounds 12 and 13: «push him anyway, switchable»)
  own_review: true,
  own_plan: false,
};

export const isPushKind = (k: unknown): k is PushKind => typeof k === "string" && k in DEFAULT_ON;

/**
 * The switches a login sees. Renat (or the front desk) with a column of his
 * own (`users.staff_id`) gets his column's too; never «answer to my request»,
 * since he is the one who answers.
 */
export function kindsFor(role: string, ownColumn = false): readonly PushKind[] {
  if (role === "staff") return STAFF_KINDS;
  return ownColumn ? [...STAFF_KINDS.filter((k) => k !== "request_answer"), ...OWNER_KINDS] : OWNER_KINDS;
}

/** Does this login want this kind? `notify` is users.notify. */
export function wants(notify: Record<string, unknown> | null | undefined, kind: PushKind): boolean {
  const v = notify?.[kind];
  return typeof v === "boolean" ? v : DEFAULT_ON[kind];
}

export type PushText = { title: string; body: string; url: string; tag: string };

type Text3 = { ru?: string; et?: string; en?: string };

/** What a visit push row carries (a snapshot at the change). */
export type VisitPayload = {
  visitId: string;
  startsAt: string;
  tz: string;
  client: string;
  services: Text3[];
  staff: string;
  /** moved: where it was; the barber only when it is another one now */
  fromStart?: string;
  fromStaff?: string;
  /** own_client / own_barber: what happened */
  action?: "moved" | "cancelled";
  /** a barber's emergency cancel */
  reason?: string;
  /**
   * visit_cancelled: who cancelled, as it was at the cancel (src/lib/push.ts
   * pushVisitChange). Left out: a row from before round 19, or a cancel by
   * no login; the notice is then the plain «Запись отменена».
   */
  by?: CancelledBy;
  /** the client cancelled or moved it late (src/lib/late.ts): the notice's title ends with «поздно» */
  late?: boolean;
};

export type PlanPayload = {
  date: string;
  tz: string;
  count: number;
  firstAt?: string | null;
  totalCents?: number;
  /** own_plan: «Renat 5, Valentin 4» */
  perStaff?: { name: string; n: number }[];
};

/** own_request: a barber's change, waiting for Renat or applied at once (B4). */
export type RequestPayload = { requestId: string; staff: string; status: "requested" | "applied"; tz: string; what: RequestWhat; visitsInside?: number };
/** own_review: a client's new review from the salon's page, waiting in «Отзывы». No words of the review on a lock screen. */
export type ReviewPayload = { reviewId: string; rating: number; staff?: string | null };
/**
 * holiday_ahead: a day on the salon's holiday list a month ahead (round 20,
 * src/lib/holidays.ts holidayNotices). The name in all three languages, as
 * it was when the reminder was written.
 */
export type HolidayPayload = { holidayId: string; day: string; name: Text3 };
/** request_answer: Renat's yes or no to the barber. */
export type AnswerPayload = { requestId: string; answer: "approved" | "declined"; tz: string; what: RequestWhat; note?: string };

const W = {
  ru: {
    new: "Новая запись",
    moved: "Запись перенесена",
    cancelled: "Запись отменена",
    online: "Новая онлайн-запись",
    clientMoved: "Клиент перенёс запись",
    clientCancelled: "Клиент отменил запись",
    late: "поздно",
    barberMoved: (s: string) => `${s}: перенос записи`,
    barberCancelled: (s: string) => `${s}: отмена записи`,
    plan: "План на завтра",
    salonPlan: "Завтра в салоне",
    visits: (n: number) => `${n} ${ruPlural(n, "запись", "записи", "записей")}`,
    first: (t: string) => `первая в ${t}`,
    none: "Записей нет.",
    approved: "Запрос согласован",
    declined: "Запрос отклонён",
    client: "Клиент",
    requestFrom: (s: string) => `Запрос: ${s}`,
    changed: (s: string) => `${s}: изменение`,
    review: "Новый отзыв",
    aboutSalon: "о салоне",
    toCheck: "ждёт проверки",
    holidayIn: (dm: string, name: string) => `Через месяц: ${dm} — ${name}`,
    holidayAsk: "Сделать день особым?",
  },
  et: {
    new: "Uus broneering",
    moved: "Broneering on viidud",
    cancelled: "Broneering on tühistatud",
    online: "Uus veebibroneering",
    clientMoved: "Klient muutis aega",
    clientCancelled: "Klient tühistas",
    late: "hilja",
    barberMoved: (s: string) => `${s}: aega muudeti`,
    barberCancelled: (s: string) => `${s}: broneering tühistati`,
    plan: "Homne päev",
    salonPlan: "Homme salongis",
    visits: (n: number) => `${n} ${n === 1 ? "broneering" : "broneeringut"}`,
    first: (t: string) => `esimene kell ${t}`,
    none: "Broneeringuid pole.",
    approved: "Taotlus kinnitatud",
    declined: "Taotlus tagasi lükatud",
    client: "Klient",
    requestFrom: (s: string) => `Taotlus: ${s}`,
    changed: (s: string) => `${s}: muudatus`,
    review: "Uus arvustus",
    aboutSalon: "salongi kohta",
    toCheck: "ootab kinnitust",
    holidayIn: (dm: string, name: string) => `Kuu pärast: ${dm} — ${name}`,
    holidayAsk: "Kas teha päev eriliseks?",
  },
  en: {
    new: "New visit",
    moved: "Visit moved",
    cancelled: "Visit cancelled",
    online: "New online booking",
    clientMoved: "A client moved a visit",
    clientCancelled: "A client cancelled",
    late: "late",
    barberMoved: (s: string) => `${s}: a visit moved`,
    barberCancelled: (s: string) => `${s}: a visit cancelled`,
    plan: "Tomorrow",
    salonPlan: "Tomorrow at the salon",
    visits: (n: number) => `${n} ${n === 1 ? "visit" : "visits"}`,
    first: (t: string) => `first at ${t}`,
    none: "No visits.",
    approved: "Request approved",
    declined: "Request declined",
    client: "Client",
    requestFrom: (s: string) => `Request: ${s}`,
    changed: (s: string) => `${s}: a change`,
    review: "New review",
    aboutSalon: "about the salon",
    toCheck: "waiting for your OK",
    holidayIn: (dm: string, name: string) => `In a month: ${dm} — ${name}`,
    holidayAsk: "Make the day special?",
  },
} satisfies Record<Locale, unknown>;

function ruPlural(n: number, one: string, few: string, many: string) {
  const a = n % 10;
  const b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
}

const DIGITS = /\d{3}/;

/** The client as a lock screen may show it. */
export function safeClient(name: string, locale: Locale): string {
  const n = String(name ?? "").trim().replace(/\s+/g, " ");
  return !n || DIGITS.test(n) ? W[locale].client : n.slice(0, 40);
}

/** Free text a barber typed (a cancel reason), with any run of digits that could be a phone taken out. */
export function safeText(s: string, max = 120): string {
  return String(s ?? "")
    .replace(/\+?\d[\d\s().-]{4,}\d/g, "…")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const weekday = new Map<string, Intl.DateTimeFormat>();

/** «ср 18.11, 14:30» on the salon's clock. */
export function when(iso: string, tz: string, locale: Locale): string {
  const ms = Date.parse(iso);
  const p = localParts(ms, tz);
  let f = weekday.get(locale);
  if (!f) {
    f = new Intl.DateTimeFormat(INTL[locale], { weekday: "short", timeZone: "UTC" });
    weekday.set(locale, f);
  }
  const wd = f.format(new Date(`${p.date}T12:00:00Z`)).replace(/\.$/, "");
  return `${wd} ${p.date.slice(8, 10)}.${p.date.slice(5, 7)}, ${p.time}`;
}

const pick3 = (t: Text3, l: Locale) => t?.[l] || t?.ru || t?.et || t?.en || "";

/** The words of one push, or null when the row cannot make any. */
export function pushText(kind: string, payload: Record<string, unknown>, locale: Locale): PushText | null {
  const w = W[locale] ?? W.ru;
  if (kind === "day_plan" || kind === "own_plan") {
    const p = payload as PlanPayload;
    if (!p.date) return null;
    const url = `/b?d=${p.date}`;
    const tag = `${kind}-${p.date}`;
    if (!p.count) return { title: kind === "day_plan" ? w.plan : w.salonPlan, body: w.none, url, tag };
    if (kind === "day_plan") {
      const first = p.firstAt ? `, ${w.first(localParts(Date.parse(p.firstAt), p.tz).time)}` : "";
      const money = p.totalCents ? ` · ${eur(p.totalCents)}` : "";
      return { title: w.plan, body: `${w.visits(p.count)}${first}${money}`, url, tag };
    }
    const per = (p.perStaff ?? []).map((s) => `${s.name} ${s.n}`).join(", ");
    return { title: w.salonPlan, body: `${w.visits(p.count)}${per ? `: ${per}` : ""}`, url: "/admin", tag };
  }
  if (kind === "own_request") {
    const p = payload as RequestPayload;
    if (!isRequestWhat(p.what) || !p.requestId) return null;
    const title = p.status === "applied" ? w.changed(String(p.staff ?? "")) : w.requestFrom(String(p.staff ?? ""));
    const inside = Number.isInteger(p.visitsInside) && p.visitsInside! > 0 ? ` · ${w.visits(p.visitsInside!)}` : "";
    return { title, body: `${requestWords(p.what, p.tz || "Europe/Tallinn", locale)}${inside}`.slice(0, 200), url: "/admin/requests", tag: `req-${p.requestId}` };
  }
  if (kind === "own_review") {
    const p = payload as ReviewPayload;
    const n = Math.round(Number(p.rating));
    if (!p.reviewId || !(n >= 1 && n <= 5)) return null;
    const about = p.staff ? String(p.staff).slice(0, 40) : w.aboutSalon;
    return { title: w.review, body: `${"★".repeat(n)}${"☆".repeat(5 - n)} · ${about} · ${w.toCheck}`, url: "/admin/reviews", tag: `review-${p.reviewId}` };
  }
  if (kind === "holiday_ahead") {
    // «Через месяц: 14.02 — День святого Валентина. Сделать день особым?»; a tap opens the special-time sheet on that day
    const p = payload as HolidayPayload;
    const name = pick3(p.name ?? {}, locale);
    if (typeof p.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(p.day) || !name) return null;
    return { title: w.holidayIn(`${p.day.slice(8, 10)}.${p.day.slice(5, 7)}`, name.slice(0, 80)), body: w.holidayAsk, url: `/b/time?special=${p.day}`, tag: `holiday-${p.day}` };
  }
  if (kind === "request_answer") {
    const p = payload as AnswerPayload;
    if (!isRequestWhat(p.what) || !p.requestId) return null;
    const note = p.note ? safeText(p.note) : "";
    const body = `${requestWords(p.what, p.tz || "Europe/Tallinn", locale)}${note ? ` · «${note}»` : ""}`;
    return { title: p.answer === "approved" ? w.approved : w.declined, body: body.slice(0, 200), url: "/b/time", tag: `req-${p.requestId}` };
  }
  const p = payload as VisitPayload;
  if (!p.startsAt || !p.visitId) return null;
  const tz = p.tz || "Europe/Tallinn";
  const client = safeClient(p.client, locale);
  const services = (p.services ?? []).map((s) => pick3(s, locale)).filter(Boolean).join(" + ");
  const at = when(p.startsAt, tz, locale);
  const date = localParts(Date.parse(p.startsAt), tz).date;
  const tag = `visit-${p.visitId}`;
  const mine = `/b?d=${date}`;
  const salon = `/admin?d=${date}`;
  const line = [at, client, services].filter(Boolean).join(" · ");
  // to another barber: both are named, as he reads it whose visit it was and he whose it is now
  const [from, to] = p.fromStaff ? [`${p.fromStaff}, `, `${p.staff}, `] : ["", ""];
  const moved = p.fromStart ? `${client}: ${from}${when(p.fromStart, tz, locale)} → ${to}${at}` : line;
  // «Клиент отменил запись · поздно»
  const t = (title: string) => (p.late === true ? `${title} · ${w.late}` : title);
  switch (kind) {
    case "visit_new":
      return { title: w.new, body: line, url: mine, tag };
    case "visit_moved":
      return { title: t(w.moved), body: moved, url: mine, tag };
    case "visit_cancelled": {
      // who cancelled: the client (the owner's words for it), or the login, named before the visit's line
      if (p.by === "client") return { title: t(w.clientCancelled), body: line, url: mine, tag };
      const who = cancelledByText(p.by, locale);
      return { title: w.cancelled, body: who ? `${who} · ${line}` : line, url: mine, tag };
    }
    case "own_online":
      return { title: w.online, body: `${p.staff} · ${line}`, url: salon, tag };
    case "own_client":
      return p.action === "moved"
        ? { title: t(w.clientMoved), body: `${p.staff} · ${moved}`, url: salon, tag }
        : { title: t(w.clientCancelled), body: `${p.staff} · ${line}`, url: salon, tag };
    case "own_barber": {
      const why = p.reason ? safeText(p.reason) : "";
      const reason = why ? ` · «${why}»` : "";
      return p.action === "moved"
        ? { title: w.barberMoved(p.staff), body: moved, url: salon, tag }
        : { title: w.barberCancelled(p.staff), body: `${line}${reason}`, url: salon, tag };
    }
  }
  return null;
}

/* ---------- to a client's own phone (src/lib/client-push.ts) ---------- */

/**
 * The client messages added 20.11.2026 as a notification, in the client's
 * language: the birthday greeting and the invitation after a missed visit
 * (src/lib/outbox.ts), and the request for a review after a visit (round
 * 13). They open the booking page or its salon page, never a visit link;
 * the salon's name is the title, and none carries the client's name.
 */
export type ClientPushKind = "birthday" | "no_show" | "review_request";

const CW = {
  ru: {
    birthday: "С днём рождения! Желаем отличного года, ждём вас в гости.",
    noShow: (d: string, t: string) => `Мы ждали вас ${d} в ${t}. Запишитесь на новое время.`,
    review: "Спасибо за визит! Как всё прошло? Оставьте отзыв.",
  },
  et: {
    birthday: "Palju õnne sünnipäevaks! Soovime toredat aastat, ootame sind külla.",
    noShow: (d: string, t: string) => `Ootasime sind ${d} kell ${t}. Broneeri uus aeg.`,
    review: "Aitäh külastuse eest! Kuidas läks? Jäta arvustus.",
  },
  en: {
    birthday: "Happy birthday! Wishing you a great year, see you soon.",
    noShow: (d: string, t: string) => `We missed you on ${d} at ${t}. Book a new time.`,
    review: "Thank you for your visit! How was it? Leave a review.",
  },
} satisfies Record<Locale, unknown>;

export function clientPushText(
  kind: ClientPushKind,
  p: { business?: string; startsAt?: string; tz?: string; date?: string; visitId?: string | null },
  locale: Locale,
): PushText | null {
  const w = CW[locale] ?? CW.ru;
  const title = p.business || "REMPIRE";
  const url = `/${locale}`;
  if (kind === "birthday") return p.date ? { title, body: w.birthday, url, tag: `birthday-${p.date}` } : null;
  // the salon's page at its review card (src/lib/letters.ts, reviewFormUrl)
  if (kind === "review_request") return { title, body: w.review, url: `/${locale}/about#ab-reviews`, tag: `review-${p.visitId ?? "x"}` };
  if (!p.startsAt) return null;
  const at = localParts(Date.parse(p.startsAt), p.tz || "Europe/Tallinn");
  return { title, body: w.noShow(`${at.date.slice(8, 10)}.${at.date.slice(5, 7)}`, at.time), url, tag: `no-show-${p.visitId ?? "x"}` };
}

/**
 * What the salon did to his visit (Dim, 29.12.2026; board 3 of
 * reports/booking-client-push-2026-12-29): wrote him in, moved it,
 * cancelled it. The outbox kinds are the letters' own, by the channel
 * «push» (src/lib/client-push.ts, queueClientPush). `url` opens the visit,
 * or for a cancelled one the times of the same barber and services.
 */
export type ClientVisitKind = "confirmation" | "moved" | "cancelled";
export const CLIENT_VISIT_KINDS: readonly ClientVisitKind[] = ["confirmation", "moved", "cancelled"];
export const isClientVisitKind = (k: string): k is ClientVisitKind => (CLIENT_VISIT_KINDS as readonly string[]).includes(k);

const VW = {
  ru: {
    confirmation: (v: string) => `Вы записаны: ${v}. Записал барбер.`,
    moved: (from: string, to: string) => `Запись перенесена: ${from} → ${to}.`,
    cancelled: (v: string) => `Запись отменена: ${v}. Нажмите, чтобы выбрать другое время.`,
  },
  et: {
    confirmation: (v: string) => `Sinu aeg on kirjas: ${v}. Kirja pani barber.`,
    moved: (from: string, to: string) => `Sinu aeg on muudetud: ${from} → ${to}.`,
    cancelled: (v: string) => `Sinu aeg on tühistatud: ${v}. Puuduta, et valida uus aeg.`,
  },
  en: {
    confirmation: (v: string) => `You are booked: ${v}. Added by your barber.`,
    moved: (from: string, to: string) => `Your visit was moved: ${from} → ${to}.`,
    cancelled: (v: string) => `Your visit was cancelled: ${v}. Tap to pick another time.`,
  },
} satisfies Record<Locale, unknown>;

export function clientVisitPushText(
  kind: ClientVisitKind,
  p: { business?: string; startsAt?: string; staff?: string; fromStart?: string; fromStaff?: string; tz?: string; visitId?: string | null },
  locale: Locale,
  url = `/${locale}`,
): PushText | null {
  if (!p.startsAt || Number.isNaN(Date.parse(p.startsAt))) return null;
  const w = VW[locale] ?? VW.ru;
  const tz = p.tz || "Europe/Tallinn";
  const at = when(p.startsAt, tz, locale);
  const visit = [at, p.staff].filter(Boolean).join(", ");
  const out = { title: p.business || "REMPIRE", url, tag: `visit-${p.visitId ?? "x"}` };
  if (kind !== "moved") return { ...out, body: w[kind](visit) };
  if (!p.fromStart || Number.isNaN(Date.parse(p.fromStart))) return { ...out, body: w.moved("…", visit) };
  // the same time with another barber: only the names differ, so both are named
  const sameTime = Date.parse(p.fromStart) === Date.parse(p.startsAt);
  const was = when(p.fromStart, tz, locale);
  return { ...out, body: sameTime && p.fromStaff ? w.moved(`${was}, ${p.fromStaff}`, p.staff ?? "") : w.moved(was, visit) };
}

function eur(cents: number) {
  const e = cents / 100;
  return `${Number.isInteger(e) ? e : e.toFixed(2)} €`;
}
