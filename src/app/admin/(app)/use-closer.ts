"use client";

/**
 * What closes a window besides its own ✕: Escape, and on Android the
 * phone's Back button or gesture. A visit fills the whole phone
 * (visit-sheet.tsx), so Back means «leave the visit», not «leave the app».
 *
 * Chrome hands Back to the window opened last through CloseWatcher; nothing
 * is written to the page's history. A browser without it (iPhone) goes on
 * as before. A watcher works once: a window that stays (Back went from one
 * of its screens to the one before) takes a new one.
 *
 * `keys`: whether Escape is this window's now; a window that lies under
 * another one leaves it to that one.
 */
import { useEffect, useRef, useState } from "react";

type Watcher = { onclose: (() => void) | null; destroy: () => void };

export function useCloser(close: () => void, keys = true) {
  const now = useRef(close);
  useEffect(() => {
    now.current = close;
  });

  useEffect(() => {
    if (!keys) return;
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // or Chrome would hand the same key to the next watcher too
      e.preventDefault();
      now.current();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [keys]);

  const [turn, setTurn] = useState(0);
  useEffect(() => {
    const Make = (window as { CloseWatcher?: new () => Watcher }).CloseWatcher;
    if (!Make) return;
    const w = new Make();
    w.onclose = () => {
      now.current();
      setTurn((n) => n + 1);
    };
    return () => w.destroy();
  }, [turn]);
}
