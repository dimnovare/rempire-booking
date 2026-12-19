"use client";

/**
 * «Отзывы»: the clients' reviews, as the reviews report of the tool we
 * follow (docs/altegio-pages.md, «Отзывы»), with the one filter bar of
 * «Записи» since round 22 (board 12, report-bar.tsx).
 *
 * **From 900px:** the title with its star, the breadcrumb «Отчёты»,
 * «Найдено N» and the average beside it; the bar: the period first
 * («Сегодня · Неделя · Месяц» or the review's dates), then menus of ticks,
 * any number in each (Dim 19.12.2026; none ticked is every review): about
 * whom («О компании» and the barbers), the rating, new / on the booking
 * page / hidden; every tick asks at once. The table: date, client (his card
 * when he is known, the phone under the name), the barber, five stars, the
 * text, and «Скрыть» / «Показать» at the end; under it «1–25 из N», the
 * page size and the pager.
 *
 * **A phone:** a card per review, the filters in a sheet with «Показать»:
 * the same choices as checkboxes.
 *
 * «Скрыть» is ours for the tool's «Удалить»: the review leaves the booking
 * page and the barber's average, and stays here, pale, to be shown again.
 * Every question after the page's own first is asked by an action.
 *
 * A review a client sent from the salon's page (salon-review.tsx) waits
 * here, first in the list with «Новый», until it is looked at: «Одобрить»
 * puts it on the booking page, «Скрыть» keeps it off. Over the list, «N
 * новых отзывов ждут проверки» and «Показать новые» while any wait.
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { REVIEW_COMPANY, REVIEW_PAGE_SIZES, REVIEW_SHOWN, type ReviewQuery, type ReviewShown } from "@/lib/admin/review-filter";
import type { ReviewList, ReviewRow, ReviewsMay } from "@/lib/reviews";
import { Ava, NextIcon, PrevIcon } from "../../icons";
import { useA } from "../../lang";
import { useFrame } from "../frame";
import { MultiPop, TickList, type PickOption } from "../multi-pick";
import { FilterButton, ListFoot, PeriodPick, setCount } from "../report-bar";
import { Sheet } from "../sheet";
import { StarShape, Titled } from "../star";
import { listReviewsAction, setReviewHiddenAction } from "./actions";
import "./moderation.css";

type Asked = Required<ReviewQuery>;
type Option = { id: string; name: string };

export type ReviewsViewProps = {
  initial: ReviewList;
  /** the page's own first question: what `initial` answers */
  first: Asked;
  /** the salon's day: what «Сегодня», «Неделя» and «Месяц» are counted from */
  today: string;
  tz: string;
  may: ReviewsMay;
  /** the barbers the filter picks from */
  staff: Option[];
};

const same = (a: Asked, b: Asked) => JSON.stringify(a) === JSON.stringify(b);

/** Five stars, as many lit as the rating; the number is for a screen reader. */
function Stars({ n, label }: { n: number; label: string }) {
  return (
    <span className="rv-stars" role="img" aria-label={label}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={i <= n ? "is-on" : undefined}>
          <StarShape filled size={14} />
        </span>
      ))}
    </span>
  );
}

export function ReviewsView({ initial, first, today, tz, may, staff }: ReviewsViewProps) {
  const A = useA();
  const V = A.reviews;
  const frame = useFrame();
  // what the list was last asked for; the phone's sheet sets its own copy until «Показать»
  const [asked, setAsked] = useState<Asked>(first);
  const [draft, setDraft] = useState<Asked>(first);
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // the review whose «Скрыть» / «Показать» is on its way
  const [turning, setTurning] = useState<string | null>(null);
  const r = useRef({ seq: 0, started: false });

  // the server sent the first page anew: that is the list while the question is still the page's own
  const [sent, setSent] = useState(initial);
  if (sent !== initial) {
    setSent(initial);
    if (same(asked, first)) setData(initial);
  }

  useEffect(() => {
    const s = r.current;
    // the first page came with the page; every later run asks (a new question, or the page shown again)
    if (!s.started) {
      s.started = true;
      return;
    }
    const n = ++s.seq;
    setBusy(true);
    listReviewsAction(asked).then(
      (list) => {
        if (n !== s.seq) return;
        setData(list);
        setBusy(false);
        setFailed(false);
      },
      () => {
        if (n !== s.seq) return;
        setBusy(false);
        setFailed(true);
      },
    );
    return () => {
      s.seq++;
    };
  }, [asked]);

  /** A part of the bar changed: asked at once, from the first page. */
  const change = (patch: Partial<Asked>) => setAsked({ ...asked, ...patch, page: 1 });
  /** «Показать» in the phone's sheet. */
  const show = () => {
    setFiltersOpen(false);
    setAsked({ ...draft, page: 1 });
  };
  const openFilters = () => {
    setDraft(asked);
    setFiltersOpen(true);
  };
  const turnPage = (page: number) => {
    setAsked({ ...asked, page });
    window.scrollTo({ top: 0 });
  };
  const set = (patch: Partial<Asked>) => setDraft((cur) => ({ ...cur, ...patch }));

  const hide = async (v: ReviewRow, hidden: boolean) => {
    setTurning(v.id);
    try {
      const res = await setReviewHiddenAction(v.id, hidden);
      if (res.ok) {
        // a new one looked at is new no more, either way
        setData((cur) => ({
          ...cur,
          waiting: v.pending ? Math.max(0, cur.waiting - 1) : cur.waiting,
          rows: cur.rows.map((x) => (x.id === v.id ? { ...x, hidden: res.hidden, pending: false } : x)),
        }));
        frame.say(v.pending ? (res.hidden ? V.declined : V.approved) : res.hidden ? V.hidden : V.unhidden);
      } else frame.say(res.code === "forbidden" ? A.rights.none : A.error, true);
    } catch {
      frame.say(A.error, true);
    }
    setTurning(null);
  };

  const day = new Intl.DateTimeFormat(A.intl, { timeZone: tz, day: "2-digit", month: "2-digit", year: "numeric" });
  const one = new Intl.NumberFormat(A.intl, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const nameOf = (v: ReviewRow) => v.authorName || V.noName;
  const aboutOf = (v: ReviewRow) => (v.staffName ? V.about(v.staffName) : V.aboutCompany);

  /* ---------- the filters: ticks, any number in each (Dim 19.12); the wide bar's menus ask at once, a phone's sheet sets its draft ---------- */

  const staffOptions: PickOption[] = [{ id: REVIEW_COMPANY, name: V.company }, ...staff];
  const ratingOptions: PickOption[] = [5, 4, 3, 2, 1].map((n) => ({ id: String(n), name: V.stars(n) }));
  const shownOptions: PickOption[] = REVIEW_SHOWN.map((k) => ({ id: k, name: V.shownOf[k] }));
  const picks = (q: Asked, put: (patch: Partial<Asked>) => void) => [
    { key: "staff", name: V.staff, label: V.staff, all: V.allReviews, picked: q.staffIds, options: staffOptions, onChange: (staffIds: string[]) => put({ staffIds }) },
    { key: "rating", name: V.rating, label: V.rating, all: V.anyRating, picked: q.ratings.map(String), options: ratingOptions, onChange: (ids: string[]) => put({ ratings: ids.map(Number) }) },
    // the ids are REVIEW_SHOWN's own; the server keeps only those anyway
    { key: "shown", name: V.shown, label: V.shownCount, all: V.shownOf.all, picked: q.shown, options: shownOptions, onChange: (ids: string[]) => put({ shown: ids as ReviewShown[] }) },
  ];
  const dateLabels = { from: V.fromLabel, to: V.toLabel };

  // the new ones alone, from the line over the list; the line goes while they are all that is asked
  const showWaiting = () => {
    setDraft((cur) => ({ ...cur, shown: ["pending"] }));
    setAsked({ ...asked, shown: ["pending"], page: 1 });
  };
  const waitingAlone = asked.shown.length === 1 && asked.shown[0] === "pending";
  const tagOf = (v: ReviewRow) =>
    v.pending ? <small className="rv-tag rv-new">{V.newTag}</small> : v.hidden ? <small className="rv-tag">{V.hiddenTag}</small> : null;
  const rowClass = (v: ReviewRow) => (v.pending ? "is-new" : v.hidden ? "is-hidden" : "");
  /** A new one: «Одобрить» and «Скрыть»; any other: «Скрыть» or «Показать». `wide` is the table's look, else a phone's. */
  const actsOf = (v: ReviewRow, at: string, wide: boolean) => {
    const line = wide ? "jr-btn" : "adm-btn adm-btn-line adm-btn-sm";
    if (!v.pending)
      return (
        <button type="button" className={line} aria-label={v.hidden ? V.unhideFor(nameOf(v), at) : V.hideFor(nameOf(v), at)} disabled={turning === v.id} onClick={() => void hide(v, !v.hidden)}>
          {v.hidden ? V.unhide : V.hide}
        </button>
      );
    return (
      <span className="rv-acts">
        <button type="button" className={wide ? "jr-btn jr-main" : "adm-btn adm-btn-lime adm-btn-sm"} aria-label={V.approveFor(nameOf(v), at)} disabled={turning === v.id} onClick={() => void hide(v, false)}>
          {V.approve}
        </button>
        <button type="button" className={line} aria-label={V.declineFor(nameOf(v), at)} disabled={turning === v.id} onClick={() => void hide(v, true)}>
          {V.hide}
        </button>
      </span>
    );
  };

  const clientOf = (v: ReviewRow) =>
    v.clientId ? (
      <Link href={`/admin/clients/${v.clientId}`} prefetch={false} aria-label={V.openClient(nameOf(v))}>
        {nameOf(v)}
      </Link>
    ) : (
      <span>{nameOf(v)}</span>
    );

  return (
    <div className="rc rv">
      <div className="adm-page-head rc-top">
        <div className="rb-title">
          <div className="cb-titles">
            <Titled page="reviews">
              <h1 className="adm-h1">{V.title}</h1>
            </Titled>
            <p className="cb-crumb only-wide">{V.crumb}</p>
          </div>
          <p className={`rc-found rb-found${failed ? " is-bad" : ""}`} role="status">
            {failed ? (
              A.error
            ) : (
              <>
                <span>{V.found}</span>
                <b>{data.total}</b>
              </>
            )}
          </p>
          {!failed && data.average != null && (
            <p className="rv-avg rb-avg">
              <Stars n={Math.round(data.average)} label={V.average(one.format(data.average))} />
              <span aria-hidden="true">{V.average(one.format(data.average))}</span>
            </p>
          )}
        </div>
        {/* the sheet's filters: the funnel alone, how many are set as its badge (chips the row above shows are not counted) */}
        <FilterButton word={V.filters} n={setCount(asked, first, [["from", "to"], ["staffIds"], ["ratings"], ["shown"]])} className="adm-btn adm-btn-line adm-btn-sm only-narrow" onClick={openFilters} />
      </div>

      <div className="rb-bar only-wide" role="search" aria-label={V.filters}>
        <div className="rb-line">
          <PeriodPick span={{ from: asked.from, to: asked.to }} today={today} labels={dateLabels} onChange={(p) => change(p)} />
          {picks(asked, change).map(({ key, ...p }) => (
            <MultiPop key={key} {...p} />
          ))}
        </div>
      </div>

      {filtersOpen && (
        <div className="only-narrow">
          <Sheet
            title={V.filters}
            onClose={() => setFiltersOpen(false)}
            bar={
              <button type="submit" form="rv-f" className="adm-btn adm-btn-lime">
                {V.show}
              </button>
            }
          >
            <form
              id="rv-f"
              className="adm-form"
              onSubmit={(e) => {
                e.preventDefault();
                show();
              }}
            >
              <div className="adm-field">
                <span>{A.listBar.period}</span>
                <PeriodPick span={{ from: draft.from, to: draft.to }} today={today} labels={dateLabels} onChange={(p) => set(p)} open />
              </div>
              {picks(draft, set).map(({ key, name, picked, options, onChange }) => (
                <TickList key={key} legend={name} picked={picked} options={options} onChange={onChange} />
              ))}
            </form>
          </Sheet>
        </div>
      )}

      {!failed && data.waiting > 0 && !waitingAlone && (
        <p className="rv-waiting" role="status">
          <span>{V.waiting(data.waiting)}</span>
          <button type="button" className="adm-link" onClick={showWaiting}>
            {V.showWaiting}
          </button>
        </p>
      )}

      {data.total === 0 ? (
        <p className="adm-meta rc-none">{V.none}</p>
      ) : (
        <div className={`rc-list${busy ? " is-busy" : ""}`}>
          <div className="cl-card rc-sheet only-wide">
            <table className="cl-table rc-table rv-table">
              <thead>
                <tr>
                  <th scope="col">{V.cols.date}</th>
                  <th scope="col">{V.cols.client}</th>
                  <th className="rc-ava" />
                  <th scope="col">{V.cols.staff}</th>
                  <th scope="col">{V.cols.rating}</th>
                  <th scope="col">{V.cols.text}</th>
                  {may.hide && <th className="rv-act" />}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((v) => {
                  const at = day.format(v.createdAt);
                  return (
                    <tr key={v.id} data-id={v.id} className={rowClass(v) || undefined}>
                      <td data-col="date">
                        <span>{at}</span>
                        <small>{V.sources[v.source] ?? v.source}</small>
                      </td>
                      <td data-col="client">
                        {clientOf(v)}
                        {v.clientPhone && <small>{v.clientPhone}</small>}
                      </td>
                      <td className="rc-ava">{v.staffName && <Ava src={v.staffPhoto} name={v.staffName} className="rc-photo" />}</td>
                      <td data-col="staff">{v.staffName ? <b>{v.staffName}</b> : <span>{V.company}</span>}</td>
                      <td data-col="rating">
                        <Stars n={v.rating} label={V.rated(v.rating)} />
                        {tagOf(v)}
                      </td>
                      <td data-col="text" className="rv-text">
                        {v.body ? <span>{v.body}</span> : <small>{V.noText}</small>}
                      </td>
                      {may.hide && <td className="rv-act">{actsOf(v, at, true)}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {/* a phone: a card per review */}
          <ul className="adm-list rv-rows only-narrow">
            {data.rows.map((v) => {
              const at = day.format(v.createdAt);
              return (
                <li key={v.id} data-id={v.id} className={`rv-item ${rowClass(v)}`.trim()}>
                  <div className="rv-line">
                    <Stars n={v.rating} label={V.rated(v.rating)} />
                    <small>{at}</small>
                    {tagOf(v)}
                  </div>
                  <p className="rv-who">
                    <b>{clientOf(v)}</b> <small>{aboutOf(v)}</small>
                  </p>
                  {v.clientPhone && <small>{v.clientPhone}</small>}
                  {v.body && <p className="rv-body">{v.body}</p>}
                  {may.hide && actsOf(v, at, false)}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {data.total > 0 && <ListFoot total={data.total} page={data.page} pages={data.pages} size={asked.size} sizes={REVIEW_PAGE_SIZES} busy={busy} sizeLabel={V.perPageLabel} sizeWord={V.perPage} onSize={(size) => change({ size })} onTurn={turnPage} />}
      {data.pages > 1 && (
        <>
          <nav className="cl-pages only-narrow" aria-label={A.clients.pages}>
            <button type="button" className="adm-btn adm-btn-line adm-btn-sm" disabled={data.page <= 1 || busy} onClick={() => turnPage(data.page - 1)}>
              <PrevIcon size={16} />
              {A.clients.prev}
            </button>
            <span>{A.clients.page(data.page, data.pages)}</span>
            <button type="button" className="adm-btn adm-btn-line adm-btn-sm" disabled={data.page >= data.pages || busy} onClick={() => turnPage(data.page + 1)}>
              {A.clients.next}
              <NextIcon size={16} />
            </button>
          </nav>
        </>
      )}
    </div>
  );
}
