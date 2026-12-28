import { describe, expect, it } from "vitest";
import { EDIT_WORDS, lengthText } from "@/app/admin/(app)/edit-words";
import { COPY } from "@/app/admin/copy";

/** «Изменить запись» says a length as the rest of the app does: «1 ч», «1 t», «1 h». */
describe("the words of «Изменить запись»", () => {
  it("the hour's sign is the app's own in every language", () => {
    for (const lang of ["ru", "et", "en"] as const) expect(EDIT_WORDS[lang].h, lang).toBe(COPY[lang].h);
    expect(lengthText(EDIT_WORDS.et, 75)).toBe("1 t 15 min");
    expect(lengthText(EDIT_WORDS.en, 75)).toBe("1 h 15 min");
    expect(lengthText(EDIT_WORDS.ru, 75)).toBe("1 ч 15 мин");
  });
});
