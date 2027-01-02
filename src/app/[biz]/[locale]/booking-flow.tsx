"use client";

/**
 * The client booking flow in the look and the order of the Altegio widget
 * REMPIRE's clients know (Renat, 19.11.2026; Dim: Altegio's visuals, our
 * texts): 1 barber, 2 services, 3 day and time, 4 details, then «booked»
 * and a goodbye. Every step ends on one «Continue» at the bottom, as there.
 *
 *   /ru?b=<barber's slug>   opens with that barber picked and first in the
 *                           list, as the «book now» buttons on rempire.ee
 *                           do today.
 *   /ru?b=…&s=<ids>         with his services too: straight to the times
 *                           («Повторить» in «Мои записи»).
 *   /ru/visit/<token>/move  moves that visit (its own page renders this
 *                           flow with `moving`): the day and time step
 *                           alone, same barber and services, then back to
 *                           the visit's page, as Altegio lets a client do.
 *
 * Free times come from /api/slots, special time included; «Book» posts to
 * /api/bookings with an Idempotency-Key. Screens: docs/client-flow.md and
 * the canvas https://claude.ai/artifact/5F78oNUN8bRrPQzoBcFLyr.
 *
 * The salon's name («REMPIRE ▾») opens the salon's own page over any step,
 * as the widget opens its «about» page: contacts, its words, photos, the
 * map and the reviews about the salon, «Записаться» at the bottom. Its
 * address is /{locale}/about (pushed, so the phone's back closes it, and
 * that address opens it by itself too); the step under it stays as it was.
 *
 * Round 19 (Dim, 12.12.2026), each as the widget does it:
 *   - «any available barber» is picked from the start;
 *   - the «i» on every barber's row opens his own page the way the salon's
 *     opens, at /{locale}/barber/{slug}: photo, name, role, stars, his
 *     words, the card to write a review about him and his reviews, and
 *     «choose this barber» at the bottom;
 *   - a pencil on the details changes one thing and comes straight back
 *     (`edit`): the services (the chosen time is kept when it still fits
 *     them), the day and time, or the barber, on a screen of its own
 *     («pick»: who does these services, each at his price; who is not free
 *     at the chosen time is grey). What was typed in the form stays;
 *   - the reminder is a short list of leads (src/lib/reminder-leads.ts).
 *
 * Board 19 (Dim, 17.12.2026), the details step tidied: one field look for
 * every field, the reminder among them (remind-field.tsx: the page's own
 * list on a computer, the OS picker on a phone) with a line saying when and
 * how it comes, the extra fee as an add-on under the services, the whole
 * consent row as the tick's target (booking-details.css). The total and
 * «Записаться» stay as they were (Dim, 17.12.2026: «итог оставить как
 * есть»): «Итого» in the services card, the total block, «Записаться» in
 * its own panel at the end. The code step has the bottom bar.
 */
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AddToCalendar } from "./add-to-calendar";
import { CodeBoxes, rightShown } from "./code-boxes";
import { InstallOffer } from "./install-offer";
import { DESK_QUERY, RemindField, useMedia } from "./remind-field";
import { RemindMe } from "./remind-me";
import { ReviewCard, ReviewSheet } from "./salon-review";
import { useSmsCode } from "./sms-code";
import { askNow, useReturn } from "./stay-fresh";
import { useVisitNews } from "./visit-news";
import { cancelVisit } from "./visit/[token]/actions";
import { ChangeButtons } from "./visit/[token]/change-buttons";
import { changeWords } from "./visit/[token]/change-words";
import "./salon-page.css";
import "./barber-page.css";
import "./booking-details.css";
import { OsmMap } from "@/components/osm-map";
import {
  AtIcon,
  ChatIcon,
  CheckIcon,
  ChevronIcon,
  ClockIcon,
  CrossIcon,
  DayIcon,
  GlobeIcon,
  InfoIcon,
  LogoMark,
  PencilIcon,
  PeopleIcon,
  PersonIcon,
  PhoneIcon,
  PinIcon,
  PlusIcon,
  StarIcon,
} from "@/components/brand";
import { closeUp } from "@/lib/faces";
import type { PushTells } from "@/lib/admin/notifications";
import type { KeptVisit } from "@/lib/kept-visit";
import { phoneText } from "@/lib/phone";
import type { Catalog, CatalogLocation, CatalogStaff } from "@/lib/catalog";
import { initialOf, REMPIRE_BRAND, rebrand, type Brand } from "@/lib/brand";
import { FROM_SITE_KEY, takeFromSite, websiteUrl } from "@/lib/from-site";
import { COPY, duration, eur, euroRange, INTL, LOCALES, pick, type Locale } from "@/lib/i18n";
import { isLate } from "@/lib/late";
import { reminderLeads } from "@/lib/reminder-leads";
import type { SalonReview } from "@/lib/reviews";
import { monthEnd, monthStep, pageToAsk, SLOT_PAGE } from "@/lib/slot-pages";
import { addDays, localParts } from "@/lib/tz";

type Props = {
  locale: Locale;
  catalog: Catalog;
  tz: string;
  horizonDays: number;
  /** 0 = a client moves or cancels at any time before the visit */
  cutoffHours: number;
  /** less than this many minutes before the visit, a move or a cancel first asks to call the salon (src/lib/late.ts) */
  lateMin: number;
  /** the salon's own reminder lead, in minutes before the visit: the one picked in the details' list when the form opens */
  reminderMin: number;
  demo: boolean;
  /** the key a phone subscribes with, when the salon offers notifications; "" when not */
  pushKey: string;
  /** what those notifications tell him (the line under the button, remind-me.tsx) */
  pushTells?: PushTells | null;
  /** his visit ahead as the server knows it from this browser's cookies (src/lib/kept-visit.ts): «Ваш визит» until the device's own memory says otherwise */
  kept?: KeptVisit | null;
  /** WhatsApp first is on for reminders here (src/lib/whatsapp.ts, whatsappKinds): the details say «WhatsApp (or SMS)» */
  waReminder?: boolean;
  /** ?b=<slug>: the barber the link asked for */
  initialBarber: string | null;
  /** ?s=<ids>: the services to repeat with him; the flow opens at the times when he still does them all */
  initialServices?: string[];
  /** the visit being moved (/{locale}/visit/{token}/move); its barber and services stay */
  moving: Moving | null;
  /** /{locale}/about: the salon's page is open from the start, the first step under it */
  about?: boolean;
  /** /{locale}/barber/{slug}: that barber's own page is open from the start, the first step under it */
  profile?: string | null;
  /** whose page this is (docs/multi-business.md): its name and words; REMPIRE's when not given */
  brand?: Brand;
  /** the start of every path of this business's pages: "" for REMPIRE's (/ru/…), "/<slug>" for any other */
  base?: string;
  /** inside a website's window (docs/booking-window.md): its own header, and closing is the website's */
  win?: boolean;
};

/** To the website's page around the window: «ready» once, «close» when he is done. Never anything about the visit. */
const tellSite = (what: "ready" | "close") => {
  if (window.parent !== window) window.parent.postMessage({ rempireBooking: what }, "*");
};

export type Moving = { id: string; token: string; staffId: string; services: string[]; start: number; url: string };

/**
 * «pick»: the barbers to choose from, opened by the pencil on the details' barber.
 * «code»: the SMS code for a number the salon has not seen (src/lib/booking-code.ts), after «Book».
 */
type Screen = "barber" | "services" | "time" | "details" | "pick" | "code" | "done" | "bye";
/** [start ms, the barber «anyone» gets, his special-time extra in cents] */
type Tuple = [number, string, number?];
type Day = { d: string; open: boolean; s: Tuple[] };
/** The free times loaded so far for one choice: the days from today on, and where the next page starts (null: the horizon is all here). */
type Avail = { key: string; offered: boolean; days: Day[]; next: string | null };
/** One answer of /api/slots (or a visit's own …/slots): a page of days. */
type SlotsPage = { offered: boolean; days: Day[]; next?: string | null };
type Slot = { t: number; staffId: string; extra: number };
/** The visit this device booked, as remembered here and checked against the server (/api/visit/<token>). */
type NextVisit = { id?: string; url: string; start: number; end: number; staffId: string; services: string[] };
/**
 * `lead`: the reminder the visit was booked with. `sms`: what the done screen promises about it: «at» its
 * time; «soon», as its time had passed already when the visit was booked (the planner sends it at once,
 * src/lib/outbox.ts); null, none (no reminder, or a visit too close for any SMS). `change`: how it can be
 * moved or cancelled from there: «ok»; «late», after being asked to call first; «call», past the salon's cutoff.
 */
type Done = { start: number; end: number; staffId: string; totalCents: number; extraCents: number; manageUrl: string | null; lead: number | null; sms: "at" | "soon" | null; change: "ok" | "late" | "call" };
/**
 * The code on its way: to which number (E.164), and when «Send again» opens. `via` «whatsapp»: it went by
 * WhatsApp first (src/lib/whatsapp.ts), at `sentAt`; `sms`: the same code went by SMS after it; `settled`:
 * the step stops asking where it stands (Meta says the WhatsApp arrived, or the code no longer works).
 */
type CodeTo = { to: string; resendAt: number; via: "whatsapp" | "sms"; sentAt: number; sms: boolean; settled: boolean };
type Sheet = { kind: "lang" } | null;
/** The salon's reviews as far as they are shown: the first six, then six more each time. */
type SalonReviews = { rows: SalonReview[]; more: boolean };
/**
 * A pencil on the details step: what is being changed, and the visit as it
 * was when the pencil was pressed. «Back» puts that back; «Continue» keeps
 * the change and returns to the details.
 */
type Edit = {
  what: "services" | "time" | "barber";
  was: { barber: string | null; services: string[]; day: string | null; slot: Slot; calMonth: string | null; taken: Tuple[] | null };
};
/** Who of the barbers is free at the chosen time, for the chosen services: his special-time extra there in cents, or null when he is not. */
type FreeThen = { key: string; by: Record<string, number | null> };

const STORE_KEY = "rempire-booking:client";
// the last barber + services booked on this device: that barber is picked when the page opens
const LAST_KEY = "rempire-booking:last";
// the latest visit booked on this device: «Your visit» on the first screen opens its link
const VISIT_KEY = "rempire-booking:visit";
/** After «Add to calendar»: the goodbye, then the start again by itself (Renat, 19.11.2026). */
const BYE_MS = 7000;
// a tab the salon's website opened closes by itself once the visit is booked and the client has been still this long
const SITE_CLOSE_MS = 15000;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const dateOf = (d: string) => {
  const [y, m, dd] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, dd));
};
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/**
 * One day of free times for these services and this barber («any» as the time step asks it), and in it
 * the start asked for: [start, the barber, his extra there], or null when that start is not free.
 */
async function freeAt(ids: string[], staff: string, t: number, tz: string, biz: string, signal?: AbortSignal): Promise<Tuple | null> {
  const r = await fetch(`/api/slots?services=${ids.join(",")}&staff=${staff}&from=${localParts(t, tz).date}&days=1${biz}`, { signal, cache: "no-store" });
  if (!r.ok) throw new Error(String(r.status));
  const j = (await r.json()) as SlotsPage;
  for (const d of j.days) for (const x of d.s) if (x[0] === t) return x;
  return null;
}
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}-${Math.random()}`);
/**
 * A reminder's lead is offered only while its time is this far ahead or more: one whose time has passed
 * would go out within minutes (src/lib/outbox.ts plans it at once), and the page would have promised
 * «the day before».
 */
const LEAD_AHEAD_MS = 15 * 60_000;
/** The SMS planner sends nothing for a visit this close (src/lib/outbox.ts, reminderMinLeadMin). */
const SMS_NONE_WITHIN_MS = 15 * 60_000;
/** A code that went by WhatsApp: how often the step asks where it stands (the server sends its SMS past the wait) */
const CODE_POLL_MS = 5_000;
/** … and when «Не пришло? Отправить SMS» shows */
const CODE_SMS_LINK_MS = 20_000;

/* ---------- the salon's page, and a barber's ---------- */
const ABOUT_PATH = /^(?:\/[a-z0-9-]+)?\/(ru|et|en)\/about\/?$/;
/** A barber's own page: /{locale}/barber/{slug}. */
const BARBER_PATH = /^(?:\/[a-z0-9-]+)?\/(ru|et|en)\/barber\/([^/]+)\/?$/;
/** A visit page's address, of REMPIRE (/ru/visit/…) or of another business (/<slug>/ru/visit/…). */
const VISIT_PATH = /^(?:\/[a-z0-9-]+)?\/(ru|et|en)\/visit\/[A-Za-z0-9_-]+$/;
/** The same address in another language. */
const inLang = (url: string, l: Locale) => url.replace(/^((?:\/[a-z0-9-]+)?)\/(ru|et|en)\//, `$1/${l}/`);
/** How many reviews each «Ещё отзывы» adds, as the widget: six. */
const REVIEWS_STEP = 6;
const http = (s: string) => /^https?:\/\//i.test(s);
const digits = (s: string) => s.replace(/\D/g, "");
const handle = (s: string) => encodeURIComponent(s.replace(/^@/, ""));
/** «K.» → «K», «Anna Näidis» → «AN»: the grey circle of a review. */
const initials = (name: string) =>
  name
    .split(/\s+/)
    // each word's first letter or digit: a dot or a quote is no initial
    .map((w) => [...w].find((ch) => ch.toLowerCase() !== ch.toUpperCase() || (ch >= "0" && ch <= "9")))
    .filter((ch): ch is string => !!ch)
    .slice(0, 2)
    .map((ch) => ch.toLocaleUpperCase())
    .join("") || "?";
/** The place in a maps app: the pin when there is one, else the address. */
const mapsHref = (l: CatalogLocation) =>
  `https://www.google.com/maps/search/?api=1&query=${l.pin ? `${l.pin.lat},${l.pin.lng}` : encodeURIComponent(l.address)}`;
/** The country's name in the page's language («Эстония», «Eesti»); the code itself where the browser has no names. */
const countryName = (code: string, lang: Locale) => {
  if (!code) return "";
  try {
    return new Intl.DisplayNames([INTL[lang]], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
};
type ContactRow = { key: string; href: string; text: string; icon: React.ReactNode; out?: boolean; sub?: string };
/** The rows under «Контакты»: what is set, each a link. Every phone, the main one first, its label under it. Socials and messengers by name, never their marks. */
function contactRows(l: CatalogLocation): ContactRow[] {
  const rows: ContactRow[] = [];
  const phones = l.phones.length ? l.phones : digits(l.phone) ? [{ number: l.phone, label: "" }] : [];
  phones.forEach((p, i) => {
    if (digits(p.number)) rows.push({ key: `phone-${i}`, href: `tel:${p.number.replace(/[^\d+]/g, "")}`, text: p.number, icon: <PhoneIcon />, sub: p.label || undefined });
  });
  if (l.website) rows.push({ key: "web", href: http(l.website) ? l.website : `https://${l.website}`, text: l.website.replace(/^https?:\/\//i, "").replace(/\/$/, ""), icon: <GlobeIcon />, out: true });
  if (l.instagram) rows.push({ key: "instagram", href: http(l.instagram) ? l.instagram : `https://www.instagram.com/${handle(l.instagram)}`, text: "Instagram", icon: <AtIcon />, out: true });
  if (l.facebook) rows.push({ key: "facebook", href: http(l.facebook) ? l.facebook : `https://www.facebook.com/${handle(l.facebook)}`, text: "Facebook", icon: <AtIcon />, out: true });
  if (digits(l.whatsapp)) rows.push({ key: "whatsapp", href: `https://wa.me/${digits(l.whatsapp)}`, text: "WhatsApp", icon: <ChatIcon />, out: true });
  if (l.telegram) rows.push({ key: "telegram", href: http(l.telegram) ? l.telegram : `https://t.me/${handle(l.telegram)}`, text: "Telegram", icon: <ChatIcon />, out: true });
  if (digits(l.viber)) rows.push({ key: "viber", href: `viber://chat?number=%2B${digits(l.viber)}`, text: "Viber", icon: <ChatIcon /> });
  return rows;
}

export function BookingFlow({ locale, catalog, tz, horizonDays, cutoffHours, lateMin, reminderMin, demo, pushKey, pushTells = null, kept = null, waReminder = false, initialBarber, initialServices, moving, about: aboutFirst = false, profile: profileFirst = null, brand = REMPIRE_BRAND, base: pathBase = "", win = false }: Props) {
  const [lang, setLang] = useState<Locale>(locale);
  // REMPIRE's words as written; another business's name and staff word in them (src/lib/brand.ts)
  const c = useMemo(() => rebrand(COPY[lang], brand), [lang, brand]);
  // the business the API is asked about: none for REMPIRE's (its addresses name none)
  const biz = brand.isDefault ? "" : `&biz=${encodeURIComponent(brand.slug)}`;
  // this device's memory is per business: REMPIRE's keys as they were, another's with its slug
  const STORE = brand.isDefault ? STORE_KEY : `${STORE_KEY}:${brand.slug}`;
  const LAST = brand.isDefault ? LAST_KEY : `${LAST_KEY}:${brand.slug}`;
  const VISIT = brand.isDefault ? VISIT_KEY : `${VISIT_KEY}:${brand.slug}`;
  const asked = useMemo(() => catalog.staff.find((s) => s.slug === initialBarber)?.id ?? null, [catalog.staff, initialBarber]);
  // a visit repeated: that barber and those services, when he still does them all
  const repeat = useMemo(() => {
    const b = catalog.staff.find((s) => s.id === asked);
    return b && initialServices?.length && initialServices.every((id) => b.offers[id]) ? initialServices : null;
  }, [catalog.staff, asked, initialServices]);
  const [screen, setScreen] = useState<Screen>(moving || repeat ? "time" : win && asked ? "services" : "barber");
  // staff id, "any", or null. «Any available barber» is picked from the start, as in the widget (Dim, round 19),
  // unless the link asked for a barber; with «Любой специалист» off there is nobody to pick for the client
  const [barber, setBarber] = useState<string | null>(moving ? moving.staffId : asked ?? (catalog.anyStaff ? "any" : null));
  const [services, setServices] = useState<string[]>(moving ? moving.services : repeat ?? []);
  // a pencil on the details: what it changes, and the visit as it was (null: the usual path)
  const [edit, setEdit] = useState<Edit | null>(null);
  // the time step was opened because the chosen time does not fit the changed services: one line says so
  const [refit, setRefit] = useState(false);
  const [fitBusy, setFitBusy] = useState(false);
  const [fitError, setFitError] = useState(false);
  // «pick»: the barber ticked there (kept only by «Continue»), and who is free at the chosen time
  const [pickId, setPickId] = useState<string | null>(null);
  const [freeThen, setFreeThen] = useState<FreeThen | null>(null);
  const [freeError, setFreeError] = useState(false);
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveError, setMoveError] = useState("");
  const [avail, setAvail] = useState<Avail | null>(null);
  const [availError, setAvailError] = useState(false);
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [form, setForm] = useState({ name: "", phone: "+372 ", email: "", comment: "" });
  // the reminder's lead in minutes before the visit, null for none: the salon's own until the client picks another
  const leads = useMemo(() => reminderLeads(reminderMin), [reminderMin]);
  const [remind, setRemind] = useState<number | null>(reminderMin);
  const [consent, setConsent] = useState(false);
  // a computer (a fine pointer, a wide window): the reminder opens the page's own list
  const desk = useMedia(DESK_QUERY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [taken, setTaken] = useState<Tuple[] | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // «code»: the SMS code for a number the salon has not seen; the time is not held while it is typed
  const [codeTo, setCodeTo] = useState<CodeTo | null>(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [codeNote, setCodeNote] = useState(""); // «We sent a new code.»
  const [codeWrongs, setCodeWrongs] = useState(0); // wrong codes so far: one more empties the boxes
  const [codeRight, setCodeRight] = useState(false); // the tick, before the done screen
  const [codeCall, setCodeCall] = useState(false); // the line under the code asks to call the salon
  const [tick, setTick] = useState(0); // «Send again in 42 s»: now, once a second while the step is open
  const [codeAsking, setCodeAsking] = useState(false); // «Не пришло? Отправить SMS» on its way
  // the «Book» that asked for the code: «Send again» and «Confirm» send the same request with the same key
  const codeAsk = useRef<{ body: Record<string, unknown>; key: string } | null>(null);
  // the code step's form and its one input (drawn as four boxes); the code «Confirm» sent last, which its
  // fourth digit does not send again by itself; and «the fourth digit is in: send it»
  const codeForm = useRef<HTMLFormElement | null>(null);
  const codeInput = useRef<HTMLInputElement | null>(null);
  const codeTried = useRef("");
  const codeGo = useRef(false);
  const [done, setDone] = useState<Done | null>(null);
  const [asking, setAsking] = useState(false); // «Cancel this visit?» is open on the done screen: the tab waits
  const [remembered, setRemembered] = useState(false);
  const [mine, setMine] = useState<string | null>(kept?.url ?? null); // the latest visit's own link (by «Мои записи», /me/visit/<id>, for a client signed in)
  const [next, setNext] = useState<NextVisit | null>(kept); // that visit itself: «Ваш визит» on the first screen
  const [calMonth, setCalMonth] = useState<string | null>(null); // "YYYY-MM" the calendar shows
  const [monthOpen, setMonthOpen] = useState(true); // the whole month, or the chosen day's week alone
  const [closed, setClosed] = useState<Record<string, boolean>>({}); // «Morning» and the like, folded
  const [sheet, setSheet] = useState<Sheet>(null);
  // the salon's page, over whatever step is open
  const [about, setAbout] = useState(aboutFirst);
  // a barber's own page (the «i» on his row), over the step the same way: his staff id, or null
  const [profile, setProfile] = useState<string | null>(() => (profileFirst ? catalog.staff.find((s) => s.slug === profileFirst)?.id ?? null : null));
  // one of the two pages is open over the step
  const over = about || profile !== null;
  const [bar, setBar] = useState<0 | 1 | 2>(0); // the open page's top bar: clear, white, white with its name
  const [reviews, setReviews] = useState<SalonReviews | null>(null);
  const [reviewsBusy, setReviewsBusy] = useState(false);
  const [reviewsError, setReviewsError] = useState(false);
  // the reviews about the barber whose page is open, as far as they are shown
  const [hisReviews, setHisReviews] = useState<(SalonReviews & { id: string }) | null>(null);
  const [hisBusy, setHisBusy] = useState(false);
  const [hisError, setHisError] = useState(false);
  const hisAsked = useRef<string | null>(null);
  // «Оцените и напишите отзыв»: the stars tapped (0: the sheet is closed), and whether one went from here
  const [rateWith, setRateWith] = useState(0);
  const [reviewSent, setReviewSent] = useState(false);
  const closeReview = useCallback(() => setRateWith(0), []);
  const onReviewSent = useCallback(() => setReviewSent(true), []);
  // the page closed under an open sheet: the sheet goes with it
  if (!over && rateWith > 0) setRateWith(0);
  const aboutPushed = useRef(false); // the page has its own history entry: back closes it
  const profilePushed = useRef(false); // the same for a barber's page
  const overFrom = useRef<{ y: number; el: HTMLElement | null }>({ y: 0, el: null }); // where the step was, and what opened the page
  const reviewsAsked = useRef(false);
  const barRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const nameRef = useRef<HTMLHeadingElement | null>(null);
  const reviewsRef = useRef<HTMLElement | null>(null);
  const key = useRef("");
  const byeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // opened from the salon's website (its buttons add from=site, src/lib/from-site.ts): the tab closes by itself after booking
  const [fromSite, setFromSite] = useState(false);
  useEffect(() => {
    const { fromSite: marked, rest } = takeFromSite(window.location.href);
    try {
      if (marked) sessionStorage.setItem(FROM_SITE_KEY, "1");
      setFromSite(marked || sessionStorage.getItem(FROM_SITE_KEY) === "1");
    } catch {
      setFromSite(marked);
    }
    if (marked) window.history.replaceState(null, "", rest);
  }, []);

  useEffect(() => {
    if (!win) return;
    tellSite("ready");
    // the keys go to this page while the cursor is in it, so the website's window never hears «Esc»; a list open here takes it first
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("[role=listbox], [role=dialog]")) tellSite("close");
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [win]);

  const staffById = useMemo(() => new Map(catalog.staff.map((s) => [s.id, s])), [catalog.staff]);
  // the barbers as listed: a barber's own link (?b=) puts him first, right under «any», and the others keep
  // their order, as the widget does it (Dim, round 19); the barber remembered from last time stays in his place
  const listed = useMemo(() => {
    const first = asked ? catalog.staff.find((s) => s.id === asked) : null;
    return first ? [first, ...catalog.staff.filter((s) => s.id !== first.id)] : catalog.staff;
  }, [asked, catalog.staff]);
  // «Название локации при онлайн-записи» and «Логотип» («Настройки → Бренд»); the business's name and REMPIRE's mark until they are set
  const salonName = catalog.location.name.trim() || catalog.business.name;
  const salonLogo = catalog.location.logo;
  // another business with no logo yet: the first letter of its name, never REMPIRE's mark
  const markInitial = brand.isDefault ? "" : initialOf(salonName);
  const svcById = useMemo(() => new Map(catalog.services.map((s) => [s.id, s])), [catalog.services]);
  const can = useCallback((b: CatalogStaff, ids: string[]) => ids.every((id) => b.offers[id]), []);
  const priceOf = (b: CatalogStaff, ids: string[]) => ids.reduce((a, id) => a + (b.offers[id]?.[0] ?? 0), 0);
  const durOf = (b: CatalogStaff | null, ids: string[]) =>
    ids.reduce((a, id) => a + (b?.offers[id]?.[1] ?? svcById.get(id)?.durationMin ?? 0), 0);
  const capable = (ids: string[]) => catalog.staff.filter((b) => can(b, ids));

  /** The visit behind a link as it stands now; «over» when it is cancelled or past; null: no answer, so what is on the screen stays. */
  const visitNow = async (url: string): Promise<NextVisit | "over" | null> => {
    const r = await askNow(`/api/visit/${url.split("/").pop()}`);
    if (r?.status === 404) return "over";
    const j = r?.ok ? await r.json().catch(() => null) : null;
    if (!j) return null;
    const end = Date.parse(j.endsAt);
    if (["cancelled", "no_show", "done"].includes(j.status) || !(end > Date.now())) return "over";
    return { id: String(j.id), url, start: Date.parse(j.startsAt), end, staffId: String(j.staffId), services: Array.isArray(j.serviceIds) ? j.serviceIds.map(String) : [] };
  };
  /** «Ваш визит» as it stands now, on the screen and in the device's memory; another visit booked meanwhile is left alone. */
  const cardNow = async (url: string) => {
    const now = await visitNow(url);
    if (!now) return;
    const over = now === "over";
    setMine((m) => (over && m === url ? null : m));
    setNext((n) => (n && n.url !== url ? n : over ? null : now));
    try {
      const kept = JSON.parse(localStorage.getItem(VISIT) || "null")?.url;
      if (kept && kept !== url) return;
      if (over) localStorage.removeItem(VISIT);
      else localStorage.setItem(VISIT, JSON.stringify(now));
    } catch {
      /* private mode: nothing remembered */
    }
  };

  /**
   * A visit only this device remembers: asked about first, then shown. Shown first, a visit cancelled a moment
   * ago stood on the start until the answer came (Dim's recording, 30.12.2026). No answer: as remembered.
   */
  const recall = async (v: { id?: unknown; url: string; start?: unknown; end: number; staffId?: unknown; services?: unknown }) => {
    const now = await visitNow(v.url);
    if (now === "over") {
      try {
        if (JSON.parse(localStorage.getItem(VISIT) || "null")?.url === v.url) localStorage.removeItem(VISIT);
      } catch {
        /* private mode: nothing remembered */
      }
      return;
    }
    const known = now ?? (typeof v.start === "number" && typeof v.staffId === "string" && Array.isArray(v.services) ? { ...(typeof v.id === "string" && { id: v.id }), url: v.url, start: v.start, end: v.end, staffId: v.staffId, services: v.services.filter((id): id is string => typeof id === "string") } : null);
    setMine(v.url);
    if (known) setNext(known);
  };

  // a returning client on this device
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) || "null");
      if (saved && typeof saved.name === "string" && typeof saved.phone === "string") {
        setForm((f) => ({ ...f, name: saved.name, phone: saved.phone, email: typeof saved.email === "string" ? saved.email : "" }));
        setRemembered(true);
      }
      // the barber of last time, unless the link asked for one
      const l = JSON.parse(localStorage.getItem(LAST) || "null");
      // («anyone» only while the salon offers it: «Любой специалист», catalog.anyStaff); he takes the place of
      // the «any» picked from the start: nobody has tapped anything yet when this runs
      if (!asked && !moving && l && typeof l.barber === "string" && (l.barber === "any" ? catalog.anyStaff : staffById.has(l.barber))) setBarber(l.barber);
      // until the visit is over
      const v = JSON.parse(localStorage.getItem(VISIT) || "null");
      if (v && typeof v.url === "string" && VISIT_PATH.test(v.url) && typeof v.end === "number" && v.end > Date.now()) {
        // the server has just read this very visit (its cookie): the card is there, as the visit stands
        if (kept && kept.url.split("/").pop() === v.url.split("/").pop()) localStorage.setItem(VISIT, JSON.stringify({ ...kept, url: v.url }));
        else void recall(v);
      }
    } catch {
      /* private mode: nothing remembered */
    }
    // once, on arrival: the catalog does not change under the page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The page was left open and he is back (stay-fresh.tsx): the first screen's card, or the visit just booked, as it
  // stands now. The steps between are his to finish: nothing changes under them.
  const router = useRouter();
  const askedServer = useRef(false);
  const news = useVisitNews();
  useReturn(async () => {
    // changed on a page he now comes back from: at once, before this one is drawn (visit-news.tsx)
    const told = news()(moving ? moving.id : next?.id);
    if (moving) {
      // moved, then cancelled, and «back» to the times: there is nothing left to move, its page says so
      if (told === null) window.location.replace(inLang(moving.url, lang));
      return;
    }
    if (screen === "barber" && next && told !== undefined)
      flushSync(() => {
        if (!told) setMine(null);
        setNext(told && { ...next, start: told.start, end: told.end, staffId: told.staffId, services: told.services });
      });
    if (screen === "done" && done?.manageUrl) {
      // moved or cancelled by the salon meanwhile: the visit's own page says how it is
      const now = await visitNow(done.manageUrl);
      if (now && (now === "over" || now.start !== done.start || now.staffId !== done.staffId)) {
        // in a website's window that page does not open (src/lib/frame-policy.ts), and he changed it in the other tab: the window is done
        if (win) tellSite("close");
        else window.location.assign(inLang(done.manageUrl, lang));
      }
    } else if (screen === "barber" && next) {
      if (VISIT_PATH.test(next.url)) await cardNow(next.url);
      // the card of a client signed in is the server's to know; not once he has begun to choose
      else if (!services.length && (await askNow("/api/health", "HEAD"))) {
        askedServer.current = true;
        router.refresh();
      }
    }
  });
  useEffect(() => {
    if (!askedServer.current) return;
    askedServer.current = false;
    setMine(kept?.url ?? null);
    setNext(kept);
  }, [kept]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen]);
  // «Вы записаны» comes with the server's answer, not with a tap, and a real iPhone opened it at its bottom in two
  // bookings of three (iOS 26, 30 and 31.12.2026): the client saw the buttons, not that he is booked. To the top before
  // it is drawn, and again a moment later, until he touches the page. The step of 1 px: the phone may think it is there.
  useLayoutEffect(() => {
    if (screen !== "done") return;
    window.scrollTo(0, 0);
    const again = [50, 250, 600].map((ms) =>
      setTimeout(() => {
        window.scrollTo(0, 1);
        window.scrollTo(0, 0);
      }, ms),
    );
    const his = ["touchstart", "pointerdown", "wheel", "keydown"];
    const stop = () => {
      again.forEach(clearTimeout);
      his.forEach((e) => window.removeEventListener(e, stop));
    };
    his.forEach((e) => window.addEventListener(e, stop, { passive: true }));
    return stop;
  }, [screen]);

  useEffect(() => () => void (byeTimer.current && clearTimeout(byeTimer.current)), []);

  // the code step's countdown to «Send again»
  useEffect(() => {
    if (screen !== "code") return;
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [screen]);

  // the fourth digit typed or pasted: the code goes by itself, as «Confirm» sends it (Dim, 17.12.2026)
  useEffect(() => {
    if (!codeGo.current) return;
    codeGo.current = false;
    const f = codeForm.current;
    if (!f) return;
    if (typeof f.requestSubmit === "function") f.requestSubmit();
    else f.querySelector<HTMLButtonElement>("button[type=submit]")?.click();
  }, [code]);

  // A code that went by WhatsApp: ask where it stands every few seconds, until it arrived or its SMS went.
  // The server sends the SMS itself on the first ask past its wait, or once Meta says it failed.
  const codeWaiting = screen === "code" && codeTo?.via === "whatsapp" && !codeTo.sms && !codeTo.settled;
  const codeSentAt = codeTo?.sentAt;
  useEffect(() => {
    if (!codeWaiting) return;
    // askCode reads the request from a ref; a new code (sentAt) starts the asking again
    const id = setInterval(() => void askCode(false), CODE_POLL_MS);
    return () => clearInterval(id);
  }, [codeWaiting, codeSentAt]);

  // an open sheet: the page under it stays put, Escape closes it
  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSheet(null);
    const was = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = was;
      window.removeEventListener("keydown", onKey);
    };
  }, [sheet]);

  /* ---------- the salon's page, and a barber's ---------- */
  const openAbout = () => {
    overFrom.current = { y: window.scrollY, el: document.activeElement instanceof HTMLElement ? document.activeElement : null };
    setSheet(null);
    setAbout(true);
    if (!ABOUT_PATH.test(window.location.pathname)) {
      window.history.pushState(null, "", `${pathBase}/${lang}/about`);
      aboutPushed.current = true;
    }
  };

  // back: the entry it pushed goes, and the step is as it was; opened by its
  // own address, the booking start is under it
  const closeAbout = useCallback(() => {
    if (aboutPushed.current) {
      window.history.back(); // popstate below closes it
      return;
    }
    window.history.replaceState(null, "", `${pathBase}/${lang}${window.location.search}`);
    setAbout(false);
  }, [lang, pathBase]);

  // the «i» on a barber's row: his own page, opened and closed as the salon's is. Its address is
  // /{locale}/barber/{slug}, a pushed entry, so the phone's back closes it and a reload opens it again
  const openProfile = (id: string) => {
    const b = staffById.get(id);
    if (!b) return;
    overFrom.current = { y: window.scrollY, el: document.activeElement instanceof HTMLElement ? document.activeElement : null };
    setSheet(null);
    setProfile(id);
    if (!BARBER_PATH.test(window.location.pathname)) {
      window.history.pushState(null, "", `${pathBase}/${lang}/barber/${encodeURIComponent(b.slug)}`);
      profilePushed.current = true;
    }
  };

  const closeProfile = useCallback(() => {
    if (profilePushed.current) {
      window.history.back(); // popstate below closes it
      return;
    }
    window.history.replaceState(null, "", `${pathBase}/${lang}${window.location.search}`);
    setProfile(null);
  }, [lang, pathBase]);

  // the phone's back and forward: the address says which page is open, if any
  useEffect(() => {
    const onPop = () => {
      const path = window.location.pathname;
      const open = ABOUT_PATH.test(path);
      aboutPushed.current = open;
      setAbout(open);
      const slug = BARBER_PATH.exec(path)?.[2];
      let id: string | null = null;
      if (slug) {
        try {
          const want = decodeURIComponent(slug);
          id = catalog.staff.find((s) => s.slug === want)?.id ?? null;
        } catch {
          /* not an address of ours */
        }
      }
      profilePushed.current = id !== null;
      setProfile(id);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [catalog.staff]);

  // open: from the top; closed: the step where it was, and the button that opened it
  const overSeen = useRef(over);
  useLayoutEffect(() => {
    if (over === overSeen.current) return;
    overSeen.current = over;
    if (over) {
      window.scrollTo(0, 0);
      return;
    }
    window.scrollTo(0, overFrom.current.y);
    overFrom.current.el?.focus({ preventScroll: true });
    overFrom.current.el = null;
  }, [over]);

  // Escape closes it; the top bar turns white under the panel, and names the salon (or the barber) once the name is gone under it
  useEffect(() => {
    if (!over) return;
    const close = about ? closeAbout : closeProfile;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    const onScroll = () => {
      const h = barRef.current?.offsetHeight ?? 64;
      const name = nameRef.current?.getBoundingClientRect().bottom ?? Infinity;
      const panel = panelRef.current?.getBoundingClientRect().top ?? Infinity;
      setBar(name <= h ? 2 : panel <= h ? 1 : 0);
    };
    onScroll();
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      setBar(0);
    };
  }, [over, about, closeAbout, closeProfile]);

  // the salon's reviews: the first six when the page opens, six more on «Ещё отзывы»
  const loadReviews = useCallback(async (before?: string) => {
    setReviewsBusy(true);
    setReviewsError(false);
    try {
      const r = await fetch(`/api/salon/reviews?limit=${REVIEWS_STEP}${before ? `&before=${before}` : ""}${biz}`, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const j = (await r.json()) as SalonReviews;
      setReviews((was) => (before && was ? { rows: [...was.rows, ...j.rows.filter((x) => !was.rows.some((y) => y.id === x.id))], more: j.more } : j));
    } catch {
      setReviewsError(true);
    } finally {
      setReviewsBusy(false);
    }
  }, []);
  useEffect(() => {
    if (!about || reviewsAsked.current || catalog.location.reviewCount === 0) return;
    reviewsAsked.current = true;
    void loadReviews();
  }, [about, catalog.location.reviewCount, loadReviews]);

  // a barber's own reviews, the same way: six when his page opens, six more on «Ещё отзывы». An answer
  // that comes after another barber's page was opened is dropped
  const loadHisReviews = useCallback(async (staffId: string, before?: string) => {
    setHisBusy(true);
    setHisError(false);
    try {
      const r = await fetch(`/api/salon/reviews?staff=${staffId}&limit=${REVIEWS_STEP}${before ? `&before=${before}` : ""}${biz}`, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const j = (await r.json()) as SalonReviews;
      if (hisAsked.current !== staffId) return;
      setHisReviews((was) =>
        before && was && was.id === staffId
          ? { id: staffId, rows: [...was.rows, ...j.rows.filter((x) => !was.rows.some((y) => y.id === x.id))], more: j.more }
          : { id: staffId, rows: j.rows, more: j.more },
      );
    } catch {
      if (hisAsked.current === staffId) setHisError(true);
    } finally {
      if (hisAsked.current === staffId) setHisBusy(false);
    }
  }, []);
  useEffect(() => {
    if (!profile || hisAsked.current === profile) return;
    hisAsked.current = profile;
    setHisReviews(null);
    setHisError(false);
    setHisBusy(false);
    if ((staffById.get(profile)?.reviewCount ?? 0) > 0) void loadHisReviews(profile);
  }, [profile, staffById, loadHisReviews]);

  // free times for the current choice, a page of days at a time (src/lib/slot-pages.ts): the first two
  // months now, then a page more while no free day is found yet, or when the calendar goes past them
  const availKey = barber && services.length ? `${barber}|${services.join(",")}` : "";
  const wantsTimes = screen === "time" || screen === "details";
  const slotsUrl = (key: string, from: string | null) => {
    const [staff, ids] = key.split("|");
    const page = `days=${SLOT_PAGE}${from ? `&from=${from}` : ""}`;
    // a visit being moved asks by its own link: it does not stand in its own way
    return moving ? `/api/visit/${moving.token}/slots?${page}` : `/api/slots?services=${ids}&staff=${staff}&${page}${biz}`;
  };
  useEffect(() => {
    if (!availKey || !wantsTimes || avail?.key === availKey) return;
    const ctl = new AbortController();
    setAvailError(false);
    fetch(slotsUrl(availKey, null), { signal: ctl.signal, cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: SlotsPage) => setAvail({ key: availKey, offered: j.offered, days: j.days, next: j.next ?? null }))
      .catch((e) => {
        if ((e as Error).name !== "AbortError") setAvailError(true);
      });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availKey, wantsTimes, avail?.key]);

  const ready = avail && avail.key === availKey ? avail : null;
  const earliest = useMemo(() => ready?.days.find((d) => d.s.length)?.d ?? null, [ready]);
  const shownDay = day ?? earliest ?? ready?.days[0]?.d ?? null;
  // the month the calendar shows, and the last day it wants loaded: that month's end, or the day picked
  const shownMonth = calMonth ?? shownDay?.slice(0, 7) ?? null;
  const wantTo = [shownMonth ? monthEnd(shownMonth) : "", day ?? ""].reduce((a, b) => (b > a ? b : a), "");
  const more = ready && wantsTimes ? pageToAsk(ready.next, !!earliest, wantTo) : null;
  useEffect(() => {
    if (!more || !availKey) return;
    const ctl = new AbortController();
    const key = availKey;
    fetch(slotsUrl(key, more), { signal: ctl.signal, cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: SlotsPage) =>
        // after the days it has, once: a page that came for another choice, or twice, is left out
        setAvail((a) => (a && a.key === key && a.next === more ? { ...a, offered: a.offered || j.offered, days: [...a.days, ...j.days.filter((d) => d.d >= more)], next: j.next ?? null } : a)),
      )
      .catch((e) => {
        if ((e as Error).name !== "AbortError") setAvailError(true);
      });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [more, availKey]);

  // «pick» (the pencil on the details' barber): who of those doing the chosen services is free at the chosen
  // time. Each is asked for that one day, the way the time step would ask him, every time the screen opens
  const pickKey = screen === "pick" && slot && services.length ? `${slot.t}|${services.join(",")}` : "";
  useEffect(() => {
    if (!pickKey || !slot || freeThen?.key === pickKey) return;
    const ctl = new AbortController();
    const t = slot.t;
    setFreeError(false);
    Promise.all(capable(services).map((b) => freeAt(services, b.id, t, tz, biz, ctl.signal).then((x) => [b.id, x ? x[2] ?? 0 : null] as const)))
      .then((rows) => setFreeThen({ key: pickKey, by: Object.fromEntries(rows) }))
      .catch((e) => {
        if ((e as Error).name !== "AbortError") setFreeError(true);
      });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickKey, freeThen?.key]);
  const freeNow = freeThen && pickKey && freeThen.key === pickKey ? freeThen.by : null;

  /* ---------- formatting ---------- */
  const fmtTime = (ms: number) =>
    new Intl.DateTimeFormat(INTL[lang], { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }).format(ms);
  const wd = (d: string) => new Intl.DateTimeFormat(INTL[lang], { weekday: "short", timeZone: "UTC" }).format(dateOf(d)).replace(".", "");
  const dLong = (d: string) =>
    new Intl.DateTimeFormat(INTL[lang], { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(dateOf(d));

  /* ---------- who and how much ---------- */
  // a picked time names the barber only from the details on
  const late = screen === "details" || screen === "code" || screen === "done" || screen === "bye";
  const slotStaff = slot && late ? staffById.get(slot.staffId) ?? null : null;
  const assigned = slotStaff ?? (barber && barber !== "any" ? staffById.get(barber) ?? null : null);
  const extra = slotStaff ? slot?.extra ?? 0 : 0;
  const base = assigned ? priceOf(assigned, services) : 0;
  const who = () => {
    if (slotStaff && barber === "any") return `${slotStaff.name} (${c.firstFree})`;
    if (barber === "any") return c.anyBarber;
    return assigned?.name ?? "";
  };
  const priceNow = () => (assigned ? eur(base + extra) : euroRange(capable(services).map((b) => priceOf(b, services))));

  /* ---------- the reminder ---------- */
  // the leads whose reminder time is still LEAD_AHEAD_MS ahead or more for the chosen time (worked out
  // again when a pencil changes it); «no reminder» is always there
  const nowMs = Date.now();
  const okLeads = slot ? leads.filter((m) => slot.t - m * 60_000 - nowMs >= LEAD_AHEAD_MS) : leads;
  // the lead the visit is booked with: the one picked while it is offered, else the longest one offered;
  // none offered (the visit is very soon): the row is not shown and the salon's own goes, as before (its
  // time has passed, so the SMS goes at once, with the link to change or cancel). «No reminder» stays none
  const lead: number | null = remind === null ? null : okLeads.includes(remind) ? remind : okLeads.length ? okLeads[okLeads.length - 1] : reminderMin;
  const names = (ids: string[]) => ids.map((id) => pick(svcById.get(id)?.name, lang)).join(" + ");

  /* ---------- actions ---------- */
  const resetTime = () => {
    setDay(null);
    setSlot(null);
    setTaken(null);
    setCalMonth(null);
  };

  const switchLang = (l: Locale) => {
    setLang(l);
    setSheet(null);
    document.documentElement.lang = l;
    const rest = window.location.pathname.split("/").slice(pathBase ? 3 : 2).join("/");
    window.history.replaceState(null, "", `${pathBase}/${l}${rest ? `/${rest}` : ""}${window.location.search}`);
  };

  // another barber: the services he does not do drop out, and the times start over
  const pickBarber = (v: string) => {
    if (v === barber) return;
    resetTime();
    setBarber(v);
    if (v !== "any") {
      const b = staffById.get(v);
      setServices((s) => s.filter((id) => b?.offers[id]));
    }
  };

  // (the pencil on the details' services keeps the chosen time: «Continue» there checks that it still fits)
  const toggleService = (id: string) => {
    if (!edit) resetTime();
    setFitError(false);
    setServices((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  };

  /* ---------- the pencils of the details step ---------- */
  // one thing changes, and the details come straight back; the form is not touched on the way
  const startEdit = (what: Edit["what"]) => {
    if (!slot) return;
    setEdit({ what, was: { barber, services, day, slot, calMonth, taken } });
    setRefit(false);
    setFitError(false);
    if (what === "barber") {
      setPickId(slot.staffId);
      setFreeThen(null); // asked anew: a chair may have been taken since
      setFreeError(false);
      setScreen("pick");
    } else {
      setScreen(what);
    }
  };

  // «Back» on a step a pencil opened: the visit as it was when the pencil was pressed
  const cancelEdit = () => {
    if (!edit) return;
    const w = edit.was;
    setBarber(w.barber);
    setServices(w.services);
    setDay(w.day);
    setSlot(w.slot);
    setCalMonth(w.calMonth);
    setTaken(w.taken);
    setRefit(false);
    setFitError(false);
    setEdit(null);
    setScreen("details");
  };

  const backToDetails = () => {
    setRefit(false);
    setFitError(false);
    setEdit(null);
    setScreen("details");
  };

  // the booking starts over from the first step while a pencil's change is half made: the change is dropped,
  // and the time with it (it was chosen for other services)
  const dropEdit = () => {
    if (edit) resetTime();
    setEdit(null);
    setRefit(false);
    setFitError(false);
  };

  // «Continue» on the services a pencil opened: the chosen time stays when it still fits them for the
  // barber (asked the way the time step asks); only when it does not, the time step opens and says why
  const confirmServices = async () => {
    if (!edit || !slot || !barber || !services.length || fitBusy) return;
    const was = edit.was.services;
    if (was.length === services.length && was.every((id) => services.includes(id))) {
      // nothing changed: as they were, in the order they were
      setServices(was);
      backToDetails();
      return;
    }
    setFitBusy(true);
    setFitError(false);
    try {
      // «anyone»: the barber the details show stays while he does the new services at that time; asked
      // as «anyone» again, the first free one could be another (and the booking sends him as preferStaffId)
      const shown = barber === "any" ? staffById.get(slot.staffId) : undefined;
      const his = shown && can(shown, services) ? await freeAt(services, shown.id, slot.t, tz, biz) : null;
      const x = his ?? (await freeAt(services, barber, slot.t, tz, biz));
      if (x) {
        setSlot({ t: x[0], staffId: x[1], extra: x[2] ?? 0 });
        setTaken(null);
        key.current = newKey();
        backToDetails();
      } else {
        // the day stays open on the time step: its other times are the nearest ones
        setSlot(null);
        setTaken(null);
        setRefit(true);
        setScreen("time");
      }
    } catch {
      setFitError(true);
    } finally {
      setFitBusy(false);
    }
  };

  // «Back» on the time step that opened because the time did not fit: the services again, the time as it was
  const backToServices = () => {
    if (!edit) return;
    setDay(edit.was.day);
    setSlot(edit.was.slot);
    setCalMonth(edit.was.calMonth);
    setTaken(edit.was.taken);
    setRefit(false);
    setScreen("services");
  };

  // «Continue» on the barbers a pencil opened: the barber ticked there, at the same time, with his price.
  // Always the client's own choice now: the one «anyone» gave, ticked, is pinned too, not left as «anyone»
  // (and so is the one chosen by «Choose this barber» on his page opened from there: it ticks him here)
  const confirmBarber = () => {
    if (!slot || !pickId) return;
    const x = freeNow?.[pickId];
    if (pickId !== slot.staffId) {
      if (x == null) return; // not free then: his row cannot be ticked, and this is not reached
      setBarber(pickId);
      setSlot({ t: slot.t, staffId: pickId, extra: x });
      setTaken(null);
      key.current = newKey();
    } else if (barber !== pickId) {
      setBarber(pickId);
      key.current = newKey();
    }
    backToDetails();
  };

  const pickDay = (d: string) => {
    setDay(d);
    setSlot(null);
    setTaken(null);
    setMoveError(""); // «just taken» was about the time before
    setCalMonth(d.slice(0, 7));
  };

  const pickSlot = (d: string, [t, staffId, x = 0]: Tuple) => {
    setDay(d);
    setSlot({ t, staffId, extra: x });
    setTaken(null);
    setMoveError("");
    setFormError("");
    key.current = newKey();
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (submitting || !slot || taken) return;
    const errs: Record<string, string> = {};
    if (!form.name.trim()) errs.name = c.errName;
    if (form.phone.replace(/\D/g, "").length < 7) errs.phone = c.errPhone;
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) errs.email = c.errEmail;
    if (!consent) errs.consent = c.errConsent;
    setErrors(errs);
    setFormError("");
    if (Object.keys(errs).length) {
      document.getElementById(`f-${Object.keys(errs)[0]}`)?.focus();
      return;
    }
    codeAsk.current = {
      key: key.current,
      body: {
        serviceIds: services,
        staffId: barber === "any" ? null : barber,
        // «anyone»: the barber the details show, booked first while he is still free (src/lib/booking.ts)
        preferStaffId: barber === "any" ? slot.staffId : null,
        startsAt: new Date(slot.t).toISOString(),
        // the price the client saw: the server books it or says the time is gone
        extraCents: slot.extra,
        name: form.name,
        phone: form.phone,
        email: form.email || null,
        comment: form.comment || null,
        locale: lang,
        // the lead in the details' list, in minutes before the visit (one still ahead, or the salon's own
        // when none is: see `lead`); null: no reminder
        reminderMin: lead,
      },
    };
    await post("book");
  };

  // The code step (src/lib/booking-code.ts): «Confirm» sends the «Book» again with the code typed
  const confirmCode = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (submitting) return;
    if (code.length !== 4) {
      setCodeError(codeTo?.via === "whatsapp" && !codeTo.sms ? c.codeEmptyWa : c.codeEmpty);
      document.getElementById("f-code")?.focus();
      return;
    }
    codeTried.current = code;
    await post("confirm");
  };
  // «Send again»: the same «Book» without a code; a new code replaces the old one
  const resendCode = () => {
    if (submitting || !codeTo || codeTo.resendAt > Date.now()) return;
    void post("resend");
  };
  /**
   * Where the WhatsApp code stands (POST /api/bookings/code); `sms`: «Не пришло? Отправить SMS», the same code
   * by SMS now. Its SMS gone: the step says so. No live code any more: it no longer works, «Send again».
   */
  const askCode = async (sms: boolean) => {
    const ask = codeAsk.current;
    if (!ask) return;
    if (sms) setCodeAsking(true);
    try {
      const res = await fetch(`/api/bookings/code${biz.replace("&", "?")}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": ask.key },
        body: JSON.stringify({ phone: ask.body.phone, ...(sms ? { sms: true } : {}) }),
      });
      const j = await res.json().catch(() => ({}));
      if (res.status === 404) {
        setCodeTo((t) => (t ? { ...t, resendAt: 0, settled: true } : t));
        setCodeError(c.codeExpired);
        return;
      }
      if (!res.ok) {
        if (sms) setCodeError(c.errGeneric);
        return;
      }
      if (j.sms === true) {
        // its SMS went (asking stops with it, so this is said once)
        setCodeTo((t) => (t ? { ...t, sms: true } : t));
        setCodeNote(c.codeSmsSent);
      } else if (j.status === "delivered" || j.status === "read") setCodeTo((t) => (t ? { ...t, settled: true } : t));
      else if (sms) setCodeError(c.errGeneric);
    } catch {
      if (sms) setCodeError(c.errGeneric);
    } finally {
      if (sms) setCodeAsking(false);
    }
  };
  // «Change number»: the details as they were typed
  const changeNumber = () => {
    sms.stop();
    setCodeError("");
    setCodeNote("");
    setCodeCall(false);
    setScreen("details");
  };

  /**
   * «Book», and the code step's «Confirm» and «Send again» after it: one request, the same body and key
   * each time. The answer says where to go: the visit booked, the code step (a code went), the details
   * (the time was taken meanwhile: the usual alternatives), or a line on the step it came from.
   */
  const post = async (why: "book" | "confirm" | "resend") => {
    const ask = codeAsk.current;
    if (!ask) return;
    const onCode = why !== "book";
    setSubmitting(true);
    if (onCode) {
      setCodeError("");
      setCodeNote("");
      setCodeCall(false);
    }
    // a code may go to this number now: the phone waits for its SMS before it is sent
    if (why !== "confirm") sms.listen();
    let sent = false;
    try {
      const res = await fetch(`/api/bookings${biz.replace("&", "?")}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": ask.key },
        body: JSON.stringify(why === "confirm" ? { ...ask.body, code } : ask.body),
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok && j.visit) {
        const start = Date.parse(j.visit.startsAt);
        const end = Date.parse(j.visit.endsAt);
        try {
          localStorage.setItem(STORE, JSON.stringify({ name: form.name.trim(), phone: form.phone.trim(), email: form.email.trim() }));
          if (barber) localStorage.setItem(LAST, JSON.stringify({ barber, services }));
          if (j.manageUrl) localStorage.setItem(VISIT, JSON.stringify({ id: j.visit.id, url: j.manageUrl, start, end, staffId: j.visit.staffId, services }));
        } catch {
          /* not remembered: fine */
        }
        if (j.manageUrl) {
          setMine(j.manageUrl);
          setNext({ id: j.visit.id, url: j.manageUrl, start, end, staffId: j.visit.staffId, services });
        }
        // what the done screen promises: the reminder at its time, an SMS in a few minutes when that time
        // has passed (the planner sends it at once while the visit is more than SMS_NONE_WITHIN_MS away), or none
        const booked = typeof ask.body.reminderMin === "number" ? ask.body.reminderMin : null;
        const now = Date.now();
        const sms = booked === null ? null : start - booked * 60_000 >= now ? "at" : start - now > SMS_NONE_WITHIN_MS ? "soon" : null;
        // booked for soon: its page would ask to call the salon first, or leave it to the salon; so does this screen
        const change = start - now < cutoffHours * 3_600_000 ? "call" : isLate(start, { late_change_min: lateMin }, now) ? "late" : "ok";
        if (why === "confirm") {
          setCodeRight(true);
          await rightShown();
        }
        setAsking(false);
        setDone({ start, end, staffId: j.visit.staffId, totalCents: j.visit.totalCents, extraCents: j.visit.extraCents ?? 0, manageUrl: j.manageUrl, lead: booked, sms, change });
        setSlot({ t: start, staffId: j.visit.staffId, extra: j.visit.extraCents ?? 0 });
        setAvail(null); // the chair is taken now
        setCodeTo(null);
        setCode("");
        setCodeRight(false);
        setScreen("done");
      } else if (res.status === 202 && j.code === "sent") {
        // a code went to the number: the step opens (or a new one replaced it); never a name or the card
        sent = true;
        const now = Date.now();
        setCodeTo({
          to: typeof j.to === "string" ? j.to : "",
          resendAt: now + Math.max(0, Number(j.resendIn) || 0) * 1000,
          via: j.via === "whatsapp" ? "whatsapp" : "sms",
          sentAt: now,
          sms: false,
          settled: false,
        });
        setTick(now);
        setCode("");
        codeTried.current = "";
        if (why === "resend") setCodeNote(c.codeResent);
        else if (why === "book") {
          setCodeError("");
          setCodeNote("");
          setCodeCall(false);
          setScreen("code");
        }
      } else if (res.status === 409 && j.error === "slot_taken") {
        // taken while the code was typed: the details again, with the nearest times, as always
        setTaken(j.alternatives ?? []);
        setAvail(null);
        if (onCode) setScreen("details");
      } else if (res.status === 422 && (j.error === "phone_unreachable" || j.error === "phone_country")) {
        // no code can go to this number (the provider refused it, or its country): nothing booked; the
        // details, the line under the number, and the salon's phone
        setErrors({ phone: j.error === "phone_country" ? c.codeCountry : c.codeNoSms });
        if (onCode) changeNumber();
        requestAnimationFrame(() => document.getElementById("f-phone")?.focus());
      } else if (onCode) {
        if (j.error === "code_wrong") {
          setCodeError(c.codeWrong(Number(j.left) || 0));
          setCodeWrongs((n) => n + 1);
        } else if (j.error === "code_expired") {
          setCodeError(c.codeExpired);
          setCodeTo((t) => (t ? { ...t, resendAt: 0 } : t));
        } else if (j.error === "code_tries" || j.error === "code_limit" || j.error === "code_cap" || res.status === 429) {
          setCodeError(j.error === "code_tries" ? c.codeTries : j.error === "code_limit" ? c.codeLimit : j.error === "code_cap" ? c.codeCap : c.errTooMany);
          setCodeCall(true);
        } else setCodeError(c.errGeneric);
      } else if (res.status === 422 && j.field && ["name", "phone", "email"].includes(j.field)) {
        setErrors({ [j.field]: j.field === "name" ? c.errName : j.field === "phone" ? c.errPhone : c.errEmail });
      } else if (res.status === 429) {
        // too many codes for this number or address, or the salon's codes for the day used up: no code,
        // no visit; the salon books by phone
        setFormError(j.error === "code_limit" ? c.codeLimit : j.error === "code_cap" ? c.codeCap : c.errTooMany);
      } else {
        setFormError(c.errGeneric);
      }
    } catch {
      if (onCode) setCodeError(c.errGeneric);
      else setFormError(c.errGeneric);
    } finally {
      if (why !== "confirm" && !sent) sms.stop();
      setSubmitting(false);
    }
  };
  // the code the phone read from the SMS goes as his fourth digit does
  const sms = useSmsCode(screen === "code" && !!codeTo && !submitting, (typed) => {
    setCodeError("");
    setCodeNote("");
    codeGo.current = true;
    setCode(typed);
  });

  // the visit moves to the picked time; then its own page says so
  const moveVisit = async () => {
    if (!moving || !slot || moveBusy) return;
    setMoveBusy(true);
    setMoveError("");
    try {
      const res = await fetch(`/api/visit/${moving.token}/move`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startsAt: new Date(slot.t).toISOString(), extraCents: slot.extra }),
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok) {
        try {
          const v = JSON.parse(localStorage.getItem(VISIT) || "null");
          if (v && typeof v.url === "string" && j.startsAt && j.endsAt) localStorage.setItem(VISIT, JSON.stringify({ ...v, start: Date.parse(j.startsAt), end: Date.parse(j.endsAt) }));
        } catch {
          /* not remembered: the visit's page knows */
        }
        window.location.assign(`${inLang(moving.url, lang)}?moved=1`);
        return;
      }
      if (res.status === 409 && j.error === "slot_taken") {
        setSlot(null);
        setAvail(null);
        setMoveError(c.taken);
      } else if (res.status === 409 || res.status === 404) {
        setMoveError(c.moveGone);
      } else if (res.status === 429) {
        setMoveError(c.errTooMany);
      } else {
        setMoveError(c.errGeneric);
      }
    } catch {
      setMoveError(c.errGeneric);
    }
    setMoveBusy(false);
  };

  // «Book again»: the same barber and services, another time
  const again = () => {
    resetTime();
    setDone(null);
    setRemembered(true);
    setScreen("time");
  };

  // the start, as a client who just arrived: the visit just booked is on it
  const home = () => {
    if (byeTimer.current) clearTimeout(byeTimer.current);
    byeTimer.current = null;
    resetTime();
    setDone(null);
    setServices([]);
    setRemembered(true);
    setScreen("barber");
  };

  // the end of a tab the website opened: the browser closes it where it lets a page do that (a tab that
  // moved through no other page); otherwise, a moment later, back to the website, or the start without one
  const finish = () => {
    if (byeTimer.current) clearTimeout(byeTimer.current);
    byeTimer.current = null;
    if (win) return tellSite("close");
    window.close();
    const site = websiteUrl(catalog.location.website);
    byeTimer.current = setTimeout(() => {
      byeTimer.current = null;
      if (site) window.location.assign(site);
      else home();
    }, 400);
  };

  // the calendar opens, or its file downloads; then the goodbye, and the start again by itself
  const addedToCalendar = () => {
    if (byeTimer.current) clearTimeout(byeTimer.current);
    byeTimer.current = setTimeout(() => setScreen("bye"), 700);
  };
  // The goodbye's seconds count only while he looks at it. The calendar is another app and he comes back from it:
  // counted meanwhile, the goodbye was over at once, and with it «add it again» when the calendar had not taken
  // the visit (Dim's recording, 30.12.2026: Google Calendar, opened for the first time that day)
  const leaveRef = useRef(home);
  useEffect(() => {
    leaveRef.current = fromSite || win ? finish : home;
  });
  useEffect(() => {
    if (screen !== "bye") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const count = () => {
      clearTimeout(timer);
      if (document.visibilityState === "visible") timer = setTimeout(() => leaveRef.current(), BYE_MS);
    };
    count();
    document.addEventListener("visibilitychange", count);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", count);
    };
  }, [screen]);

  // the visit is booked in a tab the website opened: the tab closes by itself once the client has been still
  // for SITE_CLOSE_MS; a tap or a key starts the wait again, so it never closes under a hand that is busy
  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  });
  useEffect(() => {
    if (screen !== "done" || !(fromSite || win) || asking) return;
    let timer = setTimeout(() => finishRef.current(), SITE_CLOSE_MS);
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => finishRef.current(), SITE_CLOSE_MS);
    };
    // a mouse wheel and a trackpad press nothing: only the page's own scroll says that somebody is reading
    const signs = ["pointerdown", "keydown", "wheel", "scroll"] as const;
    for (const s of signs) window.addEventListener(s, wait, { capture: true, passive: true });
    return () => {
      clearTimeout(timer);
      for (const s of signs) window.removeEventListener(s, wait, { capture: true });
    };
  }, [screen, fromSite, win, asking]);

  /* ---------- pieces ---------- */
  const face = (s: CatalogStaff) =>
    // eslint-disable-next-line @next/next/no-img-element
    s.photoUrl ? <img src={s.photoUrl} alt="" width={96} height={96} decoding="async" style={(win && closeUp(s.photoUrl)) || undefined} /> : s.name.slice(0, 2).toUpperCase();
  const myLink = mine ? inLang(mine, lang) : null;
  const roleOf = (s: CatalogStaff) => pick(s.role, lang) || c.barberK;

  // the average of the barber's reviews on show (src/lib/reviews.ts): whole stars, as the widget draws
  // them, and the count; a barber with no review shows nothing. A screen reader hears «4,9 из 5».
  const ratedOf = (s: CatalogStaff) =>
    c.rated(new Intl.NumberFormat(INTL[lang], { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(s.rating ?? 0));
  const stars = (s: CatalogStaff) =>
    s.rating == null || s.reviewCount === 0 ? null : (
      <span className="stars" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((n) => (
          <StarIcon key={n} on={n <= Math.round(s.rating ?? 0)} />
        ))}
        <span className="tiny">{c.nReviews(s.reviewCount)}</span>
      </span>
    );

  const langBtn = (
    <button type="button" className="rbtn" aria-label={`${c.lang}: ${lang.toUpperCase()}`} onClick={() => setSheet({ kind: "lang" })}>
      {lang.toUpperCase()}
    </button>
  );

  const header = (back?: () => void) =>
    win ? (
      winHeader(back)
    ) : (
      <header className="hd">
        {back ? (
          <button type="button" className="rbtn" aria-label={c.back} onClick={back}>
            <ChevronIcon dir="left" />
          </button>
        ) : (
          <span className="hd-gap" />
        )}
        <LogoMark src={salonLogo} alt={salonName} initial={markInitial} />
        <button type="button" className="hd-co" onClick={openAbout}>
          <b>
            {salonName}
            <ChevronIcon size={20} />
          </b>
          <span className="sub">{catalog.location.address}</span>
        </button>
        {langBtn}
      </header>
    );

  /** In a website's window: back, the barber chosen there, and the cross. */
  const winHeader = (back?: () => void) => {
    const s = barber && barber !== "any" ? staffById.get(barber) : done ? staffById.get(done.staffId) : undefined;
    return (
      <header className="hd win-hd">
        {back ? (
          <button type="button" className="rbtn" aria-label={c.back} onClick={back}>
            <ChevronIcon dir="left" />
          </button>
        ) : (
          <span className="hd-gap" />
        )}
        {s ? <span className="ava">{face(s)}</span> : <LogoMark src={salonLogo} alt={salonName} initial={markInitial} />}
        <span className="hd-co">
          <b>{s?.name ?? salonName}</b>
          <span className="sub">{s ? roleOf(s) : catalog.location.address}</span>
        </span>
        <button type="button" className="rbtn win-x" aria-label={c.close} onClick={() => tellSite("close")}>
          <CrossIcon size={18} />
        </button>
      </header>
    );
  };

  const cta = (label: React.ReactNode, onClick: () => void, disabled = false) => (
    <div className="cta">
      <div className="cta-in">
        {/* a new button per screen: reusing one would let a tap on «Continue» land on the next screen's button */}
        <button key={`go-${screen}`} type="button" className="btn btn-primary" disabled={disabled} onClick={onClick}>
          {label}
        </button>
      </div>
    </div>
  );

  // the «i» on a barber's row, on every row (Dim, round 19): his own page
  const infoBtn = (s: CatalogStaff) => (
    <button type="button" className="info-btn" aria-label={c.about(s.name)} onClick={() => openProfile(s.id)}>
      <span>
        <InfoIcon />
      </span>
    </button>
  );

  /** The visit as chosen or as booked: who, when, what, how much. Pencils only while it can still change. */
  const summary = (pencils: boolean) => {
    if (!slot) return null;
    const start = done?.start ?? slot.t;
    const mins = done ? Math.round((done.end - done.start) / 60_000) : durOf(assigned, services);
    const end = done?.end ?? start + mins * 60_000;
    const x = done?.extraCents ?? extra;
    return (
      <>
        <div className="sum-row">
          <span className="ava">{assigned ? face(assigned) : <PeopleIcon />}</span>
          <span className="cell-txt">
            <span>{who()}</span>
            <span className="sub">{assigned ? roleOf(assigned) : c.anyRole}</span>
          </span>
          {pencils && (
            <button type="button" className="pencil" aria-label={c.editBarber} onClick={() => startEdit("barber")}>
              <PencilIcon />
            </button>
          )}
        </div>
        <div className="sum-row">
          <span className="sum-ico">
            <DayIcon />
          </span>
          <span className="cell-txt">
            <span className="sub">{cap(dLong(localParts(start, tz).date))}</span>
            <span>
              {fmtTime(start)} — {fmtTime(end)}
            </span>
          </span>
          {pencils && (
            <button type="button" className="pencil" aria-label={c.editTime} onClick={() => startEdit("time")}>
              <PencilIcon />
            </button>
          )}
        </div>
        {/* on the details «Услуги» is a small label inside the card (board 19); the booked screen keeps its header */}
        <div className={`sum-h${pencils ? " small" : ""}`}>
          <h2 className={pencils ? "sum-lb" : "t2"}>{c.services}</h2>
          <span className="sub">{duration(mins, c)}</span>
          {pencils && (
            <button type="button" className="pencil" aria-label={c.editServices} onClick={() => startEdit("services")}>
              <PencilIcon />
            </button>
          )}
        </div>
        {services.map((id) => (
          <div className="sum-svc" key={id}>
            <span>
              <span>{pick(svcById.get(id)?.name, lang)}</span>
              <span className="sub">{duration(assigned?.offers[id]?.[1] ?? svcById.get(id)?.durationMin ?? 0, c)}</span>
            </span>
            <b>{assigned ? eur(assigned.offers[id]?.[0] ?? 0) : ""}</b>
          </div>
        ))}
        {/* special time's extra: an add-on under the services, not a second service (board 19) */}
        {x > 0 && (
          <div className="sum-add">
            <span className="sum-add-pl">
              <PlusIcon />
            </span>
            <span>
              <span className="sum-add-t">{c.extraName}</span>
              <span className="sub">{c.extraWhy}</span>
            </span>
            <b>+{eur(x)}</b>
          </div>
        )}
        <div className="sum-total">
          <span>{c.total}</span>
          <span>{eur(done?.totalCents ?? base + x)}</span>
        </div>
      </>
    );
  };

  // one free time; on special time its extra is on the chip
  const slotBtn = (d: string, x: Tuple) => {
    const [t, , add = 0] = x;
    return (
      <button
        key={t}
        type="button"
        className="slot"
        // the time the visit has now is no move
        disabled={moving?.start === t}
        aria-pressed={slot?.t === t}
        aria-label={add > 0 ? `${fmtTime(t)}, ${c.special}, +${eur(add)}` : undefined}
        onClick={() => pickSlot(d, x)}
      >
        <span>{fmtTime(t)}</span>
        {add > 0 && <small>+{eur(add)}</small>}
      </button>
    );
  };

  /* ---------- screens ---------- */
  /** The visit this device booked and still has ahead: when, with whom, and the way to change it. */
  const nextVisit = () => {
    if (!next || !myLink) return null;
    const what = [staffById.get(next.staffId)?.name, names(next.services.filter((id) => svcById.has(id)))].filter(Boolean).join(", ");
    return (
      <a className="next" href={myLink}>
        <span className="tiny">{c.yourVisit}</span>
        <b>
          {cap(dLong(localParts(next.start, tz).date))}, {fmtTime(next.start)}
        </b>
        {what && <span className="sub">{what}</span>}
        <span className="lk">{c.changeCancel}</span>
      </a>
    );
  };

  const barberScreen = () => (
    <>
      <div className="hero">
        <a className="rbtn hero-me" href={`${pathBase}/${lang}/me`} aria-label={c.me.title}>
          <PersonIcon size={24} />
        </a>
        {langBtn}
        <div className="hero-panel">
          <LogoMark size={80} src={salonLogo} alt={salonName} initial={markInitial} />
          <h1 className="t1">
            <button type="button" className="hero-co" onClick={openAbout}>
              {salonName}
              <ChevronIcon width={2.4} />
            </button>
          </h1>
          <p className="sub">{catalog.location.address}</p>
        </div>
      </div>
      {nextVisit()}
      <div className="cells" role="radiogroup" aria-label={c.barber}>
        {/* «Любой специалист» in the salon's settings («Настройки → Онлайн-запись»): off, the barbers alone */}
        {catalog.anyStaff && (
          <div className="cell">
            <button type="button" className="cell-main mid" role="radio" aria-checked={barber === "any"} onClick={() => pickBarber("any")}>
              <span className="ava">
                <PeopleIcon />
              </span>
              <span>{c.anyBarber}</span>
              <span className="radio" />
            </button>
          </div>
        )}
        {listed.map((s) => {
          return (
            <div key={s.id} className="cell has-info">
              <button
                type="button"
                className="cell-main"
                role="radio"
                aria-checked={barber === s.id}
                aria-label={s.rating != null && s.reviewCount > 0 ? `${s.name}, ${roleOf(s)}, ${ratedOf(s)}, ${c.nReviews(s.reviewCount)}` : `${s.name}, ${roleOf(s)}`}
                onClick={() => pickBarber(s.id)}
              >
                <span className="ava">{face(s)}</span>
                <span className="cell-txt">
                  <span>{s.name}</span>
                  <span className="sub">{roleOf(s)}</span>
                  {stars(s)}
                </span>
                <span className="radio" />
              </button>
              {infoBtn(s)}
            </div>
          );
        })}
      </div>
    </>
  );

  /**
   * The pencil on the details' barber: who does the chosen services, each at his own price for them; a
   * barber who is not free at the chosen time is grey and cannot be ticked. «Continue» keeps the one ticked.
   */
  const pickScreen = () => {
    if (!slot) return null;
    const list = listed.filter((b) => can(b, services));
    return (
      <>
        <h1 className="t1 pg-title">{c.chooseBarber}</h1>
        {freeError ? (
          <p className="alert stack" role="alert">
            {c.errGeneric}
          </p>
        ) : !freeNow ? (
          <p className="wait" role="status">
            {c.loading}
          </p>
        ) : (
          <div className="cells" role="radiogroup" aria-label={c.barber}>
            {list.map((s) => {
              const x = freeNow[s.id];
              const free = x != null;
              const price = eur(priceOf(s, services) + (x ?? 0));
              const said = [s.name, roleOf(s), ...(s.rating != null && s.reviewCount > 0 ? [ratedOf(s), c.nReviews(s.reviewCount)] : []), price, ...(free ? [] : [c.busyThen])];
              return (
                <div key={s.id} className={`cell has-info${free ? "" : " off"}`}>
                  <button type="button" className="cell-main" role="radio" aria-checked={pickId === s.id} aria-label={said.join(", ")} disabled={!free} onClick={() => setPickId(s.id)}>
                    <span className="ava">{face(s)}</span>
                    <span className="cell-txt">
                      <span>{s.name}</span>
                      <span className="sub">{roleOf(s)}</span>
                      {stars(s)}
                      <span className="cell-price">{price}</span>
                      {!free && <span className="tiny">{c.busyThen}</span>}
                    </span>
                    <span className="radio" />
                  </button>
                  {infoBtn(s)}
                </div>
              );
            })}
          </div>
        )}
      </>
    );
  };

  // its bottom bar, as the services' one: how many services, how long and how much with the barber ticked
  const pickBar = () => {
    const b = pickId ? staffById.get(pickId) ?? null : null;
    const x = b ? freeNow?.[b.id] ?? (b.id === slot?.staffId ? slot.extra : 0) : 0;
    return (
      <div className="basket">
        <div className="basket-in">
          <div className="basket-row">
            <span>{c.nServices(services.length)}</span>
            <span className="tiny">{duration(durOf(b, services), c)}</span>
            <span className="pr">{b ? eur(priceOf(b, services) + x) : ""}</span>
          </div>
          <button key="go-pick" type="button" className="btn btn-primary" disabled={!b || !freeNow} onClick={confirmBarber}>
            {c.cont}
          </button>
        </div>
      </div>
    );
  };

  const servicesScreen = () => {
    const b = barber && barber !== "any" ? staffById.get(barber) ?? null : null;
    const list = b ? catalog.services.filter((s) => b.offers[s.id]) : catalog.services.filter((s) => catalog.staff.some((x) => x.offers[s.id]));
    return (
      <>
        <h1 className="t1 pg-title">{c.chooseServices}</h1>
        <div className="svcs">
          {list.map((s) => {
            const on = services.includes(s.id);
            // «anyone»: a service nobody does together with the ones picked cannot be added
            const possible = on || !!b || capable([...services, s.id]).length > 0;
            const price = b ? eur(b.offers[s.id][0]) : euroRange(catalog.staff.filter((x) => x.offers[s.id]).map((x) => x.offers[s.id][0]));
            return (
              <button key={s.id} type="button" className="svc" role="checkbox" aria-checked={on} disabled={!possible} onClick={() => toggleService(s.id)}>
                <span className="svc-txt">
                  <span>{pick(s.name, lang)}</span>
                  <span className="sub">{duration(b ? b.offers[s.id][1] : s.durationMin, c)}</span>
                  <span className="svc-price">{price}</span>
                </span>
                <span className="check">
                  <CheckIcon size={14} width={3.2} />
                </span>
              </button>
            );
          })}
        </div>
      </>
    );
  };

  const basket = () => (
    <div className="basket">
      <div className="basket-in">
        <div className="basket-row">
          <span>{c.nServices(services.length)}</span>
          <span className="tiny">{duration(durOf(assigned, services), c)}</span>
          <span className="pr">{priceNow()}</span>
        </div>
        {fitError && (
          <p className="alert" role="alert">
            {c.errGeneric}
          </p>
        )}
        {/* opened by the details' pencil, «Continue» goes back there when the chosen time still fits (confirmServices) */}
        <button key="go-services" type="button" className="btn btn-primary" disabled={fitBusy} onClick={edit ? () => void confirmServices() : () => setScreen("time")}>
          {c.cont}
          <span className="badge">{services.length}</span>
        </button>
      </div>
    </div>
  );

  const timeScreen = () => {
    if (availError) return <p className="alert stack">{c.errGeneric}</p>;
    // (no free day in the days loaded, and more to come: the next page is on its way)
    if (!ready || (!earliest && ready.next)) {
      return (
        <p className="wait" role="status">
          {c.loading}
        </p>
      );
    }
    if (!earliest) {
      const name = barber && barber !== "any" ? staffById.get(barber)?.name ?? "" : salonName;
      return (
        <div className="empty">
          <p className="t2">{c.noneAhead(name, horizonDays)}</p>
          {barber !== "any" && catalog.anyStaff && (
            <button type="button" className="btn btn-primary" onClick={() => pickBarber("any")}>
              {c.anyoneInstead}
            </button>
          )}
          {catalog.location.phone && (
            <a className="btn btn-soft" href={`tel:${catalog.location.phone.replace(/\s/g, "")}`}>
              {c.callSalon}
            </a>
          )}
        </div>
      );
    }
    const byDate = new Map(ready.days.map((d) => [d.d, d]));
    const current = byDate.get(shownDay ?? "") ?? ready.days[0];
    const today = localParts(Date.now(), tz).date;

    // the month, Monday first, with the days around it that fill its weeks. A month past the days loaded
    // is shown as soon as it is picked; its days come with the next page (`more`, above)
    const months = [...new Set(ready.days.map((d) => d.d.slice(0, 7)))];
    const month = calMonth && (months.includes(calMonth) || (ready.next && calMonth > months[months.length - 1])) ? calMonth : current.d.slice(0, 7);
    const hasPrev = month > months[0];
    const hasNext = months.some((m) => m > month) || !!ready.next;
    const [cy, cm] = month.split("-").map(Number);
    const first = Date.UTC(cy, cm - 1, 1);
    const lead = (new Date(first).getUTCDay() + 6) % 7;
    const inMonth = new Date(Date.UTC(cy, cm, 0)).getUTCDate();
    const rows = Math.ceil((lead + inMonth) / 7);
    const cells = Array.from({ length: rows * 7 }, (_, i) => ymd(first + (i - lead) * 86_400_000));
    const at = cells.indexOf(current.d);
    const shown = monthOpen ? cells : cells.slice(at < 0 ? 0 : at - (at % 7), (at < 0 ? 0 : at - (at % 7)) + 7);
    const wdNames = Array.from({ length: 7 }, (_, i) => wd(`2024-01-0${i + 1}`)); // 01.01.2024 was a Monday

    let body: React.ReactNode;
    if (!current.s.length) {
      const nextDay = ready.days.find((d) => d.d > current.d && d.s.length) ?? byDate.get(earliest);
      body = (
        <div className="empty">
          <p className="t2">{current.open ? c.noTimeDay : c.closedDay}</p>
          {nextDay && nextDay.d !== current.d && (
            <>
              <p>
                {c.nextDate}
                <br />
                {cap(dLong(nextDay.d))}
              </p>
              <button type="button" className="btn btn-primary btn-auto" onClick={() => pickDay(nextDay.d)}>
                {c.toNearest}
              </button>
            </>
          )}
        </div>
      );
    } else {
      const groups: [string, string, (m: number) => boolean][] = [
        ["am", c.morning, (m) => m < 720],
        ["day", c.day, (m) => m >= 720 && m < 1020],
        ["pm", c.evening, (m) => m >= 1020],
      ];
      body = (
        <div className="groups">
          {groups.map(([id, name, f]) => {
            const xs = current.s.filter(([t]) => f(localParts(t, tz).minutes));
            if (!xs.length) return null;
            const open = !closed[id];
            return (
              <section className="grp" key={id}>
                <button type="button" className="grp-h" aria-expanded={open} onClick={() => setClosed((v) => ({ ...v, [id]: open }))}>
                  <span>{name}</span>
                  <ChevronIcon dir={open ? "up" : "down"} />
                </button>
                {open && <div className="slots">{xs.map((x) => slotBtn(current.d, x))}</div>}
              </section>
            );
          })}
          {current.s.some((x) => (x[2] ?? 0) > 0) && <p className="tiny legend">{c.specialNote}</p>}
        </div>
      );
    }

    return (
      <>
        {moving && (
          <div className="moving">
            <h1 className="t2">{c.movingTitle}</h1>
            <p className="sub">{c.movingNow(dLong(localParts(moving.start, tz).date), fmtTime(moving.start))}</p>
            {moveError && (
              <p className="alert" role="alert">
                {moveError}
              </p>
            )}
          </div>
        )}
        <div className="cal">
          <div className="cal-top">
            <button type="button" className="cal-month" aria-expanded={monthOpen} onClick={() => setMonthOpen((v) => !v)}>
              <span>
                {cap(new Intl.DateTimeFormat(INTL[lang], { month: "long", timeZone: "UTC" }).format(first))}
                <ChevronIcon dir={monthOpen ? "up" : "down"} size={16} width={2.4} />
              </span>
            </button>
            <button type="button" className="cal-nav" disabled={!hasPrev} aria-label={c.prevMonth} onClick={() => setCalMonth(monthStep(month, -1))}>
              <ChevronIcon dir="left" size={16} width={2.4} />
            </button>
            <button type="button" className="cal-nav" disabled={!hasNext} aria-label={c.nextMonth} onClick={() => setCalMonth(monthStep(month, 1))}>
              <ChevronIcon dir="right" size={16} width={2.4} />
            </button>
          </div>
          <div className="cal-wd" aria-hidden="true">
            {wdNames.map((n) => (
              <span key={n}>{cap(n)}</span>
            ))}
          </div>
          <div className="cal-grid">
            {shown.map((d) => {
              const known = byDate.get(d);
              const free = !!known?.s.length;
              return (
                <button
                  key={d}
                  type="button"
                  className={`cal-d${free ? "" : " off"}${d === today ? " today" : ""}`}
                  disabled={!known}
                  aria-pressed={d === current.d}
                  aria-label={dLong(d)}
                  onClick={() => pickDay(d)}
                >
                  <span>{Number(d.slice(8, 10))}</span>
                </button>
              );
            })}
          </div>
        </div>
        {body}
      </>
    );
  };

  const field = (id: "name" | "phone" | "email" | "comment", label: string, input: React.ReactNode, hint?: string) => (
    <div className={`field${errors[id] ? " err" : ""}`}>
      <label className="flabel" htmlFor={`f-${id}`}>
        {label}
      </label>
      {input}
      {errors[id] ? <span className="ferr">{errors[id]}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
  const onField = (id: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    setForm((f) => ({ ...f, [id]: v }));
    if (errors[id]) setErrors(({ [id]: _drop, ...rest }) => rest);
  };

  const detailsScreen = () => {
    if (!slot) return null;
    const tickConsent = () => {
      setConsent((v) => !v);
      if (errors.consent) setErrors(({ consent: _drop, ...rest }) => rest);
    };
    // the line under the reminder: how it comes and when («сегодня в 18:00», «завтра …», a date), or that none will
    const remindHint = () => {
      if (lead === null) return c.remindOff;
      const at = slot.t - lead * 60_000;
      const day = localParts(at, tz).date;
      const today = localParts(nowMs, tz).date;
      const rel = day === today ? c.today : day === addDays(today, 1) ? c.tomorrow : "";
      const date =
        rel ||
        new Intl.DateTimeFormat(INTL[lang], lang === "et" ? { day: "numeric", month: "numeric", timeZone: "UTC" } : { day: "numeric", month: "long", timeZone: "UTC" }).format(dateOf(day));
      return c.remindLine(waReminder, date, fmtTime(at), rel !== "");
    };
    return (
      <form id="bf" className="dt" noValidate onSubmit={submit}>
        <div className="blk top">
          <h1 className="t1">{c.visitDetails}</h1>
          {summary(true)}
        </div>
        {/* one card: «Ваши данные» with the same header as «Детали записи», every field alike (board 19) */}
        <div className="blk dt-card">
          <h2 className="t1">{c.details}</h2>
          <div className="fields">
            {taken && (
              <div className="taken" role="alert">
                <h3>{c.taken}</h3>
                <p>{c.takenSub}</p>
                {taken.length > 0 && <div className="slots">{taken.map((x) => slotBtn(localParts(x[0], tz).date, x))}</div>}
              </div>
            )}
            {remembered && <p className="welcome">{c.welcome}</p>}
            {field(
              "name",
              `${c.name} *`,
              <input className="input" id="f-name" name="name" autoComplete="name" placeholder={c.enterName} value={form.name} onChange={onField("name")} maxLength={120} required />,
            )}
            {field(
              "phone",
              `${c.phone} *`,
              <input className="input" id="f-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" value={form.phone} onChange={onField("phone")} maxLength={30} required />,
            )}
            {/* no code can go to this number (src/lib/booking-code.ts): the salon books it by phone */}
            {(errors.phone === c.codeNoSms || errors.phone === c.codeCountry) && catalog.location.phone && (
              <a className="btn btn-soft" href={`tel:${catalog.location.phone.replace(/\s/g, "")}`}>
                {c.callSalon}
              </a>
            )}
            {field(
              "email",
              c.email,
              <input className="input" id="f-email" name="email" type="email" inputMode="email" autoComplete="email" value={form.email} onChange={onField("email")} maxLength={254} />,
              c.emailHint,
            )}
            {field(
              "comment",
              c.commentLong,
              <input className="input" id="f-comment" name="comment" placeholder={c.commentHint} value={form.comment} onChange={onField("comment")} maxLength={1000} />,
            )}
            {/* a short list of leads, the salon's own picked from the start, then «no reminder» (src/lib/reminder-leads.ts):
                only those whose time is still ahead for the chosen time (`okLeads`); none ahead: no field */}
            {okLeads.length > 0 && (
              <RemindField
                id="f-remind"
                label={c.reminder}
                hint={remindHint()}
                desk={desk}
                options={[...okLeads.map((m) => ({ value: String(m), label: c.remindAt(m) })), { value: "off", label: c.remindNone }]}
                value={lead == null ? "off" : String(lead)}
                onChange={(v) => setRemind(v === "off" ? null : Number(v))}
              />
            )}
            {/* the tick is the button, named by its words; the whole row ticks it (board 19: one 48 px target after a
                hairline), but the policy's link only opens the policy, in a new tab, so the form stays as filled in */}
            <div className={`agree${errors.consent ? " err" : ""}`}>
              <div className="ag" onClick={(e) => !(e.target as Element).closest("a") && tickConsent()}>
                <button
                  type="button"
                  id="f-consent"
                  role="checkbox"
                  aria-checked={consent}
                  aria-labelledby="f-consent-words"
                  aria-invalid={errors.consent ? true : undefined}
                  aria-describedby={errors.consent ? "f-consent-err" : undefined}
                >
                  <span className="check">
                    <CheckIcon size={14} width={3.2} />
                  </span>
                </button>
                <span id="f-consent-words">
                  {c.consent[0]}
                  <a className="link" href={`${pathBase}/${lang}/privacy`} target="_blank" rel="noopener">
                    {c.consent[1]}
                  </a>
                  {c.consent[2]}
                </span>
              </div>
              {errors.consent && (
                <span className="ferr" id="f-consent-err">
                  {errors.consent}
                </span>
              )}
            </div>
            {formError && (
              <p className="alert" role="alert">
                {formError}
              </p>
            )}
            {(formError === c.errTooMany || formError === c.codeLimit || formError === c.codeCap) && catalog.location.phone && (
              <a className="btn btn-soft" href={`tel:${catalog.location.phone.replace(/\s/g, "")}`}>
                {c.callSalon}
              </a>
            )}
          </div>
        </div>
        <div className="blk total-blk">
          <span>{c.total}</span>
          <span>{eur(base + extra)}</span>
        </div>
        <div className="foot">
          <button type="submit" className="btn btn-primary" disabled={submitting || !!taken}>
            {submitting ? c.booking : c.book}
          </button>
        </div>
      </form>
    );
  };

  /**
   * «Подтвердите номер»: a number the salon has not seen got a code by SMS (src/lib/booking-code.ts). The
   * number as the server has it, and nothing else about the client: no name, nothing from his card. The
   * time is not held meanwhile; taken by then, «Confirm» brings the details back with the nearest times.
   */
  const codeScreen = () => {
    if (!codeTo) return null;
    const wait = Math.max(0, Math.ceil((codeTo.resendAt - tick) / 1000));
    const salonPhone = catalog.location.phone;
    // where the code went: WhatsApp, SMS, or both (the same code by SMS after the WhatsApp)
    const wa = codeTo.via === "whatsapp";
    // (one piece: a number does not break over two lines)
    const to = phoneText(codeTo.to).replace(/ /g, "\u00a0");
    // «Не пришло? Отправить SMS»: a WhatsApp code with no SMS yet, after its first seconds
    const noArrive = wa && !codeTo.sms && tick - codeTo.sentAt >= CODE_SMS_LINK_MS;
    return (
      <form id="bf-code" ref={codeForm} noValidate onSubmit={confirmCode}>
        {/* one card (Dim, 17.12.2026): the title, where the code went, the four boxes in the middle, the quiet
            actions under them; «Подтвердить» in the bar at the screen's bottom, as the details' «Записаться» */}
        <div className="blk top code-card">
          <h1 className="t1">{c.codeTitle}</h1>
          <p className="lead" data-via={wa ? (codeTo.sms ? "both" : "whatsapp") : "sms"}>
            {wa ? (codeTo.sms ? c.codeSentBoth(to) : c.codeSentWa(to)) : c.codeSent(to)}
          </p>
          <CodeBoxes
            id="f-code"
            label={wa && !codeTo.sms ? c.codeLabelWa : c.codeLabel}
            code={code}
            wrong={codeWrongs}
            right={codeRight}
            error={codeError}
            note={codeRight ? c.codeRight : codeNote}
            input={codeInput}
            onType={(v) => {
              // new digits: the old line under the boxes goes (a wrong code's, «enter four digits»)
              if (v !== code) setCodeError("");
              setCode(v);
              setCodeNote("");
              // the fourth digit sends it, unless it is the code just tried («Подтвердить» still can)
              if (v.length === 4 && v !== codeTried.current) codeGo.current = true;
            }}
            onEmpty={() => {
              setCode("");
              codeTried.current = "";
            }}
          />
          <div className="code-acts">
            {noArrive && (
              <button type="button" className="code-q code-sms" disabled={codeAsking} onClick={() => void askCode(true)}>
                {c.codeNoArrive}
              </button>
            )}
            {codeCall && salonPhone && (
              <a className="btn btn-soft" href={`tel:${salonPhone.replace(/\s/g, "")}`}>
                {c.callSalon}
              </a>
            )}
            <button type="button" className="code-q" disabled={submitting || wait > 0} onClick={resendCode}>
              {wait > 0 ? c.codeResendIn(wait) : c.codeResend}
            </button>
            <button type="button" className="code-q code-change" onClick={changeNumber}>
              {c.codeChange}
            </button>
          </div>
        </div>
        <div className="pay">
          <div className="pay-in">
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting && !codeRight ? c.codeChecking : c.codeConfirm}
            </button>
          </div>
        </div>
      </form>
    );
  };

  const doneScreen = () => {
    if (!done) return null;
    const token = done.manageUrl?.split("/").pop();
    const salonPhone = catalog.location.phone.replace(/[^\d+]/g, "");
    return (
      <>
        <div className="blk top">
          <div className="mark">
            <CheckIcon size={24} width={2.6} />
          </div>
          <h1 className="t1">{c.booked}</h1>
          <p className="lead">
            {c.seeYou(dLong(localParts(done.start, tz).date), fmtTime(done.start))} {done.sms === "at" && done.lead != null ? c.smsAt(done.lead) : done.sms === "soon" ? c.smsSoon : ""}
          </p>
          {summary(false)}
        </div>
        <div className="blk btns">
          {toCalendar(c.addCal, addedToCalendar)}
          {/* moved or cancelled from here: the visit's page, with the same buttons once more, is not between (Dim, 29.12.2026) */}
          {win && done.manageUrl && (
            <a className="btn btn-soft" href={inLang(done.manageUrl, lang)} target="_blank" rel="noopener">
              {c.changeCancel}
            </a>
          )}
          {!win && done.manageUrl && token && done.change !== "call" && (
            <ChangeButtons
              cancel={cancelVisit.bind(null, lang, token, done.change === "late")}
              moveHref={`${inLang(done.manageUrl, lang)}/move`}
              late={done.change === "late"}
              phone={salonPhone}
              onAsk={(a) => setAsking(a !== null)}
              w={changeWords(c, Math.max(1, Math.round(lateMin / 60)))}
            />
          )}
          {done.change === "call" && salonPhone && (
            <a className="btn btn-soft" href={`tel:${salonPhone}`}>
              {c.callSalon}
            </a>
          )}
          <button type="button" className="btn btn-text" onClick={again}>
            {c.again}
          </button>
          {done.change !== "late" && <p className="note">{done.change === "call" ? c.tooLate(cutoffHours) : cutoffHours > 0 ? c.cutoff(cutoffHours) : c.anyTime}</p>}
          {win ? <p className="note">{c.closeSoonWin}</p> : fromSite && !asking && <p className="note">{c.closeSoon}</p>}
        </div>
        {!win && pushKey && pushTells && token && <RemindMe token={token} publicKey={pushKey} tells={pushTells} settings={`${pathBase}/${lang}/me/notifications`} c={c.remind} install={c.install} />}
        {!win && <InstallOffer c={c.install} iosShown={!!pushKey && !!pushTells && !!token} />}
        <div className="tail" />
      </>
    );
  };

  /** «Добавить в календарь» for the visit just booked; on the goodbye once more, as a quiet link. */
  const toCalendar = (label: string, onAdd?: () => void, className?: string) => {
    const token = done?.manageUrl?.split("/").pop();
    if (!done?.manageUrl || !token) return null;
    return (
      <AddToCalendar
        token={token}
        lang={lang}
        label={label}
        title={`${catalog.business.name}: ${services.map((id) => pick(svcById.get(id)?.name, lang)).join(" + ")}`}
        start={done.start}
        end={done.end}
        place={[catalog.location.name, catalog.location.address].filter(Boolean).join(", ")}
        who={`${c.barberK}: ${staffById.get(done.staffId)?.name ?? ""}`}
        change={c.changeCancel}
        page={inLang(done.manageUrl, lang)}
        onAdd={onAdd}
        className={className}
        top={win}
      />
    );
  };

  const byeScreen = () => (
    <div className="bye">
      <LogoMark size={80} src={salonLogo} alt={salonName} initial={markInitial} />
      <h1 className="t1">{c.byeTitle(form.name.trim().split(/\s+/)[0] ?? "")}</h1>
      {done && <p>{c.seeYou(dLong(localParts(done.start, tz).date), fmtTime(done.start))}</p>}
      <p className="day">{c.goodDay}</p>
      {!win && (
        <button type="button" className="btn btn-primary" onClick={home}>
          {c.home}
        </button>
      )}
      <p className="sub">{win ? c.closeSoonWin : fromSite ? c.closeSoon : c.homeSoon}</p>
      <p className="bye-cal">
        {c.calAgain[0]} {toCalendar(c.calAgain[1], undefined, "link")}
      </p>
    </div>
  );

  const sheetView = () => {
    if (!sheet) return null;
    const close = () => setSheet(null);
    return (
      <div className="sheet-wrap">
        <button type="button" className="sheet-scrim" aria-label={c.close} tabIndex={-1} onClick={close} />
        <div className="sheet" role="dialog" aria-modal="true" aria-label={c.lang}>
          <button type="button" className="sheet-x" aria-label={c.close} autoFocus onClick={close}>
            <span>
              <CrossIcon size={16} />
            </span>
          </button>
          {sheet.kind === "lang" && (
            <>
              <h2 className="t2">{c.lang}</h2>
              <div className="opts">
                {LOCALES.map((l) => (
                  <button key={l} type="button" className="opt" lang={l} aria-pressed={lang === l} onClick={() => switchLang(l)}>
                    {l === "ru" ? "Русский" : l === "et" ? "Eesti" : "English"}
                    {lang === l && <CheckIcon size={20} width={2.6} />}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    );
  };

  /* ---------- the salon's page ---------- */
  // «Записаться»: the booking start (a visit being moved goes back to its times)
  const bookFromAbout = () => {
    overFrom.current = { y: 0, el: null };
    if (!moving) {
      if (screen === "done" || screen === "bye") home();
      else {
        dropEdit();
        setScreen("barber");
      }
    }
    closeAbout();
  };

  /* ---------- a barber's own page ---------- */
  // «Choose this barber»: he is ticked in the list his page was opened from, and the list is back where it was
  const chooseFromProfile = () => {
    const id = profile;
    if (!id) return;
    if (screen === "pick") {
      setPickId(id);
    } else if (!moving) {
      // (the page can be open over a later step too: the phone's «forward». Then the first step is back)
      if (screen === "done" || screen === "bye") home();
      else if (screen !== "barber") {
        overFrom.current = { y: 0, el: null };
        dropEdit();
        setScreen("barber");
      }
      pickBarber(id);
    }
    closeProfile();
  };

  /** The reviews on show, as far as they are loaded, and «Ещё отзывы»: the salon's page and a barber's draw them the same. */
  const reviewList = (list: SalonReviews | null, failed: boolean, busy: boolean, onMore: () => void, about: boolean) => {
    const s = c.salon;
    return (
      <>
        {list && list.rows.length > 0 && (
          <ul className="rvs">
            {list.rows.map((r) => (
              <li key={r.id} className="rv">
                <span className="rv-ava" aria-hidden="true">
                  {initials(r.name)}
                </span>
                <span className="rv-head">
                  <b>{r.name}</b>
                  <span className="rv-meta">
                    <span className="rv-stars" role="img" aria-label={c.rated(String(r.rating))}>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <StarIcon key={n} size={14} on={n <= r.rating} />
                      ))}
                    </span>
                    <time dateTime={new Date(r.at).toISOString()}>{fmtDay(r.at)}</time>
                    {/* about whom: a barber's name; the salon's own carry none, and on his own page it goes without saying */}
                    {about && r.staff && <span className="rv-about">{r.staff}</span>}
                  </span>
                </span>
                {r.body && <p className="rv-body">{r.body}</p>}
              </li>
            ))}
          </ul>
        )}
        {!list && !failed && (
          <p className="wait" role="status">
            {c.loading}
          </p>
        )}
        {failed && (
          <p className="alert" role="alert">
            {s.noMore}
          </p>
        )}
        {(list?.more || failed) && (
          <button type="button" className="btn ab-more" disabled={busy} onClick={onMore}>
            {s.more}
          </button>
        )}
      </>
    );
  };

  const profileScreen = () => {
    const b = profile ? staffById.get(profile) ?? null : null;
    if (!b) return null;
    const s = c.salon;
    const words = pick(b.bio, lang);
    const his = hisReviews && hisReviews.id === b.id ? hisReviews : null;
    const last = his?.rows[his.rows.length - 1]?.id;
    const rated = b.rating != null && b.reviewCount > 0;
    return (
      <main className="app ab-app" aria-labelledby="bp-name">
        {demo && <p className="demo">{c.demo}</p>}
        <header ref={barRef} className={`ab-bar${bar ? " solid" : ""}${bar === 2 ? " named" : ""}`}>
          <button type="button" className="rbtn" aria-label={c.back} onClick={closeProfile}>
            <ChevronIcon dir="left" />
          </button>
          <span className="ab-bar-co" aria-hidden="true">
            <span className="ava bp-ava-s">{face(b)}</span>
            <b>{b.name}</b>
          </span>
        </header>
        <div className="ab-panel bp-panel" ref={panelRef}>
          <span className="ava bp-ava">{face(b)}</span>
          <h1 className="ab-name" id="bp-name" ref={nameRef}>
            {b.name}
          </h1>
          <p className="bp-role">{roleOf(b)}</p>
          {rated && (
            <button
              type="button"
              className="ab-rating bp-rating"
              aria-label={`${ratedOf(b)}, ${c.nReviews(b.reviewCount)}. ${s.toReviews}`}
              onClick={() => reviewsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
            >
              <span className="bp-stars" aria-hidden="true">
                {[1, 2, 3, 4, 5].map((n) => (
                  <StarIcon key={n} size={20} on={n <= Math.round(b.rating ?? 0)} />
                ))}
              </span>
              <span>{c.nReviews(b.reviewCount)}</span>
            </button>
          )}
          {words && (
            <section aria-labelledby="bp-about">
              <h2 className="ab-h" id="bp-about">
                {c.aboutBarber}
              </h2>
              <p className="ab-text">{words}</p>
            </section>
          )}
          {/* always there, as on the salon's page: the card to write one about him, then his reviews on show */}
          <section className="ab-reviews" ref={reviewsRef} aria-labelledby="bp-reviews">
            <h2 className="ab-h" id="bp-reviews">
              {s.reviews}
            </h2>
            <p className="sub">{b.reviewCount > 0 ? c.nReviews(b.reviewCount) : s.noneYet}</p>
            <ReviewCard c={c} sent={reviewSent} onRate={setRateWith} />
            {b.reviewCount > 0 && reviewList(his, hisError, hisBusy, () => void loadHisReviews(b.id, his ? last : undefined), false)}
          </section>
        </div>
        {rateWith > 0 && (
          <ReviewSheet
            c={c}
            stars={rateWith}
            name={(form.name.trim().split(/\s+/)[0] ?? "").slice(0, 60)}
            staff={catalog.staff.map((x) => ({ id: x.id, name: x.name }))}
            // «about whom»: this barber from the start
            whom={b.id}
            onSent={onReviewSent}
            onClose={closeReview}
          />
        )}
      </main>
    );
  };

  const fmtDay = (ms: number) => {
    const s = new Intl.DateTimeFormat(INTL[lang], { day: "numeric", month: "long", year: "numeric", timeZone: tz }).format(ms);
    return lang === "ru" ? s.replace(/\s*г\.$/, "") : s; // «18 мая 2026», as the widget
  };

  const aboutScreen = () => {
    const L = catalog.location;
    const s = c.salon;
    const name = salonName;
    const words = L.about[lang] || L.about.en || pick(L.about, lang);
    const hours = pick(L.schedule, lang);
    const contacts = contactRows(L);
    // «Как нас найти»: the postcode and the country under the address
    const region = [L.postcode, countryName(L.country, lang)].filter(Boolean).join(", ");
    const place = (more = "") => (
      <a className="ab-row" href={mapsHref(L)} target="_blank" rel="noreferrer">
        <PinIcon />
        <span>
          {L.address}
          {more && <small className="ab-sub">{more}</small>}
        </span>
      </a>
    );
    const last = reviews?.rows[reviews.rows.length - 1]?.id;
    const avg = L.rating == null ? "" : new Intl.NumberFormat(INTL[lang], { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(L.rating);
    return (
      <main className="app ab-app" aria-labelledby="ab-name">
        {demo && <p className="demo">{c.demo}</p>}
        <header ref={barRef} className={`ab-bar${bar ? " solid" : ""}${bar === 2 ? " named" : ""}`}>
          <button type="button" className="rbtn" aria-label={c.back} onClick={closeAbout}>
            <ChevronIcon dir="left" />
          </button>
          <span className="ab-bar-co" aria-hidden="true">
            <LogoMark size={36} src={salonLogo} alt="" initial={markInitial} />
            <b>{name}</b>
          </span>
        </header>
        <div className="ab-panel" ref={panelRef}>
          <LogoMark size={96} src={salonLogo} alt={salonName} initial={markInitial} />
          <h1 className="ab-name" id="ab-name" ref={nameRef}>
            {name}
          </h1>
          {L.reviewCount > 0 && (
            <button
              type="button"
              className="ab-rating"
              aria-label={`${c.nReviews(L.reviewCount)}${avg ? `, ${c.rated(avg)}` : ""}. ${s.toReviews}`}
              onClick={() => reviewsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
            >
              <StarIcon size={20} />
              {/* «4,9 · 51 отзыв»: the average of every review on show, the barbers' too (Dim, round 12), then how many */}
              <span>
                {avg && (
                  <>
                    <b className="ab-avg">{avg}</b>
                    {" · "}
                  </>
                )}
                {c.nReviews(L.reviewCount)}
              </span>
            </button>
          )}
          {(L.address || hours) && (
            <ul className="ab-rows">
              {L.address && <li>{place()}</li>}
              {hours && (
                <li className="ab-row">
                  <ClockIcon />
                  <span>{hours}</span>
                </li>
              )}
            </ul>
          )}
          {contacts.length > 0 && (
            <section aria-labelledby="ab-contacts">
              <h2 className="ab-label" id="ab-contacts">
                {s.contacts}
              </h2>
              <ul className="ab-rows">
                {contacts.map((r) => (
                  <li key={r.key}>
                    <a className="ab-row" href={r.href} {...(r.out ? { target: "_blank", rel: "noreferrer" } : {})}>
                      {r.icon}
                      <span>
                        {r.text}
                        {r.sub && <small className="ab-sub">{r.sub}</small>}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {words && (
            <section aria-labelledby="ab-about">
              <h2 className="ab-h" id="ab-about">
                {s.about}
              </h2>
              <p className="ab-text">{words}</p>
            </section>
          )}
          {L.photos.length > 0 && (
            <section aria-labelledby="ab-photos">
              <h2 className="ab-label" id="ab-photos">
                {s.photos}
              </h2>
              <div className="ab-photos">
                {L.photos.map((u, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={`${i}-${u}`} src={u} alt={L.photos.length > 1 ? `${name} ${i + 1}` : name} width={240} height={200} loading="lazy" decoding="async" />
                ))}
              </div>
            </section>
          )}
          {L.pin && (
            <section aria-labelledby="ab-where">
              <h2 className="ab-h" id="ab-where">
                {s.where}
              </h2>
              {L.address && <div className="ab-rows">{place(region)}</div>}
              <div className="ab-map">
                {/* our own picture of OpenStreetMap's tiles with the pin (src/components/osm-map.tsx), loaded only when near */}
                <OsmMap pin={L.pin} zoom={16} lazy label={s.map} />
                {/* the whole map is one tap into the phone's maps app; the picture takes no touch, so the page scrolls over it; «© OpenStreetMap» stays above */}
                <a className="ab-map-open" href={mapsHref(L)} target="_blank" rel="noreferrer" aria-label={`${s.openMap}: ${L.address || name}`}>
                  <span>{s.openMap}</span>
                </a>
              </div>
            </section>
          )}
          {/* always there: the card to write one, then the reviews on show */}
          <section className="ab-reviews" ref={reviewsRef} aria-labelledby="ab-reviews">
            <h2 className="ab-h" id="ab-reviews">
              {s.reviews}
            </h2>
            <p className="sub">{L.reviewCount > 0 ? c.nReviews(L.reviewCount) : s.noneYet}</p>
            <ReviewCard c={c} sent={reviewSent} onRate={setRateWith} />
            {L.reviewCount > 0 && reviewList(reviews, reviewsError, reviewsBusy, () => void loadReviews(reviews ? last : undefined), true)}
          </section>
          {/* the page's foot: the privacy policy, in a new tab, so this page stays where it was */}
          <p className="ab-label">
            <a className="link" href={`${pathBase}/${lang}/privacy`} target="_blank" rel="noopener">
              {c.policy}
            </a>
          </p>
        </div>
        {rateWith > 0 && (
          <ReviewSheet
            c={c}
            stars={rateWith}
            // the first name this device booked with, if any: what a review is signed with
            name={(form.name.trim().split(/\s+/)[0] ?? "").slice(0, 60)}
            staff={catalog.staff.map((x) => ({ id: x.id, name: x.name }))}
            onSent={onReviewSent}
            onClose={closeReview}
          />
        )}
      </main>
    );
  };

  const ground = screen === "details" || screen === "code" || screen === "done";
  // the code step's bar at the screen's bottom, with «Подтвердить» (Dim, 17.12.2026)
  const hasPay = !over && screen === "code" && !!codeTo;
  const timePicked = !!slot && !!ready && localParts(slot.t, tz).date === (shownDay ?? "");
  const hasCta = !over && (screen === "barber" || (screen === "time" && timePicked));
  const servicesBar = screen === "services" && services.length > 0;
  const hasBasket = !over && (servicesBar || screen === "pick");
  // a barber's page opened from «pick»: he can be chosen only when he is free at the chosen time
  const profileFree = screen !== "pick" || !profile || profile === slot?.staffId || freeNow?.[profile] != null;
  // «Back» on the time step: the visit's page when it is being moved; the details (or the services whose
  // change brought the client here) when a pencil opened it; the services otherwise
  const timeBack = moving
    ? () => window.location.assign(inLang(moving.url, lang))
    : edit
      ? edit.what === "services"
        ? backToServices
        : cancelEdit
      : () => setScreen("services");
  return (
    <>
      {about ? aboutScreen() : profile ? profileScreen() : null}
      {about && (
        <div className="cta">
          <div className="cta-in">
            <button key="go-about" type="button" className="btn btn-primary" onClick={bookFromAbout}>
              {c.book}
            </button>
          </div>
        </div>
      )}
      {!about && profile && (
        <div className="cta">
          <div className="cta-in">
            <button key="go-profile" type="button" className="btn btn-primary" disabled={!profileFree} onClick={chooseFromProfile}>
              {profileFree ? c.pickThis : c.busyThen}
            </button>
          </div>
        </div>
      )}
      {/* the step under the salon's page, or a barber's, stays as it was, out of sight */}
      <main hidden={over} className={`app${win ? " win" : ""}${ground ? " ground" : ""}${hasCta ? " has-cta" : ""}${hasBasket ? " has-basket" : ""}${hasBasket && fitError ? " has-note" : ""}${hasPay ? " has-pay" : ""}`} aria-live="polite">
        {demo && screen !== "bye" && <p className="demo">{c.demo}</p>}
        {screen === "barber" && barberScreen()}
        {screen === "services" && (
          <>
            {header(edit ? cancelEdit : win && asked ? undefined : () => setScreen("barber"))}
            {servicesScreen()}
          </>
        )}
        {screen === "time" && (
          <>
            {header(timeBack)}
            {refit && (
              <p className="refit" role="status">
                {c.refit}
              </p>
            )}
            {timeScreen()}
          </>
        )}
        {screen === "details" && (
          <>
            {header(() => setScreen("time"))}
            {detailsScreen()}
          </>
        )}
        {screen === "pick" && (
          <>
            {header(cancelEdit)}
            {pickScreen()}
          </>
        )}
        {screen === "code" && (
          <>
            {header(changeNumber)}
            {codeScreen()}
          </>
        )}
        {screen === "done" && (
          <>
            {header()}
            {doneScreen()}
          </>
        )}
        {screen === "bye" && byeScreen()}
      </main>
      {!over && screen === "barber" && cta(c.cont, () => setScreen("services"), !barber)}
      {hasBasket && (screen === "pick" ? pickBar() : basket())}
      {/* (a pencil's time step ends its change here: backToDetails) */}
      {!over && screen === "time" && timePicked && (moving ? cta(moveBusy ? c.movingBusy : c.moveHere, moveVisit, moveBusy) : cta(c.cont, backToDetails))}
      {sheetView()}
    </>
  );
}
