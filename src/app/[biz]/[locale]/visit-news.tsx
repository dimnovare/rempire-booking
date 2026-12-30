"use client";

/**
 * What the client has just changed about his visits, for the pages he left
 * behind (docs/client-app.md, «From page to page»).
 *
 * «Back» wakes a page the browser froze, as it stood when he left it: a visit
 * he had cancelled a moment ago was on it until the server answered
 * (stay-fresh.tsx), a quarter of a second on Dim's phone (his recording,
 * 30.12.2026). The page he comes from knows already. It leaves word in the
 * window's own memory (sessionStorage: this window, until it is closed), and
 * the page that wakes reads it before it is drawn. The server is still asked
 * after that: it has the last word.
 */
import { Children, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useReturn } from "./stay-fresh";

const KEY = "rempire-booking:visits";

/** `day`, `from`, `to`: as the server wrote them, in the language `lang`. */
export type VisitNow = { start: number; end: number; staffId: string; services: string[]; lang: string; day: string; from: string; to: string };
/** By the visit's id; `v` null: cancelled, or over. `at`: when a page learnt it. */
type Kept = Record<string, { at: number; v: VisitNow | null }>;

function read(): Kept {
  try {
    const k = JSON.parse(sessionStorage.getItem(KEY) || "{}");
    return k && typeof k === "object" ? k : {};
  } catch {
    return {}; // no memory here: the server's answer comes a moment later
  }
}

function write(change: (k: Kept) => void): void {
  const k = read();
  change(k);
  try {
    sessionStorage.setItem(KEY, JSON.stringify(k));
  } catch {
    /* as above */
  }
}

/**
 * Asked inside `useReturn`: what was learnt of a visit since this page was left; null, it is off; undefined, nothing.
 * Only since then: the page itself may know more than an older word.
 */
export function useVisitNews(): () => (id: string | undefined) => VisitNow | null | undefined {
  const left = useRef(Infinity);
  useEffect(() => {
    const leave = () => (left.current = Date.now());
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, []);
  return useCallback(() => {
    const since = left.current;
    left.current = Infinity;
    const k = since === Infinity ? {} : read();
    return (id) => {
      const word = id ? k[id] : undefined;
      return word && word.at >= since ? word.v : undefined;
    };
  }, []);
}

/** On the visit's page: how it stands. Cancelled here, the page shows its head: the question had brought the buttons to the middle. */
export function TellVisit({ id, now }: { id: string; now: VisitNow | null }) {
  const word = JSON.stringify(now);
  const was = useRef(word);
  useEffect(() => {
    write((k) => (k[id] = { at: Date.now(), v: JSON.parse(word) }));
    if (word === "null" && was.current !== "null") window.scrollTo(0, 0);
    was.current = word;
  }, [id, word]);
  return null;
}

/** «Мои записи», the visits ahead: `ids` in the order of the cards. One that left the list is off. */
export function AheadList({ ids, none, children }: { ids: string[]; none: ReactNode; children: ReactNode }) {
  const [off, setOff] = useState<string[]>([]);
  const list = ids.join(" ");
  const had = useRef<string[]>([]);
  useEffect(() => {
    const now = list ? list.split(" ") : [];
    const gone = had.current.filter((id) => !now.includes(id));
    had.current = now;
    if (gone.length) write((k) => gone.forEach((id) => (k[id] = { at: Date.now(), v: null })));
    setOff([]); // the server's list is here
  }, [list]);
  const news = useVisitNews();
  useReturn(() => {
    const of = news();
    const gone = ids.filter((id) => of(id) === null);
    if (gone.length) flushSync(() => setOff(gone));
  });
  const cards = Children.toArray(children).filter((_, i) => !off.includes(ids[i]));
  return cards.length ? <>{cards}</> : <>{none}</>;
}

/** When the visit is, on a page the server drew: moved meanwhile, the new time at once. */
export function VisitWhen({ id, lang, day, from, to, on }: { id: string; lang: string; day: string; from: string; to: string; on: "visit" | "list" }) {
  const [moved, setMoved] = useState<VisitNow | null>(null);
  useEffect(() => setMoved(null), [day, from, to]);
  const news = useVisitNews();
  useReturn(() => {
    const v = news()(id);
    if (v && v.lang === lang && v.start) flushSync(() => setMoved(v));
  });
  const w = moved ?? { day, from, to };
  if (on === "list")
    return (
      <h2>
        {w.day}, {w.from}
      </h2>
    );
  return (
    <h1 className="vb-when">
      <span className="vb-date">{w.day}</span>
      <span className="vb-time">
        {w.from} — {w.to}
      </span>
    </h1>
  );
}
