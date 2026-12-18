/**
 * GET /<lang>/apple-icon: the iPhone's home-screen icon of REMPIRE's client
 * pages, at the address it always had (it was src/app/[locale]/apple-icon.tsx
 * before the pages moved under [biz]): the tower, white on black. Another
 * business has its own at /<slug>/icon/180 (src/app/[biz]/icon), so it is
 * not found here.
 */
import { defaultSlug } from "@/lib/default-slug";
import { towerIcon } from "@/lib/tower-icon";

export async function GET(_request: Request, ctx: RouteContext<"/[biz]/[locale]/apple-icon">) {
  const { biz } = await ctx.params;
  if (biz !== defaultSlug()) return new Response("Not found", { status: 404 });
  return towerIcon({ size: 180, bg: "#000000", fg: "#ffffff", fill: 0.7 });
}
