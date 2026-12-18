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
import { locationImage } from "@/lib/admin/location";
import { initialOf } from "@/lib/brand";
import { dbConfigured, query } from "@/lib/db";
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

/**
 * Its logo for the drawing. Our own picture (the one «Бренд» or «Добавить бизнес» uploads) comes straight
 * from the database as a data: URL: the renderer never fetches an address of this server, which its SSRF
 * guard refuses on a local or private host (a 500 seen in e2e, 18.12). A link elsewhere stays a link.
 */
async function logoSrc(logo: string | null): Promise<string | null> {
  if (!logo) return null;
  const own = /^\/api\/salon\/image\/([0-9a-f-]{36})$/i.exec(logo);
  if (own) {
    const img = dbConfigured() ? await locationImage(query, own[1]) : null;
    return img ? `data:${img.mime};base64,${Buffer.from(img.bytes).toString("base64")}` : null;
  }
  return /^https:\/\//.test(logo) ? logo : null;
}

export async function GET(_request: Request, ctx: RouteContext<"/[biz]/icon/[size]">) {
  await connection();
  const { biz, size } = await ctx.params;
  const s = SIZES[size];
  if (!s || biz === defaultSlug()) return new Response("Not found", { status: 404 });
  const b = await publicBusiness(biz);
  if (!b) return new Response("Not found", { status: 404 });
  const name = b.locationName.trim() || b.name;
  const logo = await logoSrc(b.logo);
  return letterIcon({ size: s.size, inset: s.inset, letter: initialOf(name), bg: b.brand_colour, logo });
}
