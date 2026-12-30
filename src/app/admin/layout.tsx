/**
 * The admin: its own root layout, outside the client languages, with its
 * own styles (admin.css), so it never touches the client flow. Never
 * indexed, even after the move to rempire.ee. Its language is the login's
 * own (Russian, Estonian or English): read once here, handed to every
 * component below.
 *
 * The admin is the salon's half of the one staff app (docs/apps.md), so it
 * carries the same manifest and home-screen tags as the barber app: added
 * to the home screen from here, it is the same one app. The two halves keep
 * their own root layouts and share the frame's pieces
 * (src/components/app-bar.tsx; docs/apps.md, «One app for Renat»).
 */
import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { Suspense } from "react";
import { staffPreview } from "@/lib/staff-preview";
import { LangProvider } from "./lang";
import { adminLang } from "./lang-server";
import "./admin.css";

// Inter, as Altegio's admin (docs/reference-looks.md), Cyrillic included.
const body = Inter({ subsets: ["latin", "latin-ext", "cyrillic"], display: "swap", variable: "--font-body" });

// no title here: each section renders its own <title> in the login's language (lang.tsx, Title)
export const metadata: Metadata = {
  ...staffPreview(),
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "same-origin",
  manifest: "/b/manifest.webmanifest",
  appleWebApp: { capable: true, title: "REMPIRE Team", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
  // the page has its own three languages; its <html lang> is put right a moment late, and Chrome then offered to translate it
  other: { google: "notranslate" },
};

export const viewport: Viewport = {
  themeColor: "#22222e",
  colorScheme: "light",
  viewportFit: "cover",
};

export default function AdminRoot({ children }: LayoutProps<"/admin">) {
  return (
    <html lang="ru" className={body.variable}>
      <body className="adm">
        {/* the language needs the request (the login or a cookie), so everything below waits for it */}
        <Suspense fallback={null}>
          <WithLang>{children}</WithLang>
        </Suspense>
      </body>
    </html>
  );
}

async function WithLang({ children }: { children: React.ReactNode }) {
  return <LangProvider lang={await adminLang()}>{children}</LangProvider>;
}
