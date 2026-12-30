/**
 * What a messenger shows for a link to the staff address (Dim, 30.12.2026):
 * the name of the app as it stands on the phone, one line and a card of its
 * own (src/lib/og-cards.ts `staff`). Both halves of the staff side carry it:
 * a pasted staff.rempire.ee ends on /b/login, an owner's link on
 * /admin/login. Russian only: whoever fetches a preview has no login, so no
 * language of theirs is known, and the staff's messages are in Russian.
 */
import type { Metadata } from "next";
import { OG_CARDS, OG_SIZE } from "@/lib/og-cards";
import { staffUrl } from "@/lib/site";

export function staffPreview() {
  const title = "REMPIRE Team";
  const description = "Приложение барбера: записи, график и продажи.";
  const image = "/api/og/staff";
  return {
    metadataBase: staffUrl(),
    description,
    openGraph: {
      title,
      description,
      siteName: "REMPIRE",
      locale: "ru_RU",
      type: "website",
      images: [{ url: image, ...OG_SIZE, alt: OG_CARDS.staff.alt, type: "image/png" }],
    },
    twitter: { card: "summary_large_image", images: [image] },
  } satisfies Metadata;
}
