"use client";

/**
 * A «Ещё» tile that holds pages instead of being one: «Сотрудники»,
 * «Настройки», «Отчёты» (Dim, 19.12.2026, board «Ещё: how the groups open»,
 * A). A tap opens its pages in a sheet from the bottom, one group at a time;
 * the tiles never move (they used to fold open across the row and push the
 * rest about).
 *
 * The open group is in the address (?g=team), as «Сообщения» keeps its open
 * message: the phone's Back closes the sheet, and so do ✕, a tap beside it,
 * Escape and a swipe down. A page picked in the sheet takes the sheet's
 * step of the history, so Back from that page is «Ещё» with nothing open.
 */
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import { Sheet } from "../sheet";
import { TileFace } from "./tile-face";

export type GroupPage = { href: string; label: string };

export function GroupTile({ id, icon, label, hint, pages }: { id: string; icon: string; label: string; hint?: string; pages: GroupPage[] }) {
  const router = useRouter();
  const open = useSearchParams().get("g") === id;
  // a step of the history this tile added: closing goes back over it, so Back never reopens the sheet
  const pushed = useRef(false);
  useEffect(() => {
    // closed by Back: no step of ours is left to go back over
    if (!open) pushed.current = false;
  }, [open]);

  const show = () => {
    if (open) return;
    pushed.current = true;
    window.history.pushState(null, "", `${window.location.pathname}?g=${id}`);
  };
  const close = useCallback(() => {
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
    } else window.history.replaceState(null, "", window.location.pathname);
  }, []);
  /** A page from the sheet: in the sheet's place in the history. A new tab or window is the browser's own. */
  const go = (e: React.MouseEvent, href: string) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    pushed.current = false;
    router.replace(href);
  };

  return (
    <>
      <button type="button" className="mo-row mo-tile mo-gtile" aria-haspopup="dialog" aria-expanded={open} onClick={show}>
        <TileFace icon={icon} label={label} hint={hint} />
      </button>
      {open && (
        <Sheet title={label} onClose={close} swipe>
          <ul className="mo-list mo-sheet-list">
            {pages.map((p) => (
              <li key={p.href}>
                <Link className="adm-item mo-row" href={p.href} prefetch={false} onClick={(e) => go(e, p.href)}>
                  <span className="tx">
                    <b>{p.label}</b>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
    </>
  );
}
