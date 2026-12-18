import { describe, expect, it } from "vitest";
import { COPY } from "@/app/admin/copy";
import { STAFF_SECTIONS, staffCopy } from "@/app/admin/staff-words";
import { brandOf, REMPIRE_BRAND, STAFF_WORDS } from "@/lib/brand";

/**
 * «Сотрудники» in the open business's words (src/app/admin/staff-words.ts):
 * a tattoo studio's list is «Тату-мастера», never «Барберы»; REMPIRE's
 * words are the very same object as written.
 */
const studio = brandOf({ slug: "naidis-ink", name: "Näidis Ink", kind: "tattoo" });

/** Every string in a section, functions called with a sample argument. */
const strings = (v: unknown): string[] => {
  if (typeof v === "string") return [v];
  if (typeof v === "function") {
    try {
      return strings((v as (...a: unknown[]) => unknown)("1", "2", "3"));
    } catch {
      return [];
    }
  }
  if (Array.isArray(v)) return v.flatMap(strings);
  if (v && typeof v === "object") return Object.values(v).flatMap(strings);
  return [];
};

describe("staff words", () => {
  it("REMPIRE: the words as written, untouched", () => {
    for (const lang of ["ru", "et", "en"] as const) {
      expect(staffCopy(COPY[lang], REMPIRE_BRAND)).toBe(COPY[lang]);
      expect(staffCopy(COPY[lang], null)).toBe(COPY[lang]);
    }
  });

  it("a tattoo studio: its staff word in the list's title and the card's back link", () => {
    expect(staffCopy(COPY.ru, studio).staff.title).toBe(STAFF_WORDS.tattoo.ru.many);
    expect(staffCopy(COPY.en, studio).staff.title).toBe(STAFF_WORDS.tattoo.en.many);
    expect(staffCopy(COPY.et, studio).staff.title).toBe(STAFF_WORDS.tattoo.et.many);
  });

  it("a tattoo studio: no «барбер» and no REMPIRE left in the staff pages' sections", () => {
    for (const lang of ["ru", "et", "en"] as const) {
      const A = staffCopy(COPY[lang], studio);
      for (const k of STAFF_SECTIONS) {
        const left = strings(A[k]).filter((s) => /барбер|barber|rempire/i.test(s));
        expect(left, `${lang}.${k}`).toEqual([]);
      }
    }
  });

  it("the rest of the admin keeps its words", () => {
    const A = staffCopy(COPY.ru, studio);
    expect(A.noDb).toBe(COPY.ru.noDb);
    expect(A.pick).toBe(COPY.ru.pick);
  });
});
