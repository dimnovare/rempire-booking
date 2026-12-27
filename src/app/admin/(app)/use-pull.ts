"use client";

/**
 * A sheet that comes from the bottom is pulled back down by its strip or its
 * head, as a phone's own sheets are (Dim, 27.12.2026: the grey strip on top
 * promised it, and nothing moved). The sheet follows the finger; let go past
 * 72px, or after a quick flick, and it closes. Short of that it goes back.
 *
 * `box` goes on the sheet, `pull` on its strip and head. The body keeps its
 * own scrolling. On a wide screen the sheet stands in the middle or at the
 * side and has no strip: there it stays put.
 */
import { useRef, type PointerEvent } from "react";

/** How far down the finger lets go for the sheet to close, in px. */
const FAR = 72;
/** A flick: this far at least, and this fast (px per ms). */
const FLICK = 28;
const FAST = 0.35;

export function usePull<T extends HTMLElement>(onClose: () => void) {
  const box = useRef<T>(null);
  const at = useRef<{ id: number; y: number; dy: number; t: number } | null>(null);
  const back = () => {
    if (!box.current) return;
    box.current.style.transition = "";
    box.current.style.transform = "";
  };
  const pull = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      // a finger or a pen; a mouse on a computer selects the title as before
      if (at.current || e.pointerType === "mouse" || (e.target as HTMLElement).closest("button, a, input, label")) return;
      const el = box.current;
      // only a sheet that stands at the bottom (the wrap's own rule for a phone).
      // Chrome 158 answers «flow-end» where older ones and Safari answer «flex-end»
      if (!el?.parentElement || !getComputedStyle(el.parentElement).alignItems.endsWith("end")) return;
      at.current = { id: e.pointerId, y: e.clientY, dy: 0, t: e.timeStamp };
      el.style.transition = "none";
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // the browser no longer holds that pointer: the pull still follows the moves over the head
      }
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const p = at.current;
      if (!p || p.id !== e.pointerId || !box.current) return;
      p.dy = Math.max(0, e.clientY - p.y);
      box.current.style.transform = p.dy ? `translateY(${p.dy}px)` : "";
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      const p = at.current;
      if (!p || p.id !== e.pointerId) return;
      at.current = null;
      if (p.dy > FAR || (p.dy > FLICK && p.dy / Math.max(1, e.timeStamp - p.t) > FAST)) onClose();
      // a sheet that stays (a part of a page, hidden and kept) must stand in its place when it opens again
      back();
    },
    onPointerCancel: (e: PointerEvent<HTMLElement>) => {
      if (at.current?.id !== e.pointerId) return;
      at.current = null;
      back();
    },
  };
  return { box, pull };
}
