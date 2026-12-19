/**
 * «Отзывы»: what the reviews list is asked with (Dim, 20.11.2026; the
 * reviews report of the tool we follow, docs/altegio-pages.md, «Отзывы»):
 *
 *   from, to  between two days of the salon; a new page starts with the
 *             last twelve months (`defaultReviews`);
 *   staffIds  barbers, «company» for the reviews about the salon itself
 *             («О компании»), any of them; none is every review;
 *   ratings   numbers of stars, any of them; none is any rating;
 *   shown     the new ones from the site that wait for the salon (migration
 *             035), those on the booking page, the hidden ones (ours: the
 *             tool deletes instead of hiding), any of them; none is every
 *             review.
 *
 * Every filter takes any number of its values (Dim, 19.12.2026: «all
 * filters … should have the option to filter by chosen»): several are OR'd,
 * the filters are AND'd.
 *
 * The page sends every field as it was picked (`ReviewQuery`); `cleanReviews`
 * reads it, and what is not one of the choices is the same as nothing
 * chosen. No database and no Next.js in here: the page in the browser reads
 * the same sizes and choices.
 */
import { isLocalDate } from "../tz";
import { addMonths } from "./record-filter";

export const REVIEW_PAGE_SIZES = [25, 50, 100] as const;
export const REVIEW_PAGE_SIZE = 25;
/** What «На странице записи» picks from; none picked is every review (an older caller's «all» too). */
export const REVIEW_SHOWN = ["pending", "shown", "hidden"] as const;
export type ReviewShown = (typeof REVIEW_SHOWN)[number];
/** The staff filter's word for the reviews about the salon, not a barber. */
export const REVIEW_COMPANY = "company";
/** At most this many barbers in one question: more than the salon has. */
export const REVIEW_STAFF_MAX = 50;

export type ReviewQuery = {
  from?: string;
  to?: string;
  /** barbers' ids and «company», any of them; none is every review */
  staffIds?: string[];
  /** 1 … 5, any of them; none is any rating */
  ratings?: number[];
  shown?: ReviewShown[];
  page?: number;
  size?: number;
};

export type ReviewFilter = {
  from: string | null;
  to: string | null;
  /** empty: every review */
  staffIds: string[];
  /** empty: any rating */
  ratings: number[];
  /** empty: every review */
  shown: ReviewShown[];
  page: number;
  size: number;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const day = (v: unknown) => (isLocalDate(str(v)) ? str(v) : null);

/**
 * A list as it was sent: an array, or one value alone as an older caller
 * sends it (`shown: "pending"`). Each value once, only those `read` knows,
 * at most `max`.
 */
function listOf<T>(v: unknown, read: (s: string) => T | null, max: number): T[] {
  const out: T[] = [];
  for (const x of Array.isArray(v) ? v : [v]) {
    const t = read(str(x));
    if (t != null && !out.includes(t)) out.push(t);
    if (out.length >= max) break;
  }
  return out;
}
const staffOf = (s: string) => (s === REVIEW_COMPANY || UUID_RE.test(s) ? s : null);
const starsOf = (s: string) => (/^[1-5]$/.test(s) ? Number(s) : null);
const shownOf = (s: string) => ((REVIEW_SHOWN as readonly string[]).includes(s) ? (s as ReviewShown) : null);

/** What the page opens with: the last twelve months, every barber, every rating. `today` is the salon's day. */
export function defaultReviews(today: string): Required<ReviewQuery> {
  return { from: addMonths(today, -12), to: today, staffIds: [], ratings: [], shown: [], page: 1, size: REVIEW_PAGE_SIZE };
}

/** A question as it was sent, every part copied by name and checked. */
export function cleanReviews(raw: unknown): ReviewFilter {
  const f = (raw && typeof raw === "object" ? raw : {}) as ReviewQuery;
  let from = day(f.from);
  let to = day(f.to);
  if (from && to && from > to) [from, to] = [to, from];
  const size = Number(f.size);
  const page = Number(f.page);
  return {
    from,
    to,
    staffIds: listOf(f.staffIds, staffOf, REVIEW_STAFF_MAX),
    ratings: listOf(f.ratings, starsOf, 5),
    shown: listOf(f.shown, shownOf, REVIEW_SHOWN.length),
    page: Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1,
    size: (REVIEW_PAGE_SIZES as readonly number[]).includes(size) ? size : REVIEW_PAGE_SIZE,
  };
}

/** The question, copied by name: what the page's action hands on. */
export function reviewQuestion(q: ReviewQuery | null | undefined): ReviewQuery {
  return {
    from: String(q?.from ?? ""),
    to: String(q?.to ?? ""),
    // the lists as they came: cleanReviews keeps only what it knows
    staffIds: q?.staffIds ?? [],
    ratings: q?.ratings ?? [],
    shown: q?.shown ?? [],
    page: Number(q?.page),
    size: Number(q?.size),
  };
}
