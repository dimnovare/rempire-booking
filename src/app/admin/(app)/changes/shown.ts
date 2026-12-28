/**
 * What a row of the change log shows a person (changes-view.tsx): the log keeps
 * whatever the write had at hand, and the page leaves out what says nothing to
 * a reader (an inner id, a value that did not change) and puts the rest in his
 * words. No React in here: tests/changes-shown.test.ts.
 */
import type { ChangeField, ChangeValue } from "@/lib/admin/change-log";
import { isRoleCode, PRESETS, rightDef } from "@/lib/auth/rights-catalogue";
import { eur, type Copy } from "../../copy";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Codes that name nothing on any page: a sale's own code, the shop's address of a product (the row names the product already). */
const INNER = new Set(["sale", "productId", "minus", "batch", "letter"]);
/** Lengths of time, in minutes. */
const MINUTES = new Set(["duration", "minutes", "durationMin", "fromMin", "toMin"]);
const EPOCH = 1e12;

export type ShownWords = {
  A: Copy;
  /** a moment, day and time, in the salon's zone */
  when: (ms: number) => string;
  /** a day kept as «2027-01-31» */
  day: (iso: string) => string;
};

const isId = (v: ChangeValue | null) => !!v && v.t === "text" && UUID_RE.test(v.v);
const isEmpty = (v: ChangeValue | null) => !v || v.t === "none" || (v.t === "list" && !v.v.length) || (v.t === "tree" && !Object.keys(v.v as object).length);

/** The fields worth a line: no inner ids, nothing that stayed as it was. */
export function shownFields(fields: readonly ChangeField[]): ChangeField[] {
  const keys = new Set(fields.map((f) => f.key));
  return fields.filter((f) => {
    if (INNER.has(f.key)) return false;
    // the percent is there in words already
    if (f.key === "bp" && keys.has("percent")) return false;
    if ((isId(f.before) || isId(f.after)) && [f.before, f.after].every((v) => isId(v) || isEmpty(v))) return false;
    if (f.before && f.after) {
      if (isEmpty(f.before) && isEmpty(f.after)) return false;
      if (JSON.stringify(f.before) === JSON.stringify(f.after)) return false;
    }
    return true;
  });
}

/** 1 is Monday: 1 January 2024 was one. */
const weekday = (n: number, intl: string) => {
  const s = new Intl.DateTimeFormat(intl, { weekday: "long", timeZone: "UTC" }).format(Date.UTC(2024, 0, n));
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const isWeekday = (key: string) => /^[1-7]$/.test(key);

/** A field's name for the reader. */
export function fieldName(f: ChangeField, { A }: ShownWords): string {
  if (isWeekday(f.key)) return weekday(Number(f.key), A.intl);
  const tree = [f.before, f.after].some((v) => v && (v.t === "tree" || v.t === "list"));
  return (tree ? A.changes.treeFields[f.key] : undefined) ?? A.changes.fields[f.key] ?? f.key;
}

/** One value of a field in the reader's words. */
export function valueText(key: string, v: ChangeValue | null, w: ShownWords): string {
  const { A } = w;
  const V = A.changes;
  if (isWeekday(key) && isEmpty(v)) return A.schedule.kinds.off;
  if (!v || v.t === "none") return "—";
  if (v.t === "bool") return v.v ? A.yes : V.no;
  if (v.t === "time") return w.when(v.v);
  if (v.t === "money") return eur(v.v);
  if (v.t === "list") return v.v.length ? v.v.map((x) => word(key, x, w)).join(", ") : "—";
  if (v.t === "tree") return tree(key, v.v, w) || "—";
  if (/^\d+$/.test(v.v)) {
    if (MINUTES.has(key)) return A.mins(Number(v.v));
    if (key === "commission_bp" || key === "bp") return `${Number(v.v) / 100} %`;
  }
  return word(key, v.v, w);
}

/** A code of ours as a word; what is no code stays as it is. */
function word(key: string, s: string, w: ShownWords): string {
  const { A } = w;
  const V = A.changes;
  if (key === "changed") return V.fields[s] ?? s;
  if (key === "status") return A.visit.status[s] ?? V.statuses[s] ?? s;
  if (key === "by" || key === "source") return V.byOf[s] ?? V.values[key]?.[s] ?? s;
  // a login's role, kept as its code (rights-catalogue.ts): the reader's words for it
  if ((key === "role" || key === "preset") && isRoleCode(s)) return PRESETS[s][A.lang];
  if (key === "on" || key === "off" || key === "values") return rightDef(s)?.[A.lang] ?? s;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return w.day(s);
  return V.values[key]?.[s] ?? s;
}

/** Hours, a name in three languages, a visit's services: what the log keeps as a structure. */
function tree(key: string, v: unknown, w: ShownWords): string {
  const { A } = w;
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "boolean") return v ? A.yes : A.changes.no;
  if (typeof v === "number") return v > EPOCH ? w.when(v) : String(v);
  if (typeof v === "string") return UUID_RE.test(v) ? "" : word(key, v, w);
  const join = (xs: string[], by = ", ") => xs.filter(Boolean).join(by);
  if (Array.isArray(v)) {
    // a span: from – to
    if (v.length === 2 && v.every((x) => typeof x === "string" && /^\d\d:\d\d/.test(x))) return v.map((x) => String(x).slice(0, 5)).join("–");
    if (v.length === 2 && v.every((x) => typeof x === "number" && x > EPOCH)) return v.map((x) => w.when(x as number)).join(" – ");
    return join(v.map((x) => tree(key, x, w)));
  }
  const o = v as Record<string, unknown>;
  // a text in our three languages: the reader's
  if (typeof o.ru === "string" || typeof o.et === "string" || typeof o.en === "string") return A.pick(o as Parameters<Copy["pick"]>[0]);
  // a visit's service: how long and how much
  if (typeof o.minutes === "number" && typeof o.cents === "number") return `${A.mins(o.minutes)} · ${eur(o.cents)}`;
  return join(
    Object.entries(o).map(([k, x]) => {
      const text = tree(k, x, w);
      if (!text) return "";
      const name = isWeekday(k) ? weekday(Number(k), A.intl) : key === "values" ? word("values", k, w) : (A.changes.fields[k] ?? k);
      return `${name}: ${text}`;
    }),
    "; ",
  );
}
