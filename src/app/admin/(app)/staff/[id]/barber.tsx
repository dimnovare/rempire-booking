"use client";

/**
 * The barber page (round 21, board 5). A header with his photo, name and
 * today, the switches «Работает» and «Онлайн-запись» (said only here),
 * «Неделя в календаре» and «Открыть его приложение»; then three groups:
 *
 *   «О нём»            the profile, and «Ещё о нём»: links to what of his
 *                      lives on other pages (his login and rights, «Процент
 *                      с продаж», his chair rent), each only where the
 *                      login may go;
 *   «Когда работает»   the week, and one dated list of every exception
 *                      (special days, time off, special time) with its kind
 *                      on a chip. A line opens that kind's own form in the
 *                      side panel; «+ Добавить» opens it with the kind to
 *                      pick first;
 *   «Что делает»       his services and prices, read only; each links to
 *                      its window in «Услуги».
 *
 * From 1400px the three stand side by side, from 1200px in two columns,
 * from 900px one under another. On a phone each part is a line with what is
 * set now («Пн–Пт 10–20 · Сб 10–18 · Вс выходной»), and a tap opens it as a
 * sheet. The profile and the week save by themselves.
 */
import Link from "next/link";
import { useState } from "react";
// «Открыть его приложение»: the barber app's own action (it sets whose app is looked at and opens /b)
import { viewAs } from "@/app/b/(app)/actions";
import { momentAt } from "@/lib/admin/grid";
import type { StaffDetail } from "@/lib/admin/staff";
import { extraText } from "@/lib/slots";
import { eur, type Copy } from "../../../copy";
import { useA } from "../../../lang";
import { Ava, NextIcon, PlusIcon } from "../../../icons";
import { Pane, Sheet } from "../../sheet";
import { DaysForm, HoursForm, offerEff, OffersList, ProfileFields, SpecialForm, TimeOffForm, useProfile } from "./forms";
import "./barber.css";

type Part = "about" | "hours" | "except" | "offers";
/** An exception's kind, each with its own form: a special day, time off, special time. */
export type ExKind = "days" | "off" | "special";
const KINDS: ExKind[] = ["days", "off", "special"];
/** «Ещё о нём»: a page of his elsewhere that this login may open. */
export type MoreLink = { kind: "access" | "commission" | "rent"; href: string };

const dOnly = (A: Copy, date: string) => new Intl.DateTimeFormat(A.intl, { timeZone: "UTC", day: "numeric", month: "long" }).format(Date.parse(`${date}T12:00:00Z`));
const short = (t: string) => t.replace(/:00$/, "");
const spansText = (A: Copy, spans: [string, string][]) => (spans.length ? spans.map(([a, b]) => `${short(a)}–${short(b)}`).join(", ") : A.staff.dayOff);

/** «Пн–Пт 10–20 · Сб 10–18 · Вс выходной»: neighbouring days with the same hours run together. */
export function weekText(A: Copy, hours: StaffDetail["hours"]): string {
  const by = new Map(hours.map((h) => [h.weekday, spansText(A, h.spans)]));
  const day = (wd: number) => by.get(wd) ?? A.staff.dayOff;
  const out: string[] = [];
  let from = 1;
  for (let wd = 2; wd <= 8; wd++) {
    if (wd <= 7 && day(wd) === day(from)) continue;
    const to = wd - 1;
    const names = from === to ? A.staff.weekdays[from - 1] : `${A.staff.weekdays[from - 1]}–${A.staff.weekdays[to - 1]}`;
    out.push(`${names} ${day(from)}`);
    from = wd;
  }
  return out.join(" · ");
}

const more = (A: Copy, n: number) => (n > 1 ? ` · ${A.staff.more(n - 1)}` : "");

/** One line of «Исключения и особые дни». `tone`: a day he is away is dark, special time lime, the rest plain. */
export type ExRow = { key: string; kind: ExKind; at: number; when: string; chip: string; tone: "away" | "sp" | "plain"; text: string };

/**
 * Special days, time off and special time as one list by date. Past ones are
 * not there: staffDetail leaves them out, as it did for the three lists.
 */
export function exceptionRows(A: Copy, d: Pick<StaffDetail, "overrides" | "timeOff" | "special">, tz: string): ExRow[] {
  const wd = new Intl.DateTimeFormat(A.intl, { timeZone: tz, weekday: "short" });
  const dm = new Intl.DateTimeFormat(A.intl, { timeZone: tz, day: "2-digit", month: "2-digit" });
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  const tm = new Intl.DateTimeFormat(A.intl, { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const day = (ms: number) => `${wd.format(ms)} ${dm.format(ms)}`;
  const join = (...xs: string[]) => xs.filter(Boolean).join(" · ");
  const rows: ExRow[] = [];
  for (const o of d.overrides) {
    // noon: the day's own date in any zone
    const at = momentAt(o.date, 12 * 60, tz);
    const off = o.spans.length === 0;
    rows.push({
      key: `d:${o.date}`,
      kind: "days",
      at: momentAt(o.date, 0, tz),
      when: day(at),
      chip: off ? A.staff.exChip.off : A.staff.exChip.hours,
      tone: off ? "away" : "plain",
      text: join(off ? A.staff.allDay : o.spans.map(([a, b]) => `${a}–${b}`).join(", "), o.note),
    });
  }
  for (const r of d.timeOff) {
    const last = r.to - 1;
    const one = ymd.format(r.from) === ymd.format(last);
    // from midnight to midnight: whole days, no hours to say
    const whole = tm.format(r.from) === "00:00" && tm.format(r.to) === "00:00";
    const hours = whole ? (one ? A.staff.allDay : "") : `${tm.format(r.from)}–${tm.format(r.to)}`;
    rows.push({
      key: `o:${r.id}`,
      kind: "off",
      at: r.from,
      when: one ? day(r.from) : `${dm.format(r.from)} – ${dm.format(last)}`,
      chip: A.staff.exChip[r.kind] ?? A.block.kinds[r.kind] ?? r.kind,
      tone: r.kind === "block" ? "plain" : "away",
      text: join(hours, r.note),
    });
  }
  for (const s of d.special) {
    rows.push({ key: `s:${s.id}`, kind: "special", at: s.from, when: day(s.from), chip: A.staff.exSpecial(extraText(s)), tone: "sp", text: join(`${tm.format(s.from)}–${tm.format(s.to)}`, s.note) });
  }
  return rows.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
}

export function BarberPage({
  d,
  tz,
  today,
  back,
  app = false,
  services = false,
  todayLine = null,
  links = [],
  places = null,
}: {
  d: StaffDetail;
  tz: string;
  today: string;
  back: React.ReactNode;
  /** «Открыть его приложение»: the login may see this barber's column, and the barber is not the login itself */
  app?: boolean;
  /** the login may open «Услуги»: each of his services links to its window, where his price and time are set */
  services?: boolean;
  /** under his name after his role: today's hours and visits; none when he does not work */
  todayLine?: string | null;
  /** «Ещё о нём» */
  links?: MoreLink[];
  /** «Работает также в» (also-works.tsx), for an owner: under «О сотруднике» */
  places?: React.ReactNode;
}) {
  const A = useA();
  const [open, setOpen] = useState<Part | null>(null);
  // the side panel of the exceptions: a kind's form, or «pick» for «+ Добавить»
  const [edit, setEdit] = useState<ExKind | "pick" | null>(null);
  const profile = useProfile(d.id, { name: d.name, role: { ru: d.role.ru ?? "", et: d.role.et ?? "", en: d.role.en ?? "" }, photoUrl: d.photoUrl ?? "", bookable: d.bookable, active: d.active, scheduleUntil: d.scheduleUntil ?? "" }, open === "about");
  const { p, setP } = profile;

  const offered = d.offers.filter((o) => o.offered);
  const prices = offered.map((o) => offerEff(o).e.priceCents);
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const ex = exceptionRows(A, d, tz);
  const kindTitle = (k: ExKind) => (k === "days" ? A.staff.overrides : k === "off" ? A.staff.timeOffRow : A.staff.special);
  const kindHint = (k: ExKind) => (k === "days" ? A.staff.overridesHint : k === "off" ? A.staff.timeOffHint : A.staff.specialHint);

  // profile and the week save by themselves; on a phone their sheet ends with «Готово»
  const done = () => setOpen(null);
  const parts: { k: Part; title: string; value: string; body: React.ReactNode; action?: React.ReactNode }[] = [
    {
      k: "about",
      title: A.staff.about,
      value: [A.pick(d.role) || "—", ...(d.scheduleUntil ? [`${A.staffTable.untilField} ${dOnly(A, d.scheduleUntil)}`] : [])].join(" · "),
      body: (
        <ProfileFields
          id={d.id}
          state={profile}
          onDone={done}
          switches={false}
          more={
            links.length > 0 && (
              <p className="sp-more">
                <span>{A.staff.moreAbout}</span>
                {links.map((l) => (
                  <Link key={l.kind} href={l.href}>
                    {A.staff.links[l.kind]}
                  </Link>
                ))}
              </p>
            )
          }
        />
      ),
    },
    { k: "hours", title: A.staff.hours, value: weekText(A, d.hours), body: <HoursForm staffId={d.id} hours={d.hours} onDone={done} /> },
    {
      k: "except",
      title: A.staff.exceptions,
      value: ex.length ? `${ex[0].when} · ${ex[0].chip}${more(A, ex.length)}` : A.staff.none,
      action: (
        <button type="button" className="adm-btn adm-btn-lime adm-btn-sm sp-add" onClick={() => setEdit("pick")}>
          <PlusIcon size={14} />
          {A.add}
        </button>
      ),
      body: ex.length ? (
        <ul className="sp-ex">
          {ex.map((r) => (
            <li key={r.key}>
              <button type="button" className="sp-ex-row" aria-haspopup="dialog" onClick={() => setEdit(r.kind)}>
                <span className="when">{r.when}</span>
                <span className="what">
                  <span className={`sp-chip is-${r.tone}`}>{r.chip}</span>
                  {r.text && <small>{r.text}</small>}
                </span>
                <span className="adm-chev">
                  <NextIcon />
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="adm-meta">{A.staff.noTimeOff}</p>
      ),
    },
    {
      k: "offers",
      title: A.staff.offersRow,
      value: offered.length ? `${A.staff.servicesN(offered.length)} · ${lo === hi ? eur(lo) : `${eur(lo).replace(" €", "")}–${eur(hi)}`}` : A.staff.none,
      body: <OffersList offers={d.offers} link={services} />,
    },
  ];
  const part = (k: Part) => {
    const r = parts.find((x) => x.k === k)!;
    return (
      <div className={`adm-part sp-part-${k}`} key={k}>
        <button type="button" className="adm-sumrow" aria-expanded={open === k} onClick={() => setOpen(k)}>
          <span className="tx">
            <b>{r.title}</b>
            <small>{r.value}</small>
          </span>
          <span className="adm-chev">
            <NextIcon />
          </span>
        </button>
        <Pane title={r.title} open={open === k} onClose={done} action={r.action}>
          {r.body}
        </Pane>
      </div>
    );
  };

  return (
    <main className="adm-page adm-wide sp-page">
      {back}
      <header className="adm-hero sp-head">
        <Ava src={d.photoUrl} name={d.name} />
        <div className="txt">
          <h1 className="adm-h1">{d.name}</h1>
          <span>{[A.pick(d.role) || A.visit.barber, todayLine].filter(Boolean).join(" · ")}</span>
        </div>
        {/* «Работает» and «Онлайн-запись»: said here once, saved with the profile */}
        <div className="sp-sws">
          <label className="adm-toggle">
            <span>{A.staff.active}</span>
            <input type="checkbox" role="switch" className="adm-sw" checked={p.active} onChange={(e) => setP({ ...p, active: e.target.checked })} />
          </label>
          <label className="adm-toggle">
            <span>{A.staff.bookable}</span>
            <input type="checkbox" role="switch" className="adm-sw" checked={p.bookable} onChange={(e) => setP({ ...p, bookable: e.target.checked })} />
          </label>
        </div>
        <div className="adm-btns">
          <Link className="adm-btn adm-btn-ghost adm-btn-sm adm-btn-auto" href={`/admin?d=${today}&v=week&s=${d.id}`}>
            {A.staff.inCalendar}
          </Link>
          {app && (
            // support: his own app, as he sees it (docs/apps.md, «One app for Renat»); a salon page ends it.
            // A phone has it as the last line of the page.
            <form action={viewAs.bind(null, d.id)} className="only-wide">
              <button className="adm-btn adm-btn-ghost adm-btn-sm">{A.app.openApp}</button>
            </form>
          )}
          {/* a wide screen has «+ Добавить» beside the list of exceptions */}
          <button type="button" className="adm-btn adm-btn-line adm-btn-sm adm-btn-auto only-narrow" onClick={() => setEdit("off")}>
            <PlusIcon size={14} />
            {A.staff.vacation}
          </button>
        </div>
      </header>

      <div className="adm-parts sp-cols">
        <div className="sp-col sp-about">
          {part("about")}
          {places}
        </div>
        <div className="sp-col sp-when" role="group" aria-label={A.staff.colWhen}>
          {part("hours")}
          {part("except")}
        </div>
        <div className="sp-col sp-what" role="group" aria-label={A.staff.colWhat}>
          {part("offers")}
        </div>
        {app && (
          <div className="adm-part only-narrow">
            <form action={viewAs.bind(null, d.id)}>
              <button className="adm-sumrow">
                <span className="tx">
                  <b>{A.app.openApp}</b>
                  <small>{A.app.openAppHint}</small>
                </span>
                <span className="adm-chev">
                  <NextIcon />
                </span>
              </button>
            </form>
          </div>
        )}
      </div>

      {edit && (
        // a kind's own form, as it was in its card; on a phone over the list's sheet
        <Sheet title={edit === "pick" ? A.staff.exceptions : kindTitle(edit)} onClose={() => setEdit(null)}>
          {edit === "pick" ? (
            <ul className="adm-list sp-pick" aria-label={A.staff.exPick}>
              {KINDS.map((k) => (
                <li key={k}>
                  <button type="button" className="adm-item" onClick={() => setEdit(k)}>
                    <span className="txt">
                      <b>{kindTitle(k)}</b>
                      <small>{kindHint(k)}</small>
                    </span>
                    <span className="adm-chev">
                      <NextIcon />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <>
              <div className="adm-seg adm-seg-wide sp-kinds" role="group" aria-label={A.staff.exPick}>
                {KINDS.map((k) => (
                  <button key={k} type="button" aria-pressed={edit === k} onClick={() => setEdit(k)}>
                    {kindTitle(k)}
                  </button>
                ))}
              </div>
              {edit === "days" && <DaysForm staffId={d.id} overrides={d.overrides} today={today} />}
              {edit === "off" && <TimeOffForm staffId={d.id} rows={d.timeOff} tz={tz} today={today} />}
              {edit === "special" && <SpecialForm staffId={d.id} rows={d.special} tz={tz} today={today} />}
            </>
          )}
        </Sheet>
      )}
    </main>
  );
}
