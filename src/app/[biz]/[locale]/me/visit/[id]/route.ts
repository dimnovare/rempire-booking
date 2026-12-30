/**
 * GET /{locale}/me/visit/<visit>: one of his visits from «Мои записи», and
 * «Ваш визит» on the first screen of a client signed in: its own page, with
 * the calendar, «Перенести» and «Отменить» (Dim, 30.12.2026).
 */
import { openMine } from "../../open-mine";

export async function GET(_: Request, ctx: RouteContext<"/[biz]/[locale]/me/visit/[id]">) {
  return openMine(await ctx.params);
}
