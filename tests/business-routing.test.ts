import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isReservedSlug, linkBase, SLUG_RE } from "@/lib/business";
import { slugFromName } from "@/lib/slug";
import { bookingLinkFor, bookingOriginFor, clientRoute, codeSite } from "@/lib/hosts";

/**
 * Where a client's address goes with several businesses (docs/multi-business.md,
 * M4): REMPIRE's own host keeps REMPIRE's /ru and shows Renat's other
 * businesses at /<slug> (Dim, 18.12.2026), as any other host (staging,
 * localhost) does; the neutral booking domain, later, shows each business
 * at /<slug> and nothing of REMPIRE's.
 */
const NOW = { SITE_URL: "https://rempire.ee", STAFF_URL: "https://staff.rempire.ee", BUSINESS_SLUG: "rempire" };
const SPLIT = { ...NOW, PLATFORM_HOST: "book.example.test" };
const ONE = { SITE_URL: "https://rempire-booking.diipsolutions.eu", BUSINESS_SLUG: "rempire" };

describe("REMPIRE's own host", () => {
  const at = (path: string, env: Record<string, string> = NOW) => clientRoute(path, "rempire.ee", "et", env);
  it("serves /ru as REMPIRE's, a path with no language gets one, as before", () => {
    for (const env of [NOW, SPLIT]) {
      expect(at("/ru", env)).toEqual({ kind: "rewrite", pathname: "/rempire/ru" });
      expect(at("/et/about", env)).toEqual({ kind: "rewrite", pathname: "/rempire/et/about" });
      expect(at("/en/visit/abc", env)).toEqual({ kind: "rewrite", pathname: "/rempire/en/visit/abc" });
      expect(at("/", env)).toEqual({ kind: "redirect", pathname: "/et" });
      expect(at("/about", env)).toEqual({ kind: "redirect", pathname: "/et/about" });
      expect(at("/privacy", env)).toEqual({ kind: "redirect", pathname: "/et/privacy" });
      expect(at("/rempire", env)).toEqual({ kind: "redirect", pathname: "/et/rempire" });
      // a typo is REMPIRE's «not found» (src/app/[biz]/[locale]/layout.tsx sends an unknown /<x>/<lang> to /<lang>/<x>)
      expect(at("/no-such-page/x", env)).toEqual({ kind: "redirect", pathname: "/et/no-such-page/x" });
    }
  });
  it("shows Renat's other businesses at /<slug>; /<slug> alone gets the browser's language", () => {
    for (const env of [NOW, SPLIT]) {
      expect(at("/naidis-ink/ru", env)).toEqual({ kind: "next" });
      expect(at("/naidis-ink/en/visit/abc", env)).toEqual({ kind: "next" });
      expect(at("/naidis-ink/icon", env)).toEqual({ kind: "next" });
      expect(at("/naidis-ink", env)).toEqual({ kind: "redirect", pathname: "/naidis-ink/et" });
    }
  });
  it("links: REMPIRE's at its root, another business's at REMPIRE's address + /<slug> until the neutral domain is set", () => {
    expect(bookingLinkFor("rempire", null, NOW)).toBe("https://rempire.ee");
    expect(bookingLinkFor("naidis-ink", null, NOW)).toBe("https://rempire.ee/naidis-ink");
    // built in the admin, on the staff address: still REMPIRE's booking address
    expect(bookingLinkFor("naidis-ink", new URL("https://staff.rempire.ee/admin/new-business"), NOW)).toBe("https://rempire.ee/naidis-ink");
    expect(bookingLinkFor("naidis-ink", new URL("https://rempire.ee/ru"), NOW)).toBe("https://rempire.ee/naidis-ink");
    // later, with the neutral domain, it wins
    expect(bookingLinkFor("naidis-ink", new URL("https://staff.rempire.ee/admin"), SPLIT)).toBe("https://book.example.test/naidis-ink");
    expect(bookingLinkFor("rempire", null, SPLIT)).toBe("https://rempire.ee");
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

describe("the address in a code's SMS (its last line, «@address #1234»)", () => {
  it("the one the client's page is on: REMPIRE's own, another business's shared one; no scheme and no port", () => {
    expect(codeSite("rempire", null, SPLIT)).toBe("rempire.ee");
    expect(codeSite("rempire", new URL("https://rempire.ee/api/bookings"), SPLIT)).toBe("rempire.ee");
    expect(codeSite("naidis-ink", null, SPLIT)).toBe("book.example.test");
    expect(codeSite("rempire", new URL("http://localhost:3400/api/bookings"), { NODE_ENV: "development", SITE_URL: "http://localhost:3400" })).toBe("localhost");
  });
});

describe("slugs", () => {
  it("lower-case Latin, digits and single hyphens, 3–40", () => {
    for (const ok of ["naidis-ink", "abc", "studio-2", "a1b"]) expect(SLUG_RE.test(ok)).toBe(true);
    for (const bad of ["ab", "-abc", "abc-", "a--b", "Näidis", "ABC", "a b", "x".repeat(41)]) expect(SLUG_RE.test(bad)).toBe(false);
  });
  it("the link a name gives at once, in the browser, before the server says it is free (Dim, 18.12)", () => {
    expect(slugFromName("Näidis Ink Studio")).toBe("naidis-ink-studio");
    expect(slugFromName("Барбершоп Север")).toBe("barbershop-sever");
    // this app's own word: its «-2», as the server would give
    expect(slugFromName("Test")).toBe("test-2");
    expect(slugFromName("A")).toBe("a-studio");
    for (const n of ["Näidis Ink Studio", "Test", "A", "x".repeat(60)]) expect(SLUG_RE.test(slugFromName(n))).toBe(true);
  });
  it("never this app's own paths or a language", () => {
    for (const r of ["admin", "api", "ru", "et", "en", "about", "privacy", "visit", "barbers"]) expect(isReservedSlug(r)).toBe(true);
    expect(isReservedSlug("naidis-ink")).toBe(false);
  });
  it("never a first path part REMPIRE uses: its routes, its pages that work without a language, public/'s files and folders", () => {
    // a business sits at <REMPIRE's address>/<slug>: each of these could be a slug's address
    // src/app: its folders are its routes; public/: every file and folder
    const names = (dir: string, foldersOnly: boolean) =>
      readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })
        .filter((e) => (!foldersOnly || e.isDirectory()) && !/^[[(@_]/.test(e.name))
        .map((e) => e.name.replace(/\..*$/, "").toLowerCase());
    const first = [...names("src/app", true), ...names("public", false), ...names("src/app/[biz]/[locale]", true)];
    expect(first).toEqual(expect.arrayContaining(["admin", "api", "b", "v", "icons", "barbers", "about", "visit", "apple-icon"]));
    const open = [...new Set(first)].filter((n) => SLUG_RE.test(n) && !isReservedSlug(n));
    expect(open).toEqual([]);
  });
  it("REMPIRE's links have no slug in them; another business's do", () => {
    expect(linkBase({ slug: "rempire" })).toBe("");
    expect(linkBase({ slug: "naidis-ink" })).toBe("/naidis-ink");
    expect(linkBase(null)).toBe("");
  });
});
