import { describe, expect, it } from "vitest";
import { birthdayLetter, clientHome, confirmationLetter, messageLetter, noShowLetter, reviewLetter, visitLetter } from "@/lib/letters";
import { zonedToUtc } from "@/lib/tz";
import type { VisitView } from "@/lib/visits";

/**
 * A second business's letters (docs/multi-business.md, M3): every link to
 * its own /<slug>/<lang> pages, its initial on the disc, nothing of
 * REMPIRE's. REMPIRE's own letters stay as they were.
 */
const TZ = "Europe/Tallinn";
const ORIGIN = "https://book.example.test";
const NOW = zonedToUtc("2026-11-16", "10:00", TZ);
const at = (time: string) => new Date(zonedToUtc("2026-11-17", time, TZ)).toISOString();

const visit = (place: string): VisitView => ({
  id: "00000000-0000-4000-8000-000000000001",
  status: "booked",
  startsAt: at("14:00"),
  endsAt: at("15:00"),
  totalCents: 4000,
  extraCents: 0,
  staffId: "s",
  staffName: "Valentin Demo",
  anyStaff: false,
  clientName: "Test Client",
  locale: "ru",
  reminder: false,
  services: [{ serviceId: "x", name: { ru: "Консультация", et: "Konsultatsioon", en: "Consultation" }, durationMin: 30, priceCents: 4000 }],
  location: { name: place, address: "Rüütli 1, Pärnu", phone: "+372 5550 0101" },
});

const settings = { cancel_cutoff_min: 24 * 60 } as Parameters<typeof confirmationLetter>[1]["business"]["settings"];
const INK = { name: "Näidis Ink", slug: "naidis-ink", kind: "tattoo" as const, timezone: TZ, settings };
const OWN = { name: "REMPIRE", slug: "rempire", timezone: TZ, settings };

const noRempire = (s: string) => expect(s).not.toMatch(/rempire/i);
const icsOf = (l: { attachments: { content: string | Uint8Array }[] }) => {
  const c = l.attachments[0]?.content ?? "";
  return typeof c === "string" ? c : new TextDecoder().decode(c);
};

describe("a second business's letters", () => {
  it("its home is /<slug> on the booking domain; REMPIRE's is the domain itself", () => {
    expect(clientHome(ORIGIN, INK)).toBe(`${ORIGIN}/naidis-ink`);
    expect(clientHome(ORIGIN, OWN)).toBe(ORIGIN);
    expect(clientHome(ORIGIN, { name: "REMPIRE" })).toBe(ORIGIN);
  });

  it("the confirmation: its own links, its initial on the disc, no REMPIRE anywhere", () => {
    const l = confirmationLetter(visit("Näidis Ink"), { business: INK, origin: ORIGIN, token: "tok123", locale: "ru", now: NOW });
    expect(l.html).toContain(`${ORIGIN}/naidis-ink/ru/visit/tok123`);
    expect(l.text).toContain(`${ORIGIN}/naidis-ink/ru/visit/tok123`);
    expect(l.html).not.toContain("rempire-logo-mail.png");
    expect(l.html).toMatch(/>N<\/div>/);
    noRempire(l.html);
    noRempire(l.text);
    noRempire(l.subject);
    // the calendar file's link too
    expect(icsOf(l).replace(/\r\n /g, "")).toContain("/naidis-ink/ru/visit/tok123");
  });

  it("moved, cancelled, reminder: the same", () => {
    for (const kind of ["moved", "cancelled", "reminder"] as const) {
      const l = visitLetter(kind, visit("Näidis Ink"), { business: INK, origin: ORIGIN, token: "tok123", locale: "et", now: NOW, from: { startsAt: at("12:00") } });
      expect(l.html).toContain(`${ORIGIN}/naidis-ink/et`);
      noRempire(l.html);
      noRempire(l.text);
    }
  });

  it("review, no-show, birthday, a message: «Записаться» and the review form on its own page", () => {
    const review = reviewLetter(visit("Näidis Ink"), { business: INK, origin: ORIGIN, locale: "ru" });
    expect(review.html).toContain(`${ORIGIN}/naidis-ink/ru/about#ab-reviews`);
    // a tattoo studio's words: «мастера», not «барбера»
    expect(review.html).not.toMatch(/барбер/i);
    expect(review.subject).toContain("Näidis Ink");
    const noShow = noShowLetter(visit("Näidis Ink"), { business: INK, origin: ORIGIN, locale: "ru" });
    expect(noShow.html).toContain(`href="${ORIGIN}/naidis-ink/ru"`);
    const birthday = birthdayLetter({ locale: "en", origin: ORIGIN, business: INK, address: "Rüütli 1, Pärnu" });
    expect(birthday.text).toContain(`${ORIGIN}/naidis-ink/en`);
    const message = messageLetter({ locale: "ru", origin: ORIGIN, text: "Мы открылись!", business: INK });
    expect(message.html).toContain(`href="${ORIGIN}/naidis-ink/ru"`);
    for (const l of [review, noShow, birthday, message]) {
      expect(l.html).not.toContain("rempire-logo-mail.png");
      noRempire(l.html);
      noRempire(l.text);
    }
  });

  it("REMPIRE's letters as before: its mark, its links without a slug", () => {
    const l = confirmationLetter(visit("REMPIRE"), { business: OWN, origin: ORIGIN, token: "tok123", locale: "ru", now: NOW });
    expect(l.html).toContain("rempire-logo-mail.png");
    expect(l.html).toContain(`${ORIGIN}/ru/visit/tok123`);
    expect(l.html).not.toContain("/rempire/ru");
    // and a business given without its slug (old callers) is REMPIRE
    const old = reviewLetter(visit("REMPIRE"), { business: { name: "REMPIRE", timezone: TZ }, origin: ORIGIN, locale: "ru" });
    expect(old.html).toContain(`${ORIGIN}/ru/about#ab-reviews`);
    expect(old.html).toContain("rempire-logo-mail.png");
  });
});
