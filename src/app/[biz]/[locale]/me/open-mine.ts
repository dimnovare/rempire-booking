/**
 * A client signed in with this visit's number gets a link of his own to it
 * and goes to its page (/{locale}/visit/<token>), or to its time step
 * (`rest`: «/move»). Anybody else, or another number's visit: back to
 * «Мои записи».
 */
import { redirect } from "next/navigation";
import { linkBase, requestBusiness } from "@/lib/business";
import { signedIn } from "@/lib/client-request";
import { dbConfigured, query } from "@/lib/db";
import { isLocale } from "@/lib/i18n";
import { isHisVisit } from "@/lib/my-visits";
import { mintVisitLink } from "@/lib/visits";

export async function openMine({ biz, locale: raw, id }: { biz: string; locale: string; id: string }, rest = ""): Promise<never> {
  const locale = isLocale(raw) ? raw : "ru";
  const business = dbConfigured() ? await requestBusiness(biz) : null;
  const session = business ? await signedIn(business) : null;
  const base = `${linkBase(business)}/${locale}`;
  if (!business || !session || !(await isHisVisit(query, business, session.phone, id))) redirect(`${base}/me`);
  redirect(`${base}/visit/${await mintVisitLink(query, id, "me")}${rest}`);
}
