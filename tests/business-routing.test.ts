import { describe, expect, it } from "vitest";
import { isReservedSlug, linkBase, SLUG_RE } from "@/lib/business";
import { bookingLinkFor, bookingOriginFor, clientRoute } from "@/lib/hosts";

/**
 * Where a client's address goes with several businesses (docs/multi-business.md,
 * M4): REMPIRE's own host shows only REMPIRE, the neutral booking domain
 * shows each business at /<slug>, and any other host (staging, localhost)
 * keeps REMPIRE's /ru and adds /<slug>/<lang>.
 */
const SPLIT = { SITE_URL: "https://rempire.ee", STAFF_URL: "https://staff.rempire.ee", PLATFORM_HOST: "book.example.test", BUSINESS_SLUG: "rempire" };
const ONE = { SITE_URL: "https://rempire-booking.diipsolutions.eu", BUSINESS_SLUG: "rempire" };

describe("REMPIRE's own host", () => {
  const at = (path: string) => clientRoute(path, "rempire.ee", "et", SPLIT);
  it("serves /ru as REMPIRE's, a path with no language gets one, as before", () => {
    expect(at("/ru")).toEqual({ kind: "rewrite", pathname: "/rempire/ru" });
    expect(at("/et/about")).toEqual({ kind: "rewrite", pathname: "/rempire/et/about" });
    expect(at("/")).toEqual({ kind: "redirect", pathname: "/et" });
    expect(at("/about")).toEqual({ kind: "redirect", pathname: "/et/about" });
  });
  it("never shows another business", () => {
    // /naidis-ink/ru there is REMPIRE's path «/et/naidis-ink/ru»: a page REMPIRE does not have
    expect(at("/naidis-ink/ru")).toEqual({ kind: "redirect", pathname: "/et/naidis-ink/ru" });
    expect(at("/naidis-ink")).toEqual({ kind: "redirect", pathname: "/et/naidis-ink" });
  });
});

describe("the neutral booking domain", () => {
  const at = (path: string) => clientRoute(path, "book.example.test", "ru", SPLIT);
  it("each business at /<slug>; /<slug> alone gets the browser's language", () => {
    expect(at("/naidis-ink/ru")).toEqual({ kind: "next" });
    expect(at("/naidis-ink/en/about")).toEqual({ kind: "next" });
    expect(at("/naidis-ink")).toEqual({ kind: "redirect", pathname: "/naidis-ink/ru" });
    expect(at("/naidis-ink/about")).toEqual({ kind: "redirect", pathname: "/naidis-ink/ru/about" });
  });
  it("a bare / is a plain page with no business; REMPIRE's old /ru is nobody's", () => {
    expect(at("/")).toEqual({ kind: "home" });
    expect(at("/ru")).toEqual({ kind: "not-found" });
    expect(at("/a")).toEqual({ kind: "not-found" });
  });
  it("links: REMPIRE's on its own host, every other on the neutral one", () => {
    expect(bookingLinkFor("rempire", null, SPLIT)).toBe("https://rempire.ee");
    expect(bookingLinkFor("naidis-ink", null, SPLIT)).toBe("https://book.example.test/naidis-ink");
    expect(bookingLinkFor("naidis-ink", new URL("https://staff.rempire.ee/admin"), SPLIT)).toBe("https://book.example.test/naidis-ink");
  });
});

describe("one host for all (staging, localhost)", () => {
  const at = (path: string) => clientRoute(path, "rempire-booking.diipsolutions.eu", "ru", ONE);
  it("REMPIRE's /ru as now; /<slug>/<lang> another business; /<slug> alone gets a language", () => {
    expect(at("/ru")).toEqual({ kind: "rewrite", pathname: "/rempire/ru" });
    expect(at("/naidis-ink/ru")).toEqual({ kind: "next" });
    expect(at("/naidis-ink")).toEqual({ kind: "redirect", pathname: "/naidis-ink/ru" });
    // REMPIRE's own pages without a language stay REMPIRE's
    expect(at("/about")).toEqual({ kind: "redirect", pathname: "/ru/about" });
    expect(at("/rempire")).toEqual({ kind: "redirect", pathname: "/ru/rempire" });
  });
  it("another business's link starts at the address asked", () => {
    const asked = new URL("https://rempire-booking.diipsolutions.eu/admin/new-business");
    expect(bookingOriginFor("naidis-ink", asked, ONE)).toBe("https://rempire-booking.diipsolutions.eu");
    expect(bookingLinkFor("naidis-ink", asked, ONE)).toBe("https://rempire-booking.diipsolutions.eu/naidis-ink");
  });
});

describe("slugs", () => {
  it("lower-case Latin, digits and single hyphens, 3–40", () => {
    for (const ok of ["naidis-ink", "abc", "studio-2", "a1b"]) expect(SLUG_RE.test(ok)).toBe(true);
    for (const bad of ["ab", "-abc", "abc-", "a--b", "Näidis", "ABC", "a b", "x".repeat(41)]) expect(SLUG_RE.test(bad)).toBe(false);
  });
  it("never this app's own paths or a language", () => {
    for (const r of ["admin", "api", "ru", "et", "en", "about", "privacy", "visit"]) expect(isReservedSlug(r)).toBe(true);
    expect(isReservedSlug("naidis-ink")).toBe(false);
  });
  it("REMPIRE's links have no slug in them; another business's do", () => {
    expect(linkBase({ slug: "rempire" })).toBe("");
    expect(linkBase({ slug: "naidis-ink" })).toBe("/naidis-ink");
    expect(linkBase(null)).toBe("");
  });
});
