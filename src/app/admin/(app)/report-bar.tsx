"use client";

/**
 * The one filter bar of the report lists «Записи», «Отзывы» and
 * «Изменения» (round 22, board 12; its look is report-bar.css, from 900px).
 *
 *   - the period first: «Сегодня · Неделя · Месяц» and the dates as they
 *     stand, which open two date fields of their own («Свои даты»);
 *   - on «Записи», which date the period is of: «по дате визита» or «по
 *     дате создания», one switch instead of a second pair of fields;
 *   - the page's own menus beside it; every change asks at once, there is
 *     no «Показать» on a wide screen;
 *   - under the list: «1–25 из 663», the page size, and the pager.
 *
 * A phone keeps the filters in a sheet with «Показать» (the list is under
 * the sheet): there the period is the same three and its two fields, open.
 *
 * Every day here is the salon's own («2026-12-17»): the page sends today.
 */
import { addMonths } from "@/lib/admin/record-filter";
import { addDays, isoWeekday } from "@/lib/tz";
import { CaretIcon, FunnelIcon } from "../icons";
import { useA } from "../lang";
import { Pager } from "./clients/base-actions";
import { Pop } from "./pop";
import "./report-bar.css";

/** A period: two days of the salon, either may be empty. */
export type Span = { from: string; to: string };
const PRESETS = ["today", "week", "month"] as const;
type Preset = (typeof PRESETS)[number];

/** Today; this week, Monday to Sunday; this month, its first day to its last. */
export function presetSpans(today: string): Record<Preset, Span> {
  const monday = addDays(today, 1 - isoWeekday(today));
  const first = `${today.slice(0, 8)}01`;
  return {
    today: { from: today, to: today },
    week: { from: monday, to: addDays(monday, 6) },
    month: { from: first, to: addDays(addMonths(first, 1), -1) },
  };
}

/** Which of the three a period is, if it is one. */
export function presetOf(span: Span, today: string): Preset | null {
  const spans = presetSpans(today);
  return PRESETS.find((k) => spans[k].from === span.from && spans[k].to === span.to) ?? null;
}

/** «16.11.2026» in the reader's language, from a day of the salon. */
function useDay() {
  const A = useA();
  const f = new Intl.DateTimeFormat(A.intl, { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" });
  return (d: string) => {
    const [y, m, day] = d.split("-").map(Number);
    return f.format(Date.UTC(y, m - 1, day));
  };
}

/**
 * The period: three presets and the dates. `labels` name the two date
 * fields as the page has them («Визит с», «Визит до»…). `open`: the fields
 * shown under the presets (a phone's sheet) instead of behind the dates'
 * own button.
 */
export function PeriodPick({ span, today, labels, onChange, open }: { span: Span; today: string; labels: { from: string; to: string }; onChange: (s: Span) => void; open?: boolean }) {
  const A = useA();
  const L = A.listBar;
  const day = useDay();
  const spans = presetSpans(today);
  const picked = presetOf(span, today);
  const text = span.from && span.to ? `${day(span.from)} – ${day(span.to)}` : span.from ? L.since(day(span.from)) : span.to ? L.until(day(span.to)) : L.anyDates;
  const field = (key: "from" | "to", cls: string) => (
    <label className={cls}>
      <span>{labels[key]}</span>
      <input
        type="date"
        value={span[key]}
        min={key === "to" ? span.from || undefined : undefined}
        max={key === "from" ? span.to || undefined : undefined}
        onChange={(e) => onChange({ ...span, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <>
      <div className="rb-seg" role="group" aria-label={L.period}>
        {PRESETS.map((k) => (
          <button key={k} type="button" className="rb-sg" aria-pressed={picked === k} onClick={() => onChange(spans[k])}>
            {L[k]}
          </button>
        ))}
        {!open && (
          <Pop
            kind="dialog"
            name={L.dates}
            place="left"
            pressed={picked === null}
            className="rb-sg rb-own"
            button={
              <>
                <span>{text}</span>
                <CaretIcon size={10} />
              </>
            }
          >
            {() => (
              <div className="rb-dates">
                {field("from", "rb-date")}
                {field("to", "rb-date")}
                <button type="button" className="adm-link rb-any" disabled={!span.from && !span.to} onClick={() => onChange({ from: "", to: "" })}>
                  {L.anyDates}
                </button>
              </div>
            )}
          </Pop>
        )}
      </div>
      {open && (
        <div className="adm-row">
          {field("from", "adm-field")}
          {field("to", "adm-field")}
        </div>
      )}
    </>
  );
}

/** «Записи»: which date the period is of. */
export type DateKind = "visit" | "created";

export function DateKindPick({ value, onChange }: { value: DateKind; onChange: (k: DateKind) => void }) {
  const A = useA();
  const L = A.listBar;
  return (
    <div className="rb-seg" role="group" aria-label={L.which}>
      {(["visit", "created"] as const).map((k) => (
        <button key={k} type="button" className="rb-sg" aria-pressed={value === k} onClick={() => value !== k && onChange(k)}>
          {k === "visit" ? L.byVisit : L.byCreated}
        </button>
      ))}
    </div>
  );
}

/**
 * A chip with its count (round 22, board 18; «Сообщения» had them first,
 * round 21): the status and the source on «Записи», the channel on
 * «Сообщения». Pressed is the pick, dark. From 900px a row of them wraps;
 * on a phone they are one row that scrolls sideways (`.rb-scroll`).
 */
export function CountChip({ label, n, on, onClick, className }: { label: string; n: number; on: boolean; onClick: () => void; className?: string }) {
  return (
    <button type="button" className={`rb-chip${className ? ` ${className}` : ""}`} aria-pressed={on} onClick={onClick}>
      {label} <span className="num">{n}</span>
    </button>
  );
}

/**
 * The filters' button (round 22, Dim's review of board 18): the funnel
 * alone, no word. The word is its name and its tooltip («Фильтры», or
 * «Фильтры · 2» with two set); how many are set is a small badge on the
 * icon. A phone's button is 44px square. `label` names it when the page has
 * its own words for the count (Счета's «Фильтры · N»).
 */
export function FilterButton({ word, n, onClick, className, label }: { word: string; n: number; onClick: () => void; className?: string; label?: string }) {
  return (
    <button type="button" className={`${className ?? "adm-btn adm-btn-line adm-btn-sm"} rb-fbtn`} aria-label={label ?? filterName(word, n)} title={word} aria-haspopup="dialog" onClick={onClick}>
      <FilterMark n={n} size={18} />
    </button>
  );
}

/** The funnel and its badge: for a menu's own button (a `Pop`) as well. */
export function FilterMark({ n, size }: { n: number; size?: number }) {
  return (
    <>
      <FunnelIcon size={size} />
      {n > 0 && (
        <span className="rb-fbadge" aria-hidden="true">
          {n}
        </span>
      )}
    </>
  );
}

/** «Фильтры», or «Фильтры · 2» with two set: the button's name. */
export const filterName = (word: string, n: number) => (n > 0 ? `${word} · ${n}` : word);

/**
 * How many of the filters are set: the parts of a question that are not
 * the page's own first question's. `groups` lists the parts a sheet holds;
 * a group counts once (the period's two days are one filter).
 */
export function setCount<T extends object>(asked: T, first: T, groups: readonly (readonly (keyof T)[])[]): number {
  return groups.filter((g) => g.some((k) => JSON.stringify(asked[k]) !== JSON.stringify(first[k]))).length;
}

/** Under the list, from 900px: «1–25 из 663», how many a page, and the pager. */
export function ListFoot({
  total,
  page,
  pages,
  size,
  sizes,
  busy,
  sizeLabel,
  sizeWord,
  onSize,
  onTurn,
}: {
  total: number;
  page: number;
  pages: number;
  size: number;
  sizes: readonly number[];
  busy: boolean;
  /** the select's name («Записей на странице») and the words after it («результатов на странице») */
  sizeLabel: string;
  sizeWord: string;
  onSize: (n: number) => void;
  onTurn: (page: number) => void;
}) {
  const A = useA();
  const first = total ? (page - 1) * size + 1 : 0;
  const last = Math.min(total, page * size);
  return (
    <div className="rb-foot only-wide">
      <p className="rb-size">
        <span className="rb-range">{A.listBar.range(first, last, total)}</span>
        <select aria-label={sizeLabel} value={size} onChange={(e) => onSize(Number(e.target.value))}>
          {sizes.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <span>{sizeWord}</span>
      </p>
      {pages > 1 && <Pager page={page} pages={pages} busy={busy} onTurn={onTurn} />}
    </div>
  );
}
