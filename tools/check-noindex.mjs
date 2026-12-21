#!/usr/bin/env node
// Checks what a running copy of the app tells crawlers: the X-Robots-Tag
// header, the <meta name="robots"> tag and robots.txt. Exit code 1 if
// anything is not as it should be. Two modes:
//
// HIDDEN (the default): every page says noindex and robots.txt says
// Disallow: /. Staging always, on every address it answers on (with
// SITE_URL and STAFF_URL split: the client address, the staff address and
// today's staging address), and production until the switch night.
//
//   node tools/check-noindex.mjs                       # http://localhost:3400
//   node tools/check-noindex.mjs https://rempire-booking.diipsolutions.eu
//
// INDEXED (--expect-indexed): production after ALLOW_INDEXING=yes
// (docs/launch.md, «The move», step 11). The address given is the client
// address. Its public pages (/, /en, /ru, /et, every redirect on the way)
// must be open: no noindex in a header or a meta tag, and robots.txt allows
// them. The staff pages on it (/admin, /b and their logins) must still say
// noindex (on the client address they are a redirect to the staff one,
// src/lib/hosts.ts), and robots.txt must keep /admin, /b, /api/ and /v/
// closed (src/app/robots.ts). A missing page must be a 404 or say noindex.
//
// --staff <url> names the staff address, in either mode. It is told from
// the client address by the argument, not by its name, so a local split
// server (127.0.0.1 and localhost) is checked the same way. It is checked
// HIDDEN in the same run, the whole host, also after the move: its
// robots.txt is Disallow: / for everyone (src/lib/hosts.ts, STAFF_ROBOTS).
//
//   node tools/check-noindex.mjs --expect-indexed https://booking.rempire.ee --staff https://staff.rempire.ee

import { pathToFileURL } from "node:url";

const USAGE = "Usage: node tools/check-noindex.mjs [--expect-indexed] [<client url>] [--staff <staff url>]";

/** The command line: the client address (localhost:3400 if none), the staff address or null, and the mode. */
export function parseArgs(argv) {
  let base = null;
  let staff = null;
  let expectIndexed = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--expect-indexed") expectIndexed = true;
    else if (a === "--staff" || a.startsWith("--staff=")) {
      staff = a === "--staff" ? argv[++i] : a.slice("--staff=".length);
      if (!staff || staff.startsWith("--")) throw new Error(`--staff needs the staff address.\n${USAGE}`);
    } else if (a.startsWith("--")) throw new Error(`Unknown option ${a}.\n${USAGE}`);
    else if (base) throw new Error(`One client address only (the staff one goes after --staff).\n${USAGE}`);
    else base = a;
  }
  // indexed is the live site's check: it names the address it vouches for
  if (expectIndexed && !base) throw new Error(`--expect-indexed needs the client address.\n${USAGE}`);
  const clean = (u) => u.replace(/\/+$/, "");
  return { base: clean(base || "http://localhost:3400"), staff: staff ? clean(staff) : null, expectIndexed };
}

const noindexIn = (res) => /noindex/i.test(res.headers.get("x-robots-tag") || "");
const headerOf = (res) => res.headers.get("x-robots-tag") || "";
/** <meta name="robots" content="…noindex…">, in either order of its attributes. */
export function metaNoindex(html) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (/\bname=["']?robots["']?/i.test(tag) && /\bcontent=["'][^"']*noindex/i.test(tag)) return true;
  }
  return false;
}

/** The rules robots.txt gives every crawler (User-agent: *), in their order. */
export function starRules(text) {
  const rules = [];
  let agents = [];
  let inRules = false;
  for (const raw of text.split(/\r?\n/)) {
    const lineText = raw.replace(/#.*/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(lineText);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "user-agent") {
      // a User-agent after rules starts the next group
      if (inRules) agents = [];
      inRules = false;
      agents.push(value);
    } else if (key === "allow" || key === "disallow") {
      inRules = true;
      if (agents.includes("*")) rules.push({ allow: key === "allow", path: value });
    }
  }
  return rules;
}

const ruleRe = (rule) => {
  const end = rule.endsWith("$");
  const body = (end ? rule.slice(0, -1) : rule)
    .split("*")
    .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${end ? "$" : ""}`);
};

/** May every crawler fetch this path? The longest rule that matches decides, Allow on a tie, as Google reads it. */
export function robotsAllows(text, path) {
  let best = null;
  for (const r of starRules(text)) {
    if (!r.path || !ruleRe(r.path).test(path)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return !best || best.allow;
}

/** @typedef {(url: string, init?: RequestInit) => Promise<Response>} Fetch */

/**
 * The checks on one address. `fetchImpl` is the global fetch, or a test's
 * stand-in; every address is asked with no redirect followed, so every hop
 * is seen.
 * @param {string} base
 * @param {Fetch} fetchImpl
 */
function checker(base, fetchImpl) {
  const fails = [];
  const host = new URL(base).host;
  const fetchOne = async (url) => {
    const res = await fetchImpl(String(url), { redirect: "manual", headers: { "user-agent": "rempire-booking-noindex-check" } });
    return { res, body: await res.text() };
  };
  // A page with its redirects followed by hand. `hop` checks each answer; a
  // redirect to another host ends the walk (that host is checked on its own),
  // and `last` checks the page it ends at on this host.
  const walk = async (path, hop, last, offHost) => {
    let url = new URL(base + path);
    for (let n = 0; n < 6; n++) {
      const { res, body } = await fetchOne(url);
      hop(url, res);
      const to = res.headers.get("location");
      if (res.status < 300 || res.status >= 400 || !to) return last(url, res, body);
      url = new URL(to, url);
      if (url.host !== host) return offHost?.(url);
    }
    fails.push(`${path}: more than 6 redirects`);
  };
  return { fails, fetchOne, walk };
}

/**
 * HIDDEN: every page says noindex, robots.txt closes everything. Returns what is wrong.
 * @param {string} base
 * @param {Fetch} [fetchImpl]
 */
export async function checkHidden(base, fetchImpl = fetch) {
  const { fails, fetchOne, walk } = checker(base, fetchImpl);
  // "/" goes to a language on the client address and to the staff app's start on the staff address; the staff
  // address sends client pages to the client address (src/lib/hosts.ts). After the move the client address is
  // indexed and the staff address never: each is checked on its own run.
  const hidden = (path) =>
    walk(
      path,
      (url, res) => {
        if (!noindexIn(res)) fails.push(`${url.href} (${res.status}) X-Robots-Tag is "${headerOf(res)}"`);
      },
      (url, res, body) => {
        if (!metaNoindex(body)) fails.push(`${path} (ends at ${url.href}, ${res.status}) has no <meta name="robots" content="noindex…">`);
      },
    );
  for (const path of ["/", "/ru", "/et", "/en"]) await hidden(path);

  const robots = await fetchOne(`${base}/robots.txt`);
  if (!/^\s*Disallow:\s*\/\s*$/im.test(robots.body)) fails.push("robots.txt does not say Disallow: /");
  if (!noindexIn(robots.res)) fails.push(`robots.txt X-Robots-Tag is "${headerOf(robots.res)}"`);

  for (const path of [`/no-such-page-${Date.now()}`, `/ru/no-such-page-${Date.now()}`]) {
    const missing = await fetchOne(base + path);
    if (!noindexIn(missing.res)) fails.push(`${path} (${missing.res.status}) X-Robots-Tag is "${headerOf(missing.res)}"`);
  }
  return fails;
}

/** The client address's public pages, which search engines may index once the app is live. */
export const PUBLIC_PATHS = ["/", "/en", "/ru", "/et"];
/** The staff pages as a client address answers them: a redirect to the staff address, never indexed. */
export const STAFF_PATHS = ["/admin", "/admin/login", "/b", "/b/login"];
/** What robots.txt keeps closed even on the live site (src/app/robots.ts). */
export const CLOSED_PATHS = ["/admin", "/b", "/api/", "/v/"];

/**
 * INDEXED: the client address's public pages open, its staff pages still noindex. Returns what is wrong.
 * @param {string} base
 * @param {Fetch} [fetchImpl]
 */
export async function checkIndexed(base, fetchImpl = fetch) {
  const { fails, fetchOne, walk } = checker(base, fetchImpl);
  for (const path of PUBLIC_PATHS) {
    await walk(
      path,
      (url, res) => {
        if (noindexIn(res)) fails.push(`${url.href} (${res.status}) says noindex: X-Robots-Tag is "${headerOf(res)}"`);
      },
      (url, res, body) => {
        if (res.status !== 200) fails.push(`${path} (ends at ${url.href}) answers ${res.status}, not 200`);
        if (metaNoindex(body)) fails.push(`${path} (ends at ${url.href}) has <meta name="robots" content="noindex…">`);
      },
      // a public page that leaves the client address is not indexed here
      (url) => fails.push(`${path} goes to another host, ${url.host}`),
    );
  }
  for (const path of STAFF_PATHS) {
    await walk(
      path,
      (url, res) => {
        if (!noindexIn(res)) fails.push(`${url.href} (${res.status}) is a staff page and its X-Robots-Tag is "${headerOf(res)}"`);
      },
      (url, res, body) => {
        if (!metaNoindex(body)) fails.push(`${path} (ends at ${url.href}, ${res.status}) is a staff page with no <meta name="robots" content="noindex…">`);
      },
    );
  }

  const robots = await fetchOne(`${base}/robots.txt`);
  if (robots.res.status !== 200) fails.push(`robots.txt answers ${robots.res.status}`);
  if (noindexIn(robots.res)) fails.push(`robots.txt says noindex: X-Robots-Tag is "${headerOf(robots.res)}"`);
  for (const path of PUBLIC_PATHS) if (!robotsAllows(robots.body, path)) fails.push(`robots.txt closes ${path} to every crawler`);
  for (const path of CLOSED_PATHS) if (robotsAllows(robots.body, path)) fails.push(`robots.txt does not close ${path}`);

  // a page that is not there is never indexed: a 404, or noindex said outright
  for (const path of [`/no-such-page-${Date.now()}`, `/ru/no-such-page-${Date.now()}`]) {
    await walk(
      path,
      () => {},
      (url, res, body) => {
        if (res.status !== 404 && !noindexIn(res) && !metaNoindex(body)) fails.push(`${path} (ends at ${url.href}) answers ${res.status} with no noindex`);
      },
    );
  }
  return fails;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exit(2);
  }
  const runs = [
    args.expectIndexed ? { url: args.base, mode: "indexed", fails: await checkIndexed(args.base) } : { url: args.base, mode: "hidden", fails: await checkHidden(args.base) },
    ...(args.staff ? [{ url: args.staff, mode: "hidden", fails: await checkHidden(args.staff) }] : []),
  ];
  let bad = false;
  for (const r of runs) {
    if (r.fails.length) {
      bad = true;
      console.error(r.mode === "indexed" ? `NOT as the live client address should be: ${r.url}` : `NOT noindex: ${r.url}`);
      for (const f of r.fails) console.error(`  - ${f}`);
    } else if (r.mode === "indexed") {
      console.log(`indexed OK: ${r.url} (public pages open; staff pages, /api/ and /v/ closed; 404)`);
    } else {
      console.log(`noindex OK: ${r.url} (header, meta, robots.txt, 404)`);
    }
  }
  if (bad) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) await main();
