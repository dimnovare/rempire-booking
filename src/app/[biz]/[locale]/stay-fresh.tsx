"use client";

/**
 * A page left open, looked at again (docs/client-app.md, «A page left
 * open»). An app on the home screen stays open for days: without this it
 * went on showing a visit the salon had cancelled since (seen on a real
 * iPhone, 30.12.2026).
 *
 * The server is asked first, and the page is drawn anew only when it
 * answers: without a network Next's own refresh falls back to loading the
 * page, and the client would lose the visit he can still read to the
 * browser's «no connection».
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/** The one more try, for a phone that wakes before its network does. */
const AGAIN_MS = 3000;

/** What the server says now, or null: no network, or it is not well. */
export async function askNow(url: string, method: "GET" | "HEAD" = "GET"): Promise<Response | null> {
  for (let left = 1; ; left--) {
    try {
      const r = await fetch(url, { method, cache: "no-store" });
      return r.status < 500 ? r : null;
    } catch {
      if (left < 1) return null;
      await new Promise((go) => setTimeout(go, AGAIN_MS));
    }
  }
}

/** Runs `then` each time the page is on the screen again: the app opened, the tab chosen, «back» to a page the browser kept. */
export function useReturn(then: () => void): void {
  const now = useRef(then);
  useEffect(() => {
    now.current = then;
  });
  useEffect(() => {
    // a page the browser kept says both, one after the other
    let last = 0;
    const back = () => {
      if (Date.now() - last < 1000) return;
      last = Date.now();
      now.current();
    };
    const seen = () => document.visibilityState === "visible" && back();
    const shown = (e: PageTransitionEvent) => e.persisted && back();
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("pageshow", shown);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("pageshow", shown);
    };
  }, []);
}

/** On a page the server draws: drawn anew when he is back. `ask`: what must answer first. */
export function StayFresh({ ask }: { ask: string }) {
  const router = useRouter();
  const busy = useRef(false);
  useReturn(async () => {
    if (busy.current) return;
    busy.current = true;
    if (await askNow(ask, "HEAD")) router.refresh();
    busy.current = false;
  });
  return null;
}
