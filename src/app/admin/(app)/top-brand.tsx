"use client";

/**
 * The phone's top bar: the mark and the name of the business this device
 * has open ((app)/layout.tsx draws them). A page that is about another
 * business, one not open yet, puts that one's name there while it shows:
 * the six steps of «Добавить бизнес» show the new business («Новый бизнес»
 * before its first step is saved), never REMPIRE's, which is still the open
 * one until «Перейти в …».
 *
 * A store of its own, not the layout: the layout is drawn once and stays
 * through the steps (Next moves between them without drawing it again), so
 * only the page knows, and it says so from an effect that ends when the
 * page goes, Back included.
 */
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { initialOf } from "@/lib/brand";

type Over = { id: string; name: string; blank: boolean };
// one entry per page that says so, the latest on top: a step leaving after the next one came takes only its own
let stack: Over[] = [];
let over: Over | null = null;
const subs = new Set<() => void>();
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
const set = (next: Over[]) => {
  stack = next;
  over = stack.at(-1) ?? null;
  for (const f of subs) f();
};

export function TopBrand({ name, mark }: { name: string; mark: React.ReactNode }) {
  const o = useSyncExternalStore(
    subscribe,
    () => over,
    () => null,
  );
  return (
    <a href="/admin" className="one-brand" aria-label={o ? o.name : name}>
      {o ? (
        <span className={`one-mark${o.blank ? " is-new" : ""}`}>{o.blank ? "+" : <b className="mark-initial one-initial">{initialOf(o.name)}</b>}</span>
      ) : (
        <span className="one-mark">{mark}</span>
      )}
      <span className="one-name">{o ? o.name : name}</span>
    </a>
  );
}

/**
 * On a page about a business that is not the open one: its name on top
 * while the page shows. `blank`: it has no name yet («Новый бизнес»).
 */
export function TopBrandAs({ name, blank = false }: { name: string; blank?: boolean }) {
  const id = useId();
  // until the effect has run, the open business's name stays hidden: no REMPIRE flashing on the steps
  const [on, setOn] = useState(false);
  useEffect(() => {
    set([...stack.filter((o) => o.id !== id), { id, name, blank }]);
    setOn(true);
    return () => set(stack.filter((o) => o.id !== id));
  }, [id, name, blank]);
  return on ? null : <span data-top-wait hidden />;
}
