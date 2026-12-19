/**
 * «Записи»: what the list of every visit is asked with (the owner,
 * 19.11.2026; docs/altegio-pages.md, «Записи»). The page sends a question
 * with every field as it was typed or picked (`RecordQuery`); `cleanRecords`
 * reads it into the filter the list is made with (`RecordFilter`), and what
 * is not one of the choices is the same as nothing chosen.
 *
 *   created   between two days of the salon, both optional;
 *   visit     between two days; a new page starts with the last month to
 *             one month ahead (`defaultRecords`);
 *   barbers   any of them;
 *   by        who made it, any of: the client himself online, or a login;
 *   statuses  any of: waiting (our «ждёт» and «записан», not confirmed),
 *             confirmed by the client, arrived (done too), no-show, cancelled;
 *   q         the client, by a part of his name or by his phone's digits;
 *   services  a visit with any one of them;
 *   sources   any of: online, the salon's own, or the import.
 *
 * A list with nothing in it is every one (Dim, 19.12.2026: every filter
 * takes any number of its values); two filters both have to hold.
 *
 * A day is the salon's own («2026-11-19» in its time zone): a period runs
 * from the first moment of its first day to the last of its last.
 *
 * No database and no Next.js in here: the page in the browser reads the
 * same sizes and choices.
 */
import { listParam } from "../list-param";
import { isLocalDate } from "../tz";

/** Visits on one page: one of these, the first unless another is asked for. */
export const RECORD_PAGE_SIZES = [25, 50, 100] as const;
export const RECORD_PAGE_SIZE = 25;
/** Services in one question, at most. */
export const RECORD_SERVICES_MAX = 50;
/** The most barbers one question names. */
export const RECORD_STAFF_MAX = 50;
/** The most makers («Кто создал») one question names. */
export const RECORD_MAKERS_MAX = 50;

/**
 * The statuses of a visit that is not cancelled. «waiting» is two of our
 * statuses, «ждёт» and «записан», while the client has not confirmed;
 * «confirmed» is «записан» with his confirmation (021): the tool we follow
 * has «Ожидание» and «Клиент подтвердил» apart. «Готово» is not one any more
 * (Dim, decision round 11): «arrived» finds the visits marked «done» before
 * too. Together the four are every visit that is not cancelled (any other
 * status clears the confirmation, 021): «Без отменённых» is these four.
 */
export const RECORD_LIVE_STATUSES = ["waiting", "confirmed", "arrived", "no_show"] as const;
/** Every status the filter takes: the four, and a cancelled visit («Отменён», once a menu of its own). */
export const RECORD_STATUSES = [...RECORD_LIVE_STATUSES, "cancelled"] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];
export const RECORD_SOURCES = ["online", "admin", "import"] as const;
export type RecordSource = (typeof RECORD_SOURCES)[number];

/**
 * The status chips of «Записи» (round 22, board 18), in their order: «Все»,
 * «Без отменённых», each status, «Отменён». Any number of statuses at once
 * (Dim, 19.12.2026): a status chip ticks itself on and off, «Все» clears
 * them, «Без отменённых» ticks exactly the four not cancelled
 * (`statusChipTap`, `statusChipOn`).
 */
export const RECORD_STATUS_CHIPS = ["all", "live", ...RECORD_STATUSES] as const;
export type RecordStatusChip = (typeof RECORD_STATUS_CHIPS)[number];
/** The source chips: «Все» and each source. */
export const RECORD_SOURCE_CHIPS = ["all", ...RECORD_SOURCES] as const;
export type RecordSourceChip = (typeof RECORD_SOURCE_CHIPS)[number];

/**
 * How many visits each chip would leave: the question as asked, its period,
 * barber, maker, services and search, but each row without its own pick
 * (src/lib/admin/records.ts). `any` is with neither pick: a phone's one
 * «Все».
 */
export type RecordCounts = { any: number; status: Record<RecordStatusChip, number>; source: Record<RecordSourceChip, number> };
export const NO_RECORD_COUNTS: RecordCounts = {
  any: 0,
  status: { all: 0, live: 0, waiting: 0, confirmed: 0, arrived: 0, no_show: 0, cancelled: 0 },
  source: { all: 0, online: 0, admin: 0, import: 0 },
};

/** Whether a status chip is pressed: «Все» with no status picked, «Без отменённых» with exactly the four not cancelled, a status while it is picked. */
export function statusChipOn(statuses: readonly string[], chip: RecordStatusChip): boolean {
  if (chip === "all") return statuses.length === 0;
  if (chip === "live") return statuses.length === RECORD_LIVE_STATUSES.length && RECORD_LIVE_STATUSES.every((s) => statuses.includes(s));
  return statuses.includes(chip);
}

/**
 * The statuses after a tap on a chip: «Все» clears them; «Без отменённых»
 * picks the four not cancelled, and clears them when they are already
 * exactly those; a status goes on, or off again.
 */
export function statusChipTap(statuses: readonly string[], chip: RecordStatusChip): string[] {
  if (chip === "all") return [];
  if (chip === "live") return statusChipOn(statuses, "live") ? [] : [...RECORD_LIVE_STATUSES];
  return statuses.includes(chip) ? statuses.filter((s) => s !== chip) : [...statuses, chip];
}

/**
 * A visit's status as the chips say it, so a row's pill and the chip that
 * finds it are one word: «записан» (or «ждёт») without the client's
 * confirmation is «waiting», with it «confirmed»; «готово» is «arrived».
 * Another status is itself.
 */
export function recordStatusOf(status: string, confirmed: boolean): string {
  if (status === "booked" || status === "pending") return confirmed && status === "booked" ? "confirmed" : "waiting";
  return status === "done" ? "arrived" : status;
}

/** The question as the page sends it. */
export type RecordQuery = {
  createdFrom?: string;
  createdTo?: string;
  visitFrom?: string;
  visitTo?: string;
  /** the barbers picked, any of them (Dim 18.12: several, as the services); none is every barber */
  staffIds?: string[];
  /** who made it, any of: «client», a login's id; none is anyone */
  by?: string[];
  /** any of RECORD_STATUSES; none is every status */
  statuses?: string[];
  q?: string;
  serviceIds?: string[];
  /** any of RECORD_SOURCES; none is every source */
  sources?: string[];
  page?: number;
  size?: number;
};

/**
 * What a page from before 19.12.2026 sent instead (one status, «Отменённые
 * или нет» and one source): a tab left open over an update still sends it
 * with «Выгрузить в Excel». Read only when the new lists are empty.
 */
export type OldRecordQuery = { status?: string; cancelled?: string; source?: string };

/** The question, read: every part is one of its choices or null, or a list of them (an empty one: every one). */
export type RecordFilter = {
  createdFrom: string | null;
  createdTo: string | null;
  visitFrom: string | null;
  visitTo: string | null;
  staffIds: string[];
  /** «client»: booked online by the client himself; else a login's id. Any of them; none is anyone */
  by: string[];
  /** any of them; none is every status */
  statuses: RecordStatus[];
  q: string;
  serviceIds: string[];
  /** any of them; none is every source */
  sources: RecordSource[];
  page: number;
  size: number;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pad = (n: number) => String(n).padStart(2, "0");
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const day = (v: unknown) => {
  const s = str(v);
  return isLocalDate(s) ? s : null;
};
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => (list as readonly string[]).includes(str(v)) ? (str(v) as T) : null;
/** The values of a list that are among `known`, each once: an array, or one value alone (a list of one); the rest is dropped. */
const someOf = <T extends string>(known: readonly T[], v: unknown): T[] => listParam(v, 200).filter((x): x is T => (known as readonly string[]).includes(x));

/**
 * The statuses an older page meant with its one status and «Отменённые или
 * нет» (`OldRecordQuery`). A status with «only cancelled», which found
 * nothing, reads as the status: an empty list would be every visit.
 */
function oldStatuses(f: OldRecordQuery): RecordStatus[] {
  const status = oneOf(RECORD_LIVE_STATUSES, f.status);
  if (status) return [status];
  const cancelled = str(f.cancelled);
  return cancelled === "yes" ? ["cancelled"] : cancelled === "no" ? [...RECORD_LIVE_STATUSES] : [];
}

/** The same day of the month `by` months on; the 31st of a shorter month is its last day. */
export function addMonths(date: string, by: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + by, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.getUTCFullYear()}-${pad(first.getUTCMonth() + 1)}-${pad(Math.min(d, last))}`;
}

/** What the page opens with: visits from a month ago to a month ahead, everything else open. `today` is the salon's day. */
export function defaultRecords(today: string): Required<RecordQuery> {
  return { createdFrom: "", createdTo: "", visitFrom: addMonths(today, -1), visitTo: addMonths(today, 1), staffIds: [], by: [], statuses: [], q: "", serviceIds: [], sources: [], page: 1, size: RECORD_PAGE_SIZE };
}

/** Two days, the earlier first; either may be missing. */
function period(from: unknown, to: unknown): [string | null, string | null] {
  const a = day(from);
  const b = day(to);
  return a && b && a > b ? [b, a] : [a, b];
}

/** A question as it was sent, every part copied by name and checked. */
export function cleanRecords(raw: unknown): RecordFilter {
  const f = (raw && typeof raw === "object" ? raw : {}) as RecordQuery & OldRecordQuery;
  const [createdFrom, createdTo] = period(f.createdFrom, f.createdTo);
  const [visitFrom, visitTo] = period(f.visitFrom, f.visitTo);
  // a login's id or «client», each once; an older page's one value is a list of one
  const by = listParam(f.by, 200).filter((id) => id === "client" || UUID_RE.test(id)).slice(0, RECORD_MAKERS_MAX);
  const statuses = someOf(RECORD_STATUSES, f.statuses);
  const sources = someOf(RECORD_SOURCES, f.sources);
  const uuids = (v: unknown, max: number) => (Array.isArray(v) ? [...new Set(v.map(str))].filter((id) => UUID_RE.test(id)).slice(0, max) : []);
  const ids = uuids(f.serviceIds, RECORD_SERVICES_MAX);
  const size = Number(f.size);
  const page = Number(f.page);
  return {
    createdFrom,
    createdTo,
    visitFrom,
    visitTo,
    staffIds: uuids(f.staffIds, RECORD_STAFF_MAX),
    by,
    statuses: statuses.length ? statuses : oldStatuses(f),
    q: str(f.q).slice(0, 60),
    serviceIds: ids,
    sources: sources.length ? sources : someOf(RECORD_SOURCES, f.source),
    page: Number.isInteger(page) && page > 0 ? page : 1,
    size: (RECORD_PAGE_SIZES as readonly number[]).includes(size) ? size : RECORD_PAGE_SIZE,
  };
}
