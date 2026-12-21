/**
 * A visit booked from the salon's website (src/lib/from-site.ts): the mark
 * the website's buttons add, and the website to go back to.
 */
import { describe, expect, it } from "vitest";
import { takeFromSite, websiteUrl } from "@/lib/from-site";

describe("the website's mark", () => {
  it("is found and taken out; the barber and the language stay", () => {
    expect(takeFromSite("https://booking.rempire.ee/ru?b=renat&from=site")).toEqual({ fromSite: true, rest: "/ru?b=renat" });
    expect(takeFromSite("https://booking.rempire.ee/?from=site&b=valentin")).toEqual({ fromSite: true, rest: "/?b=valentin" });
    expect(takeFromSite("https://booking.rempire.ee/et?from=site")).toEqual({ fromSite: true, rest: "/et" });
  });

  it("is only «site»: an address without it, or with another word, is left as it is", () => {
    expect(takeFromSite("https://booking.rempire.ee/ru?b=renat")).toEqual({ fromSite: false, rest: "/ru?b=renat" });
    expect(takeFromSite("https://booking.rempire.ee/ru?b=renat&from=instagram")).toEqual({ fromSite: false, rest: "/ru?b=renat&from=instagram" });
  });
});

describe("the website to go back to", () => {
  it("as typed with http(s), with https:// before a bare name", () => {
    expect(websiteUrl("https://www.rempire.ee/ru")).toBe("https://www.rempire.ee/ru");
    expect(websiteUrl("rempire.ee")).toBe("https://rempire.ee/");
    expect(websiteUrl("  www.rempire.ee/ ")).toBe("https://www.rempire.ee/");
    expect(websiteUrl("http://example.test")).toBe("http://example.test/");
  });

  it("none for an empty field, a word that is no address, or another kind of link", () => {
    expect(websiteUrl("")).toBeNull();
    expect(websiteUrl(null)).toBeNull();
    expect(websiteUrl(undefined)).toBeNull();
    expect(websiteUrl("rempire")).toBeNull();
    expect(websiteUrl("our site")).toBeNull();
    expect(websiteUrl("javascript:alert(1)")).toBeNull();
    expect(websiteUrl("mailto:info@rempire.ee")).toBeNull();
  });
});
