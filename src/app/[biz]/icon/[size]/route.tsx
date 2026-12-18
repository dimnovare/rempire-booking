/**
 * GET /<slug>/icon/<size>: a business's own icons (docs/multi-business.md,
 * M4), for its tab, its iPhone home screen and its manifest. Its logo, or
 * the first letter of its name on its colour; never REMPIRE's tower
 * (REMPIRE's are src/app/icons and public/icon.svg).
 *
 *   32, 180, 192, 512   the icon at that size
 *   m512                Android's shaped icon: the mark inside the middle 60 %
 */
import { connection } from "next/server";
import { initialOf } from "@/lib/brand";
import { defaultSlug } from "@/lib/default-slug";
import { publicBusiness } from "@/lib/public-business";
import { letterIcon } from "@/lib/tower-icon";

const SIZES: Record<string, { size: number; inset: number }> = {
  "32": { size: 32, inset: 0.9 },
  "180": { size: 180, inset: 0.8 },
  "192": { size: 192, inset: 0.8 },
  "512": { size: 512, inset: 0.8 },
  m512: { size: 512, inset: 0.6 },
};

export async function GET(request: Request, ctx: RouteContext<"/[biz]/icon/[size]">) {
  await connection();
  const { biz, size } = await ctx.params;
  const s = SIZES[size];
  if (!s || biz === defaultSlug()) return new Response("Not found", { status: 404 });
  const b = await publicBusiness(biz);
  if (!b) return new Response("Not found", { status: 404 });
  const name = b.locationName.trim() || b.name;
  const logo = b.logo ? new URL(b.logo, request.url).toString() : null;
  return letterIcon({ size: s.size, inset: s.inset, letter: initialOf(name), bg: b.brand_colour, logo });
}
