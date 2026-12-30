import { describe, expect, it } from "vitest";
import { googleCalendarLink, opensGoogleCalendar } from "@/lib/calendar-link";

/** «Добавить в календарь» on an Android phone (src/lib/calendar-link.ts; Dim, 30.12.2026). */
describe("the calendar button on Android", () => {
  const PIXEL = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";

  it("Google Calendar only for Chrome on an Android phone; everybody else keeps the file", () => {
    expect(opensGoogleCalendar(PIXEL)).toBe(true);
    for (const other of [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 26_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
      "Mozilla/5.0 (Android 15; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0",
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36",
      // the browser inside Instagram and Facebook
      "Mozilla/5.0 (Linux; Android 15; SM-S931B Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36 Instagram 400.0.0.0",
      "Mozilla/5.0 (Linux; Android 15; SM-S931B Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/500.0]",
      "",
    ])
      expect(opensGoogleCalendar(other), other).toBe(false);
  });

  it("the entry goes to the app as it is written, and the file is there for a phone without the app", () => {
    const file = "https://booking.rempire.ee/api/ics/abc_DEF-123?lang=ru";
    const link = googleCalendarLink(
      { title: "REMPIRE: Стрижка + борода & усы; #1", start: Date.UTC(2027, 0, 14, 9), end: Date.UTC(2027, 0, 14, 10, 30), place: "Mardi 1, Tallinn", details: "Барбер: Slava\nПеренести: https://booking.rempire.ee/ru/visit/abc" },
      file,
    );
    const [address, intent, ...more] = link.split("#");
    // one «#» and no «;» of ours in the entry: they would end it
    expect(more).toEqual([]);
    expect(address).not.toMatch(/[;\s]/);
    const url = new URL(address.replace(/^intent:/, "https:"));
    expect(url.origin + url.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      action: "TEMPLATE",
      text: "REMPIRE: Стрижка + борода & усы; #1",
      dates: "20270114T090000Z/20270114T103000Z",
      location: "Mardi 1, Tallinn",
      details: "Барбер: Slava\nПеренести: https://booking.rempire.ee/ru/visit/abc",
    });
    expect(intent.split(";")).toEqual(["Intent", "scheme=https", "package=com.google.android.calendar", `S.browser_fallback_url=${encodeURIComponent(file)}`, "end"]);
  });
});
