"use client";

/**
 * The holiday's name next to a day's header (round 20, board 6): «Пасха»,
 * «День святого Валентина». Only days on the salon's list that are on
 * («Настройки → Праздники»). Each year is asked once per page load.
 */
import { useEffect, useState } from "react";
import type { L10n } from "@/lib/catalog";
import type { Locale } from "@/lib/i18n";
import { pick3 } from "../copy.shared";
import { holidayYear } from "./holiday-actions";
import "./holiday-tag.css";

type Day = { day: string; name: L10n };
const years = new Map<number, Promise<Day[]>>();

function yearOf(y: number): Promise<Day[]> {
  let p = years.get(y);
  if (!p) {
    p = holidayYear(y).catch(() => {
      // a failed ask is asked again next time
      years.delete(y);
      return [];
    });
    years.set(y, p);
  }
  return p;
}

export function HolidayTag({ date, lang }: { date: string; lang: Locale }) {
  const [names, setNames] = useState<{ date: string; list: string[] } | null>(null);
  useEffect(() => {
    let live = true;
    const y = Number(date.slice(0, 4));
    if (!Number.isInteger(y)) return;
    void yearOf(y).then((list) => {
      if (live) setNames({ date, list: list.filter((h) => h.day === date).map((h) => pick3(h.name, lang)).filter(Boolean) });
    });
    return () => {
      live = false;
    };
  }, [date, lang]);
  if (!names || names.date !== date || !names.list.length) return null;
  return <span className="hol-tag">{names.list.join(" · ")}</span>;
}
