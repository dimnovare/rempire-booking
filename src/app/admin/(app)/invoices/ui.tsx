"use client";

/**
 * The pieces every «Счета» page is built of, to the measures of the
 * invoicing tool's own frame (docs/isolta-pages.md, «Components»; the
 * «iv-» block of admin.css):
 *
 *   IvTop      the white bar: the title and the page's buttons. On a phone
 *              (round 21, board 7) the title is a dark bar of its own over the
 *              app's: «☰» opens the section's pages (or «‹ Счета» goes back
 *              from an invoice), «+» and «⋯» stand for the page's buttons and
 *              the main one waits at the bottom. The list, the section's
 *              entry, keeps the star that puts «Счета» among the salon's
 *              «Избранное» (star.tsx), or the login could not take it off;
 *   Dialog     a centred window with a head, a body and a foot;
 *   Confirm    the same as a question that must be answered («alertdialog»);
 *   Blocked    why an invoice cannot go out yet, with the way to «Настройки»;
 *   MenuButton a button with a menu under it («Инструменты», a phone's «⋯»);
 *   Field      a 56px field with its label cut into the line;
 *   Period     «Период» and the two dates, with ‹ › to step by it.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { isDay, periodOf, type Gran, GRANS } from "@/lib/billing/list";
import { CaretIcon, DotsIcon, NextIcon, PlusIcon, PrevIcon, XIcon } from "../../icons";
import { useA } from "../../lang";
import { useFrame } from "../frame";
import { SaveStatus } from "../autosave";
import { PageStar } from "../star";
import { INV_ROOT, StatusTag } from "./common";
import { InvBrand, InvPagesNav } from "./side";
import "./invoices.css";

/**
 * The white bar on top of a page. `children` are its buttons; `star` puts the section's star beside the title.
 *
 * A phone (below 900px) has a bar of its own instead, as the design board draws it: `back` is «‹ label»
 * in place of «☰»; `add` is the «+» (the page's new thing); `more` the «⋯» menu, its items as
 * MenuButton's; `dock` the page's main button, fixed at the bottom over the tabs. With any of the three
 * the buttons in `children` are the wide screen's alone: the phone's must reach the same actions.
 *
 * `status` and `line` (round 22, board 16): an invoice's page says at the top what it is, a draft, sent
 * or paid (the list's pill), and whose and which month («Valentin Nachinov · ноябрь 2026»): beside the
 * title on a wide screen; a phone's bar has no room, so the two open the page under it. The heading
 * stays the title alone.
 */
export function IvTop({
  title,
  sub,
  status,
  line,
  star,
  back,
  add,
  more,
  dock,
  children,
}: {
  title: string;
  sub?: string;
  status?: string;
  line?: string;
  star?: boolean;
  back?: { href: string; label: string };
  add?: { label: string; onClick: () => void; disabled?: boolean };
  more?: (close: () => void) => React.ReactNode;
  dock?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const A = useA();
  const [pages, setPages] = useState(false);
  const phoned = !!(add || more || dock);
  return (
    <header className={`iv-top${phoned || !children ? " is-bare" : ""}${dock ? " has-dock" : ""}`}>
      <div className="iv-title">
        {back ? (
          <Link className="iv-bar-back only-narrow" href={back.href} prefetch={false}>
            <PrevIcon size={20} />
            <span>{back.label}</span>
          </Link>
        ) : (
          <button type="button" className="iv-bar-btn only-narrow" aria-label={A.inv.pages} aria-haspopup="dialog" aria-expanded={pages} onClick={() => setPages(true)}>
            <MenuLines />
          </button>
        )}
        <h1>
          {title}
          {sub && <small>{sub}</small>}
        </h1>
        {status && (
          <span className="iv-state only-wide">
            <StatusTag A={A} status={status} />
          </span>
        )}
        {line && <span className="iv-line only-wide">{line}</span>}
        {star && <PageStar page="invoices" />}
        {/* a page that saves by itself (a draft, the settings): what the last change did, in the dark bar on a phone */}
        <SaveStatus where="both" />
        {add && (
          <button type="button" className="iv-bar-btn is-add only-narrow" aria-label={add.label} disabled={add.disabled} onClick={add.onClick}>
            <PlusIcon size={22} />
          </button>
        )}
        {more && (
          <MenuButton label={A.inv.more} className="iv-bar-btn only-narrow" icon={<DotsIcon size={22} />}>
            {more}
          </MenuButton>
        )}
      </div>
      {(status || line) && (
        <p className="iv-state-row only-narrow">
          {status && <StatusTag A={A} status={status} />}
          {line && <span>{line}</span>}
        </p>
      )}
      {children && <div className={`iv-acts${phoned ? " only-wide" : ""}`}>{children}</div>}
      {dock && <div className="iv-dock only-narrow">{dock}</div>}
      {pages && <PagesMenu onClose={() => setPages(false)} />}
    </header>
  );
}

/** «☰» */
function MenuLines() {
  return (
    <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true">
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

/** A phone's «☰»: the section's pages and «В салон», as the sidebar draws them, from the left. */
function PagesMenu({ onClose }: { onClose: () => void }) {
  const A = useA();
  const path = usePathname();
  // «Процент с продаж» is the owner's: anyone else has it among the pages he has no right to (offFor)
  const owner = !useFrame().off.includes("commission");
  const box = useRef<HTMLDivElement>(null);
  useEscape(onClose);
  useEffect(() => {
    const here = box.current?.querySelector<HTMLElement>('[aria-current="page"]') ?? box.current?.querySelector<HTMLElement>("a, button");
    here?.focus();
  }, []);
  return (
    <div className="iv-drawer-wrap only-narrow" onClick={onClose}>
      <div ref={box} className="iv-drawer" role="dialog" aria-modal="true" aria-label={A.inv.pages} onClick={(e) => e.stopPropagation()}>
        <InvBrand demo={false}>
          <button type="button" className="iv-bar-btn" aria-label={A.close} onClick={onClose}>
            <XIcon />
          </button>
        </InvBrand>
        <InvPagesNav path={path} owner={owner} onPick={onClose} />
      </div>
    </div>
  );
}

function useEscape(onClose: () => void, on = true) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!on) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [on]);
}

export function Dialog({
  title,
  onClose,
  foot,
  wide,
  alert,
  head,
  children,
}: {
  title: string;
  onClose: () => void;
  foot?: React.ReactNode;
  wide?: boolean;
  /** a question that cannot be passed by: the reader is told at once */
  alert?: boolean;
  /** beside the title: a status pill */
  head?: React.ReactNode;
  children: React.ReactNode;
}) {
  const A = useA();
  useEscape(onClose);
  return (
    <div className="iv-dlg-wrap" onClick={onClose}>
      <div className={`iv-dlg${wide ? " is-wide" : ""}`} role={alert ? "alertdialog" : "dialog"} aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="iv-dlg-head">
          <h2>
            {title} {head}
          </h2>
          <button type="button" className="iv-ibtn" aria-label={A.close} onClick={onClose}>
            <XIcon />
          </button>
        </div>
        <div className="iv-dlg-body">{children}</div>
        {foot && <div className="iv-dlg-foot">{foot}</div>}
      </div>
    </div>
  );
}

/**
 * A question before something that cannot be taken back. `onYes` returns
 * what went wrong, or nothing: then the question closes. Words are said as
 * an error; an element (<Blocked>, with its link) is shown as it is.
 */
export function Confirm({ title, ask, yes, danger, onYes, onClose, children }: { title: string; ask: string; yes: string; danger?: boolean; onYes: () => Promise<string | React.ReactElement | null | void>; onClose: () => void; children?: React.ReactNode }) {
  const A = useA();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | React.ReactElement | null>(null);
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      const e = await onYes();
      if (e) setErr(e);
      else onClose();
    } catch {
      setErr(A.error);
    }
    setBusy(false);
  };
  return (
    <Dialog
      title={title}
      alert
      onClose={() => !busy && onClose()}
      foot={
        <>
          <button type="button" className="iv-btn" disabled={busy} onClick={onClose}>
            {A.cancel}
          </button>
          <button type="button" className={`iv-btn ${danger ? "is-red" : "is-main"}`} disabled={busy} onClick={() => void go()}>
            {yes}
          </button>
        </>
      }
    >
      <p>{ask}</p>
      {children}
      {typeof err === "string" ? (
        <p className="iv-err" role="alert">
          {err}
        </p>
      ) : (
        err
      )}
    </Dialog>
  );
}

/**
 * Why an invoice or a credit note cannot go out yet, in plain words, with
 * the way to the company's card in «Настройки» (Isolta refuses to send
 * without the bank account and the sender's address; issueBlock in
 * src/lib/billing/invoices.ts). Above a draft's sheet, in its preview if
 * «Выставить и отправить» was refused, and in «Создать кредит-счёт».
 */
export function Blocked({ code, alert = false }: { code: string; alert?: boolean }) {
  const A = useA();
  return (
    <p className="iv-warn" role={alert ? "alert" : undefined}>
      {A.inv.blocked[code] ?? A.error}{" "}
      <Link className="iv-link" href={`${INV_ROOT}/settings`} prefetch={false}>
        {A.inv.toSettings}
      </Link>
    </p>
  );
}

/** A button and the menu it opens. `children` gets `close`; its items carry role="menuitem". `icon`: the button is the icon alone (a phone's «⋯»), `label` its name. */
export function MenuButton({ label, className = "iv-btn", icon, children }: { label: string; className?: string; icon?: React.ReactNode; children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEscape(() => setOpen(false), open);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", down);
    return () => document.removeEventListener("pointerdown", down);
  }, [open]);
  return (
    <div className="iv-menu-wrap" ref={box}>
      <button type="button" className={className} aria-haspopup="menu" aria-expanded={open} aria-label={icon ? label : undefined} onClick={() => setOpen(!open)}>
        {icon ?? (
          <>
            {label}
            <CaretIcon size={12} />
          </>
        )}
      </button>
      {open && (
        <div className="iv-menu" role="menu" aria-label={label}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function Field({ label, hint, className, icon, children }: { label: string; hint?: string; className?: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className={`iv-field${icon ? " has-ico" : ""}${className ? ` ${className}` : ""}`}>
      <span>{label}</span>
      {icon}
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export type PeriodValue = { gran: Gran; from: string; to: string };

/**
 * «Период» (month, year, week, day) and the two dates it is stepped by:
 * ‹ › move a whole period back or on; with no dates yet they start at the
 * period that holds today. The dates can also be typed, and × clears them.
 */
export function Period({ value, today, onChange }: { value: PeriodValue; today: string; onChange: (v: PeriodValue) => void }) {
  const A = useA();
  const step = (by: number) => {
    const set = value.from || value.to;
    const p = periodOf(value.gran, value.from || value.to || today, set ? by : 0);
    onChange({ ...value, ...p });
  };
  const day = (k: "from" | "to", v: string) => onChange({ ...value, [k]: v === "" || isDay(v) ? v : value[k] });
  return (
    <>
      <Field label={A.inv.period} className="f-sel">
        <select
          value={value.gran}
          onChange={(e) => {
            const gran = e.target.value as Gran;
            // dates already set follow the new period; an empty range stays empty
            onChange(value.from || value.to ? { gran, ...periodOf(gran, value.from || value.to) } : { ...value, gran });
          }}
        >
          {GRANS.map((g) => (
            <option key={g} value={g}>
              {A.inv.grans[g]}
            </option>
          ))}
        </select>
      </Field>
      <div className="iv-range" role="group" aria-label={`${A.inv.dateFrom} – ${A.inv.dateTo}`}>
        <button type="button" className="iv-ibtn" aria-label={A.inv.periodPrev} onClick={() => step(-1)}>
          <PrevIcon />
        </button>
        <input type="date" aria-label={A.inv.dateFrom} value={value.from} max={value.to || undefined} onChange={(e) => day("from", e.target.value)} />
        <i aria-hidden="true">–</i>
        <input type="date" aria-label={A.inv.dateTo} value={value.to} min={value.from || undefined} onChange={(e) => day("to", e.target.value)} />
        <button type="button" className="iv-ibtn" aria-label={A.inv.periodNext} onClick={() => step(1)}>
          <NextIcon />
        </button>
        <button type="button" className="iv-ibtn" aria-label={A.inv.periodClear} disabled={!value.from && !value.to} onClick={() => onChange({ ...value, from: "", to: "" })}>
          <XIcon size={16} />
        </button>
      </div>
    </>
  );
}

/** Save what a POST answered as a file under its own name; the number of rows it says it holds. */
export async function downloadPost(url: string, body: unknown, fallbackName: string): Promise<number> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(String(res.status));
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  const href = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 30_000);
  return Number(res.headers.get("x-rows")) || 0;
}
