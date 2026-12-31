"use server";

import { redirect, RedirectType } from "next/navigation";
import { businessOfVisitToken, linkBase } from "@/lib/business";
import { query } from "@/lib/db";
import { isLocale } from "@/lib/i18n";
import { sendPushSoon, sendVisitSoon } from "@/lib/outbox";
import { cancelByClient, findVisit } from "@/lib/visits";

/**
 * The client cancels from their own link. The token is the only proof
 * needed, and cancelByClient checks it, the status and the cutoff again.
 * `asked`: his page asked him to call the salon first, as it is late
 * (src/lib/late.ts); it became late with the page open: nothing is cancelled,
 * and the page comes back with the question.
 * The visit's own business, whatever the address (docs/multi-business.md, M4).
 */
export async function cancelVisit(locale: string, token: string, asked: boolean): Promise<void> {
  const business = await businessOfVisitToken(String(token));
  const visit = business ? await findVisit(query, business.id, String(token)) : null;
  // the barber's push and the client's «cancelled» letter go right after
  // this answer, not at the next cron run
  const out = business && visit ? await cancelByClient(business, String(token), Date.now(), asked === true) : "not_found";
  if (visit && out === "cancelled") {
    sendPushSoon();
    sendVisitSoon(visit.id);
  }
  // in this page's place, not on top of it: «back» from the cancelled visit must not lead to it as it stood (docs/client-app.md, «From page to page»)
  redirect(`${linkBase(business)}/${isLocale(locale) ? locale : "ru"}/visit/${encodeURIComponent(String(token))}${out === "ask" ? "?ask=cancel" : ""}`, RedirectType.replace);
}
