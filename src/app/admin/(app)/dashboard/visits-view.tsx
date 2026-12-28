"use client";

/**
 * «Визиты» (dashboard/), as the tool's landing of «Отчёты» is laid out
 * (docs/altegio-pages.md, «D. Dashboards»), tightened and filled in as on
 * the canvas Dim approved in round 13, and the day at a glance of round 21
 * (board 4): today's numbers on top, the visits as a table (2fr) beside
 * the feed (1fr) from 1400px, one under the other from 900px, two tabs on
 * a phone.
 *
 *   today      visits today, came, waiting, no-shows, booked online today;
 *              a number tapped lists exactly its visits (tapped again, or
 *              the switch, and the list is as before).
 *   «Визиты»   the switch «предстоящие (N)» / «прошедшие»; the visits by
 *              day, each day's heading with its whole count («12 визитов ·
 *              пришли 3»). From 900px a table: the time and the length,
 *              the client and the phone, the services, the barber with his
 *              initials, the status by shape and word («Ждём» outlined,
 *              «Пришёл» filled dark, «Не пришёл» red words), the sum; in
 *              today's group a lime «Сейчас HH:MM» line where the clock is.
 *              A phone keeps a card a visit: the time and the length, a dot
 *              of its status, «Client / phone» and the services, the status
 *              and the barber. A row opens the visit. «Подробнее» adds the
 *              next ones.
 *   «Лента активности по записям»
 *              «новые онлайн (N)», «Все», «Онлайн», «Офлайн»; the bookings
 *              something last happened to, by day: what happened (the tag),
 *              the service (opens the visit), ✓ «Подтвердить запись» and the
 *              bin «Отменить запись», a line of date, barber, length and
 *              client, then its history, a line a row, the latest first.
 *
 * On a phone a tab shows one panel; a row is a card line, the feed's
 * history only its latest line, and a booking waiting for ✓ has the two
 * big buttons «Подтвердить» / «Отменить» instead of the icons.
 *
 * A visit opens in the journal's own window (../visit-window.tsx), cut by
 * the server for this login. ✓ and the bin are the calendar's own actions:
 * the buttons only show where the login may, and the server asks again.
 * After any change both panels are asked again.
 */
import { Fragment, useEffect, useRef, useState } from "react";
// types only: the lib reads the database and stays on the server
import type { DashMay, DashPick, DashVisit, DashVisits, DashWhen, Feed, FeedEntry, FeedFilter, FeedLog } from "@/lib/admin/dashboards";
import type { VisitForSheet } from "@/lib/admin/records";
import { addDays } from "@/lib/tz";
import { cap, eur } from "../../copy.shared";
import { BinIcon, TickIcon } from "../../icons";
import { useA } from "../../lang";
import { cancelVisit, setVisitStatus } from "../actions";
import { useFrame } from "../frame";
import { Titled } from "../star";
import { undoAct } from "../visit-undo";
import { VisitWindow } from "../visit-window";
import { feedAction, listVisitsAction, openVisitAction } from "./actions";
import "./visits.css";

export type VisitsViewProps = {
  tz: string;
  /** the salon's today (YYYY-MM-DD): «Сегодня», «Завтра», «Вчера» */
  today: string;
  may: DashMay;
  visits: DashVisits;
  feed: Feed;
  /** rows the left panel opens with, and how many «Подробнее» adds (the lib's VISITS_FIRST and VISITS_MORE) */
  first: number;
  more: number;
};

const CAME = new Set(["arrived", "done"]);
const WAITS = new Set(["pending", "booked"]);

/** A row's status as its pill and dot show it. */
type Mark = "wait" | "confirmed" | "came" | "noShow";
const markOf = (v: DashVisit): Mark => (CAME.has(v.status) ? "came" : v.status === "no_show" ? "noShow" : v.confirmed ? "confirmed" : "wait");

/** What the feed's tag says last happened to a booking. */
type Tag = "online" | "move" | "salon" | "import" | "cancel";
const tagOf = (e: FeedEntry): Tag => (e.status === "cancelled" ? "cancel" : e.log[0]?.action === "move" ? "move" : e.source === "online" ? "online" : e.source === "import" ? "import" : "salon");

/** A barber's round: the first letter on one of five dark shades, the same one each time. */
const SHADES = ["#4b4b5c", "#6a4c93", "#2f6f8f", "#8a5a2b", "#9b3d5d"];
const shadeOf = (id: string) => SHADES[[...id].reduce((n, ch) => n + ch.charCodeAt(0), 0) % SHADES.length];
/** A barber's initials in the table: «Jevgeni Hair» JH, «Renat» R. */
const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join("");

/** Today's numbers, in the order on top of the page. */
const PICKS: readonly DashPick[] = ["visits", "came", "waiting", "noShow", "online"];

export function VisitsView({ tz, today, may, visits: firstVisits, feed: firstFeed, first: VISITS_FIRST, more: VISITS_MORE }: VisitsViewProps) {
  const A = useA();
  const D = A.dash;
  const frame = useFrame();
  const [tab, setTab] = useState<"visits" | "feed">("visits");
  const [when, setWhen] = useState<DashWhen>("upcoming");
  // one of today's numbers tapped: the list shows its visits
  const [pick, setPick] = useState<DashPick | null>(null);
  const [visits, setVisits] = useState(firstVisits);
  const [vBusy, setVBusy] = useState(false);
  const [filter, setFilter] = useState<FeedFilter>("all");
  const [feed, setFeed] = useState(firstFeed);
  const [fBusy, setFBusy] = useState(false);
  const [win, setWin] = useState<VisitForSheet | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [asking, setAsking] = useState<FeedEntry | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  // when the page was opened: ✓ is for a visit still ahead (the server asks again)
  const [now] = useState(() => Date.now());
  // the clock of the «Сейчас» line: only after the page is in the browser, so the server's minute never differs from it
  const [clock, setClock] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setClock(Date.now());
    tick();
    const t = window.setInterval(tick, 30_000);
    return () => window.clearInterval(t);
  }, []);
  // the answers that came after a newer question are dropped
  const seq = useRef({ v: 0, f: 0 });

  // the server sent the panels anew (a visit changed, the page was opened again):
  // they are the panels while they still show what the page opens with
  const [sent, setSent] = useState({ firstVisits, firstFeed });
  if (sent.firstVisits !== firstVisits || sent.firstFeed !== firstFeed) {
    setSent({ firstVisits, firstFeed });
    if (when === "upcoming" && !pick && visits.rows.length <= VISITS_FIRST) setVisits(firstVisits);
    if (filter === "all" && feed.entries.length <= firstFeed.entries.length) setFeed(firstFeed);
  }

  const loadVisits = async (w: DashWhen, p: DashPick | null, offset: number, limit: number) => {
    const n = ++seq.current.v;
    setVBusy(true);
    try {
      const got = await listVisitsAction({ when: w, pick: p, offset, limit });
      if (n !== seq.current.v) return;
      setVisits((cur) => (offset ? { ...got, rows: [...cur.rows, ...got.rows], days: { ...cur.days, ...got.days } } : got));
    } catch {
      if (n === seq.current.v) frame.say(D.failed, true);
    }
    if (n === seq.current.v) setVBusy(false);
  };
  const loadFeed = async (f: FeedFilter, offset: number) => {
    const n = ++seq.current.f;
    setFBusy(true);
    try {
      const got = await feedAction({ filter: f, offset });
      if (n !== seq.current.f) return;
      setFeed((cur) => (offset ? { ...got, entries: [...cur.entries, ...got.entries] } : got));
    } catch {
      if (n === seq.current.f) frame.say(D.failed, true);
    }
    if (n === seq.current.f) setFBusy(false);
  };
  /** Something changed: both panels again, as long as they are now. */
  const again = () => {
    void loadVisits(when, pick, 0, Math.max(VISITS_FIRST, visits.rows.length));
    void loadFeed(filter, 0);
  };

  const open = async (id: string) => {
    if (opening) return;
    setOpening(id);
    try {
      const got = await openVisitAction(id);
      if (got) setWin(got);
      else frame.say(A.error, true);
    } catch {
      frame.say(A.error, true);
    }
    setOpening(null);
  };

  const confirm = async (e: FeedEntry) => {
    setActing(e.id);
    try {
      if (await setVisitStatus(e.id, "booked", true)) {
        frame.say(D.confirmed);
        again();
      } else frame.say(A.error, true);
    } catch {
      frame.say(A.error, true);
    }
    setActing(null);
  };

  const wd = new Intl.DateTimeFormat(A.intl, { timeZone: tz, weekday: "long", day: "numeric", month: "long" });
  const wdShort = new Intl.DateTimeFormat(A.intl, { timeZone: tz, weekday: "short", day: "numeric", month: "long" });
  const dm = new Intl.DateTimeFormat(A.intl, { timeZone: tz, day: "numeric", month: "long" });
  const hm = new Intl.DateTimeFormat(A.intl, { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  /** «Сегодня, понедельник, 23 ноября»; another day «Среда, 25 ноября» */
  const dayOf = (key: string, ms: number) => {
    const near = key === today ? D.today : key === addDays(today, 1) ? D.tomorrow : key === addDays(today, -1) ? D.yesterday : null;
    return near ? `${near}, ${wd.format(ms)}` : cap(wd.format(ms));
  };
  /** «12 визитов · пришли 3»: the day as a whole; who came only while the day is on, the no-shows always */
  const sumOf = (key: string) => {
    const d = visits.days[key];
    if (!d) return "";
    return [D.visitsN(d.visits), key === today && d.came ? D.cameN(d.came) : "", d.noShow ? D.noShowN(d.noShow) : ""].filter(Boolean).join(" · ");
  };
  /** «Пт, 20 ноября, 12:13» */
  const at = (ms: number) => `${cap(wdShort.format(ms))}, ${hm.format(ms)}`;
  /** «24 ноября 11:00 → 10:30», or with both days when the day changed */
  const span = (from: number, to: number) => {
    const same = dayKey.format(from) === dayKey.format(to);
    return D.what.time(`${dm.format(from)} ${hm.format(from)}`, same ? hm.format(to) : `${dm.format(to)} ${hm.format(to)}`);
  };
  const length = (v: DashVisit) => A.mins(Math.max(0, Math.round((v.end - v.start) / 60_000)));
  const services = (v: DashVisit) => v.services.map((s) => A.pick(s)).filter(Boolean).join(", ");
  const statusOf = (status: string, confirmed: boolean) =>
    status === "cancelled" ? A.visit.status.cancelled : WAITS.has(status) ? (confirmed ? A.records.statuses.confirmed : A.records.statuses.waiting) : (A.records.statuses[status] ?? A.visit.status[status] ?? status);

  /** A row of a booking's history in one line: what changed, then who did it. */
  const whatOf = (l: FeedLog, e: FeedEntry) => {
    const W = D.what;
    const client = l.by.kind === "client";
    const by = l.by.kind === "user" ? D.by(l.by.name) : l.by.kind === "import" ? A.records.madeByImport : D.by(client ? A.records.madeByClient : A.records.madeBySalon);
    const parts: string[] = [];
    if (l.action === "create") {
      parts.push(client ? W.online : W.salon);
      if (e.comment) parts.push(D.comment(e.comment));
      if (!client) parts.push(by);
    } else if (l.action === "move") {
      if (l.fromStart !== null && l.start !== null && l.fromStart !== l.start) parts.push(span(l.fromStart, l.start));
      if (l.fromStaffName && l.staffName && l.fromStaffName !== l.staffName) parts.push(W.barber(l.fromStaffName, l.staffName));
      parts.push(client ? W.movedByClient : by);
    } else if (l.action === "cancel") {
      parts.push(client ? W.cancelledByClient : by);
    } else {
      if (l.action === "edit" && l.start !== null) parts.push([at(l.start), l.staffName].filter(Boolean).join(", "));
      // ✓ by the salon is a confirmation, not «Клиент подтвердил»
      if (l.status) parts.push(l.action === "status" && l.confirmed && !client && WAITS.has(l.status) ? W.confirmed : D.statusIs(statusOf(l.status, l.confirmed)));
      parts.push(by);
    }
    return parts.filter(Boolean).join(". ");
  };

  /** Rows split by their day, in the order they come. */
  const byDay = <T,>(rows: T[], ms: (r: T) => number) => {
    const out: { key: string; first: number; rows: T[] }[] = [];
    for (const r of rows) {
      const key = dayKey.format(ms(r));
      const last = out[out.length - 1];
      if (last?.key === key) last.rows.push(r);
      else out.push({ key, first: ms(r), rows: [r] });
    }
    return out;
  };

  const switchTo = (w: DashWhen) => {
    if (w === when && !pick) return;
    setWhen(w);
    setPick(null);
    void loadVisits(w, null, 0, VISITS_FIRST);
  };
  /** A number on top tapped: its visits; tapped again, the list as the switch has it. */
  const pickTo = (p: DashPick) => {
    const next = p === pick ? null : p;
    setPick(next);
    void loadVisits(when, next, 0, VISITS_FIRST);
  };
  const filterTo = (f: FeedFilter) => {
    if (f === filter) return;
    setFilter(f);
    void loadFeed(f, 0);
  };

  const filterWord = (f: FeedFilter) => (f === "fresh" ? D.freshN(feed.fresh) : D.feedFilters[f]);
  const mayCancel = (v: DashVisit) => v.status !== "cancelled" && (CAME.has(v.status) ? may.cancelCame : may.cancel);
  const mayConfirm = (v: DashVisit) => may.confirm && WAITS.has(v.status) && !v.confirmed && v.start > now;

  const T = visits.today;
  const days = byDay(visits.rows, (v) => v.start);
  /** where the «Сейчас» line goes in today's group: before the first visit still to start; the end when none is */
  const nowAt = (rows: DashVisit[]) => {
    if (clock === null) return -1;
    const i = rows.findIndex((v) => v.start > clock);
    return i < 0 ? rows.length : i;
  };
  // the line only where the list runs forward in time: the visits ahead, or a number tapped
  const lined = (key: string) => key === today && (pick !== null || when === "upcoming");

  return (
    <div className={`dsv is-tab-${tab}`}>
      <div className="adm-page-head dsv-head">
        <div className="cb-titles">
          <Titled page="visits">
            <h1 className="adm-h1">{D.visitsTitle}</h1>
          </Titled>
          <p className="cb-crumb only-wide">{D.crumb}</p>
        </div>
      </div>

      <div className="dsv-stats" role="group" aria-label={D.todayNums}>
        {PICKS.map((p) => (
          <button key={p} type="button" className={`dsv-stat is-${p}${T[p] > 0 ? " is-some" : ""}`} aria-pressed={pick === p} aria-controls="dsv-left" disabled={vBusy && pick !== p} onClick={() => pickTo(p)}>
            <span>{D.stats[p]}</span>
            <b className="num">{T[p]}</b>
          </button>
        ))}
      </div>

      <div className="dsv-tabs only-narrow" role="group" aria-label={D.tabs}>
        <button type="button" aria-pressed={tab === "visits"} aria-controls="dsv-left" onClick={() => setTab("visits")}>
          {D.tabVisits(visits.upcoming)}
        </button>
        <button type="button" aria-pressed={tab === "feed"} aria-controls="dsv-right" onClick={() => setTab("feed")}>
          {D.tabFeed(feed.fresh)}
        </button>
      </div>

      <div className="dsv-cols">
        <section id="dsv-left" className={`dsv-panel dsv-left${vBusy ? " is-busy" : ""}`} aria-labelledby="dsv-visits" aria-busy={vBusy}>
          <div className="dsv-bar">
            <h2 id="dsv-visits">{pick ? D.pickedList(D.stats[pick]) : D.visitsTitle}</h2>
            <div className="dsv-switch" role="group" aria-label={D.visitsTitle}>
              <button type="button" aria-pressed={!pick && when === "upcoming"} onClick={() => switchTo("upcoming")}>
                {D.upcoming(visits.upcoming)}
              </button>
              <button type="button" aria-pressed={!pick && when === "past"} onClick={() => switchTo("past")}>
                {D.past}
              </button>
            </div>
          </div>
          <div className="dsv-body">
            {visits.rows.length === 0 ? (
              <p className="adm-meta">{pick ? D.noPicked : when === "upcoming" ? D.noUpcoming : D.noPast}</p>
            ) : (
              <>
                {/* from 900px: a table, a body a day */}
                <table className="dsv-table only-wide">
                  <thead>
                    <tr>
                      <th scope="col" className="c-time">{D.cols.time}</th>
                      <th scope="col" className="c-client">{D.cols.client}</th>
                      <th scope="col" className="c-svc">{D.cols.service}</th>
                      <th scope="col" className="c-staff">{D.cols.staff}</th>
                      <th scope="col" className="c-st">{D.cols.status}</th>
                      <th scope="col" className="c-sum">{D.cols.sum}</th>
                    </tr>
                  </thead>
                  {days.map((day) => {
                    const line = lined(day.key) ? nowAt(day.rows) : -1;
                    const nowRow =
                      clock === null ? null : (
                        <tr className="dsv-now">
                          <td colSpan={6}>
                            <div>
                              <span>{D.nowAt(hm.format(clock))}</span>
                            </div>
                          </td>
                        </tr>
                      );
                    return (
                      <tbody key={day.key}>
                        <tr className="dsv-tday">
                          <th colSpan={6} scope="colgroup">
                            <h3>{dayOf(day.key, day.first)}</h3>
                            <span>{sumOf(day.key)}</span>
                          </th>
                        </tr>
                        {day.rows.map((v, i) => {
                          const mark = markOf(v);
                          const svc = services(v);
                          return (
                            <Fragment key={v.id}>
                              {i === line && nowRow}
                              <tr className={`dsv-tr is-${mark}${opening === v.id ? " is-opening" : ""}`} data-id={v.id} onClick={() => void open(v.id)}>
                              <td className="c-time">
                                <b className="num">{hm.format(v.start)}</b>
                                <small>{length(v)}</small>
                              </td>
                              <td className="c-client">
                                {/* the row opens the visit; this button is its way in from the keyboard (its click is the row's) */}
                                <button type="button" className="dsv-tname" disabled={opening === v.id} aria-label={`${D.openVisit(v.clientName, at(v.start))}, ${D.pill[mark]}`}>
                                  {v.clientName}
                                </button>
                                {v.clientPhone && <small className="num">{v.clientPhone}</small>}
                              </td>
                              <td className="c-svc" title={svc || undefined}>
                                <span>{svc || "—"}</span>
                              </td>
                              <td className="c-staff">
                                <span className="dsv-ini" aria-hidden="true">
                                  {initialsOf(v.staffName)}
                                </span>
                                <span className="dsv-tstaff">{v.staffName}</span>
                              </td>
                              <td className="c-st">
                                <span className={`dsv-st is-${mark}`}>{D.pill[mark]}</span>
                              </td>
                              <td className="c-sum num">{eur(v.totalCents)}</td>
                              </tr>
                            </Fragment>
                          );
                        })}
                        {line === day.rows.length && nowRow}
                      </tbody>
                    );
                  })}
                </table>
                {/* a phone: a card line a visit, as before */}
                <div className="only-narrow">
                  {days.map((day) => (
                    <div key={day.key} className="dsv-day">
                      <div className="dsv-day-head">
                        <h3>{dayOf(day.key, day.first)}</h3>
                        <span>{sumOf(day.key)}</span>
                      </div>
                      <ul className="dsv-rows">
                        {day.rows.map((v) => {
                          const mark = markOf(v);
                          const svc = services(v);
                          return (
                            <li key={v.id}>
                              <button type="button" className={`dsv-row is-${mark}`} disabled={opening === v.id} aria-label={`${D.openVisit(v.clientName, at(v.start))}, ${D.pill[mark]}`} onClick={() => void open(v.id)}>
                                <span className="dsv-time">
                                  <b className="num">{hm.format(v.start)}</b>
                                  <small>{length(v)}</small>
                                </span>
                                <span className="dsv-dot" aria-hidden="true" />
                                <span className="dsv-who">
                                  <span className="dsv-name">{v.clientName}</span>
                                </span>
                                {svc && <span className="dsv-svcs">{svc}</span>}
                                <span className={`dsv-pill is-${mark}`}>{D.pill[mark]}</span>
                                <span className="dsv-staff">
                                  <span className="dsv-ava" style={{ background: shadeOf(v.staffId) }} aria-hidden="true">
                                    {v.staffName.trim().charAt(0).toUpperCase()}
                                  </span>
                                  {v.staffName}
                                  {v.clientPhone && <span className="num">{`· ${v.clientPhone}`}</span>}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              </>
            )}
            {visits.more && (
              <button type="button" className="dsv-more" disabled={vBusy} onClick={() => void loadVisits(when, pick, visits.rows.length, VISITS_MORE)}>
                {D.more}
              </button>
            )}
          </div>
        </section>

        <section id="dsv-right" className={`dsv-panel dsv-feed${fBusy ? " is-busy" : ""}`} aria-labelledby="dsv-feed" aria-busy={fBusy}>
          <div className="dsv-bar">
            <h2 id="dsv-feed">{D.feedTitle}</h2>
            <div className="dsv-switch" role="group" aria-label={D.feedTitle}>
              {(["fresh", "all", "online", "offline"] as const).map((f) => (
                <button key={f} type="button" aria-pressed={filter === f} onClick={() => filterTo(f)}>
                  {filterWord(f)}
                </button>
              ))}
            </div>
          </div>
          <div className="dsv-body">
            {feed.entries.length === 0 ? (
              <p className="adm-meta">{filter === "fresh" ? D.freshNone : D.feedNone}</p>
            ) : (
              byDay(feed.entries, (e) => e.lastAt).map((day) => (
                <div key={day.key} className="dsv-day">
                  <div className="dsv-day-head">
                    <h3>{dayOf(day.key, day.first)}</h3>
                  </div>
                  {day.rows.map((e) => {
                    const tag = tagOf(e);
                    const canConfirm = mayConfirm(e);
                    const canCancel = mayCancel(e);
                    const comment = e.comment && !e.log.some((l) => l.action === "create");
                    return (
                      <article key={e.id} className="dsv-entry" aria-label={`${e.clientName}, ${at(e.start)}`}>
                        <div className="dsv-entry-top">
                          <span className={`dsv-tag is-${tag}`}>{D.tags[tag]}</span>
                          <button type="button" className="dsv-link dsv-svc" disabled={opening === e.id} onClick={() => void open(e.id)}>
                            {services(e) || D.booking}
                          </button>
                          <time className="dsv-last num only-narrow" dateTime={new Date(e.lastAt).toISOString()}>
                            {hm.format(e.lastAt)}
                          </time>
                          {(canConfirm || canCancel) && (
                            <div className="dsv-tools only-wide">
                              {canConfirm && (
                                <button type="button" className="dsv-ibtn" title={D.confirm} aria-label={`${D.confirm}: ${e.clientName}, ${at(e.start)}`} disabled={acting === e.id} onClick={() => void confirm(e)}>
                                  <TickIcon size={16} />
                                </button>
                              )}
                              {canCancel && (
                                <button type="button" className="dsv-ibtn" title={D.cancel} aria-label={`${D.cancel}: ${e.clientName}, ${at(e.start)}`} disabled={acting === e.id} onClick={() => setAsking(e)}>
                                  <BinIcon size={16} />
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                        <p className="dsv-meta">
                          <span>
                            <CalIcon />
                            {at(e.start)}
                          </span>
                          <span>
                            <PersonIcon />
                            {e.staffName}
                          </span>
                          <span>
                            <ClockIcon />
                            {length(e)}
                          </span>
                          <span>
                            <ClientIcon />
                            {e.clientPhone ? `${e.clientName}, ${e.clientPhone}` : e.clientName}
                          </span>
                        </p>
                        {(e.log.length > 0 || comment) && (
                          <ol className="dsv-log">
                            {comment && (
                              <li>
                                <p>{D.comment(e.comment)}</p>
                              </li>
                            )}
                            {e.log.map((l, i) => (
                              <li key={`${l.at}:${i}`}>
                                <p className="dsv-log-head">
                                  <b>{D.log[l.action] ?? l.action}</b>
                                  {" · "}
                                  <time dateTime={new Date(l.at).toISOString()}>{at(l.at)}</time>
                                </p>
                                <p>{whatOf(l, e)}</p>
                              </li>
                            ))}
                          </ol>
                        )}
                        {canConfirm && (
                          <div className="dsv-acts only-narrow">
                            <button type="button" className="cc-btn cc-btn-main" aria-label={`${D.confirm}: ${e.clientName}, ${at(e.start)}`} disabled={acting === e.id} onClick={() => void confirm(e)}>
                              {D.confirmShort}
                            </button>
                            {canCancel && (
                              <button type="button" className="cc-btn dsv-no" aria-label={`${D.cancel}: ${e.clientName}, ${at(e.start)}`} disabled={acting === e.id} onClick={() => setAsking(e)}>
                                {D.cancelShort}
                              </button>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              ))
            )}
            {feed.more && (
              <button type="button" className="dsv-more" disabled={fBusy} onClick={() => void loadFeed(filter, feed.entries.length)}>
                {D.more}
              </button>
            )}
          </div>
        </section>
      </div>

      {win && (
        <VisitWindow
          key={win.data.visits[0].id}
          v={win.data.visits[0]}
          data={win.data}
          may={win.may}
          onClose={() => setWin(null)}
          onDone={(text, back) => {
            const id = win.data.visits[0].id;
            setWin(null);
            frame.say(text, false, back && undoAct(A.lang, id, back, frame.say, again));
            again();
          }}
          onChanged={again}
        />
      )}
      {asking && (
        <CancelAsk
          entry={asking}
          when={at(asking.start)}
          onClose={() => setAsking(null)}
          onDone={(text) => {
            setAsking(null);
            frame.say(text);
            again();
          }}
        />
      )}
    </div>
  );
}

/* ---------- the bin: the calendar's own cancel, after a question ---------- */

function CancelAsk({ entry, when, onClose, onDone }: { entry: FeedEntry; when: string; onClose: () => void; onDone: (text: string) => void }) {
  const A = useA();
  const D = A.dash;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await cancelVisit(entry.id);
      if (r === "cancelled") return onDone(D.cancelledOne);
      if (r === "already") return onDone(D.already);
      setErr(r === "forbidden" ? A.rights.refused : A.error);
    } catch {
      setErr(A.error);
    }
    setBusy(false);
  };
  return (
    <div className="cc-ask-wrap" onClick={() => !busy && onClose()} onKeyDown={(e) => e.key === "Escape" && !busy && onClose()}>
      <div className="cc-ask cb-dialog" role="alertdialog" aria-modal="true" aria-label={D.cancelAsk} onClick={(e) => e.stopPropagation()}>
        <h2>{D.cancelAsk}</h2>
        <p>{`${entry.clientName}, ${when}`}</p>
        <p>{D.cancelLead}</p>
        {err && (
          <p className="adm-err" role="alert">
            {err}
          </p>
        )}
        <div className="cc-ask-btns">
          {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
          <button type="button" className="cc-btn" autoFocus disabled={busy} onClick={onClose}>
            {A.visit.keep}
          </button>
          <button type="button" className="cc-btn cc-btn-main" disabled={busy} onClick={() => void run()}>
            {A.visit.cancelYes}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- the meta line's small icons ---------- */

const ip = { viewBox: "0 0 24 24", width: 14, height: 14, fill: "none", stroke: "currentColor", strokeWidth: 1.8, "aria-hidden": true } as const;

function ClockIcon() {
  return (
    <svg {...ip}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}
function CalIcon() {
  return (
    <svg {...ip}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </svg>
  );
}
function PersonIcon() {
  return (
    <svg {...ip}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 20.5c0-4 3.4-6.5 7.5-6.5s7.5 2.5 7.5 6.5" />
    </svg>
  );
}
function ClientIcon() {
  return (
    <svg {...ip}>
      <rect x="3" y="4.5" width="18" height="15" rx="2" />
      <circle cx="8.5" cy="10.5" r="2.2" />
      <path d="M5 16.5c.4-1.8 1.8-2.8 3.5-2.8s3.1 1 3.5 2.8M14.5 9.5h4M14.5 13.5h4" />
    </svg>
  );
}
