/**
 * The salon's Instagram as a chat (src/lib/instagram.ts): what Renat may
 * have typed in «Настройки → Контакты», and the ig.me link it becomes.
 */
import { describe, expect, it } from "vitest";
import { instagramChat, instagramHandle } from "@/lib/instagram";

describe("the salon's Instagram", () => {
  it("reads the name from a profile address, «@name» or the bare name", () => {
    for (const raw of [
      "https://www.instagram.com/rempire.official/",
      "https://instagram.com/rempire.official",
      "http://www.instagram.com/rempire.official/?hl=ru",
      "instagram.com/rempire.official",
      "https://m.instagram.com/rempire.official/",
      "https://ig.me/m/rempire.official",
      "@rempire.official",
      " rempire.official ",
    ])
      expect(instagramHandle(raw), raw).toBe("rempire.official");
  });

  it("no account in it: nothing", () => {
    for (const raw of ["", "   ", null, undefined, "https://www.instagram.com/", "https://www.instagram.com/p/C0abc123/", "https://www.instagram.com/reel/xyz/", "https://example.com/rempire", "rempire official", "..", "a".repeat(31)])
      expect(instagramHandle(raw), String(raw)).toBe("");
  });

  it("the chat link is Instagram's own ig.me/m/<name>", () => {
    expect(instagramChat("https://www.instagram.com/rempire.official/")).toBe("https://ig.me/m/rempire.official");
    expect(instagramChat("")).toBe("");
  });
});
