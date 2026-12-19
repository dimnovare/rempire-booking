"use client";

/**
 * «Клиенты»: the list.
 *
 * **From 900px it is the client base in full** (the owner, 19.11.2026; laid
 * out as the design board «Клиенты, список», in the new-style controls of
 * the journal's bar; round 22, the board «Клиенты»): the title with its
 * star and «Операции с Excel» and «Добавить клиента» on the right; one
 * search field; one row with the segments as chips that say how many
 * clients each holds («Все · Новые · Повторные · Потерянные») and, beside
 * them, «По визитам ▾», «По клиентам ▾» and the bin (base-filters.tsx);
 * the conditions under that row; the table with a tick per row, a click on
 * a head to sort and a cog for the columns; and a bar that stays at the
 * bottom: the page size, the pager, «Показаны результаты с 1 до 25 из N»
 * and «Действия» (base-actions.tsx).
 *
 * **A phone keeps its simple list:** the search, the categories as a menu
 * of ticks, a row per client, 25 a page; of the above it takes only the
 * chips.
 *
 * Every filter takes any number of its values (Dim, 19.12.2026): two
 * segments lit, or two categories ticked, are the clients in either. The
 * segments are their own part of the question, beside the conditions: a
 * chip leaves the conditions as they are.
 *
 * The first page comes from the server with the page, and so do the
 * chips' numbers. Everything after it (a search, a condition, an order,
 * another page) is asked for by an action and kept here: what is typed is
 * a client's name or phone, and those stay out of the address.
 *
 * Nothing waits for a button: the search and the conditions are asked a
 * moment after the last change, a chip, the bin, the join, a sort or a
 * page at once. A condition that is not whole yet (a barber not picked, a
 * number not typed) is left out until it is. Enter in the search asks at
 * once. The ticks are of the rows in view: a new question takes them off.
 *
 * A client's card opens over the list (layout.tsx): from 900px the list
 * stays in view behind the drawer with the open client's row outlined in
 * lime; on a phone the card is the page and the list is put away until
 * the card is closed. Either way the search is still there afterwards.
 * When the card changes, adds or deletes a client it says so
 * (CLIENTS_CHANGED), and the list asks for its page and its numbers again.
 */
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ClientColumn } from "@/lib/admin/client-columns";
import { PAGE_SIZE, PAGE_SIZES, type ClientSort, type CondInput, type CondKind, type Join, type Segment } from "@/lib/admin/client-filter";
import type { ListMay } from "@/lib/admin/client-scope";
import type { ClientList, SegmentCounts } from "@/lib/admin/clients";
import { listParam } from "@/lib/list-param";
import { eur } from "../../copy";
import { NextIcon, PlusIcon, PrevIcon } from "../../icons";
import { useA } from "../../lang";
import { useFrame } from "../frame";
import { MultiPop } from "../multi-pick";
import { Sheet } from "../sheet";
import { Titled } from "../star";
import { listClientsAction, saveClientAction, segmentCountsAction, setColumnsAction } from "./actions";
import { ActionDialog, ActionsMenu, ExcelMenu, Pager, type Started } from "./base-actions";
import { CondRows, draftOf, FilterMenus, inputOf, isWhole, newDraft, Segments, type CondOptions, type Draft } from "./base-filters";
import { BaseTable, blankColumns } from "./base-table";
import { CLIENTS_CHANGED } from "./card-fields";
import type { ClientQuery } from "./query";
import "./clients.css";

/** After the last keystroke or change of a condition, before the list is asked for. */
const DELAY = 300;
/** What the list is asked: every part is there; the categories always as a list. */
type Asked = Required<Omit<ClientQuery, "label">> & { label: string[] };
const ALL: Asked = { q: "", label: [], page: 1, size: PAGE_SIZE, sort: "name", dir: "asc", join: "and", conds: [], segments: [] };
const isAll = (f: Asked) => !f.q && !f.label.length && f.page === 1 && f.size === PAGE_SIZE && f.sort === "name" && f.dir === "asc" && !f.conds.length && !f.segments.length;
/** The conditions as they are asked: the whole ones only. */
const condsOf = (rows: readonly Draft[]): CondInput[] => rows.filter(isWhole).map(inputOf);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** The chips' numbers anew, after a client was added, changed or deleted; a failure keeps the old ones. */
const recount = (set: (c: SegmentCounts) => void) =>
  void segmentCountsAction().then(
    (c) => c && set(c),
    () => {},
  );

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </svg>
  );
}

export type ClientsViewProps = {
  initial: ClientList;
  /** the chips' numbers: the whole base and each segment today */
  counts: SegmentCounts;
  tz: string;
  /** what the login may do with the list (its rights): the export, adding, a mass message, «Удалить из базы» */
  may: ListMay;
  /** the columns this login keeps in the table */
  columns: ClientColumn[];
  /** what the conditions pick from: the barbers and the services */
  staff: CondOptions["staff"];
  services: CondOptions["services"];
};

export function ClientsView({ initial, counts: initialCounts, tz, may, columns, staff, services }: ClientsViewProps) {
  const A = useA();
  const C = A.clients;
  const B = C.base;
  const frame = useFrame();
  // the client whose card is open over the list (/admin/clients/<id>), if any
  const { id: open } = useParams<{ id?: string }>();
  // what is in the field, and what the list was last asked for (a moment behind the typing)
  const [text, setText] = useState("");
  const [f, setF] = useState<Asked>(ALL);
  const [data, setData] = useState(initial);
  const [counts, setCounts] = useState<SegmentCounts | null>(initialCounts);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // the conditions as they are being put together; the whole ones are asked a moment after a change
  const [rows, setRows] = useState<Draft[]>([]);
  const [join, setJoin] = useState<Join>("and");
  const [ticks, setTicks] = useState<ReadonlySet<string>>(new Set());
  const [cols, setCols] = useState<readonly ClientColumn[]>(columns);
  // the action picked under «Действия», with the clients it is for
  const [started, setStarted] = useState<Started | null>(null);
  const r = useRef({ seq: 0, started: false, timer: 0, f: ALL });

  // the server sent the first page anew (a client was added, the section was opened again):
  // that is the list as long as nothing is searched for, and the chips' numbers
  const [sent, setSent] = useState(initial);
  const [sentCounts, setSentCounts] = useState(initialCounts);
  if (sent !== initial) {
    setSent(initial);
    if (isAll(f)) setData(initial);
  }
  if (sentCounts !== initialCounts) {
    setSentCounts(initialCounts);
    setCounts(initialCounts);
  }

  useEffect(() => {
    const s = r.current;
    s.f = f;
    // the first page came with the page itself. Every later run asks: a new search, or this
    // page shown again after a client's card (Next keeps it, hidden, and its effects start anew)
    if (!s.started) {
      s.started = true;
      return;
    }
    const n = ++s.seq;
    setBusy(true);
    listClientsAction(f).then(
      (list) => {
        if (n !== s.seq) return;
        setData(list);
        // a tick stays only on a row that is still in view
        setTicks((cur) => (cur.size ? new Set(list.rows.filter((c) => cur.has(c.id)).map((c) => c.id)) : cur));
        setBusy(false);
        setFailed(false);
      },
      () => {
        if (n !== s.seq) return;
        setBusy(false);
        setFailed(true);
      },
    );
    // an answer that comes after the next question, or after the page is left, is dropped
    return () => {
      s.seq++;
    };
  }, [f]);
  useEffect(() => {
    const s = r.current;
    return () => window.clearTimeout(s.timer);
  }, []);
  // a card saved, added or deleted a client: the same search, asked for again, and the chips' numbers
  useEffect(() => {
    const again = () => {
      setF((cur) => ({ ...cur }));
      recount(setCounts);
    };
    window.addEventListener(CLIENTS_CHANGED, again);
    return () => window.removeEventListener(CLIENTS_CHANGED, again);
  }, []);

  /** A new question, asked now: the ticks were of the rows of the old one. */
  const ask = (next: (cur: Asked) => Asked) => {
    window.clearTimeout(r.current.timer);
    setTicks(new Set());
    setF(next);
  };
  /**
   * The search, the conditions and the segments as they stand, asked a moment after the last change (or
   * now): the words typed, the conditions that are whole, the segments lit (`segs`; as last asked when
   * not given). Nothing is asked when that is what was asked last.
   */
  const settle = (t: string, rs: readonly Draft[], j: Join, now = false, segs?: Segment[]) => {
    window.clearTimeout(r.current.timer);
    const go = () => {
      const q = t.trim();
      const conds = condsOf(rs);
      const cur = r.current.f;
      const segments = segs ?? cur.segments;
      if (cur.q === q && cur.join === j && same(cur.conds, conds) && same(cur.segments, segments)) return;
      ask((c) => ({ ...c, q, conds, join: j, segments, page: 1 }));
    };
    if (now) go();
    else r.current.timer = window.setTimeout(go, DELAY);
  };
  // «Мои клиенты» in the journal's panel «Моё» (journal-mine.tsx): /admin/clients?barber=<id> opens the list
  // on the clients who came to that barber, as the condition «По визитам: Барбер» would. A barber's id is
  // no client's data, so it may be in the address; what is typed in the search still never is. Several
  // (`?barber=a,b`) tick each; an id that is none of the salon's barbers is left out.
  const preset = listParam(useSearchParams().getAll("barber")).join(",");
  useEffect(() => {
    const ids = listParam(preset).filter((id) => staff.some((s) => s.id === id));
    if (!ids.length) return;
    const cond: CondInput = { kind: "barber", ids };
    setRows([draftOf(cond)]);
    setJoin("and");
    ask((cur) => ({ ...cur, conds: [cond], join: "and", segments: [], page: 1 }));
    // once, for the barbers the address names
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset]);
  const type = (v: string) => {
    setText(v);
    settle(v, rows, join);
  };
  const turn = (page: number) => {
    ask((cur) => ({ ...cur, page }));
    window.scrollTo({ top: 0 });
  };
  const reset = () => {
    setText("");
    setRows([]);
    ask((cur) => ({ ...ALL, size: cur.size, sort: cur.sort, dir: cur.dir }));
  };
  /** The conditions changed (a field, a cross, a new one); the segments stay as they are. */
  const editRows = (next: Draft[]) => {
    setRows(next);
    settle(text, next, join);
  };
  const addRow = (kind: CondKind) => editRows([...rows, newDraft(kind)]);
  const pickJoin = (j: Join) => {
    setJoin(j);
    settle(text, rows, j, true);
  };
  /** The bin: every condition off, and the list without them; the segments stay. */
  const clear = () => {
    setRows([]);
    settle(text, [], join, true);
  };
  /** The segments lit, asked at once: the clients in any one of them, with the conditions as they are. */
  const pickSegments = (next: Segment[]) => settle(text, rows, join, true, next);
  /** «Все»: every segment and every condition off, as the chip says; what is typed in the search stays. */
  const pickAll = () => {
    setRows([]);
    setJoin("and");
    settle(text, [], "and", true, []);
  };
  const sortBy = (sort: ClientSort) => ask((cur) => ({ ...cur, sort, dir: cur.sort === sort ? (cur.dir === "asc" ? "desc" : "asc") : sort === "name" ? "asc" : "desc", page: 1 }));
  /** The columns are shown changed at once and kept for the login. */
  const pickColumns = (next: ClientColumn[]) => {
    const before = cols;
    setCols(next);
    setColumnsAction(next).then(
      (kept) => kept && setCols(kept),
      () => {
        setCols(before);
        frame.say(A.error, true);
      },
    );
  };

  const day = new Intl.DateTimeFormat(A.intl, { timeZone: tz, day: "2-digit", month: "2-digit", year: "numeric" });
  const filtered = !!(f.q || f.label.length || f.conds.length || f.segments.length);
  // a category that is picked but no client carries any more still shows as picked
  const labels = [...data.labels, ...f.label.filter((l) => !data.labels.includes(l))];
  const from = (data.page - 1) * data.size + 1;
  // the columns that are empty for every client in view step aside (the cog still lists them)
  const blank = blankColumns(data.rows, cols);

  return (
    <div className={`cl-listpart cb${open ? " is-behind" : ""}`}>
      <div className="adm-page-head cl-top">
        <div className="cb-titles">
          <Titled page="clients">
            <h1 className="adm-h1">
              <span className="only-narrow">{C.title}</span>
              <span className="only-wide">{B.title}</span>
            </h1>
          </Titled>
          <p className="cb-crumb only-wide">{C.title}</p>
        </div>
        <div className="cb-head-btns">
          <div className="only-wide">
            <ExcelMenu owner={may.export} question={f} />
          </div>
          {may.edit && <AddClient />}
        </div>
      </div>
      {data.total === 0 && !filtered && !busy ? (
        <p className="adm-note">{failed ? A.error : C.none}</p>
      ) : (
        <>
          <form
            className="cl-filters cb-searchrow"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              settle(text, rows, join, true);
            }}
          >
            <label className="cl-search">
              <SearchIcon />
              <input type="search" enterKeyHint="search" autoComplete="off" maxLength={60} placeholder={C.search} aria-label={C.search} value={text} onChange={(e) => type(e.target.value)} />
            </label>
            {labels.length > 0 && (
              // the categories, any number ticked: a client with any one of them («Все категории» with none)
              <div className="cl-cats only-narrow">
                <MultiPop
                  name={C.label}
                  label={C.label}
                  all={C.allLabels}
                  picked={f.label}
                  options={labels.map((l) => ({ id: l, name: l }))}
                  onChange={(label) => ask((cur) => ({ ...cur, label, page: 1 }))}
                />
              </div>
            )}
          </form>
          <div className="cb-filterrow">
            <Segments value={f.segments} all={f.segments.length === 0 && rows.length === 0} counts={counts} onPick={pickSegments} onAll={pickAll} />
            <FilterMenus count={rows.length} onAdd={addRow} onClear={clear} />
          </div>
          <CondRows rows={rows} join={join} options={{ staff, services, labels: data.labels }} onRows={editRows} onJoin={pickJoin} />
          <p className={failed ? "adm-err" : "adm-meta only-narrow"} role="status">
            {failed ? A.error : C.count(data.total, filtered)}
          </p>
          {data.total === 0 ? (
            <div className="cl-empty">
              <p className="adm-meta">{C.nothing}</p>
              <button type="button" className="adm-btn adm-btn-line adm-btn-sm" onClick={reset}>
                {C.reset}
              </button>
            </div>
          ) : (
            <div className={`cl-list${busy ? " is-busy" : ""}`}>
              {/* a table on a wide screen; a row per client on a phone */}
              <BaseTable rows={data.rows} open={open} tz={tz} columns={cols} blank={blank} onColumns={pickColumns} sort={f.sort} dir={f.dir} onSort={sortBy} ticks={ticks} onTicks={setTicks} />
              <ul className="adm-list only-narrow">
                {data.rows.map((c) => (
                  <li key={c.id}>
                    <Link className="adm-item cl-item" href={`/admin/clients/${c.id}`} prefetch={false}>
                      <span className="txt">
                        <b>{c.name}</b>
                        {(c.phone || c.email) && <small>{[c.phone, c.email].filter(Boolean).join(" · ")}</small>}
                        <small>{c.visits ? [A.visit.visitsN(c.visits), c.lastVisit ? C.lastOn(day.format(c.lastVisit)) : ""].filter(Boolean).join(" · ") : C.noVisits}</small>
                        {c.labels.length > 0 && (
                          <span className="tags">
                            {c.labels.map((l) => (
                              <span key={l} className="adm-tag">
                                {l}
                              </span>
                            ))}
                          </span>
                        )}
                      </span>
                      <span className="end price">{eur(c.soldCents)}</span>
                      <span className="adm-chev">
                        <NextIcon />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {data.pages > 1 && (
            <nav className="cl-pages only-narrow" aria-label={C.pages}>
              <button type="button" className="adm-btn adm-btn-line adm-btn-sm" disabled={data.page <= 1 || busy} onClick={() => turn(data.page - 1)}>
                <PrevIcon size={16} />
                {C.prev}
              </button>
              <span>{C.page(data.page, data.pages)}</span>
              <button type="button" className="adm-btn adm-btn-line adm-btn-sm" disabled={data.page >= data.pages || busy} onClick={() => turn(data.page + 1)}>
                {C.next}
                <NextIcon size={16} />
              </button>
            </nav>
          )}
          {data.total > 0 && (
            <div className="cb-bar only-wide">
              <label className="cb-size">
                <select aria-label={B.perPageLabel} value={f.size} onChange={(e) => ask((cur) => ({ ...cur, size: Number(e.target.value), page: 1 }))}>
                  {PAGE_SIZES.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
                <span>{B.perPage}</span>
              </label>
              <Pager page={data.page} pages={data.pages} busy={busy} onTurn={turn} />
              <span className="cb-space" />
              <span className="cb-shown">{B.shown(from, from + data.rows.length - 1, data.total)}</span>
              <ActionsMenu ticked={data.rows.filter((c) => ticks.has(c.id)).map((c) => c.id)} total={data.total} question={f} may={may} onStart={setStarted} />
            </div>
          )}
        </>
      )}
      {/* beside the list, not in its bar: the window stays while the list behind it is asked for again */}
      {started && (
        <ActionDialog
          started={started}
          labels={data.labels}
          onClose={() => setStarted(null)}
          onDone={() => {
            ask((cur) => ({ ...cur }));
            recount(setCounts);
          }}
        />
      )}
    </div>
  );
}

type NewClient = { name: string; phone: string; email: string };
const EMPTY: NewClient = { name: "", phone: "", email: "" };

/** «Добавить клиента»: a name, and a phone and an e-mail if there are any; his card opens next. */
function AddClient() {
  const A = useA();
  const C = A.clients;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [d, setD] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  // what to fix; with `other`, the client who has this phone already
  const [err, setErr] = useState<{ text: string; other?: string } | null>(null);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await saveClientAction(null, d);
      if (res.ok) {
        // closed before his card opens: this page is kept, and «back» must not find the sheet still open
        setOpen(false);
        setBusy(false);
        return router.push(`/admin/clients/${res.id}`);
      }
      setErr(res.field === "phoneTaken" ? { text: C.taken, other: res.clientId } : { text: A.visit.invalid(res.field) });
    } catch {
      setErr({ text: A.error });
    }
    setBusy(false);
  };

  return (
    <>
      <button
        type="button"
        className="adm-btn adm-btn-lime adm-btn-sm"
        onClick={() => {
          setD(EMPTY);
          setErr(null);
          setOpen(true);
        }}
      >
        <PlusIcon />
        {C.add}
      </button>
      {open && (
        <Sheet
          title={A.visit.newClient}
          onClose={() => !busy && setOpen(false)}
          bar={
            <>
              {err && (
                <p className="adm-err" role="alert">
                  {err.text}
                  {err.other && (
                    <>
                      {" "}
                      <Link href={`/admin/clients/${err.other}`} prefetch={false}>
                        {C.openHim}
                      </Link>
                    </>
                  )}
                </p>
              )}
              <button type="submit" form="cl-new" className="adm-btn adm-btn-lime" disabled={busy}>
                {C.add}
              </button>
            </>
          }
        >
          <form
            id="cl-new"
            className="adm-form"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <label className="adm-field">
              <span>{A.visit.name}</span>
              {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
              <input required autoFocus autoComplete="off" maxLength={120} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
            </label>
            <label className="adm-field">
              <span>{A.visit.phone}</span>
              <input type="tel" inputMode="tel" autoComplete="off" maxLength={40} placeholder="+372" aria-describedby="cl-new-phone" value={d.phone} onChange={(e) => setD({ ...d, phone: e.target.value })} />
            </label>
            <p className="adm-meta cl-hint" id="cl-new-phone">
              {C.phoneHint}
            </p>
            <label className="adm-field">
              <span>{C.email}</span>
              <input type="email" inputMode="email" autoComplete="off" maxLength={254} value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} />
            </label>
          </form>
        </Sheet>
      )}
    </>
  );
}
