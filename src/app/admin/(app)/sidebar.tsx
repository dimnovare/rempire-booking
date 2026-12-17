"use client";

/**
 * The admin's sidebar from 900px, in the two modes of the product we follow
 * (docs/reference-looks.md, «Sidebar and tiles»; docs/altegio-pages.md,
 * «Sidebar»): sizes and colours are its own, the icons and words ours.
 *
 *   - «till», the calendar's own: the month with a ring per day (how full
 *     the day is), the tiles («Продажа товара», «Список услуг», «Каталог
 *     товаров»; the fourth, a hand-typed payment, is not built), and
 *     «Избранное», the pages this login has starred;
 *   - «menu», behind the lime «Все разделы»: every section as an
 *     accordion on black. Its lime bar reads «Журнал» and goes back to
 *     the calendar and to «till».
 *
 * On top of either, «Найти раздел» (side-find.tsx): the search of a
 * phone's «Ещё», with Ctrl+K and «/».
 *
 * The mode is kept per browser tab (sessionStorage). A tab that opens on
 * the calendar starts in «till», one that opens on any other page in
 * «menu». A phone has none of this: its bar is in nav.tsx.
 *
 * Inside «Счета» neither is shown: the section has its own sidebar
 * (invoices/side.tsx), with «В салон» as the way back here.
 */
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useState } from "react";
// staging's «Сообщить о проблеме»: the thin row at the foot opens its sheet (problem-report.tsx)
import { openProblemReport } from "@/components/problem-report-view";
import { FAV_HREF } from "@/lib/admin/favourites";
import { monthGrid, shiftMonth, type MonthLoad } from "@/lib/admin/month-load";
import { isLocalDate } from "@/lib/tz";
import { CaretIcon, NextIcon, OutIcon, PrevIcon } from "../icons";
import { useA } from "../lang";
import { logout } from "./account/actions";
import { Bell } from "./bell";
import { BrandMark, showsSwitch, SwitchHead } from "./business-switch";
import { useFrame } from "./frame";
import { monthLoadAction } from "./frame-actions";
import { inInvoices } from "./invoices/common";
import { InvoiceSide } from "./invoices/side";
import type { FindEntry } from "./more/find-list";
import { MENU, SectionIcon, sectionOpen } from "./sections";
import { SideFind } from "./side-find";
import { StarShape } from "./star";
import type { Who } from "./who";

type Mode = "till" | "menu";
const MODE_KEY = "adm-sb-mode";
const FAV_KEY = "adm-sb-fav";

const stored = (key: string): string | null => {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
};
const keep = (key: string, value: string) => {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    /* private mode: the choice lasts until the page is left */
  }
};

export type SidebarProps = {
  /** who is signed in: the name, the linked barber's picture, the role in words (who.ts) */
  user: Who;
  /** a local demo: say so */
  demo: boolean;
  /** today in the salon's zone, YYYY-MM-DD */
  today: string;
  /** this month's load, with the page; null if it could not be read (the month then asks for it itself) */
  load: MonthLoad | null;
  /** staging (src/lib/test-run.ts): the thin row at the foot with «Сообщить о проблеме», in both modes */
  report: boolean;
  /** every page this login may open, for «Найти раздел» at the top (side-find.tsx; more/find-list.ts) */
  find: FindEntry[];
};

export function Sidebar(props: SidebarProps) {
  const path = usePathname();
  const router = useRouter();
  // «Счета» wears its own frame: its sidebar in place of the salon's, with the same «Найти раздел»;
  // its «Показать все разделы» goes back to the salon, the sidebar's menu of every section open
  if (inInvoices(path)) {
    const toMenu = () => {
      keep(MODE_KEY, "menu");
      router.push("/admin");
    };
    return <InvoiceSide path={path} demo={props.demo} owner={props.user.owner} find={props.find} onAll={toMenu} />;
  }
  return <SalonSidebar {...props} />;
}

function SalonSidebar({ user, demo, today, load, report, find }: SidebarProps) {
  const A = useA();
  const F = A.frame;
  const path = usePathname();
  const frame = useFrame();
  const onCal = path === "/admin";
  const [mode, setMode] = useState<Mode>(onCal ? "till" : "menu");
  const [favOpen, setFavOpen] = useState(!onCal);

  // what this tab chose before; a new tab keeps what it opened with
  useLayoutEffect(() => {
    const m = stored(MODE_KEY);
    if (m === "till" || m === "menu") setMode(m);
    else keep(MODE_KEY, onCal ? "till" : "menu");
    const f = stored(FAV_KEY);
    if (f === "1" || f === "0") setFavOpen(f === "1");
    // once, when the tab opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const to = (m: Mode) => {
    setMode(m);
    keep(MODE_KEY, m);
  };
  const foldFav = () => {
    keep(FAV_KEY, favOpen ? "0" : "1");
    setFavOpen(!favOpen);
  };

  return (
    <aside className={`sb is-${mode}`} aria-label={F.sidebar}>
      <div className="sb-head">
        {/* the business's name opens the switch, for an owner always, for anyone else with two businesses or more (business-switch.tsx) */}
        {showsSwitch(user) ? (
          <SwitchHead info={user} words={A.places} />
        ) : (
          <a href="/admin" className="sb-brand" aria-label={user.business.own ? "REMPIRE" : user.business.name}>
            <BrandMark info={user} />
            <span className="sb-name">{user.business.own ? "REMPIRE" : user.business.name}</span>
          </a>
        )}
        {demo && (
          <span className="adm-tag lime" title={A.demo}>
            {A.demoTag}
          </span>
        )}
        <Bell />
      </div>

      {/* «Найти раздел», in both modes: a computer has no «Ещё» (round 22, board 18) */}
      <SideFind pages={find} onAll={() => to("menu")} />

      <div className="sb-mid">
        {mode === "till" ? (
          <>
            <MiniMonth today={today} initial={load} />
            <div className="sb-tiles" role="group" aria-label={F.tiles}>
              {/* a tile the login has no right to is not drawn */}
              {!frame.off.includes("sale") && (
                <button type="button" className="sb-tile" onClick={() => frame.open("sale")}>
                  <SectionIcon name="bag" />
                  <TwoLines text={A.sale.title} />
                </button>
              )}
              {!frame.off.includes("services") && (
                <button type="button" className="sb-tile" onClick={() => frame.open("services")}>
                  <SectionIcon name="svc" />
                  <TwoLines text={A.svcList.title} />
                </button>
              )}
              <Link className="sb-tile" href="/admin/catalogue" prefetch={false} aria-current={sectionOpen("/admin/catalogue", path) ? "page" : undefined}>
                <SectionIcon name="box" />
                <TwoLines text={A.nav.catalogue} />
              </Link>
            </div>
            <div className="sb-fav">
              <button type="button" className="sb-fav-head" aria-expanded={favOpen} onClick={foldFav}>
                <SectionIcon name="star" size={18} />
                <span>{F.fav}</span>
                <CaretIcon size={12} />
              </button>
              {favOpen &&
                (frame.favs.length === 0 ? (
                  <p className="sb-fav-empty">{F.favEmpty}</p>
                ) : (
                  <ul className="sb-fav-list" aria-label={F.fav}>
                    {frame.favs.map((p) => {
                      const here = sectionOpen(FAV_HREF[p], path);
                      return (
                        <li key={p}>
                          <Link href={FAV_HREF[p]} prefetch={false} aria-current={here ? "page" : undefined}>
                            <span>{A.nav[p]}</span>
                            {here && <StarShape filled size={14} />}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                ))}
            </div>
          </>
        ) : (
          <Menu path={path} />
        )}
      </div>

      {/* as the admin we follow: the name and the e-mail, no picture; the role on a hover
          (a login with no name has its e-mail as the name: the role takes the second line) */}
      <div className="sb-me">
        <div className="who" title={user.role}>
          <b>{user.name}</b>
          <span>{user.name === user.email ? user.role : user.email}</span>
        </div>
        <form action={logout}>
          <button className="sb-out" aria-label={A.account.logout} title={A.account.logout}>
            <OutIcon size={24} />
          </button>
        </form>
      </div>
      {mode === "till" ? (
        <button type="button" className="sb-bar" onClick={() => to("menu")}>
          <SectionIcon name="all" size={16} />
          <span>{F.all}</span>
        </button>
      ) : (
        <Link className="sb-bar" href="/admin" prefetch={false} onClick={() => to("till")}>
          <SectionIcon name="cal" size={16} />
          <span>{F.journal}</span>
        </Link>
      )}
      {/* staging only, under the account and the lime bar: quiet, gone in production with the switch */}
      {report && (
        <div className="sb-foot">
          <button type="button" aria-haspopup="dialog" onClick={openProblemReport}>
            {A.test.report}
          </button>
        </div>
      )}
    </aside>
  );
}

/** A tile's words on two lines, as the tiles we follow: the first word, then the rest. */
function TwoLines({ text }: { text: string }) {
  const at = text.indexOf(" ");
  return at < 0 ? (
    <span>{text}</span>
  ) : (
    <span>
      {/* the space stays in the text, so the name reads as two words whatever a reader makes of the break */}
      {text.slice(0, at + 1)}
      <br />
      {text.slice(at + 1)}
    </span>
  );
}

/* ---------- «menu»: the sections as an accordion ---------- */

function Menu({ path }: { path: string }) {
  const A = useA();
  // a section the login has no right to is not listed (frame.tsx)
  const { off, waiting } = useFrame();
  // the group with the open page is open; a tap opens another one or shuts it, until the page changes
  const here = MENU.find((row) => row.pages?.some((p) => sectionOpen(p.href, path)))?.key ?? null;
  const [picked, setPicked] = useState<{ path: string; key: string | null } | null>(null);
  const open = picked && picked.path === path ? picked.key : here;
  // a page the login has no right to is left out, and a group with no page left
  const rows = MENU.filter((row) => !off.includes(row.off ?? row.key))
    .map((row) => (row.pages ? { ...row, pages: row.pages.filter((p) => !off.includes(p.key)) } : row))
    .filter((row) => !row.pages || row.pages.length > 0);
  return (
    <nav className="sb-menu" aria-label={A.sections}>
      {rows.map((row) => {
        if (!row.pages) {
          const on = sectionOpen(row.href!, path);
          // requests waiting for an answer: a red count, as the design draws it (admin.css, .sb-row[data-n])
          const n = row.key === "requests" && waiting > 0 ? waiting : undefined;
          return (
            <Link key={row.key} className="sb-row" href={row.href!} prefetch={false} aria-current={on ? "page" : undefined} data-n={n} title={n ? A.app.waiting(n) : undefined}>
              <SectionIcon name={row.icon} size={24} />
              <span>{A.nav[row.key]}</span>
            </Link>
          );
        }
        const shown = open === row.key;
        return (
          <div key={row.key} className={shown ? "sb-group is-open" : "sb-group"}>
            <button type="button" className="sb-row" aria-expanded={shown} aria-controls={`sb-sub-${row.key}`} onClick={() => setPicked({ path, key: shown ? null : row.key })}>
              <SectionIcon name={row.icon} size={24} />
              <span>{A.nav[row.key]}</span>
              <CaretIcon size={20} />
            </button>
            {/* always drawn, so the list can grow open and fold shut as the admin we follow does
                (admin.css, .sb-subs); a shut one is inert and hidden from readers and the tab key */}
            <div className="sb-subs" id={`sb-sub-${row.key}`} inert={!shown}>
              <div>
                {row.pages.map((p) => (
                  <Link key={p.href} className="sb-sub" href={p.href} prefetch={false} aria-current={sectionOpen(p.href, path) ? "page" : undefined}>
                    {A.nav[p.key]}
                  </Link>
                ))}
              </div>
            </div>
          </div>
        );
      })}
    </nav>
  );
}

/* ---------- «till»: the month ---------- */

const noon = (date: string) => new Date(`${date}T12:00:00Z`);

/**
 * The month, Monday first. Each day wears a ring: how much of the barbers'
 * working time that day is booked (src/lib/admin/month-load.ts), green,
 * lime or red. A day nobody works has no ring; today, and the day the
 * calendar shows, a light disc. A day opens in the calendar.
 */
function MiniMonth({ today, initial }: { today: string; initial: MonthLoad | null }) {
  const A = useA();
  const F = A.frame;
  const path = usePathname();
  const d = useSearchParams().get("d");
  // the day the calendar shows, when the calendar is the page
  const shown = path === "/admin" ? (isLocalDate(d) ? d : today) : null;
  const [month, setMonth] = useState((shown ?? today).slice(0, 7));
  // the calendar went to a day of another month: the month follows it
  const [seenShown, setSeenShown] = useState(shown);
  if (seenShown !== shown) {
    setSeenShown(shown);
    if (shown) setMonth(shown.slice(0, 7));
  }
  const [loads, setLoads] = useState<Record<string, MonthLoad>>(initial ? { [initial.month]: initial } : {});
  // this month comes with the page, and again each time the page is refreshed
  const [sent, setSent] = useState(initial);
  if (sent !== initial) {
    setSent(initial);
    if (initial) setLoads((cur) => ({ ...cur, [initial.month]: initial }));
  }
  // any other month is asked for, and asked again when the page is refreshed
  useEffect(() => {
    if (initial && month === initial.month) return;
    let live = true;
    monthLoadAction(month).then(
      (m) => {
        if (live && m) setLoads((cur) => ({ ...cur, [m.month]: m }));
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [month, initial]);

  const known = loads[month];
  const days = known ? known.days : monthGrid(month).map((date) => ({ date, pct: null, band: null }));
  return (
    <div className="sb-month">
      <div className="sb-month-head">
        <button type="button" aria-label={F.monthPrev} onClick={() => setMonth(shiftMonth(month, -1))}>
          <PrevIcon size={14} />
        </button>
        <span aria-live="polite">{F.month(noon(`${month}-01`))}</span>
        <button type="button" aria-label={F.monthNext} onClick={() => setMonth(shiftMonth(month, 1))}>
          <NextIcon size={14} />
        </button>
      </div>
      <div className="sb-wd" aria-hidden="true">
        {A.staff.weekdays.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div className={known ? "sb-days" : "sb-days is-wait"}>
        {days.map((x) => {
          const text = F.day(noon(x.date));
          const cls = ["sb-day", x.date.slice(0, 7) !== month ? "is-out" : "", x.pct == null ? "is-off" : "", x.date === today || x.date === shown ? "is-lit" : ""].filter(Boolean).join(" ");
          return (
            <Link
              key={x.date}
              className={cls}
              href={`/admin?d=${x.date}`}
              prefetch={false}
              aria-current={x.date === shown ? "date" : undefined}
              aria-label={x.pct == null ? (known ? F.dayOff(text) : text) : F.dayLoad(text, x.pct)}
              data-band={x.band ?? undefined}
              style={x.pct == null ? undefined : ({ "--p": `${x.pct}%` } as React.CSSProperties)}
            >
              <span>{Number(x.date.slice(8))}</span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
