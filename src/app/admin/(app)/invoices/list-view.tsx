"use client";

/**
 * «Счета», the list, to its design board: the bar with «+ Новый счёт»,
 * «Сводка по выбранным счетам» and «Инструменты»; the toolbar (search,
 * the status as a menu of ticks, period and dates); the count; one table
 * whose every column sorts and whose rows open the invoice; the foot with
 * the rows a page.
 *
 * A phone (round 21, board 7): «+» and «⋯» in the page's bar (IvTop), the
 * search beside the funnel (the status and the period, in a sheet; «Фильтры ·
 * N» its name, N a badge on it), the status again as three chips with their
 * counts, the invoices as cards.
 * A wide screen keeps the toolbar in one row from 1200px.
 *
 * The status takes any number of its values (Dim, 19.12.2026): an invoice
 * that is any of them, none ticked is every invoice. The chips toggle and
 * «Все» clears; each chip's count is what it alone would show.
 *
 * The rows come whole with the page; filtering, sorting and paging are
 * src/lib/billing/list.ts, here in the browser. «Сводка» sums the rows that
 * the filters leave, and the export asks the server for the same question.
 * A receiver's own page shows the same list of his invoices (`embedded`).
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { filterRows, isStatusFilter, nextSort, pageOf, PAGE_SIZES, sortRows, STATUS_FILTERS, summaryOf, type ListQuery, type ListRow, type SortKey, type StatusFilter, type Sum } from "@/lib/billing/list";
import { euroText } from "@/lib/money";
import { NextIcon, PlusIcon, PrevIcon } from "../../icons";
import { FilterButton } from "../report-bar";
import { useA } from "../../lang";
import { useFrame } from "../frame";
import { MultiPop, TickList, toggled, type PickOption } from "../multi-pick";
import { Sheet } from "../sheet";
import { dmy, INV_ROOT, SortArrow, StatusTag, ToolIcon } from "./common";
import { Dialog, downloadPost, Field, IvTop, MenuButton, Period, type PeriodValue } from "./ui";

// «Референц-номер» after the number, as Isolta's list has «Референц-номер для оплаты»
const COLS: { key: SortKey; num?: boolean }[] = [{ key: "status" }, { key: "receiver" }, { key: "number", num: true }, { key: "reference", num: true }, { key: "date" }, { key: "due" }, { key: "net", num: true }, { key: "gross", num: true }];
/** a phone's status chips (the board): all, drafts, awaiting payment; the other statuses are in «Фильтры» */
const CHIPS: readonly ("" | StatusFilter)[] = ["", "draft", "unpaid"];

export function InvoiceList({ rows, today, initial, canNew = true, embedded = false }: { rows: ListRow[]; today: string; initial: ListQuery; canNew?: boolean; embedded?: boolean }) {
  const A = useA();
  const router = useRouter();
  const frame = useFrame();
  const [q, setQ] = useState(initial.q);
  const [statuses, setStatuses] = useState<StatusFilter[]>(initial.statuses);
  const [period, setPeriod] = useState<PeriodValue>({ gran: "month", from: initial.from, to: initial.to });
  const [sort, setSort] = useState(initial.sort);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<number>(PAGE_SIZES[0]);
  const [summing, setSumming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filtering, setFiltering] = useState(false);

  const asked = useMemo(() => ({ q, statuses, from: period.from, to: period.to, sort }), [q, statuses, period.from, period.to, sort]);
  const found = useMemo(() => sortRows(filterRows(rows, asked, today), asked.sort, today), [rows, asked, today]);
  const pg = pageOf(found, page, size);
  const C = A.inv.lcols;
  const first = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };
  // the chips' counts: what each alone would show with the search and the dates as they are, whatever is ticked
  const counts = useMemo(() => new Map(CHIPS.map((c) => [c, filterRows(rows, { ...asked, statuses: c ? [c] : [] }, today).length])), [rows, asked, today]);
  // «Фильтры · N»: what the sheet holds that the chips do not show
  const inSheet = (statuses.some((s) => !CHIPS.includes(s)) ? 1 : 0) + (period.from || period.to ? 1 : 0);
  const resetSheet = () => {
    first(setStatuses)([]);
    first(setPeriod)({ ...period, from: "", to: "" });
  };
  const statusOptions: PickOption[] = STATUS_FILTERS.map((s) => ({ id: s, name: A.inv.filters[s] }));
  const pickStatuses = first((ids: string[]) => setStatuses(ids.filter(isStatusFilter)));
  /** A chip: its status on or off; «Все» clears them all. */
  const chipOn = (c: "" | StatusFilter) => (c ? statuses.includes(c) : statuses.length === 0);
  const tapChip = (c: "" | StatusFilter) => {
    if (c) pickStatuses(toggled(statuses, c));
    else if (statuses.length) pickStatuses([]);
  };
  const exportItem = (close: () => void) => (
    <button
      type="button"
      role="menuitem"
      disabled={busy}
      onClick={() => {
        close();
        void save();
      }}
    >
      <ToolIcon name="sheet" />
      <span>
        {A.inv.exportXlsx}
        <small>{A.inv.exportHint}</small>
      </span>
    </button>
  );

  const save = async () => {
    setBusy(true);
    try {
      frame.say(A.inv.exported(await downloadPost(`${INV_ROOT}/export`, asked, "rempire-invoices.xlsx")));
    } catch {
      frame.say(A.error, true);
    }
    setBusy(false);
  };

  const body = (
    <>
      <div className="iv-tools is-row">
        <Field label={A.inv.search} className="f-search">
          <input type="search" autoComplete="off" maxLength={120} aria-label={A.inv.search} value={q} onChange={(e) => first(setQ)(e.target.value)} />
        </Field>
        <div className="iv-tools-wide only-wide">
          {/* a div, not the fields' label: the menu's button names itself («Статус: Просроченные») */}
          <div className="iv-field f-sel iv-mp">
            <span>{A.inv.statusLabel}</span>
            <div>
              <MultiPop name={A.inv.statusLabel} label={A.inv.statusLabel} all={A.inv.filters[""]} picked={statuses} options={statusOptions} onChange={pickStatuses} />
            </div>
          </div>
          <Period value={period} today={today} onChange={first(setPeriod)} />
        </div>
        {/* the funnel alone, «Фильтры · N» its name; N as a badge on it (Dim's review of board 18) */}
        <FilterButton word={A.inv.filterBtn(0)} label={A.inv.filterBtn(inSheet)} n={inSheet} className="iv-btn iv-fbtn only-narrow" onClick={() => setFiltering(true)} />
      </div>
      <div className="iv-stchips only-narrow" role="group" aria-label={A.inv.statusLabel}>
        {CHIPS.map((c) => (
          <button key={c || "all"} type="button" className="iv-stchip" aria-pressed={chipOn(c)} onClick={() => tapChip(c)}>
            {`${A.inv.chips[c]} · ${counts.get(c) ?? 0}`}
          </button>
        ))}
      </div>

      <p className="iv-count" role="status">
        {A.inv.countLine(pg.from, pg.to, found.length)}
      </p>

      {rows.length === 0 ? (
        <p className="iv-empty">{A.inv.none}</p>
      ) : found.length === 0 ? (
        <p className="iv-empty">{A.inv.nothingFound}</p>
      ) : (
        <>
          <div className="iv-tablewrap only-wide">
            <table className="iv-table inv-table">
              <thead>
                <tr>
                  {COLS.map((c) => (
                    <th key={c.key} scope="col" className={c.num ? "n" : undefined} style={c.key === "status" ? { width: 120 } : undefined} aria-sort={sort.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                      <button type="button" className="iv-sort" onClick={() => first(setSort)(nextSort(sort, c.key))}>
                        {C[c.key]}
                        <SortArrow />
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pg.rows.map((r) => (
                  <tr key={r.id} className="is-link" onClick={() => router.push(`${INV_ROOT}/${r.id}`)}>
                    <td>
                      <StatusTag A={A} status={r.status} />
                    </td>
                    <td className="b">
                      <Link href={`${INV_ROOT}/${r.id}`} prefetch={false} onClick={(e) => e.stopPropagation()}>
                        {r.receiver}
                      </Link>
                    </td>
                    <td className="n">{r.number}</td>
                    <td className="n">{r.reference}</td>
                    <td>{dmy(r.date)}</td>
                    <td>{dmy(r.due)}</td>
                    <td className="n">{euroText(r.netCents)}</td>
                    <td className="n">{euroText(r.grossCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager pg={pg} total={found.length} size={size} setSize={first(setSize)} setPage={setPage} />
          </div>
          <div className="only-narrow">
            <ul className="iv-cards">
              {pg.rows.map((r) => (
                <li key={r.id}>
                  <Link href={`${INV_ROOT}/${r.id}`} prefetch={false}>
                    <span className="iv-c1">
                      <b>{r.number || r.sub}</b>
                      <StatusTag A={A} status={r.status} />
                    </span>
                    <span className="iv-c2">
                      <span>{r.receiver}</span>
                      <b>{euroText(r.grossCents)}</b>
                    </span>
                    {(r.due || r.date || (r.number && r.sub)) && <small>{[r.due ? `${C.due}: ${dmy(r.due)}` : r.date ? `${C.date}: ${dmy(r.date)}` : "", r.number ? r.sub : ""].filter(Boolean).join(" · ")}</small>}
                  </Link>
                </li>
              ))}
            </ul>
            <Pager pg={pg} total={found.length} size={size} setSize={first(setSize)} setPage={setPage} />
          </div>
        </>
      )}
      {summing && <Summary rows={found} onClose={() => setSumming(false)} />}
      {filtering && (
        <Sheet
          title={A.inv.filterBtn(0)}
          onClose={() => setFiltering(false)}
          bar={
            <>
              <button type="button" className="iv-btn" disabled={!inSheet && !statuses.length} onClick={resetSheet}>
                {A.inv.resetFilters}
              </button>
              <button type="button" className="iv-btn is-main" onClick={() => setFiltering(false)}>
                {A.inv.showN(found.length)}
              </button>
            </>
          }
        >
          <div className="iv-fsheet">
            {/* applied as it is ticked, as the period: «Показать: N» says how many already */}
            <TickList legend={A.inv.statusLabel} picked={statuses} options={statusOptions} onChange={pickStatuses} />
            <Period value={period} today={today} onChange={first(setPeriod)} />
          </div>
        </Sheet>
      )}
    </>
  );

  if (embedded) return body;
  return (
    <>
      <IvTop
        title={A.inv.title}
        star
        add={{ label: A.inv.newInvoice, disabled: !canNew, onClick: () => router.push(`${INV_ROOT}/new`) }}
        more={(close) => (
          <>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                setSumming(true);
              }}
            >
              <ToolIcon name="eye" />
              <span>{A.inv.summary}</span>
            </button>
            {exportItem(close)}
          </>
        )}
      >
        <button type="button" className="iv-btn is-main" disabled={!canNew} onClick={() => router.push(`${INV_ROOT}/new`)}>
          <PlusIcon />
          {A.inv.newInvoice}
        </button>
        <button type="button" className="iv-btn is-long" onClick={() => setSumming(true)}>
          {A.inv.summary}
        </button>
        <MenuButton label={A.inv.tools}>{exportItem}</MenuButton>
      </IvTop>
      <div className="iv-body">
        {!canNew && (
          <p className="iv-warn">
            <Link className="iv-link" href={`${INV_ROOT}/settings`}>
              {A.inv.noIssuer}
            </Link>
          </p>
        )}
        {body}
      </div>
    </>
  );
}

export function Pager({ pg, total, size, setSize, setPage }: { pg: { page: number; pages: number; from: number; to: number }; total: number; size: number; setSize: (n: number) => void; setPage: (n: number) => void }) {
  const A = useA();
  return (
    <div className="iv-tfoot">
      <label>
        {A.inv.perPage}
        <select value={size} onChange={(e) => setSize(Number(e.target.value))}>
          {PAGE_SIZES.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <span>{A.inv.pageOf(pg.from, pg.to, total)}</span>
      <span>
        <button type="button" className="iv-ibtn" aria-label={A.inv.pagePrev} disabled={pg.page <= 1} onClick={() => setPage(pg.page - 1)}>
          <PrevIcon />
        </button>
        <button type="button" className="iv-ibtn" aria-label={A.inv.pageNext} disabled={pg.page >= pg.pages} onClick={() => setPage(pg.page + 1)}>
          <NextIcon />
        </button>
      </span>
    </div>
  );
}

/** «Сводка по выбранным счетам»: counts and sums of the rows the filters leave. */
function Summary({ rows, onClose }: { rows: ListRow[]; onClose: () => void }) {
  const A = useA();
  const S = A.inv.sum;
  const s = summaryOf(rows);
  const line = (key: string, label: string, v: Sum, strong = false, count = true) => (
    <tr key={key} data-row={key} className={strong ? "is-total" : undefined}>
      <td>{label}</td>
      <td>{count ? v.count : ""}</td>
      <td>{euroText(v.netCents)}</td>
      <td>{euroText(v.grossCents)}</td>
    </tr>
  );
  return (
    <Dialog
      title={A.inv.summary}
      onClose={onClose}
      foot={
        <button type="button" className="iv-btn" onClick={onClose}>
          {A.close}
        </button>
      }
    >
      <p className="iv-mute">{S.hint}</p>
      <table className="iv-sum">
        <thead>
          <tr>
            <th />
            <th scope="col">{S.count}</th>
            <th scope="col">{A.inv.lcols.net}</th>
            <th scope="col">{A.inv.lcols.gross}</th>
          </tr>
        </thead>
        <tbody>
          {line("issued", S.issued, s.issued)}
          {line("credits", S.credits, s.credits)}
          {line("turnover", S.turnover, s.turnover, true, false)}
          {line("unpaid", S.unpaid, s.unpaid)}
          {line("overdue", S.overdue, s.overdue)}
          {line("drafts", S.drafts, s.drafts)}
        </tbody>
      </table>
    </Dialog>
  );
}
