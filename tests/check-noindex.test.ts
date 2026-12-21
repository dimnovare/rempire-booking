/**
 * tools/check-noindex.mjs, run against made-up answers: the hidden mode
 * (staging, and production before the switch night) and --expect-indexed
 * (the live client address once ALLOW_INDEXING=yes; docs/launch.md step 11).
 * The answers are shaped as src/proxy.ts, next.config.ts and
 * src/app/robots.ts give them.
 */
import { describe, expect, it } from "vitest";
import { checkHidden, checkIndexed, metaNoindex, parseArgs, robotsAllows, starRules } from "../tools/check-noindex.mjs";

const NOINDEX = "noindex, nofollow, noarchive";
const META_HIDDEN = '<html><head><meta name="robots" content="noindex, nofollow, nocache"/></head></html>';
const META_OPEN = '<html><head><meta name="robots" content="index, follow"/></head></html>';
const ROBOTS_HIDDEN = "User-Agent: *\nDisallow: /\n\nUser-Agent: facebookexternalhit\nUser-Agent: WhatsApp\nAllow: /\n";
const ROBOTS_LIVE = "User-Agent: *\nAllow: /\nDisallow: /admin\nDisallow: /b\nDisallow: /api/\nDisallow: /v/\n";
const ROBOTS_STAFF = "User-agent: *\nDisallow: /\n";

type Answer = { status?: number; location?: string; robots?: boolean; body?: string };
type Site = Record<string, Answer>;

/** A fetch that answers from a table of whole addresses; a missing page is a 404. */
function fakeFetch(site: Site) {
  return async (url: string) => {
    const path = new URL(url).pathname;
    const a: Answer = site[url] ?? (/no-such-page/.test(path) ? site[`${new URL(url).origin}/*missing`] : undefined) ?? { status: 404, body: "" };
    const headers = new Headers();
    if (a.location) headers.set("location", a.location);
    if (a.robots) headers.set("x-robots-tag", NOINDEX);
    return new Response(a.status && a.status >= 300 && a.status < 400 ? null : (a.body ?? ""), { status: a.status ?? 200, headers });
  };
}

const C = "https://booking.example.test";
const S = "https://staff.example.test";

/** The live client address: public pages open, staff pages a redirect to the staff address with noindex. */
function liveClient(): Site {
  return {
    [`${C}/`]: { status: 307, location: `${C}/ru` },
    [`${C}/ru`]: { body: META_OPEN },
    [`${C}/et`]: { body: META_OPEN },
    [`${C}/en`]: { body: META_OPEN },
    [`${C}/admin`]: { status: 308, location: `${S}/admin`, robots: true },
    [`${C}/admin/login`]: { status: 308, location: `${S}/admin/login`, robots: true },
    [`${C}/b`]: { status: 308, location: `${S}/b`, robots: true },
    [`${C}/b/login`]: { status: 308, location: `${S}/b/login`, robots: true },
    [`${C}/robots.txt`]: { body: ROBOTS_LIVE },
    [`${C}/*missing`]: { status: 404, body: META_HIDDEN },
  };
}

/** The staff address, hidden whatever ALLOW_INDEXING says. */
function staffHost(): Site {
  return {
    [`${S}/`]: { status: 307, location: `${S}/b/start`, robots: true },
    [`${S}/b/start`]: { status: 307, location: `${S}/b/login?next=%2Fb%2Fstart`, robots: true },
    [`${S}/b/login?next=%2Fb%2Fstart`]: { body: META_HIDDEN, robots: true },
    [`${S}/ru`]: { status: 308, location: `${C}/ru`, robots: true },
    [`${S}/et`]: { status: 308, location: `${C}/et`, robots: true },
    [`${S}/en`]: { status: 308, location: `${C}/en`, robots: true },
    [`${S}/robots.txt`]: { body: ROBOTS_STAFF, robots: true },
    [`${S}/*missing`]: { status: 308, location: `${C}/ru/x`, robots: true },
  };
}

/** Staging, or production before the switch night: everything says noindex. */
function hiddenClient(): Site {
  const site: Site = {};
  for (const [url, a] of Object.entries(liveClient())) site[url] = { ...a, robots: true, body: a.body === META_OPEN ? META_HIDDEN : a.body };
  site[`${C}/robots.txt`] = { body: ROBOTS_HIDDEN, robots: true };
  return site;
}

describe("the command line", () => {
  it("hidden on localhost by default; the client address first, the staff one after --staff", () => {
    expect(parseArgs([])).toEqual({ base: "http://localhost:3400", staff: null, expectIndexed: false });
    expect(parseArgs([`${C}/`])).toEqual({ base: C, staff: null, expectIndexed: false });
    expect(parseArgs(["--expect-indexed", C, "--staff", `${S}/`])).toEqual({ base: C, staff: S, expectIndexed: true });
    expect(parseArgs([C, `--staff=${S}`, "--expect-indexed"])).toEqual({ base: C, staff: S, expectIndexed: true });
  });

  it("refuses what it cannot read", () => {
    expect(() => parseArgs(["--expect-indexed"])).toThrow(/needs the client address/);
    expect(() => parseArgs([C, "--staff"])).toThrow(/--staff needs/);
    expect(() => parseArgs([C, "--staff", "--expect-indexed"])).toThrow(/--staff needs/);
    expect(() => parseArgs([C, S])).toThrow(/One client address only/);
    expect(() => parseArgs(["--indexed", C])).toThrow(/Unknown option --indexed/);
  });
});

describe("robots.txt and the meta tag, read", () => {
  it("only the rules for every crawler (*) count", () => {
    expect(starRules(ROBOTS_HIDDEN)).toEqual([{ allow: false, path: "/" }]);
    expect(robotsAllows(ROBOTS_HIDDEN, "/ru")).toBe(false);
    for (const p of ["/", "/en", "/ru", "/et", "/ru/about"]) expect(robotsAllows(ROBOTS_LIVE, p), p).toBe(true);
    for (const p of ["/admin", "/admin/login", "/b", "/b/start", "/api/health", "/v/abc"]) expect(robotsAllows(ROBOTS_LIVE, p), p).toBe(false);
    // the longest rule decides; an empty Disallow closes nothing
    expect(robotsAllows("User-agent: *\nDisallow: /ru\nAllow: /ru/about\n", "/ru/about")).toBe(true);
    expect(robotsAllows("User-agent: *\nDisallow:\n", "/ru")).toBe(true);
  });

  it("the meta tag either way round, and never googlebot's for robots'", () => {
    expect(metaNoindex(META_HIDDEN)).toBe(true);
    expect(metaNoindex('<meta content="noindex" name="robots">')).toBe(true);
    expect(metaNoindex(META_OPEN)).toBe(false);
    expect(metaNoindex('<meta name="googlebot" content="index"/><meta name="description" content="noindex in words"/>')).toBe(false);
  });
});

describe("hidden", () => {
  it("passes on staging's client address and on the staff address", async () => {
    expect(await checkHidden(C, fakeFetch(hiddenClient()))).toEqual([]);
    expect(await checkHidden(S, fakeFetch(staffHost()))).toEqual([]);
  });

  it("fails on the live client address: that one is indexed", async () => {
    const fails = await checkHidden(C, fakeFetch(liveClient()));
    expect(fails).toContain("robots.txt does not say Disallow: /");
    expect(fails.join("\n")).toMatch(/\/ru .*X-Robots-Tag is ""/);
  });
});

describe("--expect-indexed", () => {
  it("passes on the live client address", async () => {
    expect(await checkIndexed(C, fakeFetch(liveClient()))).toEqual([]);
  });

  it("fails while the app is still hidden: before ALLOW_INDEXING=yes, or a deploy that missed it", async () => {
    const fails = (await checkIndexed(C, fakeFetch(hiddenClient()))).join("\n");
    expect(fails).toMatch(/\/ru \(200\) says noindex/);
    expect(fails).toMatch(/\/en \(ends at .*\) has <meta name="robots" content="noindex…">/);
    expect(fails).toMatch(/robots\.txt closes \/ru to every crawler/);
  });

  it("a staff page that would be indexed fails", async () => {
    const site = liveClient();
    site[`${C}/admin/login`] = { body: META_OPEN };
    const fails = await checkIndexed(C, fakeFetch(site));
    expect(fails.join("\n")).toMatch(/\/admin\/login \(200\) is a staff page/);
    expect(fails.join("\n")).toMatch(/\/admin\/login \(ends at .*\) is a staff page with no <meta/);
  });

  it("robots.txt must still close the staff pages, the API and the visit links", async () => {
    const site = liveClient();
    site[`${C}/robots.txt`] = { body: "User-Agent: *\nAllow: /\nDisallow: /admin\n" };
    expect(await checkIndexed(C, fakeFetch(site))).toEqual(["robots.txt does not close /b", "robots.txt does not close /api/", "robots.txt does not close /v/"]);
  });

  it("a public page that leaves the client address, or is not there, fails", async () => {
    const site = liveClient();
    site[`${C}/et`] = { status: 308, location: `${S}/et` };
    site[`${C}/en`] = { status: 500, body: "" };
    const fails = (await checkIndexed(C, fakeFetch(site))).join("\n");
    expect(fails).toMatch(/\/et goes to another host, staff\.example\.test/);
    expect(fails).toMatch(/\/en \(ends at .*\) answers 500, not 200/);
  });

  it("a missing page must be a 404 or say noindex", async () => {
    const site = liveClient();
    site[`${C}/*missing`] = { status: 200, body: META_OPEN };
    expect((await checkIndexed(C, fakeFetch(site))).join("\n")).toMatch(/no-such-page-\d+ \(ends at .*\) answers 200 with no noindex/);
    site[`${C}/*missing`] = { status: 200, body: META_HIDDEN };
    expect(await checkIndexed(C, fakeFetch(site))).toEqual([]);
  });
});
