"use client";

/**
 * «Праздники» (round 20, board 6): the year's days in date order, each with
 * its switch; a day Renat added carries «добавлен вами» and a ×, which asks
 * first. «+ Добавить день» opens a small card: the date and a name (one
 * name is the name in all three languages unless another is typed).
 *
 * Round 21 (board 6 at the whole width): the list has chips «Все ·
 * Государственные · Поводы» with their counts, and the year's calendar
 * stands beside it from 1100px (YearCalendar): a public holiday filled
 * dark, an occasion lime, a day switched off ringed grey. A tap on a day
 * finds it in the list; on a day with nothing, it opens «Новый день» with
 * that date. On a phone the list comes first and the calendar under it.
 */
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import type { Holiday } from "@/lib/holidays";
import { PlusIcon, XIcon } from "../../../icons";
import { useA } from "../../../lang";
import { Titled } from "../../star";
import { addHolidayAction, removeHolidayAction, setHolidayOnAction } from "./actions";
import "./holidays.css";

type Lang = "ru" | "et" | "en";
const LANGS: Lang[] = ["ru", "et", "en"];
type Show = "all" | "public" | "occasion";

export function HolidaysView({ year, years, list, today }: { year: number; years: number[]; list: Holiday[]; today: string }) {
  const A = useA();
  const H = A.holidays;
  const lang = A.lang as Lang;
  const id = useId();
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // a switch shows its new place at once; the list from the server follows
  const [flip, setFlip] = useState<Record<string, boolean>>({});
  const [day, setDay] = useState("");
  const [name, setName] = useState<Record<Lang, string>>({ ru: "", et: "", en: "" });
  const [show, setShow] = useState<Show>("all");
  // the day tapped in the calendar, and where the page goes to show it
  const [sel, setSel] = useState<string | null>(null);
  const [jump, setJump] = useState<{ to: "row" | "add"; day: string } | null>(null);
  const addCard = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!jump) return;
    const el = jump.to === "add" ? addCard.current : document.querySelector(`.hol-list > li[data-day="${jump.day}"]`);
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [jump]);

  const fmt = new Intl.DateTimeFormat(A.intl, { weekday: "short", timeZone: "UTC" });
  const when = (d: string) => `${fmt.format(new Date(`${d}T12:00:00Z`)).replace(/\.$/, "")} ${d.slice(8, 10)}.${d.slice(5, 7)}`;
  const nameIn = (h: Holiday) => h.name[lang] || h.name.ru || h.name.et || h.name.en || "";
  const bad = (code: string) => setToast({ text: H.errors[code] ?? A.error, bad: true });
  const isOn = (h: Holiday) => flip[h.id] ?? h.active;
  const addText = H.add.replace(/^\+\s*/, "");

  const byDay = useMemo(() => {
    const m = new Map<string, Holiday[]>();
    for (const h of list) m.set(h.day, [...(m.get(h.day) ?? []), h]);
    return m;
  }, [list]);
  const counts: Record<Show, number> = { all: list.length, public: list.filter((h) => h.kind === "public").length, occasion: list.filter((h) => h.kind === "occasion").length };
  const shown = show === "all" ? list : list.filter((h) => h.kind === show);

  const toggle = (h: Holiday, on: boolean) => {
    setFlip((f) => ({ ...f, [h.id]: on }));
    start(async () => {
      const r = await setHolidayOnAction(h.id, on).catch(() => ({ ok: false as const, code: "x" }));
      if (!r.ok) {
        setFlip((f) => ({ ...f, [h.id]: !on }));
        bad(r.code);
      }
    });
  };
  const add = () =>
    start(async () => {
      const r = await addHolidayAction({ day, name }).catch(() => ({ ok: false as const, code: "x" }));
      if (!r.ok) return bad(r.code);
      setAdding(false);
      setDay("");
      setName({ ru: "", et: "", en: "" });
      setToast({ text: H.added });
    });
  const remove = (h: Holiday) =>
    start(async () => {
      const r = await removeHolidayAction(h.id).catch(() => ({ ok: false as const, code: "x" }));
      setConfirm(null);
      if (!r.ok) return bad(r.code);
      setToast({ text: H.removed });
    });
  // a day in the calendar: its rows in the list (all of them, if the filter hides them), or a new day on that date
  const pick = (d: string) => {
    setSel(d);
    const hs = byDay.get(d);
    if (hs) {
      if (show !== "all" && !hs.some((h) => h.kind === show)) setShow("all");
      setJump({ to: "row", day: d });
    } else {
      setDay(d);
      setAdding(true);
      setJump({ to: "add", day: d });
    }
  };
  const closeAdd = () => {
    setAdding(false);
    if (sel && !byDay.has(sel)) setSel(null);
  };

  return (
    <div className="loc hol">
      <div className="adm-page-head loc-top">
        <div className="cb-titles">
          <Titled page="holidays">
            <h1 className="adm-h1">{A.nav.holidays}</h1>
          </Titled>
          <p className="cb-crumb only-wide">{A.loc.crumb}</p>
        </div>
      </div>
      <p className="adm-meta hol-lead">{H.lead}</p>

      <div className="hol-bar">
        <div className="adm-seg" role="group" aria-label={H.year}>
          {years.map((y) => (
            <Link
              key={y}
              href={y === years[0] ? "/admin/settings/holidays" : `/admin/settings/holidays?y=${y}`}
              aria-current={y === year ? "page" : undefined}
              className={y === year ? "is-on" : undefined}
            >
              {y}
            </Link>
          ))}
        </div>
        {!adding && (
          <button type="button" className="adm-btn adm-btn-lime adm-btn-sm adm-btn-auto" onClick={() => setAdding(true)}>
            <PlusIcon size={16} />
            {addText}
          </button>
        )}
      </div>

      <div className="hol-cols">
        <div className="hol-side">
          {adding && (
            <section className="adm-card hol-add" aria-labelledby={`${id}-add`} ref={addCard}>
              <h2 className="loc-h" id={`${id}-add`}>
                {H.addTitle}
              </h2>
              <label className="adm-field">
                <span>{H.day}</span>
                <input type="date" value={day} min={`${year}-01-01`} max={`${year}-12-31`} onChange={(e) => setDay(e.target.value)} />
              </label>
              <div className="hol-names">
                {LANGS.map((l) => (
                  <label key={l} className="adm-field">
                    <span>
                      {H.name} · {l.toUpperCase()}
                    </span>
                    <input value={name[l]} maxLength={60} aria-describedby={`${id}-hint`} onChange={(e) => setName({ ...name, [l]: e.target.value })} />
                  </label>
                ))}
              </div>
              <small className="adm-meta" id={`${id}-hint`}>
                {H.nameHint}
              </small>
              <div className="adm-btns">
                <button type="button" className="adm-btn adm-btn-lime adm-btn-auto" disabled={pending || !day || !LANGS.some((l) => name[l].trim())} onClick={add}>
                  {H.save}
                </button>
                <button type="button" className="adm-btn adm-btn-ghost adm-btn-auto" onClick={closeAdd}>
                  {H.cancel}
                </button>
              </div>
            </section>
          )}

          {list.length === 0 ? (
            <p className="adm-meta">{H.none}</p>
          ) : (
            <div className="adm-card hol-card">
              <div className="hol-chips" role="group" aria-label={H.show}>
                {(["all", "public", "occasion"] as const).map((k) => (
                  <button key={k} type="button" className="hol-chip" aria-pressed={show === k} onClick={() => setShow(k)}>
                    {k === "all" ? H.all : k === "public" ? H.publics : H.occasions} · {counts[k]}
                  </button>
                ))}
              </div>
              <ul className="hol-list">
                {shown.map((h) => {
                  const on = isOn(h);
                  const n = nameIn(h);
                  return (
                    <li key={h.id} data-day={h.day} className={[on ? "" : "is-off", sel === h.day ? "is-sel" : ""].filter(Boolean).join(" ") || undefined}>
                      <div className="hol-row">
                        <span className="hol-day">{when(h.day)}</span>
                        <span className="hol-name">
                          <b>{n}</b>
                          <span className="adm-tag">{h.own ? H.own : H.kinds[h.kind]}</span>
                        </span>
                        {h.own && confirm !== h.id && (
                          <button type="button" className="adm-ibtn" aria-label={H.remove(n)} onClick={() => setConfirm(h.id)}>
                            <XIcon />
                          </button>
                        )}
                        <input type="checkbox" className="adm-sw" checked={on} aria-label={n} onChange={(e) => toggle(h, e.target.checked)} />
                      </div>
                      {confirm === h.id && (
                        <div className="hol-confirm">
                          <span>{H.removeQ}</span>
                          <div className="adm-btns">
                            <button type="button" className="adm-btn adm-btn-sm adm-btn-warn adm-btn-auto" disabled={pending} onClick={() => remove(h)}>
                              {H.removeYes}
                            </button>
                            <button type="button" className="adm-btn adm-btn-sm adm-btn-ghost adm-btn-auto" onClick={() => setConfirm(null)}>
                              {H.keep}
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        <YearCalendar year={year} today={today} byDay={byDay} isOn={isOn} sel={sel} onPick={pick} when={when} nameIn={nameIn} addText={addText} />
      </div>

      {toast && (
        <p className={`adm-toast${toast.bad ? " is-bad" : ""}`} role="status">
          {toast.text}
        </p>
      )}
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The year at a glance: twelve months, Monday first, as many in a row as
 * the card has room for (holidays.css). Each day is a button: one with a
 * day in the list is in the tab order and named by it; an empty one only
 * answers a tap (365 stops would bury the list behind them).
 */
function YearCalendar({
  year,
  today,
  byDay,
  isOn,
  sel,
  onPick,
  when,
  nameIn,
  addText,
}: {
  year: number;
  today: string;
  byDay: Map<string, Holiday[]>;
  isOn: (h: Holiday) => boolean;
  sel: string | null;
  onPick: (day: string) => void;
  when: (d: string) => string;
  nameIn: (h: Holiday) => string;
  addText: string;
}) {
  const A = useA();
  const H = A.holidays;
  const id = useId();
  const monthFmt = new Intl.DateTimeFormat(A.intl, { month: "long", timeZone: "UTC" });
  const dayFmt = new Intl.DateTimeFormat(A.intl, { weekday: "short", timeZone: "UTC" });
  // 1 January 2024 was a Monday
  const weekdays = Array.from({ length: 7 }, (_, i) => dayFmt.format(Date.UTC(2024, 0, 1 + i)).replace(/\.$/, ""));
  const months = Array.from({ length: 12 }, (_, m) => {
    const name = monthFmt.format(Date.UTC(year, m, 1));
    const lead = (new Date(Date.UTC(year, m, 1)).getUTCDay() + 6) % 7;
    const days = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
    return { m, name: name.charAt(0).toLocaleUpperCase(A.intl) + name.slice(1), lead, days };
  });

  return (
    <section className="adm-card hol-cal" aria-label={H.calendar}>
      <ul className="hol-legend">
        <li>
          <i className="hol-sw is-public" aria-hidden="true" />
          {H.legend.public}
        </li>
        <li>
          <i className="hol-sw is-occasion" aria-hidden="true" />
          {H.legend.occasion}
        </li>
        <li>
          <i className="hol-sw is-off" aria-hidden="true" />
          {H.legend.off}
        </li>
      </ul>
      <div className="hol-months">
        {months.map(({ m, name, lead, days }) => (
          <div key={m} className="hol-mon" role="group" aria-labelledby={`${id}-m${m}`}>
            <span className="hol-mon-h" id={`${id}-m${m}`}>
              {name}
            </span>
            <div className="hol-grid">
              {weekdays.map((w, i) => (
                <span key={i} className="hol-wd" aria-hidden="true">
                  {w}
                </span>
              ))}
              {Array.from({ length: lead }, (_, i) => (
                <span key={`x${i}`} aria-hidden="true" />
              ))}
              {Array.from({ length: days }, (_, i) => {
                const d = `${year}-${pad(m + 1)}-${pad(i + 1)}`;
                const hs = byDay.get(d) ?? [];
                const on = hs.filter(isOn);
                const kind = on.some((h) => h.kind === "public") ? "is-public" : on.length ? "is-occasion" : hs.length ? "is-off" : "";
                const names = hs.map(nameIn).join(", ");
                const cls = ["hol-d", kind, d === today ? "is-today" : "", d === sel ? "is-sel" : ""].filter(Boolean).join(" ");
                return (
                  <button
                    key={d}
                    type="button"
                    className={cls}
                    tabIndex={hs.length ? undefined : -1}
                    title={names || undefined}
                    aria-label={hs.length ? `${when(d)}: ${names}` : `${addText}: ${when(d)}`}
                    onClick={() => onPick(d)}
                  >
                    <span>{i + 1}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
