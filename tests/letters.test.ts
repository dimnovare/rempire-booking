import { existsSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { book, CONFIRMATIONS_PER_DAY, type BookingInput } from "@/lib/booking";
import { closeDb, query } from "@/lib/db";
import { sentToConsole } from "@/lib/email";
import { esc, EXTRA_MARK, extraBlock, LIME, photoSrc, richText } from "@/lib/letter-kit";
import { birthdayLetter, confirmationLetter, howSoon, invoiceLetter, letterSubject, loginCodeLetter, messageLetter, noShowLetter, reviewLetter, visitLetter } from "@/lib/letters";
import { planEmailReminders, runOutbox, sendForVisit } from "@/lib/outbox";
import { zonedToUtc } from "@/lib/tz";
import { cancelByClient, findVisit, type VisitView } from "@/lib/visits";
import { freshDemo, type Demo } from "./helpers";

const TZ = "Europe/Tallinn";
const at = (date: string, time: string) => zonedToUtc(date, time, TZ);
// Monday 16.11.2026, 10:00 in Tallinn
const NOW = at("2026-11-16", "10:00");
const TUE = "2026-11-17";
const DEV = { NODE_ENV: "test", VITEST: "true", ALLOW_INDEXING: "yes" };
const PROD = { NODE_ENV: "production", VITEST: "true" };
const ORIGIN = "https://rempire-booking.diipsolutions.eu";

let demo: Demo;
beforeEach(async () => {
  demo = await freshDemo();
  sentToConsole.length = 0;
});
afterAll(closeDb);

let n = 0;
const input = (o: Partial<BookingInput> & { time?: string } = {}): BookingInput => ({
  serviceIds: [demo.services.clip],
  staffId: demo.staff.renat,
  startsAt: new Date(at(TUE, o.time ?? "10:00")).toISOString(),
  name: o.name ?? "Test Client",
  phone: o.phone ?? "+372 5555 0101",
  email: o.email === undefined ? "client@example.test" : o.email,
  comment: "",
  locale: o.locale ?? "ru",
  smsReminder: false,
  idempotencyKey: o.idempotencyKey ?? `letters-${++n}-${Math.random()}`,
});

const confirmations = (appointmentId: string) =>
  query<{ status: string; recipient: string; locale: string; last_error: string | null }>(
    "select status, recipient, locale, last_error from notifications where appointment_id = $1 and kind = 'confirmation'",
    [appointmentId],
  );

const visit = (o: Partial<VisitView> = {}): VisitView => ({
  id: "00000000-0000-4000-8000-000000000001",
  status: "booked",
  startsAt: new Date(at(TUE, "14:00")).toISOString(),
  endsAt: new Date(at(TUE, "15:00")).toISOString(),
  totalCents: 3500,
  extraCents: 0,
  staffId: "s",
  staffName: "Renat",
  anyStaff: false,
  clientName: "Test Client",
  locale: "ru",
  reminder: false,
  services: [{ serviceId: "x", name: { ru: "Стрижка", et: "Lõikus", en: "Haircut" }, durationMin: 60, priceCents: 3500 }],
  location: { name: "REMPIRE", address: "Mardi 1, Tallinn", phone: "+372 5555 0000" },
  ...o,
});
const business = { name: "REMPIRE", timezone: TZ, settings: { cancel_cutoff_min: 24 * 60, reminder_email_min: 720 } } as Parameters<typeof confirmationLetter>[1]["business"];

describe("letters", () => {
  it("login code: the code in the subject, the text and the HTML, the logo from the app", () => {
    const l = loginCodeLetter("042917", 10, ORIGIN);
    expect(l.subject).toContain("042917");
    expect(l.text).toMatch(/^Код для входа в REMPIRE: 042917/);
    expect(l.html).toContain("042917");
    expect(l.html).toContain(`${ORIGIN}/brand/rempire-logo-mail.png`);
    expect(l.html).toContain('lang="ru"');
  });

  it("confirmation: escapes what came from the database, links with the letter's token, attaches the .ics", () => {
    const l = confirmationLetter(visit({ clientName: "Stored Name", staffName: '<img src=x onerror="alert(1)">' }), {
      business,
      origin: ORIGIN,
      token: "tok_abcdefghijklmnopqrstuvwx",
      locale: "ru",
      now: NOW,
    });
    expect(l.html).not.toContain("<img src=x");
    expect(l.html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    // the stored name belongs to the phone; anyone may book with any phone
    expect(l.html).not.toContain("Stored Name");
    expect(l.text).not.toContain("Stored Name");
    expect(l.html).toContain(`href="${ORIGIN}/ru/visit/tok_abcdefghijklmnopqrstuvwx"`);
    expect(l.html).toContain(`${ORIGIN}/api/ics/tok_abcdefghijklmnopqrstuvwx?lang=ru`);
    expect(l.html).toContain('href="tel:+37255550000"');
    expect(l.subject).toBe("Вы записаны в REMPIRE: 17.11, 14:00");
    expect(l.text).toContain("Вторник, 17 ноября, 14:00–15:00");
    expect(l.text).toContain("за 24 ч до визита");
    expect(l.attachments).toHaveLength(1);
    expect(l.attachments[0].filename).toBe("rempire.ics");
    expect(l.attachments[0].content).toMatch(/^BEGIN:VCALENDAR\r\n/);
    expect(l.attachments[0].content).toContain("DTSTART:20261117T120000Z");
  });

  it("confirmation in Estonian and English", () => {
    const et = confirmationLetter(visit(), { business, origin: ORIGIN, token: "tok_abcdefghijklmnopqrstuvwx", locale: "et" });
    expect(et.subject).toBe("Aeg on broneeritud: REMPIRE 17.11 kell 14:00");
    expect(et.html).toContain("Lõikus");
    expect(et.html).toContain('lang="et"');
    const en = confirmationLetter(visit(), { business, origin: ORIGIN, token: "tok_abcdefghijklmnopqrstuvwx", locale: "en" });
    expect(en.subject).toBe("You're booked at REMPIRE: 17.11, 14:00");
    expect(en.text).toContain("Tuesday 17 November, 14:00–15:00");
  });
});

/* The light look of the design canvas Dim approved in round 13 (src/lib/letter-kit.ts). */
describe("the letters' look", () => {
  const TOKEN = "tok_abcdefghijklmnopqrstuvwx";
  const o = (locale: "ru" | "et" | "en" = "ru") => ({ business, origin: ORIGIN, token: TOKEN, locale });
  const all = (locale: "ru" | "et" | "en") => [
    visitLetter("confirmation", visit(), o(locale)),
    visitLetter("moved", visit(), { ...o(locale), from: { startsAt: new Date(at("2026-11-16", "12:00")).toISOString(), staffName: "Jevgeni" } }),
    visitLetter("cancelled", visit({ status: "cancelled" }), o(locale)),
    visitLetter("reminder", visit(), o(locale)),
    reviewLetter(visit({ status: "done" }), { business, origin: ORIGIN, locale }),
    noShowLetter(visit({ status: "no_show" }), { business, origin: ORIGIN, locale }),
    birthdayLetter({ locale, origin: ORIGIN, business, address: "Mardi 1, Tallinn", website: "www.rempire.ee" }),
    messageLetter({ locale, origin: ORIGIN, text: "Ждём вас в субботу!\nREMPIRE", business, address: "Mardi 1, Tallinn", website: "www.rempire.ee" }),
    invoiceLetter(
      { kind: "invoice", number: "423", periodFrom: "2026-11-01", periodTo: "2026-11-30", dueOn: "2026-12-07", grossCents: 12345, sellerName: "REMPIRE OÜ" },
      { locale, origin: ORIGIN, pdf: { filename: "a.pdf", content: new Uint8Array() } },
    ),
  ];

  it("light and mail-safe: tables and inline styles, no SVG, no flex or grid, images with sizes from the app", () => {
    for (const locale of ["ru", "et", "en"] as const) {
      for (const l of [...all(locale), loginCodeLetter("042917", 10, ORIGIN)]) {
        expect(l.html).toMatch(/^<!doctype html>/);
        expect(l.html).toContain('<body bgcolor="#f2f2f2"');
        expect(l.html).toContain('<meta name="color-scheme" content="light only">');
        expect(l.html).toContain("max-width:600px");
        expect(l.html).toContain("border-radius:24px");
        expect(l.html).not.toMatch(/<svg|display:\s*(flex|grid)|background-color:#000|background-image|url\(|animation|@keyframes/i);
        // the lime is the birthday's alone (Dim, 16.12.2026); every other letter stays on the light canvas
        expect(l.html.toLowerCase().includes(LIME)).toBe(l.subject === letterSubject("birthday", locale));
        // the thin REMPIRE on its dark disc, every picture with its size and alt text
        expect(l.html).toContain(`bgcolor="#060f07"`);
        expect(l.html).toContain(`${ORIGIN}/brand/rempire-logo-mail.png`);
        for (const img of l.html.match(/<img [^>]*>/g) ?? []) {
          expect(img).toMatch(/ width="\d+"/);
          expect(img).toMatch(/ height="\d+"/);
          expect(img).toMatch(/ alt="[^"]*"/);
          expect(img).toMatch(new RegExp(`src="${ORIGIN}/(brand|mail)/[a-z-]+\\.png"`));
        }
        // nothing of another system
        expect(l.html).not.toMatch(/altegio|fresha|isolta/i);
      }
    }
  });

  it("the confirmation as drawn: pill, title, three buttons, details with prices, how to find us, the rule", () => {
    const l = confirmationLetter(visit({ startsAt: new Date(at("2026-11-20", "12:30")).toISOString(), endsAt: new Date(at("2026-11-20", "14:00")).toISOString() }), o());
    expect(l.html).toContain("Запись подтверждена");
    // «на пятницу»: the weekday after «на»; the time never alone on a line
    expect(l.html).toContain("Вы записаны на пятницу, 20 ноября, в 12:30");
    expect(l.html).toContain("Ждём вас в REMPIRE.");
    expect(l.html).toContain(`href="${ORIGIN}/ru/visit/${TOKEN}"`);
    expect(l.html).toContain(`href="${ORIGIN}/ru/visit/${TOKEN}/move"`);
    expect(l.html).toContain(`href="${ORIGIN}/api/ics/${TOKEN}?lang=ru"`);
    expect(l.html).toMatch(/Отменить<\/span>[\s\S]*Перенести<\/span>[\s\S]*Добавить в календарь<\/span>/);
    expect(l.html).toContain("Детали записи");
    expect(l.html).toContain("Пятница, 20 ноября");
    expect(l.html).toContain("12:30–14:00 · 1 ч 30 мин");
    expect(l.html).toMatch(/>Стрижка<\/td><td[^>]*>35 €<\/td>/);
    expect(l.html).toMatch(/>Итого<\/td><td[^>]*>35 €<\/td>/);
    expect(l.html).toContain("Цены по прайс-листу.");
    expect(l.html).toContain("Как нас найти");
    expect(l.html).toContain("https://www.google.com/maps/search/?api=1&amp;query=Mardi%201%2C%20Tallinn");
    expect(l.html).toContain("открыть карту");
    expect(l.html).toContain('href="tel:+37255550000"');
    expect(l.html).toContain("Письмо отправлено автоматически, отвечать на него не нужно.");
    expect(l.text).toContain("Вы записаны на пятницу, 20 ноября, в 12:30");
  });

  it("«Отменить» and «Перенести» are two cells of one row: one grows when the other's label wraps (Dim, 20.12.2026)", () => {
    for (const locale of ["ru", "et", "en"] as const) {
      const html = confirmationLetter(visit(), o(locale)).html;
      const cancel = html.indexOf(`href="${ORIGIN}/${locale}/visit/${TOKEN}"`);
      const move = html.indexOf(`href="${ORIGIN}/${locale}/visit/${TOKEN}/move"`);
      expect(cancel).toBeGreaterThan(0);
      expect(move).toBeGreaterThan(cancel);
      const between = html.slice(cancel, move);
      // no table and no row closes between the two: the outlines are the row's own cells
      expect(between).not.toContain("</table>");
      expect(between).not.toContain("</tr>");
      expect(between.match(/<td[^>]*border:1px solid/g)).toHaveLength(1);
      const row = html.slice(html.lastIndexOf("<tr>", cancel), cancel);
      expect(row).toMatch(/<td[^>]*valign="middle"[^>]*border:1px solid/);
    }
  });

  it("the weekday after «на» in Russian: среду, пятницу, субботу; the others as they are", () => {
    const on = (day: string) => visitLetter("confirmation", visit({ startsAt: new Date(at(day, "10:00")).toISOString(), endsAt: new Date(at(day, "11:00")).toISOString() }), o()).html;
    expect(on("2026-11-18")).toContain("на среду, 18 ноября");
    expect(on("2026-11-21")).toContain("на субботу, 21 ноября");
    expect(on("2026-11-17")).toContain("на вторник, 17 ноября");
    expect(on("2026-11-22")).toContain("на воскресенье, 22 ноября");
  });

  it("a special-time extra is a line of its own above the total", () => {
    const l = confirmationLetter(visit({ totalCents: 4500, extraCents: 1000 }), o("en"));
    expect(l.html).toMatch(/>Out-of-hours fee<\/td><td[^>]*>10 €<\/td>/);
    expect(l.html).toMatch(/>Total<\/td><td[^>]*>45 €<\/td>/);
  });

  it("moved: its pill, the new time in the title, the old one struck through", () => {
    const l = visitLetter("moved", visit(), { ...o(), from: { startsAt: new Date(at("2026-11-16", "12:00")).toISOString(), staffName: "Jevgeni" } });
    expect(l.html).toContain("Запись перенесена");
    expect(l.html).toContain("Ваша запись перенесена на вторник, 17 ноября, в 14:00");
    expect(l.html).toContain('Было: <span style="text-decoration:line-through;">Понедельник, 16 ноября, 12:00 · Jevgeni</span>');
    expect(l.text).toContain("Было: Понедельник, 16 ноября, 12:00 · Jevgeni");
  });

  it("cancelled: struck through in a dashed frame, «book again», the phone; no change link", () => {
    const l = visitLetter("cancelled", visit({ status: "cancelled" }), o());
    expect(l.html).toContain("Ваша запись на вторник, 17 ноября, в 14:00 отменена");
    expect(l.html).toContain("border:1px dashed");
    expect(l.html).toContain("text-decoration:line-through;\">Вторник, 17 ноября, 14:00–15:00");
    expect(l.html).toContain("Стрижка · Renat");
    expect(l.html).toContain(`href="${ORIGIN}/ru"`);
    expect(l.html).toContain("Записаться снова");
    expect(l.html).not.toContain("/visit/");
    expect(l.html).toContain("Если отмена — ошибка, позвоните нам.");
    expect(l.html).toContain('href="tel:+37255550000"');
    // with no phone there is nobody to call
    expect(visitLetter("cancelled", visit({ status: "cancelled", location: { name: "REMPIRE", address: "Mardi 1, Tallinn", phone: "" } }), o()).html).not.toContain("позвоните");
    expect(l.attachments[0].contentType).toContain("method=CANCEL");
  });

  it("the reminder: the time large on grey with the barber, one button, no calendar file", () => {
    const l = visitLetter("reminder", visit(), o("et"));
    expect(l.html).toContain("Meeldetuletus");
    expect(l.html).toContain("Peagi näeme REMPIRE&#39;is");
    expect(l.html).toMatch(/font-size:34px[^"]*">14:00–15:00/);
    expect(l.html).toContain(`href="${ORIGIN}/et/visit/${TOKEN}"`);
    expect(l.html).not.toContain("/api/ics/");
    expect(l.attachments).toEqual([]);
  });

  it("the review request: who and when, five stars and the button to the salon page's form; no client name", () => {
    for (const locale of ["ru", "et", "en"] as const) {
      const l = reviewLetter(visit({ status: "done", clientName: "Stored Name" }), { business, origin: ORIGIN, locale });
      expect(l.subject).toBe(letterSubject("review", locale));
      expect(letterSubject("review_request", locale)).toBe(l.subject);
      expect(l.html.match(new RegExp(`href="${ORIGIN}/${locale}/about#ab-reviews"`, "g"))?.length).toBe(6);
      expect(l.html.match(/star-fill\.png/g)).toHaveLength(5);
      expect(l.html).toContain("Renat");
      expect(l.html).not.toContain("Stored Name");
      expect(l.text).toContain(`${ORIGIN}/${locale}/about`);
    }
    expect(reviewLetter(visit(), { business, origin: ORIGIN, locale: "ru" }).html).toContain("Оцените визит в REMPIRE");
  });

  it("the footer: the salon, its address and its site as a link", () => {
    const l = confirmationLetter(visit({ location: { name: "REMPIRE", address: "Mardi 1, Tallinn", phone: "", website: "www.rempire.ee" } }), o());
    expect(l.html).toContain('REMPIRE · Mardi 1, Tallinn · <a href="https://www.rempire.ee"');
    expect(l.html).toContain(">www.rempire.ee</a>");
    // no phone: no phone row and no «позже по телефону»
    expect(l.html).not.toContain("tel:");
  });
});

/* «Дополнительная информация в Email»: the salon's own text in a letter of one kind. */
describe("the salon's own text in a letter", () => {
  const TOKEN = "tok_abcdefghijklmnopqrstuvwx";
  const extra = "Parking in the yard <b>free</b>.\nEnter from Mardi.\n\nMore: https://rempire.ee/kontakt.";

  it("under the details, escaped, its addresses links, its blank lines paragraphs; in the text part too", () => {
    const l = confirmationLetter(visit(), { business, origin: ORIGIN, token: TOKEN, locale: "en", extra });
    expect(l.html).toContain("Parking in the yard &lt;b&gt;free&lt;/b&gt;.<br>Enter from Mardi.</p>");
    expect(l.html).toContain('More: <a href="https://rempire.ee/kontakt" style="color:#262626;text-decoration:underline;word-break:break-all;">https://rempire.ee/kontakt</a>.</p>');
    expect(l.html).not.toContain("<b>free</b>");
    // after the details, before «how to find us»
    expect(l.html.indexOf("Parking in the yard")).toBeGreaterThan(l.html.indexOf("Booking details"));
    expect(l.html.indexOf("Parking in the yard")).toBeLessThan(l.html.indexOf("How to find us"));
    expect(l.text).toContain(extra);
  });

  it("in every kind that takes it, in each language", () => {
    for (const locale of ["ru", "et", "en"] as const) {
      const v = visit();
      for (const l of [
        visitLetter("confirmation", v, { business, origin: ORIGIN, token: TOKEN, locale, extra }),
        visitLetter("moved", v, { business, origin: ORIGIN, token: TOKEN, locale, extra }),
        visitLetter("cancelled", visit({ status: "cancelled" }), { business, origin: ORIGIN, token: TOKEN, locale, extra }),
        visitLetter("reminder", v, { business, origin: ORIGIN, token: TOKEN, locale, extra }),
        reviewLetter(v, { business, origin: ORIGIN, locale, extra }),
        noShowLetter(v, { business, origin: ORIGIN, locale, extra }),
        birthdayLetter({ locale, origin: ORIGIN, business, extra }),
      ])
        expect(l.html).toContain("Enter from Mardi.");
    }
  });

  it("none, empty or blank: nothing at all", () => {
    const none = confirmationLetter(visit(), { business, origin: ORIGIN, token: TOKEN, locale: "ru" }).html;
    expect(confirmationLetter(visit(), { business, origin: ORIGIN, token: TOKEN, locale: "ru", extra: " \n\n " }).html).toBe(none);
    expect(confirmationLetter(visit(), { business, origin: ORIGIN, token: TOKEN, locale: "ru", extra: null }).html).toBe(none);
    expect(extraBlock("")).toBe("");
    expect(richText("a\n\n\nb")).toBe(richText("a\n\nb"));
  });

  it("the page's preview swaps the mark for the text being typed", () => {
    const l = confirmationLetter(visit(), { business, origin: ORIGIN, token: TOKEN, locale: "ru", extra: EXTRA_MARK });
    expect(l.html.split(extraBlock(EXTRA_MARK))).toHaveLength(2);
    const typed = l.html.split(extraBlock(EXTRA_MARK)).join(extraBlock("Typed <i>here</i>"));
    expect(typed).toBe(confirmationLetter(visit(), { business, origin: ORIGIN, token: TOKEN, locale: "ru", extra: "Typed <i>here</i>" }).html);
    expect(l.html.split(extraBlock(EXTRA_MARK)).join(extraBlock(""))).toBe(confirmationLetter(visit(), { business, origin: ORIGIN, token: TOKEN, locale: "ru" }).html);
  });
});

/* Dim, 16.12.2026: «would be nice to be a bit more birthday like». */
describe("the birthday card", () => {
  const SUBJECT = {
    ru: "С днём рождения! 🎂 От всей команды REMPIRE",
    et: "Palju õnne sünnipäevaks! 🎂 Kogu REMPIRE'i meeskonnalt",
    en: "Happy birthday! 🎂 From all of us at REMPIRE",
  };
  const HEADING = { ru: "С днём рождения!", et: "Palju õnne sünnipäevaks!", en: "Happy birthday!" };
  const KICKER = { ru: "Сегодня ваш день", et: "Täna on sinu päev", en: "Today is your day" };
  const BOOK = { ru: "Записаться", et: "Broneeri aeg", en: "Book a visit" };
  const place = { address: "Mardi 1, Tallinn", website: "www.rempire.ee" };

  it("a festive subject, the greeting large on the lime band, in each language; the log names it the same", () => {
    for (const locale of ["ru", "et", "en"] as const) {
      const l = birthdayLetter({ locale, origin: ORIGIN, business, ...place });
      expect(l.subject).toBe(SUBJECT[locale]);
      expect(letterSubject("birthday", locale)).toBe(SUBJECT[locale]);
      expect(l.html).toContain(`<title>${esc(SUBJECT[locale])}</title>`);
      expect(l.html).toContain(`>${esc(HEADING[locale])}</h1>`);
      expect(l.html).toContain(`>${esc(KICKER[locale])}</p>`);
      expect(l.text.split("\n")[0]).toBe(HEADING[locale]);
      // the band: lime with dark text, confetti from table cells (nothing to load), one cake
      expect(l.html).toContain(`bgcolor="${LIME}" style="background-color:${LIME};border-radius:20px;`);
      expect(l.html.match(/bgcolor="#(ff4d7e|2f6bff|ff8a00|7b3ff2|060f07)" style="width:\d+px;height:\d+px;/g)!.length).toBeGreaterThanOrEqual(20);
      expect(l.html.match(/🎂/g)).toHaveLength(2); // the subject in <title>, the band
      // the frame of every letter: REMPIRE on top, then the band, the words, the one button, the footer
      const at = (s: string) => l.html.indexOf(s);
      expect(at(`${ORIGIN}/brand/rempire-logo-mail.png`)).toBeGreaterThan(0);
      expect(at(LIME)).toBeGreaterThan(at(`${ORIGIN}/brand/rempire-logo-mail.png`));
      expect(at(`href="${ORIGIN}/${locale}"`)).toBeGreaterThan(at(`>${esc(HEADING[locale])}</h1>`));
      expect(at('REMPIRE · Mardi 1, Tallinn · <a href="https://www.rempire.ee"')).toBeGreaterThan(at(`href="${ORIGIN}/${locale}"`));
      expect(l.html.match(/<a href=/g)).toHaveLength(2); // the booking page and the salon's site
      expect(l.html).toContain(`>${BOOK[locale]}</span>`);
      expect(l.text).toContain(`${BOOK[locale]}: ${ORIGIN}/${locale}`);
    }
  });

  it("warm words, signed by the team; no name (the stored one may not be his) and no offer (none was decided)", () => {
    expect(birthdayLetter({ locale: "ru", origin: ORIGIN, business }).text).toContain("Ваша команда REMPIRE");
    expect(birthdayLetter({ locale: "et", origin: ORIGIN, business }).text).toContain("Sinu REMPIRE'i meeskond");
    expect(birthdayLetter({ locale: "en", origin: ORIGIN, business }).text).toContain("The REMPIRE team");
    for (const locale of ["ru", "et", "en"] as const) {
      const l = birthdayLetter({ locale, origin: ORIGIN, business, ...place });
      // what a reader sees: the subject, the text part, the letter without its tags and its <head>
      const seen = [l.subject, l.text, l.html.replace(/<head>[\s\S]*<\/head>/, "").replace(/<[^>]+>/g, " ")].join("\n");
      expect(seen).not.toMatch(/Здравствуйте|Tere,|Hello,|Test Client/);
      expect(seen).not.toMatch(/скидк|подар|бесплат|акци|бонус|промокод|%|€|discount|gift|free|offer|voucher|bonus|promo|coupon|allahindl|kingitus|tasuta|soodus|pakkumi|boonus/i);
    }
  });
});

/* Dim, 16.12.2026: a message written on the card or to many went as bare text. */
describe("a message written by hand, in the letters' frame", () => {
  const place = { address: "Mardi 1, Tallinn", website: "www.rempire.ee" };

  it("REMPIRE on top, «Сообщение от REMPIRE», the words, the booking button, the salon's footer", () => {
    const l = messageLetter({ locale: "ru", origin: ORIGIN, text: "Ждём вас в субботу!", business, ...place });
    expect(l.subject).toBe("Сообщение от REMPIRE");
    // the text part: the salon's words alone
    expect(l.text).toBe("Ждём вас в субботу!");
    const at = (s: string) => l.html.indexOf(s);
    const order = [
      `${ORIGIN}/brand/rempire-logo-mail.png`,
      ">Сообщение от REMPIRE</h1>",
      ">Ждём вас в субботу!</p>",
      `href="${ORIGIN}/ru"`,
      ">Записаться</span>",
      ">Письмо пришло, потому что вы клиент REMPIRE.</td>",
      'REMPIRE · Mardi 1, Tallinn · <a href="https://www.rempire.ee"',
    ];
    for (const s of order) expect(at(s), s).toBeGreaterThan(0);
    expect(order.map(at)).toEqual(order.map(at).sort((a, b) => a - b));
    // the inbox preview shows the words too
    expect(l.html).toMatch(/mso-hide:all;[^>]*>Ждём вас в субботу!/);
  });

  it("the words escaped, their line breaks and blank lines kept, their addresses links", () => {
    const text = 'Hello <script>alert("x")</script>\nsecond line\n\nNew paragraph & more: https://rempire.ee/kontakt.';
    const l = messageLetter({ locale: "en", origin: ORIGIN, text, business });
    expect(l.html).not.toContain("<script>");
    expect(l.html).toContain("Hello &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;<br>second line</p>");
    expect(l.html).toContain('>New paragraph &amp; more: <a href="https://rempire.ee/kontakt"');
    expect(l.html.match(/<p style="margin:0 0 12px;/g)).toHaveLength(1);
    expect(l.text).toBe(text);
    expect(l.html).toContain(">A message from REMPIRE</h1>");
    expect(l.html).toContain(">You get this e-mail because you are a REMPIRE client.</td>");
  });

  it("the subject: the sender's own when he gave one, else «a message from REMPIRE» in the client's language", () => {
    const m = (locale: "ru" | "et" | "en", subject?: string | null) => messageLetter({ locale, origin: ORIGIN, text: "Tere!", subject, business });
    expect(m("ru").subject).toBe("Сообщение от REMPIRE");
    expect(m("et").subject).toBe("Sõnum REMPIRE'ilt");
    expect(m("et").html).toContain(">Sõnum REMPIRE&#39;ilt</h1>");
    expect(m("en", "  ").subject).toBe("A message from REMPIRE");
    expect(m("ru", null).subject).toBe("Сообщение от REMPIRE");
    const own = m("ru", "  График <b>на праздники</b> ");
    expect(own.subject).toBe("График <b>на праздники</b>");
    expect(own.html).toContain("<title>График &lt;b&gt;на праздники&lt;/b&gt;</title>");
    // the line above the words stays «Сообщение от REMPIRE»
    expect(own.html).toContain(">Сообщение от REMPIRE</h1>");
  });
});

describe("booking confirmation (A6)", () => {
  it("a booking with an e-mail queues one confirmation; a double tap does not add another", async () => {
    const i = input();
    const r = await book(query, demo.business, i, { now: NOW });
    if (!r.ok) throw new Error(r.code);
    expect(await confirmations(r.visit.id)).toEqual([{ status: "queued", recipient: "client@example.test", locale: "ru", last_error: null }]);
    const again = await book(query, demo.business, i, { now: NOW });
    expect(again.ok && again.replay).toBe(true);
    expect(await confirmations(r.visit.id)).toHaveLength(1);
  });

  it(`one address gets at most ${CONFIRMATIONS_PER_DAY} letters a day; the visits are booked anyway`, async () => {
    const times = ["10:00", "11:00", "12:00", "13:00", "14:00", "15:00"];
    const ids: string[] = [];
    for (const time of times) {
      const r = await book(query, demo.business, input({ time }), { now: NOW });
      if (!r.ok) throw new Error(`${time}: ${r.code}`);
      ids.push(r.visit.id);
    }
    const [q] = await query<{ n: number }>("select count(*)::int as n from notifications where kind = 'confirmation' and recipient = 'client@example.test'");
    expect(ids).toHaveLength(times.length);
    expect(q.n).toBe(CONFIRMATIONS_PER_DAY);
    expect(await confirmations(ids[times.length - 1])).toEqual([]);
    // a day later the address gets letters again
    const later = await book(query, demo.business, input({ time: "16:00" }), { now: NOW + 25 * 3_600_000 });
    if (!later.ok) throw new Error(later.code);
    expect(await confirmations(later.visit.id)).toHaveLength(1);
  });

  it("no e-mail, no letter", async () => {
    const r = await book(query, demo.business, input({ email: null }), { now: NOW });
    if (!r.ok) throw new Error(r.code);
    expect(await confirmations(r.visit.id)).toEqual([]);
  });

  it("sends the branded letter with its own working change link; the booking screen's link still works", async () => {
    const r = await book(query, demo.business, input({ locale: "en" }), { now: NOW });
    if (!r.ok) throw new Error(r.code);
    const res = await sendForVisit(query, r.visit.id, NOW, DEV);
    expect(res.sent).toBe(1);
    expect(await confirmations(r.visit.id)).toMatchObject([{ status: "sent" }]);

    const letter = sentToConsole[sentToConsole.length - 1];
    expect(letter.to).toBe("client@example.test");
    expect(letter.subject).toBe("You're booked at REMPIRE: 17.11, 10:00");
    expect(letter.html).toContain("REMPIRE");
    expect(letter.attachments?.[0].content).toContain("BEGIN:VEVENT");

    const token = /\/en\/visit\/([A-Za-z0-9_-]+)/.exec(letter.text)?.[1] ?? "";
    expect(token).not.toBe(r.manageToken);
    expect((await findVisit(query, demo.business.id, token))?.id).toBe(r.visit.id);
    expect((await findVisit(query, demo.business.id, r.manageToken!))?.id).toBe(r.visit.id);
    // only the hash is kept
    const [link] = await query<{ token_hash: string; purpose: string }>("select token_hash, purpose from visit_links where appointment_id = $1", [r.visit.id]);
    expect(link.purpose).toBe("email");
    expect(link.token_hash).not.toContain(token);

    // the letter's link can cancel, like the booking screen's
    expect(await cancelByClient(demo.business, token, NOW)).toBe("cancelled");
    expect(await cancelByClient(demo.business, r.manageToken!, NOW)).toBe("already");
  });

  it("a visit cancelled before the letter went gets no letter", async () => {
    const r = await book(query, demo.business, input(), { now: NOW });
    if (!r.ok) throw new Error(r.code);
    expect(await cancelByClient(demo.business, r.manageToken!, NOW)).toBe("cancelled");
    const res = await sendForVisit(query, r.visit.id, NOW, DEV);
    expect(res).toMatchObject({ sent: 0, skipped: 1 });
    expect(await confirmations(r.visit.id)).toMatchObject([{ status: "skipped", last_error: "visit cancelled" }]);
    expect(sentToConsole).toHaveLength(0);
  });

  it("with no e-mail provider in production the row waits; the cron sends it once there is one", async () => {
    const r = await book(query, demo.business, input(), { now: NOW });
    if (!r.ok) throw new Error(r.code);
    expect(await sendForVisit(query, r.visit.id, NOW, PROD)).toMatchObject({ sent: 0, skipped: 0 });
    expect(await confirmations(r.visit.id)).toMatchObject([{ status: "queued" }]);
    const run = await runOutbox(query, NOW + 60_000, DEV);
    expect(run.sent).toBe(1);
    expect(await confirmations(r.visit.id)).toMatchObject([{ status: "sent" }]);
  });

  it("sendForVisit touches only its own visit", async () => {
    const a = await book(query, demo.business, input({ time: "10:00" }), { now: NOW });
    const b = await book(query, demo.business, input({ time: "12:00", phone: "+372 5555 0102" }), { now: NOW });
    if (!a.ok || !b.ok) throw new Error("booking failed");
    await sendForVisit(query, a.visit.id, NOW, DEV);
    expect(await confirmations(a.visit.id)).toMatchObject([{ status: "sent" }]);
    expect(await confirmations(b.visit.id)).toMatchObject([{ status: "queued" }]);
  });
});

/*
 * Round 19 (Dim's decision page, 12.12.2026): the greeting by name, «how
 * soon» in the reminder, the barber's portrait, the salon's e-mail under
 * the phone. The subjects stay as they were.
 */
describe("round 19: the greeting by name", () => {
  const TOKEN = "tok_abcdefghijklmnopqrstuvwx";
  const o = (locale: "ru" | "et" | "en", greetName?: string | null) => ({ business, origin: ORIGIN, token: TOKEN, locale, greetName });
  const HELLO = { ru: "Здравствуйте, Test Client!", et: "Tere, Test Client!", en: "Hello, Test Client!" };

  it("the confirmation and the reminder greet by the name handed over, above the title, in each language", () => {
    for (const locale of ["ru", "et", "en"] as const) {
      for (const kind of ["confirmation", "reminder"] as const) {
        const l = visitLetter(kind, visit(), o(locale, "Test Client"));
        expect(l.html, `${kind} ${locale}`).toContain(`>${HELLO[locale]}</p>`);
        expect(l.html.indexOf(HELLO[locale])).toBeLessThan(l.html.indexOf("<h1"));
        expect(l.text.split("\n")[0]).toBe(HELLO[locale]);
        // the subject is the one of before, with no name in it
        expect(l.subject).toBe(visitLetter(kind, visit(), o(locale)).subject);
        expect(l.subject).not.toContain("Test Client");
      }
    }
  });

  it("no name handed over: the letter of before, with no greeting and no name", () => {
    for (const locale of ["ru", "et", "en"] as const) {
      for (const greet of [undefined, null, "", "   "]) {
        const l = visitLetter("confirmation", visit({ clientName: "Stored Name" }), o(locale, greet));
        expect(l.html).not.toMatch(/Здравствуйте|Tere,|Hello,/);
        expect(l.html).not.toContain("Stored Name");
        expect(l.text).not.toContain("Stored Name");
        expect(l.html).toContain('<h1 class="h1" style="margin:12px 0 0;');
      }
    }
  });

  it("only those two kinds greet; the name is escaped and kept to one short line", () => {
    const from = { startsAt: new Date(at("2026-11-16", "12:00")).toISOString(), staffName: "Jevgeni" };
    expect(visitLetter("moved", visit(), { ...o("ru", "Test Client"), from }).html).not.toContain("Test Client");
    expect(visitLetter("cancelled", visit({ status: "cancelled" }), o("ru", "Test Client")).html).not.toContain("Test Client");
    const l = visitLetter("reminder", visit(), o("en", '  <b>Test</b>\n "Client"  '));
    expect(l.html).toContain("Hello, &lt;b&gt;Test&lt;/b&gt; &quot;Client&quot;!");
    expect(l.html).not.toContain("<b>Test</b>");
    expect(visitLetter("confirmation", visit(), o("en", "x".repeat(200))).text.split("\n")[0]).toBe(`Hello, ${"x".repeat(60)}!`);
  });
});

describe("round 19: how soon the visit is", () => {
  it("the four leads of the booking form, in three languages", () => {
    expect([60, 120, 180, 1440].map((m) => howSoon(m, "ru"))).toEqual(["через 1 час", "через 2 часа", "через 3 часа", "завтра"]);
    expect([60, 120, 180, 1440].map((m) => howSoon(m, "et"))).toEqual(["1 tunni pärast", "2 tunni pärast", "3 tunni pärast", "homme"]);
    expect([60, 120, 180, 1440].map((m) => howSoon(m, "en"))).toEqual(["in 1 hour", "in 2 hours", "in 3 hours", "tomorrow"]);
  });

  it("any other lead the salon set: hours under a day, days above, with the right plural forms", () => {
    // Russian: 1 час, 2–4 часа, 5–20 часов, 21 час, 22 часа
    expect([240, 300, 660, 720, 1260, 1320].map((m) => howSoon(m, "ru"))).toEqual(["через 4 часа", "через 5 часов", "через 11 часов", "через 12 часов", "через 21 час", "через 22 часа"]);
    expect([2880, 7200, 30240].map((m) => howSoon(m, "ru"))).toEqual(["через 2 дня", "через 5 дней", "через 21 день"]);
    expect([1, 2, 5, 30, 51].map((m) => howSoon(m, "ru"))).toEqual(["через 1 минуту", "через 2 минуты", "через 5 минут", "через 30 минут", "через 51 минуту"]);
    expect(howSoon(90, "ru")).toBe("через 1 ч 30 мин");
    expect(howSoon(1500, "ru")).toBe("через 25 часов");

    expect([30, 720, 2880, 90].map((m) => howSoon(m, "et"))).toEqual(["30 minuti pärast", "12 tunni pärast", "2 päeva pärast", "1 h 30 min pärast"]);
    expect([1, 30, 720, 2880, 90].map((m) => howSoon(m, "en"))).toEqual(["in 1 minute", "in 30 minutes", "in 12 hours", "in 2 days", "in 1 h 30 min"]);
  });

  it("no lead, or not a lead at all: no words", () => {
    for (const bad of [null, undefined, 0, -60, Number.NaN, Number.POSITIVE_INFINITY, "120" as unknown as number]) expect(howSoon(bad, "ru")).toBe("");
  });

  it("the reminder's title says it, from the salon's lead for the letter; the subject and the date stay", () => {
    const TOKEN = "tok_abcdefghijklmnopqrstuvwx";
    // the lead the client picked for the SMS (reminderMin) says only that there is a reminder
    const letter = (locale: "ru" | "et" | "en", min = 720, reminderMin: number | null = 120) =>
      visitLetter("reminder", visit({ reminderMin }), { business: { ...business, settings: { ...business.settings, reminder_email_min: min } }, origin: ORIGIN, token: TOKEN, locale });
    expect(visitLetter("reminder", visit({ reminderMin: 60 }), { business, origin: ORIGIN, token: TOKEN, locale: "ru" }).html).toContain("Ваш визит в\u00a0REMPIRE через 12 часов</h1>");
    expect(letter("ru").html).toContain("Ваш визит в\u00a0REMPIRE через 12 часов</h1>");
    expect(letter("ru", 1440).html).toContain("Ваш визит в\u00a0REMPIRE завтра</h1>");
    expect(letter("et").html).toContain("Näeme REMPIRE&#39;is 12 tunni pärast</h1>");
    expect(letter("et", 1440).html).toContain("Näeme REMPIRE&#39;is homme</h1>");
    expect(letter("en", 60).html).toContain("Your visit to REMPIRE is in 1 hour</h1>");
    expect(letter("en", 1440).html).toContain("Your visit to REMPIRE is tomorrow</h1>");
    expect(letter("en").text).toContain("Your visit to REMPIRE is in 12 hours");
    // our date style and the subject are untouched
    expect(letter("ru").subject).toBe("Напоминание о записи в REMPIRE: 17.11, 14:00");
    expect(letter("et").subject).toBe("Meeldetuletus: REMPIRE 17.11 kell 14:00");
    expect(letter("en").subject).toBe("Reminder: your REMPIRE visit on 17.11 at 14:00");
    expect(letter("ru").html).toContain("Вторник, 17 ноября");
    // a visit booked with no reminder: the plain title of before
    expect(letter("ru", 720, null).html).toContain("Скоро ваш визит в\u00a0REMPIRE</h1>");
    expect(letter("en", 720, null).html).toContain("Your visit to REMPIRE is coming up</h1>");
  });

  it("a reminder that goes out much later than planned keeps the plain title; the other kinds never say it", () => {
    const TOKEN = "tok_abcdefghijklmnopqrstuvwx";
    const o = (now: number, min = 720) => ({ business: { ...business, settings: { ...business.settings, reminder_email_min: min } }, origin: ORIGIN, token: TOKEN, locale: "en" as const, now });
    const v = visit({ reminderMin: 120 });
    // the visit is at 14:00. On time, and a little late: «in 12 hours»
    expect(visitLetter("reminder", v, o(at(TUE, "02:00"))).html).toContain("is in 12 hours</h1>");
    expect(visitLetter("reminder", v, o(at(TUE, "03:00"))).html).toContain("is in 12 hours</h1>");
    // five hours before the visit: not «in 12 hours» any more
    expect(visitLetter("reminder", v, o(at(TUE, "09:00"))).html).toContain("is coming up</h1>");
    expect(visitLetter("confirmation", v, o(at(TUE, "02:00"))).html).not.toContain("in 12 hours");

    // «tomorrow» only while the visit's day is the next one on the salon's clock
    const late = visit({ reminderMin: 120, startsAt: new Date(at(TUE, "23:00")).toISOString(), endsAt: new Date(at(TUE, "23:30")).toISOString() });
    expect(visitLetter("reminder", late, o(at("2026-11-16", "23:00"), 1440)).html).toContain("is tomorrow</h1>");
    expect(visitLetter("reminder", late, o(at("2026-11-16", "23:50"), 1440)).html).toContain("is tomorrow</h1>");
    // an hour and a half late: it is the visit's own day already
    expect(visitLetter("reminder", late, o(at(TUE, "00:30"), 1440)).html).toContain("is coming up</h1>");
  });
});

describe("round 19: the barber's portrait", () => {
  const TOKEN = "tok_abcdefghijklmnopqrstuvwx";
  const o = { business, origin: ORIGIN, token: TOKEN, locale: "ru" as const };
  const round = (src: string) => `<img src="${src}" width="44" height="44" alt="R" style="display:block;width:44px;height:44px;border:0;outline:none;border-radius:22px;object-fit:cover;`;
  const letterCircle = /<span style="[^"]*">R<\/span>/;

  it("an address a mail client can load: https as it is, the app's own path on the app's address; else none", () => {
    expect(photoSrc(ORIGIN, "https://cdn.example.test/staff/renat.jpg")).toBe("https://cdn.example.test/staff/renat.jpg");
    expect(photoSrc(ORIGIN, "/api/staff-photo/abc123")).toBe(`${ORIGIN}/api/staff-photo/abc123`);
    expect(photoSrc(`${ORIGIN}/`, " /barbers/renat.webp ")).toBe(`${ORIGIN}/barbers/renat.webp`);
    // a local run has no https address: the letter keeps the initial
    expect(photoSrc("http://localhost:3420", "/barbers/renat.webp")).toBeNull();
    for (const bad of [null, undefined, "", "   ", "http://cdn.example.test/a.jpg", "//cdn.example.test/a.jpg", "data:image/png;base64,AAAA", "javascript:alert(1)", "barbers/renat.webp", 'https://cdn.example.test/a.jpg" onerror="x', "https://cdn.example.test/a b.jpg", "https://cdn.example.test/<a>.jpg", "https://cdn.example.test"]) {
      expect(photoSrc(ORIGIN, bad), String(bad)).toBeNull();
    }
  });

  it("with a portrait: a round 44 px picture beside the name and the role, in the confirmation and in the reminder", () => {
    const v = visit({ staffName: "Renat Demo", staffPhoto: "/api/staff-photo/abc123" });
    const conf = confirmationLetter(v, o);
    expect(conf.html).toContain(round(`${ORIGIN}/api/staff-photo/abc123`));
    expect(conf.html).not.toMatch(letterCircle);
    expect(conf.html).toMatch(/>Renat Demo<\/div><div[^>]*>Барбер<\/div>/);
    const rem = visitLetter("reminder", v, o);
    expect(rem.html).toContain(round(`${ORIGIN}/api/staff-photo/abc123`));
    expect(rem.html).toMatch(/>Renat Demo<\/div><div[^>]*>Барбер<\/div>/);
    // an https address of another host goes as it is
    expect(visitLetter("reminder", visit({ staffPhoto: "https://cdn.example.test/r.jpg" }), o).html).toContain(round("https://cdn.example.test/r.jpg"));
    // the review request and the invitation after a no-show show him too
    expect(reviewLetter(visit({ status: "done", staffPhoto: "/api/staff-photo/abc123" }), { business, origin: ORIGIN, locale: "ru" }).html).toContain(round(`${ORIGIN}/api/staff-photo/abc123`));
  });

  it("no portrait, or one a mail client cannot load: the letter circle of before", () => {
    for (const staffPhoto of [undefined, null, "", "http://cdn.example.test/r.jpg", "data:image/png;base64,AAAA"]) {
      const conf = confirmationLetter(visit({ staffPhoto }), o);
      expect(conf.html, String(staffPhoto)).toMatch(letterCircle);
      expect(conf.html).not.toContain('width="44" height="44" alt="R"');
      expect(visitLetter("reminder", visit({ staffPhoto }), o).html).toMatch(letterCircle);
    }
    // a local run: the app's own path has no https address
    expect(confirmationLetter(visit({ staffPhoto: "/barbers/renat.webp" }), { ...o, origin: "http://localhost:3420" }).html).toMatch(letterCircle);
  });
});

describe("round 19: the salon's e-mail in «how to find us»", () => {
  const TOKEN = "tok_abcdefghijklmnopqrstuvwx";
  const o = (locale: "ru" | "et" | "en" = "ru") => ({ business, origin: ORIGIN, token: TOKEN, locale });
  const withMail = (email: string) => visit({ location: { name: "REMPIRE", address: "Mardi 1, Tallinn", phone: "+372 5555 0000", email } });

  it("under the phone, as a mailto: link with its own icon; in the text part too; in each language", () => {
    for (const [locale, label] of [["ru", "E-mail"], ["et", "E-post"], ["en", "E-mail"]] as const) {
      for (const kind of ["confirmation", "reminder", "moved"] as const) {
        const l = visitLetter(kind, withMail("salon@example.test"), { ...o(locale), from: { startsAt: new Date(at("2026-11-16", "12:00")).toISOString(), staffName: "Jevgeni" } });
        expect(l.html, `${kind} ${locale}`).toContain('href="mailto:salon@example.test"');
        expect(l.html).toContain(">salon@example.test</div>");
        expect(l.html).toContain(`${ORIGIN}/mail/mail.png`);
        // the map, then the phone, then the e-mail
        expect(l.html).toMatch(/google\.com\/maps[\s\S]*href="tel:\+37255550000"[\s\S]*href="mailto:salon@example\.test"/);
        expect(l.text).toContain(`${label}: salon@example.test`);
      }
    }
    // the icon is a file the app serves
    expect(existsSync("public/mail/mail.png")).toBe(true);
  });

  it("no e-mail set: the line is left out", () => {
    for (const v of [visit(), withMail(""), withMail("   ")]) {
      for (const kind of ["confirmation", "reminder"] as const) {
        const l = visitLetter(kind, v, o());
        expect(l.html).not.toContain("mailto:");
        expect(l.html).not.toContain("/mail/mail.png");
        expect(l.text).not.toMatch(/E-mail:/);
      }
    }
  });

  it("only one plain address ever becomes a link; a cancelled visit's letter has none", () => {
    for (const bad of ["not an address", "a@b", "salon@example.test?subject=x", "a@example.test,b@example.test", 'x"@example.test', "salon@example.test&cc=y@example.test", "<salon@example.test>"]) {
      expect(confirmationLetter(withMail(bad), o()).html, bad).not.toContain("mailto:");
    }
    expect(visitLetter("cancelled", { ...withMail("salon@example.test"), status: "cancelled" }, o()).html).not.toContain("mailto:");
  });
});

describe("21.12.2026: a chat with the salon's Instagram in «how to find us»", () => {
  const TOKEN = "tok_abcdefghijklmnopqrstuvwx";
  const o = (locale: "ru" | "et" | "en" = "ru") => ({ business, origin: ORIGIN, token: TOKEN, locale });
  const withInsta = (instagram: string, email = "") => visit({ location: { name: "REMPIRE", address: "Mardi 1, Tallinn", phone: "+372 5555 0000", email, instagram } });

  it("under the phone, a link to the chat with its own icon; in the text part too; in each language", () => {
    for (const [locale, label] of [["ru", "Написать нам в Instagram"], ["et", "Kirjuta meile Instagramis"], ["en", "Message us on Instagram"]] as const) {
      for (const kind of ["confirmation", "reminder", "moved"] as const) {
        const l = visitLetter(kind, withInsta("https://www.instagram.com/rempire.official/"), { ...o(locale), from: { startsAt: new Date(at("2026-11-16", "12:00")).toISOString(), staffName: "Jevgeni" } });
        expect(l.html, `${kind} ${locale}`).toMatch(/google\.com\/maps[\s\S]*href="tel:\+37255550000"[\s\S]*href="https:\/\/ig\.me\/m\/rempire\.official"/);
        expect(l.html).toContain(`>${label}</div>`);
        expect(l.html).toContain(">@rempire.official</div>");
        expect(l.html).toContain(`${ORIGIN}/mail/chat.png`);
        expect(l.text).toContain(`${label}: https://ig.me/m/rempire.official`);
      }
    }
    expect(existsSync("public/mail/chat.png")).toBe(true);
  });

  it("a real e-mail stays above it; no Instagram, or none that names an account: no row", () => {
    const both = confirmationLetter(withInsta("@rempire.official", "salon@example.test"), o("en"));
    expect(both.html).toMatch(/href="mailto:salon@example\.test"[\s\S]*href="https:\/\/ig\.me\/m\/rempire\.official"/);
    for (const v of [visit(), withInsta(""), withInsta("https://www.instagram.com/p/C0abc/")]) {
      const l = confirmationLetter(v, o());
      expect(l.html).not.toContain("ig.me/");
      expect(l.html).not.toContain("/mail/chat.png");
      expect(l.text).not.toContain("Instagram");
    }
  });

  it("a cancelled visit's letter has none", () => {
    const l = visitLetter("cancelled", { ...withInsta("rempire.official"), status: "cancelled" }, o());
    expect(l.html).not.toContain("ig.me/");
    expect(l.text).not.toContain("ig.me/");
  });
});

/* Who is greeted: src/lib/outbox.ts greetingName. The card's name belongs to the phone. */
describe("round 19: the greeting through the outbox", () => {
  const letterTo = (to: string) => sentToConsole.filter((l) => l.to === to).at(-1)!;

  it("a new client is greeted by the name just typed, in the confirmation and in the reminder", async () => {
    // the salon's Instagram, as REMPIRE's has it (032); the demo seed sets none
    await query("update locations set instagram = $2 where business_id = $1", [demo.business.id, "https://www.instagram.com/rempire.official/"]);
    const r = await book(query, demo.business, input({ name: "Test Client", locale: "en" }), { now: NOW });
    if (!r.ok) throw new Error(r.code);
    await sendForVisit(query, r.visit.id, NOW, DEV);
    await query("update locations set instagram = '' where business_id = $1", [demo.business.id]);
    const conf = letterTo("client@example.test");
    expect(conf.subject).toBe("You're booked at REMPIRE: 17.11, 10:00");
    expect(conf.html).toContain(">Hello, Test Client!</p>");
    expect(conf.text.split("\n")[0]).toBe("Hello, Test Client!");
    // a question: a chat with the salon's Instagram under the phone (Dim, 21.12.2026); no e-mail, the
    // one from Altegio never existed (063)
    expect(conf.html).toMatch(/href="tel:[^"]+"[\s\S]*href="https:\/\/ig\.me\/m\/rempire\.official"/);
    expect(conf.html).toContain(">Message us on Instagram</div>");
    expect(conf.html).toContain("@rempire.official");
    expect(conf.html).not.toContain("mailto:");
    expect(conf.text).toContain("Message us on Instagram: https://ig.me/m/rempire.official");
    expect(conf.text).not.toContain("E-mail:");

    // the reminder letter, 12 hours before 10:00, with the SMS an hour before
    await query("update appointments set reminder_min = 60 where id = $1", [r.visit.id]);
    expect(await planEmailReminders(query, NOW)).toEqual({ added: 1, cancelled: 0 });
    sentToConsole.length = 0;
    await runOutbox(query, at("2026-11-16", "22:00"), DEV);
    const rem = letterTo("client@example.test");
    expect(rem.subject).toBe("Reminder: your REMPIRE visit on 17.11 at 10:00");
    expect(rem.html).toContain(">Hello, Test Client!</p>");
    expect(rem.html).toContain("Your visit to REMPIRE is in 12 hours</h1>");
  });

  it("a stranger who books with someone's phone is never told whose number it is", async () => {
    // two cards from before: one with no address, one with its own
    await query(
      `insert into clients (business_id, name, phone_e164, email, created_at) values
         ($1, 'Stored Name', '+37255550191', null, now() - interval '30 days'),
         ($1, 'Other Stored', '+37255550192', 'owner-of-card@example.test', now() - interval '30 days')`,
      [demo.business.id],
    );
    const a = await book(query, demo.business, input({ name: "Typed Name", phone: "+372 5555 0191", email: "stranger@example.test", time: "10:00" }), { now: NOW });
    const b = await book(query, demo.business, input({ name: "Typed Name", phone: "+372 5555 0192", email: "stranger2@example.test", time: "12:00" }), { now: NOW });
    if (!a.ok || !b.ok) throw new Error("booking failed");
    await sendForVisit(query, a.visit.id, NOW, DEV);
    await sendForVisit(query, b.visit.id, NOW, DEV);
    for (const to of ["stranger@example.test", "stranger2@example.test"]) {
      const l = letterTo(to);
      expect(l.html, to).not.toMatch(/Здравствуйте|Stored|Typed Name/);
      expect(l.text).not.toMatch(/Здравствуйте|Stored|Typed Name/);
      expect(l.html).toContain("Вы записаны на вторник, 17 ноября");
    }
  });

  it("a returning client is greeted once the address is known to be his: a letter to it for a visit that took place", async () => {
    const first = await book(query, demo.business, input({ name: "Test Client", time: "10:00" }), { now: NOW });
    if (!first.ok) throw new Error(first.code);
    await sendForVisit(query, first.visit.id, NOW, DEV);
    // the card is a day old by now
    await query("update clients set created_at = created_at - interval '1 day' where phone_e164 = '+37255550101'");

    // the same phone and address again, the first visit still ahead: not proven yet
    sentToConsole.length = 0;
    const second = await book(query, demo.business, input({ name: "Typed Again", time: "12:00" }), { now: NOW });
    if (!second.ok) throw new Error(second.code);
    await sendForVisit(query, second.visit.id, NOW, DEV);
    expect(letterTo("client@example.test").html).not.toMatch(/Здравствуйте|Test Client|Typed Again/);

    // the first visit took place: the card's name, never the one typed now
    await query("update appointments set status = 'done' where id = $1", [first.visit.id]);
    sentToConsole.length = 0;
    const third = await book(query, demo.business, input({ name: "Typed Again", time: "14:00" }), { now: NOW });
    if (!third.ok) throw new Error(third.code);
    await sendForVisit(query, third.visit.id, NOW, DEV);
    const l = letterTo("client@example.test");
    expect(l.html).toContain(">Здравствуйте, Test Client!</p>");
    expect(l.html).not.toContain("Typed Again");

    // another address on the same phone: no greeting
    sentToConsole.length = 0;
    const fourth = await book(query, demo.business, input({ name: "Typed Again", email: "elsewhere@example.test", time: "16:00" }), { now: NOW });
    if (!fourth.ok) throw new Error(fourth.code);
    await sendForVisit(query, fourth.visit.id, NOW, DEV);
    expect(letterTo("elsewhere@example.test").html).not.toMatch(/Здравствуйте|Test Client/);
  });

  it("a name that is a phone number, and an anonymised client: no greeting", async () => {
    const r = await book(query, demo.business, input({ name: "+372 5555 0101" }), { now: NOW });
    if (!r.ok) throw new Error(r.code);
    await sendForVisit(query, r.visit.id, NOW, DEV);
    expect(letterTo("client@example.test").html).not.toMatch(/Здравствуйте|5555 0101!/);

    // a card anonymised before the letter went: its name is gone from the letters too
    const s = await book(query, demo.business, input({ name: "Test Client", phone: "+372 5555 0103", email: "anon@example.test", time: "12:00" }), { now: NOW });
    if (!s.ok) throw new Error(s.code);
    await query("update clients set anonymised_at = now(), name = '—', phone_e164 = null, email = null where phone_e164 = '+37255550103'");
    await sendForVisit(query, s.visit.id, NOW, DEV);
    const l = letterTo("anon@example.test");
    expect(l.html).toContain("Вы записаны на вторник, 17 ноября");
    expect(l.html).not.toMatch(/Здравствуйте|Test Client/);
  });

  it("the letter is from the salon by name, not from a bare address", async () => {
    const env = { ...DEV, EMAIL_FROM: "noreply@example.test" };
    const r = await book(query, demo.business, input(), { now: NOW });
    if (!r.ok) throw new Error(r.code);
    await sendForVisit(query, r.visit.id, NOW, env);
    expect(letterTo("client@example.test").from).toBe("REMPIRE <noreply@example.test>");

    // the name in front is the business's own, quoted where it must be
    await query("update businesses set name = 'Salon, Test' where id = $1", [demo.business.id]);
    const again = await book(query, demo.business, input({ phone: "+372 5555 0102", email: "second@example.test", time: "12:00" }), { now: NOW });
    if (!again.ok) throw new Error(again.code);
    await sendForVisit(query, again.visit.id, NOW, env);
    expect(letterTo("second@example.test").from).toBe('"Salon, Test" <noreply@example.test>');
  });
  it("no online cut-off: the phone line stands alone, never «After that, please call» with nothing before it (Dim, 17.12)", () => {
    const open = { ...business, settings: { ...business.settings, cancel_cutoff_min: 0 } } as typeof business;
    for (const kind of ["reminder", "confirmation"] as const) {
      const en = kind === "confirmation" ? confirmationLetter(visit(), { business: open, origin: ORIGIN, token: "tok_abcdefghijklmnopqrstuvwx", locale: "en" }) : visitLetter("reminder", visit(), { business: open, origin: ORIGIN, token: "tok_abcdefghijklmnopqrstuvwx", locale: "en" });
      expect(en.text).not.toContain("After that");
      expect(en.html).not.toContain("After that");
      expect(en.text).toContain("Questions? Call +372 5555 0000.");
      const ru = visitLetter(kind, visit(), { business: open, origin: ORIGIN, token: "tok_abcdefghijklmnopqrstuvwx", locale: "ru" });
      expect(ru.text).not.toContain("Позже");
      expect(ru.text).toContain("Вопросы — по телефону +372 5555 0000.");
    }
    // with a cut-off the pair stays as it was
    const cut = confirmationLetter(visit(), { business, origin: ORIGIN, token: "tok_abcdefghijklmnopqrstuvwx", locale: "en" });
    expect(cut.text).toContain("up to 24 h before your visit");
    expect(cut.text).toContain("After that, please call +372 5555 0000.");
  });
});
