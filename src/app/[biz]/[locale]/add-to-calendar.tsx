"use client";

/**
 * «Добавить в календарь», on «Вы записаны» and on the visit's page: the
 * calendar file; on an Android phone Google Calendar itself, where it is
 * (src/lib/calendar-link.ts).
 */
import { useEffect, useState } from "react";
import { googleCalendarLink, opensGoogleCalendar } from "@/lib/calendar-link";

type Props = {
  token: string;
  lang: string;
  label: string;
  title: string;
  start: number;
  end: number;
  place: string;
  /** «Барбер: …» */
  who: string;
  /** «Перенести или отменить» and the visit's page */
  change: string;
  page: string;
  onAdd?: () => void;
  /** the look; the main button when not said */
  className?: string;
  /** in a website's window: asked for by the page around it, as from any page. Safari would put an empty page in the window for the file */
  top?: boolean;
};

export function AddToCalendar({ token, lang, label, title, start, end, place, who, change, page, onAdd, className = "btn btn-primary", top = false }: Props) {
  const file = `/api/ics/${token}?lang=${lang}`;
  const [app, setApp] = useState<string | null>(null);
  useEffect(() => {
    const here = window.location.origin;
    setApp(opensGoogleCalendar(navigator.userAgent) ? googleCalendarLink({ title, start, end, place, details: `${who}\n${change}: ${here}${page}` }, here + file) : null);
  }, [title, start, end, place, who, change, page, file]);
  return (
    <a className={className} href={app ?? file} target={top ? "_top" : undefined} onClick={onAdd}>
      {label}
    </a>
  );
}
