"use client";

/**
 * A status pressed on a visit shows at once and is written behind it (Dim,
 * 29.12.2026: the page «seems to lag»; the server's answer takes a third of
 * a second, on a phone's connection more).
 */
import { useEffect, useRef, useState } from "react";
import type { Chip } from "./visit-kit";

type Writes = {
  /** true once the server has it */
  write: (c: Chip) => Promise<boolean>;
  /** what the page shows meanwhile; null: what was written last */
  show: (c: Chip | null) => void;
  /** the server has it; null: it refused, and the page shows again what was written last */
  said: (c: Chip | null) => void;
};

/** What a press does. Pressed again meanwhile, the last one counts: they are written one after another, never two at a time. */
export function statusLine({ write, show, said }: Writes): (c: Chip) => Promise<void> {
  let next: Chip | null = null;
  let busy = false;
  return async (c) => {
    show(c);
    next = c;
    if (busy) return;
    busy = true;
    let written: Chip | null = null;
    let ok = true;
    while (next !== null) {
      const one: Chip = next;
      next = null;
      // away and back again before the first one was through: it is there already
      ok = one === written || (await write(one).catch(() => false));
      if (ok) written = one;
    }
    busy = false;
    show(null);
    said(ok ? written : null);
  };
}

/** The status pressed and not yet written (null: none), and what a press does. */
export function useStatus(write: Writes["write"], said: Writes["said"]): [Chip | null, (c: Chip) => void] {
  const [pressed, setPressed] = useState<Chip | null>(null);
  // written a moment after the press: by the page as it is then
  const now = useRef({ write, said });
  useEffect(() => {
    now.current = { write, said };
  });
  const line = useRef<((c: Chip) => Promise<void>) | null>(null);
  return [
    pressed,
    (c) => {
      line.current ??= statusLine({ write: (x) => now.current.write(x), show: setPressed, said: (x) => now.current.said(x) });
      void line.current(c);
    },
  ];
}
