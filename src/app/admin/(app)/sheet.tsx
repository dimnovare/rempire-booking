"use client";

/**
 * One sheet for the whole admin: from the bottom on a phone, a panel on the
 * right from 900px (the page stays in view and clickable beside it).
 * The body scrolls; the bar under it holds the total and the main button,
 * so «Записать» or «Сохранить» is always in reach.
 *
 * `swipe`: its grab and head can be pulled down to close it, as a phone's own
 * sheets are (the groups of «Ещё», Dim 19.12.2026). Off for the rest, whose
 * forms a stray pull must not throw away.
 */
import { useEffect, useRef } from "react";
import { useA } from "../lang";
import { XIcon } from "../icons";

export function Sheet({ title, onClose, bar, children, alert, swipe }: { title: string; onClose: () => void; bar?: React.ReactNode; children: React.ReactNode; alert?: boolean; swipe?: boolean }) {
  const A = useA();
  const sheet = useRef<HTMLDivElement>(null);
  const pull = useRef<{ y: number; dy: number } | null>(null);
  /** The sheet follows the finger down; let go past 72px and it closes, short of it and it goes back. */
  const pulls = swipe
    ? {
        onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
          // a finger or a pen; a mouse on a computer selects the title as before
          if (e.pointerType === "mouse" || (e.target as HTMLElement).closest("button")) return;
          pull.current = { y: e.clientY, dy: 0 };
          if (sheet.current) sheet.current.style.transition = "none";
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // the browser no longer holds that pointer: the pull still follows the moves over the head
          }
        },
        onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
          const p = pull.current;
          if (!p || !sheet.current) return;
          p.dy = Math.max(0, e.clientY - p.y);
          sheet.current.style.transform = p.dy ? `translateY(${p.dy}px)` : "";
        },
        onPointerUp: () => {
          const p = pull.current;
          pull.current = null;
          if (!p || !sheet.current) return;
          if (p.dy > 72) return onClose();
          sheet.current.style.transition = "";
          sheet.current.style.transform = "";
        },
        onPointerCancel: () => {
          pull.current = null;
          if (sheet.current) sheet.current.style.transform = "";
        },
      }
    : {};
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="adm-sheet-wrap" onClick={onClose}>
      <div ref={sheet} className={`adm-sheet${alert ? " adm-ask" : ""}${swipe ? " is-swipe" : ""}`} role={alert ? "alertdialog" : "dialog"} aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="adm-grab" aria-hidden="true" {...pulls} />
        <div className="adm-sheet-head" {...pulls}>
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
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  return (
    <div className={`adm-sheet-wrap adm-pane-wrap${open ? " is-open" : ""}`} onClick={onClose}>
      <section className="adm-sheet adm-pane" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="adm-grab" aria-hidden="true" />
        <div className="adm-sheet-head">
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
