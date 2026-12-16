/**
 * /admin/settings/gallery: «Галерея» was a page of «Настройки → Локация»
 * of its own until round 21; now it is a card of «Бренд и фото» (board 2,
 * brand/gallery-card.tsx). An old link or bookmark lands on that card.
 */
import { redirect } from "next/navigation";

// always a redirect: nothing to check for an instant navigation (the dev server's «Could not validate instant»)
export const instant = false;

export default function GalleryPage(): never {
  redirect("/admin/settings/brand#gallery");
}
