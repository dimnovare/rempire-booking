/**
 * GET /{locale}/me/move/<visit>: «Перенести» in «Мои записи»: the visit's
 * own time step, which asks everything again: still ahead, still
 * changeable, late or not (?asked=1 goes along).
 */
import { openMine } from "../../open-mine";

export async function GET(request: Request, ctx: RouteContext<"/[biz]/[locale]/me/move/[id]">) {
  return openMine(await ctx.params, `/move${new URL(request.url).searchParams.get("asked") === "1" ? "?asked=1" : ""}`);
}
