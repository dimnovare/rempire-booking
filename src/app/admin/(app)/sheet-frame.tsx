"use client";

/**
 * The white sheet that opens over a visit (visit-sheet.tsx): what changes it
 * (edit-visit.tsx), «Добавить услугу», «…», the cancel with its reason. One
 * frame, as Dim approved it on 29.12.2026: the strip to pull it down by, ✕
 * (or an arrow back) on the left with the title beside it, the body, and one
 * foot. From 600px it stands in the middle of the screen.
 */
import { useEffect, type ReactNode } from "react";
import { XIcon } from "../icons";
import { usePageLock } from "./page-lock";
import { usePull } from "./use-pull";
import "./visit-sheet.css";

export const svg = (size: number, width = 1.8) =>
  ({ width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: width, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true }) as const;

/** «›» at the end of a row that opens something. */
export const Go = () => (
  <svg {...svg(18, 2)} className="vs-go">
    <path d="M9 6l6 6-6 6" />
  </svg>
);

export type SheetFrameProps = {
  title: string;
  sub?: string | null;
  /** the words of ✕, and what it, Escape, the pull and a tap beside the sheet do */
  close: string;
  onClose: () => void;
  /** an arrow back instead of ✕; Escape goes back too */
  back?: { label: string; go: () => void } | null;
  /** no head but the strip: a short list or a question */
  bare?: boolean;
  /** under the title, inside the head (the search) */
  head?: ReactNode;
  foot?: ReactNode;
  className?: string;
  /** another screen of the same window: its body starts at the top */
  screen?: string;
  children?: ReactNode;
};

export function SheetFrame({ title, sub, close, onClose, back, bare, head, foot, className, screen, children }: SheetFrameProps) {
  const { box, pull } = usePull<HTMLDivElement>(onClose);
  const goBack = back?.go;
  usePageLock();
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") (goBack ?? onClose)();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [goBack, onClose]);
  return (
    <div className="vs-wrap" onClick={onClose}>
      <div ref={box} className={`vs-sheet${bare ? " is-bare" : ""}${className ? ` ${className}` : ""}`} role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header className="vs-head" {...pull}>
          <div className="vs-grab" aria-hidden="true" />
          {!bare && (
            <div className="vs-title">
              {back ? (
                <button type="button" className="vs-i" aria-label={back.label} onClick={back.go}>
                  <svg {...svg(24, 2)}>
                    <path d="M15 5l-7 7 7 7" />
                  </svg>
                </button>
              ) : (
                <button type="button" className="vs-i" aria-label={close} onClick={onClose}>
                  <XIcon />
                </button>
              )}
              <span className="vs-ttl">
                <h2>{title}</h2>
                {sub && <small>{sub}</small>}
              </span>
            </div>
          )}
          {head}
        </header>
        <div key={screen} className="vs-body">
          {children}
        </div>
        {foot && <footer className="vs-foot">{foot}</footer>}
      </div>
    </div>
  );
}

/** The sum (and the length) on the left of a foot, one button beside it. */
export function FootSum({ label, sum }: { label: string; sum: string }) {
  return (
    <span className="vs-total">
      <small>{label}</small>
      <b>{sum}</b>
    </span>
  );
}

/** A service to add: its name, time and price, and whether it is taken. */
export function OfferRow({ name, small, sum, on, there = false, disabled, onClick }: { name: string; small: string; sum: string; on: boolean; there?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`vs-offer${on ? " is-on" : ""}${there ? " is-there" : ""}`} aria-pressed={on || there} disabled={disabled} onClick={onClick}>
      <span className="txt">
        <b>{name}</b>
        <small>{small}</small>
      </span>
      <span className="sum">{sum}</span>
      <span className="mark" aria-hidden="true">
        <svg {...svg(16, on ? 2.6 : 2)}>
          <path d={on || there ? "M5 12.5l4.5 4.5L19 7.5" : "M5 12h14M12 5v14"} />
        </svg>
      </span>
    </button>
  );
}

/** «Найти услугу» */
export function Find({ label, value, onChange }: { label: string; value: string; onChange: (t: string) => void }) {
  return (
    <label className="vs-find">
      <svg {...svg(18, 2)}>
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-4-4" />
      </svg>
      <input type="search" value={value} placeholder={label} aria-label={label} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** The offers whose name has the words looked for. */
export const found = <T extends { name: string }>(offers: T[], find: string): T[] => {
  const q = find.trim().toLocaleLowerCase();
  return q ? offers.filter((o) => o.name.toLocaleLowerCase().includes(q)) : offers;
};
