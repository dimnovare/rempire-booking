/**
 * What the client list asks with, and how the server reads it. Shared by
 * the list in the browser, its actions and the export route, so all three
 * mean the same clients by the same question.
 */
// only types from the server modules: this file is read in the browser too
import type { CondInput, Segment } from "@/lib/admin/client-filter";
import type { ClientFilter } from "@/lib/admin/clients";

/**
 * The search, the categories and the page are always there; the rest is the
 * client base's own (the journal's panel asks with the first three only).
 * `label`: the categories, a client with any one of them; one word, as the
 * journal's panel and older pages send it, is a list of one. `segments`: a
 * client in any one of them.
 */
export type ClientQuery = { q: string; label: string | string[]; page: number; size?: number; sort?: string; dir?: string; join?: string; conds?: CondInput[]; segments?: Segment[] };

/** A question as it was sent, every part copied by name; what each part may be is checked where it is read. */
export function filterOf(f: ClientQuery | null | undefined): ClientFilter {
  return {
    q: String(f?.q ?? ""),
    // a list stays a list, a word stays a word; what is no word is left out where it is read (src/lib/admin/clients.ts, `filterLabels`)
    label: Array.isArray(f?.label) ? f.label.slice(0, 50) : String(f?.label ?? ""),
    page: Number(f?.page),
    size: Number(f?.size),
    sort: String(f?.sort ?? ""),
    dir: String(f?.dir ?? ""),
    join: String(f?.join ?? ""),
    // each condition is read by its own unit (src/lib/admin/client-filter.ts); what is not whole is left out
    conds: Array.isArray(f?.conds) ? f.conds.slice(0, 50) : [],
    // only the known segments are read (src/lib/admin/client-filter.ts, `cleanSegments`)
    segments: Array.isArray(f?.segments) ? f.segments.slice(0, 10) : [],
  };
}
