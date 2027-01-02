import type { NextConfig } from "next";
import { defaultSlug } from "./src/lib/default-slug";
import { CLIENT_FILE_CSP, FRAME_ANCESTORS, windowAncestors, windowSites } from "./src/lib/frame-policy";
import { indexingAllowed, NOINDEX_HEADER } from "./src/lib/indexing";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  // `next dev` only: 127.0.0.1 is this machine as localhost is (allowed by itself). The e2e run
  // with two addresses (E2E_SPLIT=yes, e2e/hosts.spec.ts) serves the client side there.
  allowedDevOrigins: ["127.0.0.1"],
  experimental: {
    // No Turbopack cache between builds (on by default since 16.3). On
    // 25.11.2026 Vercel restored the previous build's cache and shipped the
    // old admin.css: a change to that file alone was not picked up. A build
    // from scratch costs about half a minute; a stale page in production
    // costs more.
    turbopackFileSystemCacheForBuild: false,
  },
  // PGlite (in-memory Postgres, DB_DRIVER=pglite|auto) loads its own .wasm
  // and data files at run time: keep it out of the bundle, trace it whole.
  serverExternalPackages: ["@electric-sql/pglite"],
  // the SQL files the in-memory database migrates itself from, and PGlite's
  // engine files (.wasm, .data, the btree_gist extension) it loads by URL
  outputFileTracingIncludes: {
    "/*": [
      "./db/migrations/*.sql",
      "./node_modules/@electric-sql/pglite/dist/*.{js,cjs,wasm,data}",
      "./node_modules/@electric-sql/pglite/dist/btree_gist.tar.gz",
      "./node_modules/@electric-sql/pglite/dist/contrib/btree_gist.*",
      // the link-preview card's font and logo (src/lib/og.tsx)
      "./src/app/fonts/akrobat-extrabold.woff",
      "./public/brand/rempire-logo-white.png",
      // the invoice PDF's faces and the tower (src/lib/billing/pdf.ts)
      "./src/app/fonts/*.ttf",
      "./public/brand/rempire-tower.svg",
    ],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // «Счета» got its own frame and pages (19.11.2026): the two old tab
  // addresses lead to where their content went; so does «Уведомления». A query (?m=2026-10) is
  // carried over by itself.
  async redirects() {
    return [
      { source: "/admin/invoices/month", destination: "/admin/invoices/reports", permanent: false },
      { source: "/admin/invoices/company", destination: "/admin/invoices/settings", permanent: false },
      // «Уведомления» left «Настройки» (Dim, round 13): a section of its own, as in the admin we follow
      { source: "/admin/settings/notifications/:path*", destination: "/admin/notifications/:path*", permanent: false },
    ];
  },
  // REMPIRE's client pages keep their addresses (/ru, /ru/about…) while they live in the
  // business's folder, src/app/[biz]/[locale] (docs/multi-business.md, M4): the proxy rewrites
  // the pages; the manifest has an extension, never passes the proxy, and is rewritten here.
  async rewrites() {
    return [{ source: "/:locale(ru|et|en)/manifest.webmanifest", destination: `/${defaultSlug()}/:locale/manifest.webmanifest` }];
  },
  // X-Robots-Tag and the framing rule on every path, files in /public
  // included (headers are checked before the filesystem). See
  // src/lib/indexing.ts.
  async headers() {
    // The barber app's service worker sits in /b/ but runs the app at /b
    // (public/b/sw.js), and every start must see a new one at once.
    const sw = {
      source: "/b/sw.js",
      headers: [
        { key: "Service-Worker-Allowed", value: "/b" },
        { key: "Cache-Control", value: "no-cache" },
      ],
    };
    // The client app's worker (public/sw.js, push only): the same rule.
    const clientSw = { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] };
    // No other site may show our pages in a frame (a login or «Book» under
    // someone else's buttons is how a click is stolen). Our own pages may:
    // the invoice preview shows its PDF in a frame of the admin
    // (src/app/admin/(app)/invoices/[id]/draft-view.tsx). The CSP says it to
    // today's browsers, X-Frame-Options to old ones.
    const frames = {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: FRAME_ANCESTORS },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
      ],
    };
    // A client's file sends a CSP of its own (sandbox: nothing in it runs).
    // Two CSP headers are both enforced, but a host that keeps only one
    // (this config's or the route's) must not lose the sandbox: for that
    // path this config's is the route's own policy too. Of two rules that
    // set one header on a path, the later wins.
    const clientFiles = { source: "/admin/clients/:id/files/:fileId", headers: [{ key: "Content-Security-Policy", value: CLIENT_FILE_CSP }] };
    // The booking in a window over a named website's page (src/lib/frame-policy.ts, windowSites). A browser that
    // knows frame-ancestors goes by it and not by X-Frame-Options, which can name no site.
    const sites = windowSites();
    const windows = sites.length ? ["/:locale(ru|et|en)/window", "/:biz/:locale(ru|et|en)/window"].map((source) => ({ source, headers: [{ key: "Content-Security-Policy", value: windowAncestors(sites) }] })) : [];
    const robots = indexingAllowed() ? [] : [{ source: "/:path*", headers: [{ key: "X-Robots-Tag", value: NOINDEX_HEADER }] }];
    return [sw, clientSw, frames, ...windows, clientFiles, ...robots];
  },
};

export default nextConfig;
