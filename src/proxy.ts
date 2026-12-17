/**
 * Every client page lives under a language: /ru, /et, /en. A path without
 * one is sent to the browser's language (Russian if none of ours). The
 * redirect carries the noindex header too (src/lib/indexing.ts).
 *
 * /admin is Renat's admin, in Russian and outside the languages. Without a
 * session cookie it goes to /admin/login; whether the cookie is valid is
 * checked by the page itself (src/lib/auth/current.ts). The admin is never
 * indexed, even after the move to rempire.ee.
 *
 * /b is the barber app (Phase B), the same way: no cookie → /b/login. Its
 * manifest, icons and service worker have a file extension, so they never
 * come here and need no login.
 *
 * The two are the two halves of one staff app (docs/apps.md). Each request
 * notes which half this device has open, so the app's start, /b/start,
 * comes back to it. A request for a salon page also ends «looking at a
 * barber's app» (the owner's support view of /b): back in the salon, /b is
 * his own again.
 *
 * Two addresses (docs/launch.md B3): with SITE_URL and STAFF_URL on
 * different hosts, each host serves its own half first and sends the other
 * half's pages to the other host (src/lib/hosts.ts). Every other host, and
 * every host while the split is off, serves both halves as before. The
 * staff host's robots.txt closes everything, so the proxy sees that one
 * file too. Every redirect between the hosts and every answer on the staff
 * host says noindex, also after the move.
 */
import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, SESSION_COOKIE_MAX_AGE, START_PATH, VIEW_AS_COOKIE } from "@/lib/auth/cookie";
import { SIDE_COOKIE, sideOf } from "@/lib/auth/side";
import { clientRoute, hostKind, hostRedirect, hostRole, PLATFORM_HOME_HTML, requestUrlOf, STAFF_ROBOTS } from "@/lib/hosts";
import { pickLocale } from "@/lib/i18n";
import { indexingAllowed, NOINDEX_HEADER } from "@/lib/indexing";

const SWITCH_PATH = "/admin/switch";

/** /admin and the barber app /b: without a session cookie, their own login page. */
function staffArea(request: NextRequest, root: "/admin" | "/b"): NextResponse {
  const { pathname, search } = request.nextUrl;
  const login = `${root}/login`;
  // the barber app's install guide works before the login too
  const open = pathname === login || pathname.startsWith(`${login}/`) || pathname === "/b/install";
  let res: NextResponse;
  // a push from another business (?biz=<slug>, src/lib/push.ts): its switch first, then the address (src/app/admin/switch)
  const biz = request.nextUrl.searchParams.get("biz");
  if (!open && biz && pathname !== SWITCH_PATH && request.cookies.has(SESSION_COOKIE)) {
    const rest = request.nextUrl.clone();
    rest.searchParams.delete("biz");
    const url = request.nextUrl.clone();
    url.pathname = SWITCH_PATH;
    url.search = `?biz=${encodeURIComponent(biz)}&to=${encodeURIComponent(rest.pathname + rest.search)}`;
    const res = NextResponse.redirect(url, 307);
    res.headers.set("X-Robots-Tag", NOINDEX_HEADER);
    return res;
  }
  if (!open && !request.cookies.has(SESSION_COOKIE)) {
    const url = request.nextUrl.clone();
    url.pathname = login;
    url.search = pathname === root && !search ? "" : `?next=${encodeURIComponent(pathname + search)}`;
    res = NextResponse.redirect(url, 307);
  } else res = NextResponse.next();
  // which half of the staff app this device has open, for the app's start
  // (/b/start reads it, so it never writes it; a login page is no half yet)
  const side = sideOf(pathname);
  if (!open && pathname !== START_PATH && request.cookies.get(SIDE_COOKIE)?.value !== side) {
    res.cookies.set(SIDE_COOKIE, side, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: SESSION_COOKIE_MAX_AGE });
  }
  // back in the salon: the barber whose app was being looked at is forgotten
  if (root === "/admin" && !open && request.cookies.has(VIEW_AS_COOKIE)) res.cookies.delete(VIEW_AS_COOKIE);
  res.headers.set("X-Robots-Tag", NOINDEX_HEADER);
  return res;
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // the host asked for, from the Host header (src/lib/hosts.ts)
  const asked = requestUrlOf(request);
  if (pathname === "/robots.txt") {
    if (hostRole(asked.host) !== "staff") return NextResponse.next();
    return new NextResponse(STAFF_ROBOTS, { headers: { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": NOINDEX_HEADER } });
  }
  // the other half's page, on the host of this half
  const moved = hostRedirect(asked);
  if (moved) {
    const res = NextResponse.redirect(moved.to, moved.status);
    res.headers.set("X-Robots-Tag", NOINDEX_HEADER);
    return res;
  }
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return staffArea(request, "/admin");
  if (pathname === "/b" || pathname.startsWith("/b/")) return staffArea(request, "/b");
  // the SMS reminder's short link picks the visit's own language and business (src/app/v)
  if (pathname.startsWith("/v/")) return NextResponse.next();
  // the client pages: whose they are, by the host and the path (src/lib/hosts.ts, clientRoute)
  const route = clientRoute(pathname, asked.host, pickLocale(request.headers.get("accept-language")));
  // the neutral domain is never indexed by itself; a business's pages follow src/lib/indexing.ts
  const platform = hostKind(asked.host) === "platform";
  const robots = (res: NextResponse) => {
    if (platform || !indexingAllowed()) res.headers.set("X-Robots-Tag", NOINDEX_HEADER);
    return res;
  };
  if (route.kind === "next") return platform ? robots(NextResponse.next()) : NextResponse.next();
  if (route.kind === "home") return robots(new NextResponse(PLATFORM_HOME_HTML, { headers: { "Content-Type": "text/html; charset=utf-8" } }));
  if (route.kind === "not-found") return robots(new NextResponse(PLATFORM_HOME_HTML, { status: 404, headers: { "Content-Type": "text/html; charset=utf-8" } }));
  const url = request.nextUrl.clone();
  url.pathname = route.pathname;
  if (route.kind === "rewrite") return platform ? robots(NextResponse.rewrite(url)) : NextResponse.rewrite(url);
  return robots(NextResponse.redirect(url, 307));
}

export const config = {
  // not the API, Next's own files, or any file with an extension (logo, manifests, icons, service
  // workers), so those are served on every host; robots.txt only for the staff host's own answer
  matcher: ["/((?!api/|_next/|.*\\.[a-z0-9]+$).*)", "/robots.txt"],
};
