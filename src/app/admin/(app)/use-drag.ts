"use client";

/**
 * A visit dragged over the journal's grid with a mouse, to another time, day
 * or barber: the salon's journal (calendar.tsx) and the barber's own day on
 * a computer (src/app/b/(app)/day-view.tsx). It lands at the time under the
 * mouse and stops at the visits around it (visit-room.ts, landAt); where
 * there is no room at all the place is shown red and nothing is moved. A
 * finger scrolls the page instead: on a phone it is «Изменить».
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { minutesInDay, momentAt, snap } from "@/lib/admin/grid";
import { MIN, minuteAt, type GridCol, type GridVisit } from "./journal-grid";
import { landAt } from "./visit-room";

export type Carry = { col: string; min: number; len: number; bad?: boolean };

export function useVisitDrag<V extends GridVisit>(o: {
  cols: GridCol[];
  visits: V[];
  lo: number;
  hi: number;
  step: number;
  tz: string;
  can: (v: V) => boolean;
  onDrop: (v: V, staffId: string, start: number) => void;
  /** let go where it does not fit */
  onNoRoom: () => void;
}) {
  const { cols, visits, lo, hi, step, tz } = o;
  const [ghost, setGhost] = useState<Carry | null>(null);
  const at = useRef<{ v: V; x: number; y: number; offset: number; on: boolean } | null>(null);
  const dropped = useRef(false);

  const place = (d: NonNullable<typeof at.current>, x: number, y: number): { c: GridCol; g: Carry } | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-col]");
    const c = el && cols.find((k) => k.key === el.dataset.col);
    if (!el || !c) return null;
    const len = (d.v.end - d.v.start) / MIN;
    const tidy = Math.max(0, ((d.v.blockedUntil ?? d.v.end) - d.v.end) / MIN);
    const want = snap(minuteAt(el, y, lo, hi) - d.offset + step / 2, step);
    const busy = visits.filter((b) => b.staffId === c.staffId && b.id !== d.v.id).map((b) => [minutesInDay(b.start, c.date, tz), minutesInDay(b.blockedUntil ?? b.end, c.date, tz)] as const);
    const min = landAt(want, len + tidy, busy);
    return { c, g: { col: c.key, min: min ?? want, len, bad: min === null } };
  };

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = at.current;
      if (!d || (!d.on && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6)) return;
      d.on = true;
      setGhost(place(d, e.clientX, e.clientY)?.g ?? null);
    };
    const up = (e: PointerEvent) => {
      const d = at.current;
      at.current = null;
      if (!d?.on) return;
      // the click that ends a drag opens nothing
      dropped.current = true;
      setTimeout(() => (dropped.current = false), 50);
      setGhost(null);
      const p = place(d, e.clientX, e.clientY);
      if (!p) return;
      if (p.g.bad) o.onNoRoom();
      else o.onDrop(d.v, p.c.staffId, momentAt(p.c.date, p.g.min, tz));
    };
    const off = () => {
      at.current = null;
      setGhost(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", off);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", off);
    };
  });

  return {
    ghost,
    /** a drag has just ended: its click is not one */
    justDropped: () => dropped.current,
    onDown: (v: V, e: ReactPointerEvent) => {
      if (e.pointerType !== "mouse" || e.button !== 0 || !o.can(v)) return;
      const el = (e.currentTarget as HTMLElement).closest<HTMLElement>("[data-col]");
      if (!el) return;
      at.current = { v, x: e.clientX, y: e.clientY, offset: minuteAt(el, e.clientY, lo, hi) - minutesInDay(v.start, el.dataset.date!, tz), on: false };
    },
  };
}
