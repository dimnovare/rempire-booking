"use client";

/**
 * One sheet for the whole admin: from the bottom on a phone, a panel on the
 * right from 900px (the page stays in view and clickable beside it).
 * The body scrolls; the bar under it holds the total and the main button,
 * so «Записать» or «Сохранить» is always in reach.
 * On a phone its strip and head can be pulled down to close it (use-pull.ts),
 * which does what ✕ and a tap beside it do.
 */
import { useEffect } from "react";
import { useA } from "../lang";
import { XIcon } from "../icons";
import { usePull } from "./use-pull";

export function Sheet({ title, onClose, bar, children, alert }: { title: string; onClose: () => void; bar?: React.ReactNode; children: React.ReactNode; alert?: boolean }) {
  const A = useA();
  const { box, pull } = usePull<HTMLDivElement>(onClose);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // or Chrome would close the visit under it with the same key (use-closer.ts)
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="adm-sheet-wrap" onClick={onClose}>
      <div ref={box} className={`adm-sheet${alert ? " adm-ask" : ""}`} role={alert ? "alertdialog" : "dialog"} aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="adm-grab" aria-hidden="true" {...pull} />
        <div className="adm-sheet-head" {...pull}>
          <h2>{title}</h2>
          <button type="button" className="adm-ibtn" aria-label={A.close} onClick={onClose}>
            <XIcon />
          </button>
        </div>
        <div className="adm-sheet-body">{children}</div>
        {bar && <div className="adm-bar">{bar}</div>}
      </div>
    </div>
  );
}

/**
 * A part of a page with its own form. On a phone it is a sheet that shows
 * while `open`; from 900px it is a card that is always open in the page, so
 * a wide screen shows every part at once and nothing moves on a click.
 * Its content stays mounted either way: what was typed is kept. `action`
 * sits in the head beside the title (the barber page's «+ Добавить»).
 */
export function Pane({ title, open, onClose, bar, action, children }: { title: string; open: boolean; onClose: () => void; bar?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode }) {
  const A = useA();
  const { box, pull } = usePull<HTMLElement>(onClose);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  return (
    <div className={`adm-sheet-wrap adm-pane-wrap${open ? " is-open" : ""}`} onClick={onClose}>
      <section ref={box} className="adm-sheet adm-pane" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="adm-grab" aria-hidden="true" {...pull} />
        <div className="adm-sheet-head" {...pull}>
          <h2>{title}</h2>
          {action}
          <button type="button" className="adm-ibtn" aria-label={A.close} onClick={onClose}>
            <XIcon />
          </button>
        </div>
        <div className="adm-sheet-body">{children}</div>
        {bar && <div className="adm-bar">{bar}</div>}
      </section>
    </div>
  );
}
