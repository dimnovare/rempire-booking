/**
 * The words of the booking flow in Altegio's look (docs/client-flow.md):
 * counts in three languages, the reminder's time, and the rule that a
 * client moves or cancels at any time before the visit.
 */
import { afterAll, describe, expect, it } from "vitest";
import { loadCatalog } from "@/lib/catalog";
import { closeDb, query } from "@/lib/db";
import { COPY, LOCALES, ruPlural } from "@/lib/i18n";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { canChange } from "@/lib/visits";
import { freshDemo } from "./helpers";

afterAll(closeDb);

describe("counts", () => {
  it("Russian: 1 услуга, 2 услуги, 5 услуг; 21 отзыв, 22 отзыва, 11 отзывов", () => {
    expect([1, 2, 4, 5, 11, 12, 21, 22, 25, 101, 111].map((n) => ruPlural(n, "a", "b", "c")).join("")).toBe("abbcccabcac");
    expect(COPY.ru.nServices(1)).toBe("1 услуга");
    expect(COPY.ru.nServices(3)).toBe("3 услуги");
    expect(COPY.ru.nServices(5)).toBe("5 услуг");
    expect(COPY.ru.nReviews(21)).toBe("21 отзыв");
    expect(COPY.ru.nReviews(22)).toBe("22 отзыва");
    expect(COPY.ru.nReviews(38)).toBe("38 отзывов");
  });

  it("English and Estonian: one, or more", () => {
    expect(COPY.en.nServices(1)).toBe("1 service");
    expect(COPY.en.nServices(2)).toBe("2 services");
    expect(COPY.et.nServices(1)).toBe("1 teenus");
    expect(COPY.et.nServices(2)).toBe("2 teenust");
    expect(COPY.en.nReviews(1)).toBe("1 review");
    expect(COPY.et.nReviews(29)).toBe("29 arvustust");
  });
});

describe("the reminder's time", () => {
  it("is said in hours when it is whole hours, else in minutes", () => {
    expect(COPY.ru.remindAt(120)).toBe("За 2 часа до визита");
    expect(COPY.ru.remindAt(60)).toBe("За 1 час до визита");
    expect(COPY.ru.remindAt(300)).toBe("За 5 часов до визита");
    expect(COPY.ru.remindAt(90)).toBe("За 90 минут до визита");
    expect(COPY.en.remindAt(60)).toBe("1 hour before the visit");
    expect(COPY.en.remindAt(120)).toBe("2 hours before the visit");
    expect(COPY.et.remindAt(60)).toBe("1 tund enne külastust");
    expect(COPY.et.remindAt(120)).toBe("2 tundi enne külastust");
    expect(COPY.ru.smsAt(120)).toBe("Напомним по SMS за 2 часа.");
  });

  it("the line under the reminder (board 19): by SMS, or WhatsApp first with the SMS after it; today, tomorrow or a date; none", () => {
    expect(COPY.ru.remindLine(false, COPY.ru.today, "18:00", true)).toBe("Придёт по SMS сегодня в 18:00.");
    expect(COPY.ru.remindLine(true, COPY.ru.tomorrow, "18:00", true)).toBe("Придёт в WhatsApp (или по SMS) завтра в 18:00.");
    expect(COPY.ru.remindLine(false, "21 декабря", "9:00", false)).toBe("Придёт по SMS 21 декабря в 9:00.");
    expect(COPY.et.remindLine(false, COPY.et.today, "18:00", true)).toBe("Tuleb SMS-iga täna kell 18:00.");
    expect(COPY.et.remindLine(true, "21.12", "18:00", false)).toBe("Tuleb WhatsAppi (või SMS-iga) 21.12 kell 18:00.");
    expect(COPY.en.remindLine(false, COPY.en.tomorrow, "18:00", true)).toBe("Arrives by SMS tomorrow at 18:00.");
    expect(COPY.en.remindLine(true, "21 December", "18:00", false)).toBe("Arrives on WhatsApp (or by SMS) on 21 December at 18:00.");
    for (const l of LOCALES) {
      for (const k of ["remindOff", "extraName", "extraWhy", "reminder", "remindNone"] as const) expect(COPY[l][k], `${l}.${k}`).toBeTruthy();
    }
    expect(COPY.ru.remindOff).toBe("Напоминание не придёт.");
  });

  it("every language has every word of the new path", () => {
    for (const l of LOCALES) {
      const c = COPY[l];
      for (const k of ["anyBarber", "cont", "chooseServices", "noTimeDay", "toNearest", "visitDetails", "consent", "errConsent", "anyTime", "goodDay", "home"] as const) {
        expect(c[k], `${l}.${k}`).toBeTruthy();
      }
      expect(c.byeTitle("Anna")).toContain("Anna");
      expect(c.byeTitle("")).not.toContain("undefined");
    }
  });

  it("the tick's words: before the link, the privacy policy's link, after it; all three filled in", () => {
    for (const l of LOCALES) {
      const [before, link, after] = COPY[l].consent;
      expect(COPY[l].consent, l).toHaveLength(3);
      expect(before.trim(), `${l} before`).not.toBe("");
      expect(link.trim(), `${l} link`).not.toBe("");
      expect(after.trim(), `${l} after`).not.toBe("");
      // one sentence: the words run into the link with a space, and it ends with a full stop
      expect(before.endsWith(" "), l).toBe(true);
      expect(`${before}${link}${after}`.endsWith("."), l).toBe(true);
      // the salon page's foot names the same page
      expect(COPY[l].policy, l).toBeTruthy();
    }
  });
});

describe("a client moves or cancels at any time (Renat, 19.11.2026)", () => {
  it("the cutoff starts at 0: a visit an hour away can still be changed, one that has begun cannot", async () => {
    expect(DEFAULT_SETTINGS.cancel_cutoff_min).toBe(0);
    const demo = await freshDemo();
    const business = demo.business;
    const soon = Date.now() + 60 * 60_000;
    expect(canChange({ status: "booked", startsAt: new Date(soon).toISOString() }, business)).toBe(true);
    // started already: not any more
    expect(canChange({ status: "booked", startsAt: new Date(Date.now() - 60_000).toISOString() }, business)).toBe(false);
  });
});

describe("the catalog", () => {
  it("carries each barber's own words for the «i» sheet, empty when there are none", async () => {
    const demo = await freshDemo();
    const before = await loadCatalog(query, demo.business.id);
    expect(before.staff.length).toBeGreaterThan(0);
    for (const s of before.staff) expect(s.bio).toBeTypeOf("object");
    const one = before.staff[0];
    await query("update staff set bio = $2::jsonb where id = $1", [one.id, JSON.stringify({ ru: "Работаю с 2018 года." })]);
    const after = await loadCatalog(query, demo.business.id);
    expect(after.staff.find((s) => s.id === one.id)?.bio).toEqual({ ru: "Работаю с 2018 года." });
  });
});
