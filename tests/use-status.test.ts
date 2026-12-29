/**
 * A status pressed on a visit shows at once and is written behind it
 * (use-status.ts; Dim, 29.12.2026): the last one pressed counts, and one
 * the server refused goes back to what was written last.
 */
import { describe, expect, it } from "vitest";
import { statusLine } from "@/app/admin/(app)/use-status";
import type { Chip } from "@/app/admin/(app)/visit-kit";

/** A server that answers when told to. */
function page() {
  const log: string[] = [];
  const waiting: ((ok: boolean | Error) => void)[] = [];
  const press = statusLine({
    write: (c) => {
      log.push(`write ${c}`);
      return new Promise((yes, no) => waiting.push((ok) => (ok instanceof Error ? no(ok) : yes(ok))));
    },
    show: (c) => log.push(`show ${c}`),
    said: (c) => log.push(`said ${c}`),
  });
  const answer = async (ok: boolean | Error) => {
    waiting.shift()!(ok);
    await new Promise((r) => setTimeout(r));
  };
  return { log, answer, press: (c: Chip) => void press(c), waiting };
}

describe("a status pressed on a visit", () => {
  it("shows before the server has answered, and is said when it has", async () => {
    const p = page();
    p.press("arrived");
    expect(p.log).toEqual(["show arrived", "write arrived"]);
    await p.answer(true);
    expect(p.log.slice(2)).toEqual(["show null", "said arrived"]);
  });

  it("pressed again meanwhile: one write at a time, the last one counts, those between are not written", async () => {
    const p = page();
    p.press("arrived");
    p.press("no_show");
    p.press("confirmed");
    expect(p.waiting).toHaveLength(1);
    await p.answer(true);
    expect(p.waiting).toHaveLength(1);
    await p.answer(true);
    expect(p.log).toEqual(["show arrived", "write arrived", "show no_show", "show confirmed", "write confirmed", "show null", "said confirmed"]);
    // and the next press starts anew
    p.press("booked");
    expect(p.log.at(-1)).toBe("write booked");
  });

  it("away and back again: what was written already is not written twice", async () => {
    const p = page();
    p.press("arrived");
    p.press("no_show");
    p.press("arrived");
    await p.answer(true);
    expect(p.log).toEqual(["show arrived", "write arrived", "show no_show", "show arrived", "show null", "said arrived"]);
  });

  it("refused, or no connection: the page shows again what was written last, and says so", async () => {
    for (const no of [false, new Error("offline")]) {
      const p = page();
      p.press("arrived");
      await p.answer(no);
      expect(p.log.slice(2)).toEqual(["show null", "said null"]);
      // the next one is written as usual
      p.press("arrived");
      await p.answer(true);
      expect(p.log.at(-1)).toBe("said arrived");
    }
  });
});
