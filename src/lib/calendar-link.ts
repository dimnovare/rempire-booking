/**
 * «Добавить в календарь» on an Android phone (Dim, 30.12.2026).
 *
 * The calendar file (src/lib/ics.ts) opens by itself on an iPhone. Android
 * downloads it first, and it has to be found and tapped to get to a calendar.
 * So there the button opens Google Calendar with the visit filled in, and a
 * phone without that app gets the file as before: Chrome goes to
 * browser_fallback_url when no app takes the link. Tried on 30.12.2026 on a
 * Pixel 9 (opens the app) and a Galaxy S25 without it (gets the file); a
 * page has no other way in: Android lets no web page start a new entry, and
 * Samsung's calendar takes nothing but the file.
 */
export type CalendarEntry = { title: string; start: number; end: number; place: string; details: string };

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** Chrome on Android, the installed app too. Not a browser inside another app (Instagram, Facebook), which cannot follow such a link, nor another maker's, which nobody has tried. */
export const opensGoogleCalendar = (ua: string) =>
  /Android/.test(ua) && /Chrome\/\d/.test(ua) && !/; wv\)|FBA[NV]|Instagram|SamsungBrowser|EdgA|OPR\/|YaBrowser|MiuiBrowser|HuaweiBrowser|Firefox/i.test(ua);

/** The link: Google Calendar with the entry filled in, else `file` (a full address). */
export function googleCalendarLink(e: CalendarEntry, file: string): string {
  const q = Object.entries({ action: "TEMPLATE", text: e.title, dates: `${stamp(e.start)}/${stamp(e.end)}`, location: e.place, details: e.details })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");
  return `intent://calendar.google.com/calendar/render?${q}#Intent;scheme=https;package=com.google.android.calendar;S.browser_fallback_url=${encodeURIComponent(file)};end`;
}
