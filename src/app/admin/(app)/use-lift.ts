"use client";

/**
 * A visit carried over the journal's grid by a finger, as in Altegio's phone
 * app (the barbers' video, Dim 29.12.2026): hold it and it lifts off its
 * place, carry it to another time (and in the salon's journal to another
 * barber or day), let go and take it again as often as needed. It is written
 * only by «Сохранить» (lift-bar.tsx), as the client hears of a move; «Отмена»
 * puts it back. A finger that moves at once scrolls the page as ever, and a
 * tap opens the visit.
 *
 * It goes by five minutes, as there, and stays under the finger: near a visit
 * it would run into it stands right before or after it, and over one it is
 * red and cannot be saved (with a mouse it steps aside further: use-drag.ts).
 * Near the end of the screen the grid runs on under it.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { minutesInDay, momentAt } from "@/lib/admin/grid";
import { minuteAt, type GridCol, type GridVisit } from "./journal-grid";
import { landing, type Carry } from "./use-drag";
import { edgePull } from "./visit-room";

/** How long a finger rests on a visit before it lifts, and how far it may tremble meanwhile. */
const HOLD_MS = 400;
const SLOP = 8;
/** Altegio's step for a finger, in minutes; the salon's booking step is the clients' */
const STEP = 5;
/** How far it steps aside for its neighbours, in minutes: no further than the finger covers. */
const REACH = 20;
/** The latest it may begin before the grid ends. */
const LAST = 15;
/** How fast the grid runs under it at the very end of the screen, px a second. */
const RUN = 640;
/** The tap that ends a carry is not one. */
const QUIET_MS = 400;

export type Lifted = Carry & { id: string; staffId: string; /** when it would begin */ start: number };
/** What the grid needs of it (journal-grid.tsx, `lift`). */
export type GridLift = {
  on: Lifted | null;
  /** a finger on a visit: it may be the beginning of a hold */
  onDown: (v: { id: string }, e: ReactPointerEvent) => void;
  /** a finger on the lifted visit: it goes on from there */
  onGrab: (e: ReactPointerEvent) => void;
  /** a finger holds one now: the page does not scroll with it */
  held: () => boolean;
  /** one is lifted, or was a moment ago: a tap on the grid is not one */
  quiet: () => boolean;
};

type Finger = { id: number; x: number; y: number };
/** A finger carrying it: where it took it, how many minutes under its top, and the grid it is on. */
type Hand = Finger & { x0: number; y0: number; offset: number; /** the time asked for last, in minutes of the day */ want: number; grid: HTMLElement; moved: boolean; frame: number; at: number };

export function useVisitLift<V extends GridVisit>(o: {
  cols: GridCol[];
  visits: V[];
  tz: string;
  can: (v: V) => boolean;
  /** «Сохранить»; whoever writes it calls `drop` when it is done */
  onSave: (v: V, staffId: string, start: number) => Promise<unknown>;
}) {
  const [on, setOnNow] = useState<Lifted | null>(null);
  const [saving, setSaving] = useState(false);
  // the timers and the listeners below work with the latest of both
  const opts = useRef(o);
  const cur = useRef<Lifted | null>(null);
  useEffect(() => {
    opts.current = o;
  });
  const setOn = useCallback((l: Lifted | null) => {
    cur.current = l;
    setOnNow(l);
  }, []);

  const wait = useRef<(Finger & { v: V; el: HTMLElement; timer: ReturnType<typeof setTimeout> }) | null>(null);
  const hand = useRef<Hand | null>(null);
  const quietTill = useRef(0);

  const unwait = () => {
    if (wait.current) clearTimeout(wait.current.timer);
    wait.current = null;
  };
  const letGo = () => {
    if (!hand.current) return;
    cancelAnimationFrame(hand.current.frame);
    hand.current = null;
    quietTill.current = Date.now() + QUIET_MS;
  };
  const drop = useCallback(() => {
    letGo();
    // whatever ended it was pressed after the finger went up: the next tap is one again
    quietTill.current = 0;
    setOn(null);
    setSaving(false);
  }, [setOn]);

  /** Where it is with the finger there: the column under it (the nearest one beside the grid) and the time. */
  const follow = (h: Hand) => {
    const { cols, visits, tz } = opts.current;
    const l = cur.current;
    const v = l && visits.find((x) => x.id === l.id);
    if (!l || !v) return;
    let best: { c: GridCol; el: HTMLElement; off: number } | null = null;
    for (const el of h.grid.querySelectorAll<HTMLElement>("[data-col]")) {
      const c = cols.find((k) => k.key === el.dataset.col);
      if (!c) continue;
      const r = el.getBoundingClientRect();
      const off = Math.max(r.left - h.x, h.x - r.right, 0);
      if (!best || off < best.off) best = { c, el, off };
    }
    if (!best) return;
    const { c } = best;
    const [lo, hi] = [Number(h.grid.dataset.from), Number(h.grid.dataset.to)];
    const raw = minuteAt(best.el, h.y, lo, hi) - h.offset;
    const home = minutesInDay(v.start, c.date, tz);
    // back at its own place it is where it was, on a five minutes or not
    const near = Math.round(raw / STEP) * STEP;
    const want = c.staffId === v.staffId && Math.abs(raw - home) < STEP / 2 ? home : Math.max(lo, Math.min(hi - LAST, near));
    // a finger trembles, and rolls as it goes up: a hair over the line is not the next five minutes yet
    if (c.key !== l.col || Math.abs(raw - h.want) > STEP * 0.75) h.want = want;
    const g = landing(v, c, h.want, visits, tz, REACH);
    if (g.col === l.col && g.min === l.min && g.bad === l.bad) return;
    setOn({ id: v.id, staffId: c.staffId, start: momentAt(c.date, g.min, tz), ...g });
  };

  /** The end of the screen: the grid runs on under the finger, the page itself or the grid's own box. */
  const run = (h: Hand, now: number) => {
    const dt = Math.min(50, now - h.at) / 1000;
    h.at = now;
    const box = h.grid.closest<HTMLElement>(".cal-scroll");
    const own = !!box && getComputedStyle(box).overflowY !== "visible";
    const r = box?.getBoundingClientRect();
    const bar = document.querySelector(".cal-keep")?.getBoundingClientRect().top ?? window.innerHeight;
    const high = (s: string) => h.grid.querySelector<HTMLElement>(s)?.offsetHeight ?? 0;
    const top = own && r ? r.top + high(".cal-head") : Math.max(0, ...[".cal-bar", ".bx-salon"].map((s) => document.querySelector(s)?.getBoundingClientRect().bottom ?? 0));
    const down = edgePull(h.y, top, own && r ? Math.min(r.bottom, bar) : bar);
    const side = own && r ? edgePull(h.x, r.left + (h.grid.querySelector<HTMLElement>(".cal-gutter")?.offsetWidth ?? 0), r.right, 36) : 0;
    // only the way the finger went: a visit taken near the end stays there until it is carried on
    const dy = down * (h.y - h.y0) > 0 ? down * RUN * dt : 0;
    const dx = side * (h.x - h.x0) > 0 ? side * RUN * dt : 0;
    if (dy || dx) {
      if (own) box!.scrollBy(dx, dy);
      else window.scrollBy(0, dy);
      follow(h);
    }
  };
  const take = (h: Omit<Hand, "x0" | "y0" | "moved" | "frame" | "at">) => {
    const next: Hand = { ...h, x0: h.x, y0: h.y, moved: false, frame: 0, at: performance.now() };
    const tick = (now: number) => {
      if (hand.current !== next) return;
      if (next.moved) run(next, now);
      next.frame = requestAnimationFrame(tick);
    };
    hand.current = next;
    next.frame = requestAnimationFrame(tick);
  };

  /** Held long enough: it lifts. */
  const lift = () => {
    const w = wait.current;
    wait.current = null;
    const col = w?.el.closest<HTMLElement>("[data-col]");
    const grid = col?.closest<HTMLElement>(".cal-grid");
    const c = col && opts.current.cols.find((k) => k.key === col.dataset.col);
    if (!w || !col || !grid || !c) return;
    const min = minutesInDay(w.v.start, c.date, opts.current.tz);
    setOn({ id: w.v.id, staffId: c.staffId, start: w.v.start, col: c.key, min, len: (w.v.end - w.v.start) / 60_000, bad: false });
    take({ id: w.id, x: w.x, y: w.y, grid, want: min, offset: minuteAt(col, w.y, Number(grid.dataset.from), Number(grid.dataset.to)) - min });
    try {
      navigator.vibrate?.(12);
    } catch {
      /* a phone that does not */
    }
  };

  useEffect(() => {
    const down = (e: PointerEvent) => {
      // a second finger: two fingers are the page's own business
      if (wait.current && e.pointerId !== wait.current.id) unwait();
    };
    const move = (e: PointerEvent) => {
      const w = wait.current;
      if (w?.id === e.pointerId && Math.hypot(e.clientX - w.x, e.clientY - w.y) > SLOP) unwait();
      const h = hand.current;
      if (h?.id !== e.pointerId) return;
      h.x = e.clientX;
      h.y = e.clientY;
      if (!h.moved && Math.hypot(h.x - h.x0, h.y - h.y0) < 4) return;
      h.moved = true;
      follow(h);
    };
    const up = (e: PointerEvent) => {
      if (wait.current?.id === e.pointerId) unwait();
      if (hand.current?.id === e.pointerId) letGo();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      unwait();
      letGo();
    };
    // the handlers read refs only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // another day, «Весь салон», or the visit is gone: nothing is lifted any more
  const gone = !!on && (!o.cols.some((c) => c.key === on.col) || !o.visits.some((v) => v.id === on.id));
  useEffect(() => {
    if (gone) drop();
  }, [gone, drop]);

  const grid: GridLift = {
    on,
    onDown: (x, e) => {
      if (e.pointerType === "mouse" || cur.current || wait.current) return;
      const v = o.visits.find((k) => k.id === x.id);
      if (!v || !o.can(v)) return;
      wait.current = { id: e.pointerId, x: e.clientX, y: e.clientY, v, el: e.currentTarget as HTMLElement, timer: setTimeout(lift, HOLD_MS) };
    },
    onGrab: (e) => {
      const l = cur.current;
      const col = (e.currentTarget as HTMLElement).closest<HTMLElement>("[data-col]");
      const box = col?.closest<HTMLElement>(".cal-grid");
      if (!l || !col || !box || hand.current || saving) return;
      e.preventDefault();
      take({ id: e.pointerId, x: e.clientX, y: e.clientY, grid: box, want: l.min, offset: minuteAt(col, e.clientY, Number(box.dataset.from), Number(box.dataset.to)) - l.min });
    },
    held: () => !!hand.current,
    quiet: () => !!cur.current || Date.now() < quietTill.current,
  };

  return {
    on,
    saving,
    grid,
    /** «Отмена», and after it is written */
    drop,
    save: async () => {
      const l = cur.current;
      const v = l && o.visits.find((x) => x.id === l.id);
      if (!l || !v || l.bad || saving) return;
      // left where it was: there is nothing to write
      if (l.start === v.start && l.staffId === v.staffId) return drop();
      setSaving(true);
      try {
        await o.onSave(v, l.staffId, l.start);
      } finally {
        setSaving(false);
      }
    },
  };
}
