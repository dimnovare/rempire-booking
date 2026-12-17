/**
 * A business as its client pages show it outside the booking itself: the
 * name, kind, colour and logo for the layout, the manifest and the icons
 * (docs/multi-business.md, M4). Cached, so those stay fast; a change in
 * «Добавить бизнес» or «Настройки» drops it (updateTag(bizTag(slug))).
 * The booking page itself reads the business fresh on every request.
 */
import { cacheLife, cacheTag } from "next/cache";
import type { Business } from "./availability";
import { requestBusiness } from "./business";
import { query } from "./db";

export type PublicBusiness = Business & { logo: string | null; locationName: string; address: string };

export const bizTag = (slug: string) => `biz:${slug.toLowerCase()}`;

export async function publicBusiness(slug: string): Promise<PublicBusiness | null> {
  "use cache";
  cacheTag(bizTag(slug));
  cacheLife({ stale: 30, revalidate: 60, expire: 600 });
  const b = await requestBusiness(slug);
  if (!b) return null;
  const [loc] = await query<{ name: string; logo: string | null; address: string }>(
    "select name, logo, address from locations where business_id = $1 and active order by sort, name limit 1",
    [b.id],
  );
  return { ...b, logo: loc?.logo ?? null, locationName: loc?.name ?? "", address: loc?.address ?? "" };
}
