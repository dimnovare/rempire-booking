import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { closeUp } from "@/lib/faces";

describe("the face in the window's small round picture", () => {
  it("every barber's own photo is known, and covers its circle on all sides", () => {
    for (const n of ["renat", "valentin", "milena", "slava", "jevgeni"]) {
      expect(existsSync(`public/barbers/${n}.webp`)).toBe(true);
      const c = closeUp(`/barbers/${n}.webp`)!;
      const [w, l, t] = [c.width, c.marginLeft, c.marginTop].map(parseFloat);
      expect(l).toBeLessThanOrEqual(0);
      expect(t).toBeLessThanOrEqual(0);
      expect(w + l).toBeGreaterThanOrEqual(100);
      // the photos are 3:4
      expect((w * 4) / 3 + t).toBeGreaterThanOrEqual(100);
    }
  });
  it("an uploaded photo stays as it is", () => expect(closeUp("/api/staff-photo/1")).toBeNull());
});
