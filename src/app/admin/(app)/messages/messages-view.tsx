"use client";

/**
 * «Сообщения»: every message the app sends, as the messages report of the
 * tool we follow (docs/altegio-pages.md, «Сообщения»), in the one list bar
 * of «Записи», «Отзывы» and «Изменения» (report-bar.tsx; round 22, board
 * 18).
 *
 * **From 900px:** the title with its star, «Найдено N» beside it and the
 * breadcrumb «Отчёты»; the bar: the period first (the day it was queued:
 * «Сегодня · Неделя · Месяц» or the dates; the last month to start with)
 * and the search by the recipient; under them the type and the status, each
 * a menu of ticks (multi-pick.tsx; the types in their groups), and the
 * channel as chips with their counts: «Все», «SMS», «WhatsApp» (the
 * reminders that went WhatsApp first), «E-mail», «Push» (round 21, board
 * 9). Every filter takes any number of its values (Dim, 19.12.2026): a tap
 * on a chip adds its channel or takes it off again, «Все» clears them. Every
 * change asks at once (the search a moment after the typing stops); there
 * is no «Показать». The table across the page: the date, the
 * contact (the client's card when he is known, the phone or e-mail under
 * the name), what it said, its type, its status with the time of it, its
 * channel with the service that carried it: «WhatsApp» for a reminder that
 * went by WhatsApp (src/lib/whatsapp.ts), with what Meta last said of it
 * (доставлено 12:03), or «WhatsApp → SMS» when its SMS went after it, and
 * why. A line under the table says what that route means.
 *
 * **A row opens the message** (round 23, board 2; message-sheet.tsx): a
 * click, or Enter or Space on it, shows it in a 400px panel on the right
 * over the page, the row marked while it is open; another row shows that
 * one instead, and the cross or Escape closes it. The address keeps it
 * (?m=<id>): Back closes it, a reload opens it again. A phone: a tap on a
 * card, the same as a sheet from below.
 *
 * Under the list: «1–25 из 214», how many a page, and the pager.
 *
 * **A phone:** «Найдено N» by the title; the channel chips in one row above
 * the cards that scrolls sideways, applied at once; the period, the type
 * and the status (their ticks) and the search in a sheet behind «Фильтры»,
 * a draft until its «Показать». Every question after the page's own first
 * is asked by an action.
 */
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MessageDetail } from "@/lib/admin/message-detail";
import { MESSAGE_CHANNEL_FILTERS, MESSAGE_KIND_GROUPS, MESSAGE_PAGE_SIZES, MESSAGE_Q_MAX, MESSAGE_STATUSES, type MessageQuery } from "@/lib/admin/message-filter";
import type { MessageList, MessageRow, MessagesMay } from "@/lib/admin/message-log";
import { NextIcon, PrevIcon, SearchIcon } from "../../icons";
import { useA } from "../../lang";
import { MultiPop, TickList, toggled, type PickOption } from "../multi-pick";
import { CountChip, FilterButton, ListFoot, PeriodPick, setCount, type Span } from "../report-bar";
import { Sheet } from "../sheet";
import { Titled } from "../star";
import { listMessagesAction, messageDetailAction } from "./actions";
import { MessageSheet } from "./message-sheet";
import "./messages.css";

type Asked = Required<MessageQuery>;

export type MessagesViewProps = {
  initial: MessageList;
  /** the page's own first question: what `initial` answers */
  first: Asked;
  /** the salon's day: what «Сегодня», «Неделя» and «Месяц» are counted from */
  today: string;
  tz: string;
  may: MessagesMay;
  /** the message the address opened (?m=), and what the server found for it: null, none this login may open */
  openId?: string | null;
  opened?: MessageDetail | null;
};

/** One opened message as it came: null, none the login may open; "error", the question failed. */
type Loaded = MessageDetail | null | "error";

const same = (a: Asked, b: Asked) => JSON.stringify(a) === JSON.stringify(b);
/** How long the search waits after the last key before it asks. */
const TYPE_WAIT = 350;

/**
 * This page's address with this message open (?m=<id>), or none. Set with
 * the browser's own history, without asking the server: Next hands it to
 * useSearchParams (as the client card's tabs do, clients/[id]/drawer.tsx).
 */
function address(id: string | null): string {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("m", id);
  else url.searchParams.delete("m");
  return url.pathname + url.search + url.hash;
}

export function MessagesView({ initial, first, today, tz, may, openId = null, opened = null }: MessagesViewProps) {
  const A = useA();
  const V = A.messages;
  // what the list was last asked for; the phone's sheet sets its own copy until «Показать»
  const [asked, setAsked] = useState<Asked>(first);
  const [draft, setDraft] = useState<Asked>(first);
  // the search as it is typed: asked a moment after the typing stops
  const [typed, setTyped] = useState(first.q);
  const [typedFor, setTypedFor] = useState(first.q);
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const r = useRef({ seq: 0, started: false, typing: false });

  // the message open beside the list is the address's (?m=<id>): Back closes it, a reload opens it again
  const openNow = useSearchParams().get("m");
  // what each opened message came back as; the address's own came with the page
  const [details, setDetails] = useState<Record<string, Loaded>>(() => (openId ? { [openId]: opened } : {}));
  // a step of the history this page added to open one: closing goes back over it, so Back never reopens it
  const pushed = useRef(false);

  useEffect(() => {
    // closed by Back: no step of ours is left to go back over
    if (!openNow) pushed.current = false;
    if (!openNow || openNow in details) return;
    let live = true;
    messageDetailAction(openNow).then(
      (d) => live && setDetails((cur) => ({ ...cur, [openNow]: d })),
      () => live && setDetails((cur) => ({ ...cur, [openNow]: "error" })),
    );
    return () => {
      live = false;
    };
  }, [openNow, details]);

  /** A row: its message, asked anew (its status may have moved on); from the list, a step Back undoes. */
  const openMessage = (id: string) => {
    if (id === openNow) return;
    setDetails((cur) => {
      const next = { ...cur };
      delete next[id];
      return next;
    });
    if (openNow) window.history.replaceState(null, "", address(id));
    else {
      pushed.current = true;
      window.history.pushState(null, "", address(id));
    }
  };
  const closeMessage = useCallback(() => {
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
    } else window.history.replaceState(null, "", address(null));
  }, []);
  /** A row's own click and keys; a link in it (the client's card) does its own thing. */
  const rowOpens = (id: string) => ({
    tabIndex: 0,
    onClick: (e: React.MouseEvent) => {
      if ((e.target as HTMLElement).closest("a, button, input, select, label")) return;
      openMessage(id);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      openMessage(id);
    },
  });

  // the server sent the first page anew: that is the list while the question is still the page's own
  const [sent, setSent] = useState(initial);
  if (sent !== initial) {
    setSent(initial);
    if (same(asked, first)) setData(initial);
  }
  // the search was asked from elsewhere (the phone's sheet): the field shows it
  if (asked.q !== typedFor) {
    setTypedFor(asked.q);
    setTyped(asked.q);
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
    listMessagesAction(asked).then(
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

  // the search: asked a moment after the last key, as the rest of the bar is at once
  useEffect(() => {
    const s = r.current;
    if (!s.typing) return;
    const t = window.setTimeout(() => {
      s.typing = false;
      const q = typed.trim();
      setAsked((cur) => (cur.q === q ? cur : { ...cur, q, page: 1 }));
    }, TYPE_WAIT);
    return () => window.clearTimeout(t);
  }, [typed]);

  /** A part of the bar changed: asked at once, from the first page. */
  const change = (patch: Partial<Asked>) => setAsked({ ...asked, ...patch, page: 1 });
  /** «Показать» in the phone's sheet: its filters as they stand, from the first page. */
  const show = () => {
    setFiltersOpen(false);
    setAsked({ ...draft, q: draft.q.trim(), page: 1 });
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
  const spanOf = (q: Asked): Span => ({ from: q.from, to: q.to });
  const periodLabels = { from: V.fromLabel, to: V.toLabel };

  const when = new Intl.DateTimeFormat(A.intl, { timeZone: tz, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const short = new Intl.DateTimeFormat(A.intl, { timeZone: tz, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const kindOf = (m: MessageRow) => V.kinds[m.kind] ?? m.kind;
  const statusOf = (m: MessageRow) => V.statuses[m.status] ?? m.status;
  const statusTime = (m: MessageRow) => (m.statusAt == null ? "" : m.status === "queued" || m.status === "sending" ? V.due(short.format(m.statusAt)) : short.format(m.statusAt));
  // WhatsApp first: the route, not the row's channel alone
  const channelOf = (m: MessageRow) => (m.wa ? (m.wa.fallback ? V.waFirst : V.channels.whatsapp) : (V.channels[m.channel] ?? m.channel));
  /** What Meta last said of a WhatsApp, and why its SMS went: «WhatsApp: доставлено 12:03», «SMS: не доставлен вовремя» */
  const waLines = (m: MessageRow) =>
    !m.wa
      ? []
      : [
          m.wa.status ? `WhatsApp: ${[V.waStatus[m.wa.status] ?? m.wa.status, m.wa.at == null ? "" : short.format(m.wa.at), m.wa.error ? `(${m.wa.error})` : ""].filter(Boolean).join(" ")}` : "",
          m.wa.fallback ? `SMS: ${V.waWhy[m.wa.fallback] ?? m.wa.fallback}` : "",
        ].filter(Boolean);
  const carrier = (m: MessageRow) => [m.provider ? (V.providers[m.provider] ?? m.provider) : "", m.channel === "sms" && m.segments && m.segments > 1 ? V.parts(m.segments) : ""].filter(Boolean).join(" · ");
  const nameOf = (m: MessageRow) => m.name || (m.toStaff ? V.someLogin : V.noName);

  /* ---------- the filters' fields: one set, drawn for the wide bar (applied at once) and for a phone's sheet (a draft) ---------- */

  /** The types in their groups: a group's row ticks or unticks all its types (it is not a value itself). */
  const kindOptions: PickOption[] = MESSAGE_KIND_GROUPS.flatMap((g) => [{ id: `group:${g.key}`, name: V.groups[g.key], members: g.kinds }, ...g.kinds.map((k) => ({ id: k, name: V.kinds[k] ?? k }))]);
  const statusOptions: PickOption[] = MESSAGE_STATUSES.map((k) => ({ id: k, name: V.statuses[k] }));
  /**
   * The channel as chips with their counts, applied at once: «Все», then
   * each channel. A chip adds its channel or takes it off; «Все» clears them
   * and is pressed while none is picked.
   */
  const channelChips = (["", ...MESSAGE_CHANNEL_FILTERS] as const).map((k) => (
    <CountChip
      key={k || "all"}
      label={k ? V.channels[k] : V.chipAll}
      n={data.counts[k || "all"]}
      on={k ? asked.channels.includes(k) : asked.channels.length === 0}
      onClick={() => change({ channels: k ? toggled(asked.channels, k) : [] })}
    />
  ));

  const who = (m: MessageRow) =>
    m.clientId ? (
      <Link href={`/admin/clients/${m.clientId}`} prefetch={false} aria-label={V.openClient(nameOf(m))}>
        {nameOf(m)}
      </Link>
    ) : (
      <span>{nameOf(m)}</span>
    );
  const contactLine = (m: MessageRow) => m.contact ?? (m.toStaff ? V.toApp : V.toPhone);
  /** what it said; a login code never shows more than that it was one */
  const said = (m: MessageRow) =>
    m.kind === "login_code" ? (
      <small>{V.codeHidden}</small>
    ) : m.content ? (
      <span>{m.content}</span>
    ) : m.visitAt != null ? (
      <span>{V.aboutVisit(short.format(m.visitAt), m.staffName)}</span>
    ) : (
      <small>—</small>
    );

  return (
    <div className="rc msg">
      <div className="adm-page-head rc-top">
        <div className="rb-title">
          <div className="cb-titles">
            <Titled page="messages">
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
        </div>
        {/* the sheet's filters: the funnel alone, how many are set as its badge (chips the row above shows are not counted) */}
        <FilterButton word={V.filters} n={setCount(asked, first, [["from", "to"], ["kinds"], ["statuses"], ["q"]])} className="adm-btn adm-btn-line adm-btn-sm only-narrow" onClick={openFilters} />
      </div>

      <div
        className="rb-bar only-wide"
        role="search"
        aria-label={V.filters}
        onKeyDown={(e) => {
          // Enter in the search asks at once
          if (e.key === "Enter" && e.target instanceof HTMLInputElement && e.target.type === "search") {
            r.current.typing = false;
            change({ q: typed.trim() });
          }
        }}
      >
        <div className="rb-line">
          <PeriodPick span={spanOf(asked)} today={today} labels={periodLabels} onChange={(span) => change(span)} />
          <label className="rb-search">
            <SearchIcon size={14} />
            <input
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              maxLength={MESSAGE_Q_MAX}
              aria-label={V.search}
              placeholder={may.phones ? V.searchPh : V.searchPhNames}
              value={typed}
              onChange={(e) => {
                r.current.typing = true;
                setTyped(e.target.value);
              }}
            />
          </label>
        </div>
        <div className="rb-line">
          <MultiPop name={V.kind} label={V.kind} all={V.allKinds} picked={asked.kinds} options={kindOptions} onChange={(kinds) => change({ kinds })} />
          <MultiPop name={V.status} label={V.status} all={V.allStatuses} picked={asked.statuses} options={statusOptions} onChange={(statuses) => change({ statuses })} />
          <span className="rb-vsep" aria-hidden="true" />
          <div className="rb-chip-row" role="group" aria-label={V.channel}>
            <span className="rb-cl" aria-hidden="true">
              {V.channel}
            </span>
            {channelChips}
          </div>
        </div>
      </div>

      {/* a phone: the channel chips in one row above the cards that scrolls sideways */}
      <div className="rb-scroll only-narrow" role="group" aria-label={V.channel}>
        {channelChips}
      </div>

      {filtersOpen && (
        <div className="only-narrow">
          <Sheet
            title={V.filters}
            onClose={() => setFiltersOpen(false)}
            bar={
              <button type="submit" form="msg-f" className="adm-btn adm-btn-lime">
                {V.show}
              </button>
            }
          >
            <form
              id="msg-f"
              className="adm-form"
              onSubmit={(e) => {
                e.preventDefault();
                show();
              }}
            >
              <div className="adm-field">
                <span>{V.period}</span>
                <PeriodPick span={spanOf(draft)} today={today} labels={periodLabels} onChange={(span) => set(span)} open />
              </div>
              <TickList legend={V.kind} picked={draft.kinds} options={kindOptions} onChange={(kinds) => set({ kinds })} />
              <TickList legend={V.status} picked={draft.statuses} options={statusOptions} onChange={(statuses) => set({ statuses })} />
              <label className="adm-field">
                <span>{V.search}</span>
                <input
                  type="search"
                  enterKeyHint="search"
                  autoComplete="off"
                  maxLength={MESSAGE_Q_MAX}
                  placeholder={may.phones ? V.searchPh : V.searchPhNames}
                  value={draft.q}
                  onChange={(e) => set({ q: e.target.value })}
                />
              </label>
            </form>
          </Sheet>
        </div>
      )}

      {openNow && (
        <MessageSheet
          key={openNow}
          detail={details[openNow]}
          // its type from the row while it is on its way
          title={(() => {
            const row = data.rows.find((m) => m.id === openNow);
            return row ? kindOf(row) : V.title;
          })()}
          tz={tz}
          onClose={closeMessage}
        />
      )}

      {data.total === 0 ? (
        <p className="adm-meta rc-none">{V.none}</p>
      ) : (
        <div className={`rc-list${busy ? " is-busy" : ""}`}>
          <div className="cl-card rc-sheet only-wide">
            <table className="cl-table rc-table msg-table">
              <thead>
                <tr>
                  <th scope="col">{V.cols.date}</th>
                  <th scope="col">{V.cols.contact}</th>
                  <th scope="col">{V.cols.content}</th>
                  <th scope="col">{V.cols.kind}</th>
                  <th scope="col">{V.cols.status}</th>
                  <th scope="col">{V.cols.channel}</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((m) => (
                  <tr
                    key={m.id}
                    data-id={m.id}
                    data-kind={m.kind}
                    data-status={m.status}
                    className={m.id === openNow ? "is-open" : undefined}
                    aria-current={m.id === openNow ? "true" : undefined}
                    {...rowOpens(m.id)}
                  >
                    <td data-col="date">{when.format(m.createdAt)}</td>
                    <td data-col="contact">
                      {who(m)}
                      <small>{contactLine(m)}</small>
                    </td>
                    <td data-col="content" className="msg-said">
                      {said(m)}
                    </td>
                    <td data-col="kind">{kindOf(m)}</td>
                    <td data-col="status">
                      <span className={`msg-st is-${m.status}`}>{statusOf(m)}</span>
                      {statusTime(m) && <small>{statusTime(m)}</small>}
                    </td>
                    <td data-col="channel" title={m.wa ? V.waRoute : undefined}>
                      <span className={m.wa ? "msg-route" : undefined}>{channelOf(m)}</span>
                      {carrier(m) && <small>{carrier(m)}</small>}
                      {waLines(m).map((t) => (
                        <small key={t} className="msg-wa">
                          {t}
                        </small>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* a phone: a card per message */}
          <ul className="adm-list msg-rows only-narrow">
            {data.rows.map((m) => (
              <li
                key={m.id}
                data-id={m.id}
                data-kind={m.kind}
                data-status={m.status}
                className={`msg-item${m.id === openNow ? " is-open" : ""}`}
                aria-current={m.id === openNow ? "true" : undefined}
                {...rowOpens(m.id)}
              >
                <div className="msg-line">
                  <b>{kindOf(m)}</b>
                  <small>{when.format(m.createdAt)}</small>
                </div>
                <p className="msg-who">
                  {who(m)} <small>{contactLine(m)}</small>
                </p>
                <div className="msg-said">{said(m)}</div>
                <p className="msg-meta">
                  <span className={`msg-st is-${m.status}`}>{statusOf(m)}</span>
                  <small>{[statusTime(m), channelOf(m), carrier(m), ...waLines(m)].filter(Boolean).map((t) => ` · ${t}`).join("")}</small>
                </p>
              </li>
            ))}
          </ul>
          {(asked.channels.includes("whatsapp") || data.rows.some((m) => m.wa)) && <p className="adm-meta msg-wa-note">{V.waNote}</p>}
        </div>
      )}

      {data.total > 0 && (
        <ListFoot
          total={data.total}
          page={data.page}
          pages={data.pages}
          size={asked.size}
          sizes={MESSAGE_PAGE_SIZES}
          busy={busy}
          sizeLabel={V.perPageLabel}
          sizeWord={V.perPage}
          onSize={(size) => change({ size })}
          onTurn={turnPage}
        />
      )}
      {data.pages > 1 && (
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
      )}
    </div>
  );
}
