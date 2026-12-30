import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_FILE_CSP } from "@/lib/frame-policy";
import { indexingAllowed, NOINDEX_HEADER, PREVIEW_BOTS } from "@/lib/indexing";

describe("indexingAllowed", () => {
  it.each([undefined, "", "true", "1", "YES", " yes", "yes "])(
    "stays off for %j",
    (value) => {
      expect(indexingAllowed({ ALLOW_INDEXING: value })).toBe(false);
    },
  );

  it('turns on only for exactly "yes"', () => {
    expect(indexingAllowed({ ALLOW_INDEXING: "yes" })).toBe(true);
  });
});

// The three places that tell crawlers to stay away. Each reads the env when
// its module loads, so every test loads them fresh.
async function load() {
  const { default: config } = await import("../next.config");
  const { default: robots } = await import("@/app/robots");
  const { robotsMeta } = await import("@/lib/indexing");
  const { proxy } = await import("@/proxy");
  const redirect = proxy(new NextRequest("http://localhost:3400/", { headers: { "accept-language": "et-EE,et;q=0.9" } }));
  return { headers: await config.headers!(), robots: robots(), metadata: { robots: robotsMeta() }, redirect };
}

it("the root layout takes its robots meta from the switch", () => {
  const src = readFileSync(new URL("../src/app/[biz]/[locale]/layout.tsx", import.meta.url), "utf8");
  expect(src).toContain("robots: robotsMeta()");
});

// the barber app's worker runs /b from /b/sw.js (public/b/sw.js)
const SW_HEADERS = {
  source: "/b/sw.js",
  headers: [
    { key: "Service-Worker-Allowed", value: "/b" },
    { key: "Cache-Control", value: "no-cache" },
  ],
};

// the client app's worker (public/sw.js): push only, never cached by the browser
const CLIENT_SW_HEADERS = { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] };

// no other site frames our pages, on staging and on rempire.ee alike; the admin frames its own invoice PDF
const FRAME_HEADERS = {
  source: "/:path*",
  headers: [
    { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
    { key: "X-Frame-Options", value: "SAMEORIGIN" },
  ],
};
// a client's file keeps its sandbox whichever CSP header a host keeps: the later rule wins on its path
const CLIENT_FILE_HEADERS = { source: "/admin/clients/:id/files/:fileId", headers: [{ key: "Content-Security-Policy", value: CLIENT_FILE_CSP }] };

describe("signals", () => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env.ALLOW_INDEXING;
    vi.resetModules();
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.ALLOW_INDEXING;
    else process.env.ALLOW_INDEXING = saved;
  });

  it("staging (unset): header, robots.txt and meta all say noindex", async () => {
    delete process.env.ALLOW_INDEXING;
    const { headers, robots, metadata, redirect } = await load();

    expect(headers).toEqual([
      SW_HEADERS,
      CLIENT_SW_HEADERS,
      FRAME_HEADERS,
      CLIENT_FILE_HEADERS,
      {
        source: "/:path*",
        headers: [{ key: "X-Robots-Tag", value: NOINDEX_HEADER }],
      },
    ]);
    // search engines out; link-preview bots may read titles and pictures
    expect(robots.rules).toContainEqual({ userAgent: "*", disallow: "/" });
    const rules = [robots.rules].flat();
    expect(rules.filter((r) => r.allow)).toEqual([{ userAgent: PREVIEW_BOTS, allow: "/" }]);
    expect(PREVIEW_BOTS.some((b) => /google|bing|yandex|duckduck|baidu|applebot/i.test(b))).toBe(false);
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
    expect(redirect.status).toBe(307);
    expect(redirect.headers.get("location")).toBe("http://localhost:3400/et");
    expect(redirect.headers.get("x-robots-tag")).toBe(NOINDEX_HEADER);
  });

  it('rempire.ee (ALLOW_INDEXING="yes"): all three open up', async () => {
    process.env.ALLOW_INDEXING = "yes";
    const { headers, robots, metadata, redirect } = await load();

    // the workers' headers and the framing rule stay; the noindex goes
    expect(headers).toEqual([SW_HEADERS, CLIENT_SW_HEADERS, FRAME_HEADERS, CLIENT_FILE_HEADERS]);
    expect(robots).toEqual({ rules: { userAgent: "*", allow: ["/", "/api/og/"], disallow: ["/admin", "/b", "/api/", "/v/"] } });
    expect(metadata.robots).toMatchObject({ index: true, follow: true });
    expect(redirect.headers.get("x-robots-tag")).toBeNull();
  });
});

it("a client's file keeps its sandbox and takes the framing rule", () => {
  expect(CLIENT_FILE_CSP).toBe("default-src 'none'; sandbox; frame-ancestors 'self'");
  const route = readFileSync(new URL("../src/app/admin/(app)/clients/[id]/files/[fileId]/route.ts", import.meta.url), "utf8");
  expect(route).toContain('"Content-Security-Policy": CLIENT_FILE_CSP');
});
