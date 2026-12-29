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
 *
 * It comes and goes with a movement too (Dim, 29.12.2026: windows that jump
 * in and out do not feel fluid): up from the bottom, and down again, from
 * where the finger let it go (useLeave; the movements themselves are in
 * admin.css, «how a sheet comes and goes»).
 */
import { useLayoutEffect, useRef, type PointerEvent, type RefObject } from "react";

/** How far down the finger lets go for the sheet to close, in px. */
const FAR = 72;
/** A flick: this far at least, and this fast (px per ms). */
const FLICK = 28;
const FAST = 0.35;

/** What scrolls in a sheet: put back where it was, as it is taken out and in again. */
const SCROLLS = ".vs-body, .adm-sheet-body, .ev-spin";

/**
 * A sheet that is closed goes down (on a wide screen it fades) instead of
 * vanishing. For the app it is gone at once: its keys, its Back and the
 * page's lock are given up, and what lies under it takes the next tap. Only
 * its picture stays until the movement is over: React has taken the element
 * out, and it is put back where it stood, dead to a finger and to a reader.
 */
function useLeave(box: RefObject<HTMLElement | null>, pulled: RefObject<number>) {
  useLayoutEffect(() => {
    const el = box.current;
    const wrap = el?.parentElement;
    if (!el || !wrap) return;
    return () => {
      const home = wrap.parentNode;
      const next = wrap.nextSibling;
      const scrolled = [el, ...el.querySelectorAll(SCROLLS)].map((x) => [x, x.scrollTop] as const).filter(([, y]) => y > 0);
      // closed while it was still coming: down from there
      const from = pulled.current || (el.getAnimations().length ? el.getBoundingClientRect().bottom - wrap.getBoundingClientRect().bottom : 0);
      queueMicrotask(() => {
        // not closed (React's own check in development), or the whole page is gone
        if (wrap.isConnected || !home?.isConnected) return;
        el.removeAttribute("role");
        el.setAttribute("inert", "");
        for (const a of el.getAnimations()) a.cancel();
        el.style.setProperty("--from", `${Math.max(0, Math.round(from))}px`);
        wrap.removeAttribute("inert");
        wrap.setAttribute("aria-hidden", "true");
        wrap.classList.add("is-leaving");
        home.insertBefore(wrap, next?.parentNode === home ? next : null);
        for (const [x, y] of scrolled) x.scrollTop = y;
        // none at all where a sheet does not move (the admin's panel at the side): gone at once
        void Promise.allSettled(el.getAnimations().map((a) => a.finished)).then(() => wrap.remove());
      });
    };
  }, [box, pulled]);
}

export function usePull<T extends HTMLElement>(onClose: () => void) {
  const box = useRef<T>(null);
  /** how far down the finger let it go, while it closes */
  const pulled = useRef(0);
  useLeave(box, pulled);
  // it opens with a field ready to type in: there at once, or a phone looks for the field where the sheet is not yet
  useLayoutEffect(() => {
    const el = box.current;
    if (el?.contains(document.activeElement)) for (const a of el.getAnimations()) a.finish();
  }, []);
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
      // caught while it is still coming: it is there, and follows the finger
      for (const a of el.getAnimations()) a.finish();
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
      if (!(p.dy > FAR || (p.dy > FLICK && p.dy / Math.max(1, e.timeStamp - p.t) > FAST))) return back();
      pulled.current = p.dy;
      onClose();
      // a sheet that stays (a part of a page, hidden and kept) must stand in its place when it opens again
      requestAnimationFrame(() => {
        pulled.current = 0;
        back();
      });
    },
    onPointerCancel: (e: PointerEvent<HTMLElement>) => {
      if (at.current?.id !== e.pointerId) return;
      at.current = null;
      back();
    },
  };
  return { box, pull };
}
