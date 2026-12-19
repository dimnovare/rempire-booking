/**
 * The question «Записи» asks with, copied by name: shared by the page's
 * action and its export route, so both mean the same visits by the same
 * question. What each part may be is checked where it is read
 * (src/lib/admin/record-filter.ts, cleanRecords).
 */
// only a type from the library: this file is read in the browser too
import type { OldRecordQuery, RecordQuery } from "@/lib/admin/record-filter";

/** A list of values: an array, or one value alone (an older page's), as a list of one. */
const list = (v: unknown): string[] => (Array.isArray(v) ? v.slice(0, 100).map(String) : typeof v === "string" && v ? [v] : []);

export function questionOf(q: (RecordQuery & OldRecordQuery) | null | undefined): RecordQuery & OldRecordQuery {
  return {
    createdFrom: String(q?.createdFrom ?? ""),
    createdTo: String(q?.createdTo ?? ""),
    visitFrom: String(q?.visitFrom ?? ""),
    visitTo: String(q?.visitTo ?? ""),
    staffIds: Array.isArray(q?.staffIds) ? q.staffIds.slice(0, 100).map(String) : [],
    by: list(q?.by),
    statuses: list(q?.statuses),
    q: String(q?.q ?? ""),
    serviceIds: Array.isArray(q?.serviceIds) ? q.serviceIds.slice(0, 100).map(String) : [],
    sources: list(q?.sources),
    // a tab opened before 19.12.2026 asks with one status, «Отменённые или нет» and one source
    status: String(q?.status ?? ""),
    cancelled: String(q?.cancelled ?? ""),
    source: String(q?.source ?? ""),
    page: Number(q?.page),
    size: Number(q?.size),
  };
}
