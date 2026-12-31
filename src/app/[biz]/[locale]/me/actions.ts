"use server";

import { redirect, RedirectType } from "next/navigation";
import { linkBase, requestBusiness } from "@/lib/business";
import { signedIn } from "@/lib/client-request";
import { query } from "@/lib/db";
import { isLocale } from "@/lib/i18n";
import { isHisVisit } from "@/lib/my-visits";
import { sendPushSoon, sendVisitSoon } from "@/lib/outbox";
import { cancelByClient, mintVisitLink } from "@/lib/visits";

/**
 * «Отменить» in «Мои записи»: the same cancel as on the visit's own page
 * (../visit/[token]/actions.ts), by the same rules. Everything here comes
 * from the page and is asked again: who is signed in, and whether this visit
 * is of that number. A link is made for it and used at once, so there is one
 * way to cancel, not two. It became late meanwhile: the page comes back
 * with the question to call first.
 */
export async function cancelMine(locale: string, biz: string, visitId: string, asked: boolean): Promise<void> {
  const business = await requestBusiness(String(biz));
  const id = String(visitId);
  const session = business ? await signedIn(business) : null;
  const his = business && session ? await isHisVisit(query, business, session.phone, id) : false;
  const out = business && his ? await cancelByClient(business, await mintVisitLink(query, id, "me"), Date.now(), asked === true) : "not_found";
  if (out === "cancelled") {
    sendPushSoon();
    sendVisitSoon(id);
  }
  // in this page's place, not on top of it: «back» from the cancelled visit must not lead to it as it stood (docs/client-app.md, «From page to page»)
  redirect(`${linkBase(business)}/${isLocale(locale) ? locale : "ru"}/me${out === "ask" ? `?ask=${encodeURIComponent(id)}` : ""}`, RedirectType.replace);
}
