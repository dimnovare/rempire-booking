/**
 * GET /{locale}/me/move/<visit>: «Перенести» in «Мои записи». A client
 * signed in with this visit's number gets a link of his own to it and goes
 * to its time step (/{locale}/visit/<token>/move), which asks everything
 * again: still ahead, still changeable, late or not (?asked=1 goes along).
 * Anybody else, or another number's visit: back to «Мои записи».
 */
import { redirect } from "next/navigation";
import { linkBase, requestBusiness } from "@/lib/business";
import { signedIn } from "@/lib/client-request";
import { dbConfigured, query } from "@/lib/db";
import { isLocale } from "@/lib/i18n";
import { isHisVisit } from "@/lib/my-visits";
import { mintVisitLink } from "@/lib/visits";

export async function GET(request: Request, ctx: RouteContext<"/[biz]/[locale]/me/move/[id]">) {
  const { biz, locale: raw, id } = await ctx.params;
  const locale = isLocale(raw) ? raw : "ru";
  const business = dbConfigured() ? await requestBusiness(biz) : null;
  const session = business ? await signedIn(business) : null;
  const base = `${linkBase(business)}/${locale}`;
  if (!business || !session || !(await isHisVisit(query, business, session.phone, id))) redirect(`${base}/me`);
  const token = await mintVisitLink(query, id, "me");
  redirect(`${base}/visit/${token}/move${new URL(request.url).searchParams.get("asked") === "1" ? "?asked=1" : ""}`);
}
