/**
 * «Изменения данных»: what a row says to a person (changes/shown.ts). No inner
 * id, no raw key and no structure as code reaches the page; what did not change
 * has no line. Fake values only.
 */
import { describe, expect, it } from "vitest";
import { COPY } from "@/app/admin/copy";
import { fieldName, shownFields, valueText, type ShownWords } from "@/app/admin/(app)/changes/shown";
import { changeFields } from "@/lib/admin/change-log";

const ID = "0b8f4d5e-1111-4222-8333-444455556666";
const words = (lang: "ru" | "et" | "en" = "ru"): ShownWords => ({ A: COPY[lang], when: (ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " "), day: (iso) => iso.split("-").reverse().join(".") });
/** The row's lines, as «name: before → after». */
const lines = (before: unknown, after: unknown, lang: "ru" | "et" | "en" = "ru") => {
  const w = words(lang);
  return shownFields(changeFields(before, after, new Map(), true)).map((f) => `${fieldName(f, w)}: ${[f.before, f.after].filter((v) => v !== null).map((v) => valueText(f.key, v, w)).join(" → ")}`);
};

describe("a change in plain words", () => {
  it("a visit made longer: only what changed, in minutes and services", () => {
    expect(
      lines(
        { staff_id: ID, starts_at: "2026-12-28T10:00:00.000Z", total_cents: 4000, minutes: 60, lines: [{ id: ID, minutes: 60, cents: 4000 }] },
        { staff_id: ID, starts_at: "2026-12-28T10:00:00.000Z", total_cents: 5500, forced: false, minutes: 75, lines: [{ id: ID, minutes: 60, cents: 4000 }, { id: ID, minutes: 15, cents: 1500 }] },
      ),
    ).toEqual(["Сумма: 40 € → 55 €", "Длительность: 1 ч → 1 ч 15 мин", "Услуги: 1 ч · 40 € → 1 ч · 40 €, 15 мин · 15 €", "Вне графика: Нет"]);
  });

  it("the schedule, the hours and the settings", () => {
    expect(lines(null, { via: "cells", days: 13, from: "2027-01-03", to: "2027-01-31", kinds: ["off", "work"] })).toEqual(["Как: Выбранные дни", "Дней: 13", "С: 03.01.2027", "По: 31.01.2027", "Отмечено: Выходной, Рабочий день"]);
    expect(lines(null, { "1": [["10:00", "14:00"], ["15:00", "19:00"]], "7": [] })).toEqual(["Понедельник: 10:00–14:00, 15:00–19:00", "Воскресенье: Выходной"]);
    expect(lines({ commission_bp: 1700, commission_basis: "gross-list", billing_day: 1 }, { commission_bp: 1500, commission_basis: "gross-list", billing_day: 1 })).toEqual(["Процент с продаж: 17 % → 15 %"]);
    expect(lines(null, { bp: 1500, percent: "15", validFrom: "2027-01-01" })).toEqual(["Процент: 15", "Действует с: 01.01.2027"]);
  });

  it("a sale, a price, a request, a login's rights", () => {
    expect(lines(null, { sale: "s_0d91tZxPp9qy9crd", mode: "client", productId: "a-shampoo", variant: "250 мл", qty: 1, unitCents: 1290 })).toEqual(["Кому: Клиенту", "Вариант: 250 мл", "Кол-во: 1", "Цена за штуку: 12.90 €"]);
    expect(lines(null, { price: 4000, priceMax: null })).toEqual(["Цена: 40 €", "Цена до: —"]);
    expect(lines(null, { staff_id: ID, kind: "hours", days: { "1": [["10:00", "19:00"]], "2": [] } })).toEqual(["Вид: Часы работы", "Часы работы: Понедельник: 10:00–19:00"]);
    expect(lines({ preset: "AD", role: "admin" }, { preset: "RC", role: "admin", on: ["clients.export"], off: [], values: {} })).toEqual(["Набор прав: Администратор → Ресепшн", "Включено: Выгружать список клиентов", "Выключено: —", "Значения: —"]);
  });

  it("no raw key, id or code for anything the app logs, in all three languages", () => {
    const all = {
      staff_id: ID, fromStaffId: ID, starts_at: "2026-12-28T10:00:00.000Z", from: 1798450000000, to: 1798453600000, extra_cents: 500, extra_pct: 20, extraPct: 20, extraCents: 100, weeks: 4, action: "add", offKind: "sick",
      service: { ru: "Стрижка", et: "Lõikus", en: "Haircut" }, serviceId: ID, fromCents: 1, toCents: 2, fromMin: 30, toMin: 45, spans: [[1798450000000, 1798453600000]], request: ID, request_id: ID, by: "answer",
      online: true, price: 100, priceMax: 200, priceCents: 300, durationMin: 30, category: ID, business_id: ID, lineId: ID, minus: ID, batch: "x", letter: "x", pending: 1, reached: 2, parts: 3, bulk: true, ref: "A1", copyOf: ID,
      commission_bp: 1500, commission_basis: "net-paid", billing_day: 1, schedule_until: "2027-01-31", via: "journal-add", vatMode: "none", mode: "self", year: 2027, last: 429, days: 3, kinds: ["vacation"], lines: 2,
    };
    for (const lang of ["ru", "et", "en"] as const) {
      const w = words(lang);
      for (const f of shownFields(changeFields(null, all, new Map(), true))) {
        const name = fieldName(f, w);
        const text = valueText(f.key, f.after, w);
        expect(name, `${lang} ${f.key}`).not.toBe(f.key);
        expect(name, `${lang} ${f.key}`).not.toMatch(/_|[a-z][A-Z]/);
        expect(text, `${lang} ${f.key}`).not.toMatch(/[{}[\]"]|[0-9a-f]{8}-[0-9a-f]{4}|_|journal-|net-/);
      }
    }
  });
});
