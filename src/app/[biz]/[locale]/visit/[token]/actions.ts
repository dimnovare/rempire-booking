"use server";

import { redirect } from "next/navigation";
import { businessOfVisitToken, linkBase } from "@/lib/business";
import { query } from "@/lib/db";
import { isLocale } from "@/lib/i18n";
import { sendPushSoon, sendVisitSoon } from "@/lib/outbox";
import { cancelByClient, findVisit } from "@/lib/visits";

/**
 * The client cancels from their own link. The token is the only proof
 * needed, and cancelByClient checks it, the status and the cutoff again.
 * The visit's own business, whatever the address (docs/multi-business.md, M4).
 */
export async function cancelVisit(locale: string, token: string): Promise<void> {
  const business = await businessOfVisitToken(String(token));
  const visit = business ? await findVisit(query, business.id, String(token)) : null;
  // the barber's push and the client's «cancelled» letter go right after
  // this answer, not at the next cron run
  if (business && visit && (await cancelByClient(business, String(token))) === "cancelled") {
    sendPushSoon();
    sendVisitSoon(visit.id);
  }
  redirect(`${linkBase(business)}/${isLocale(locale) ? locale : "ru"}/visit/${encodeURIComponent(String(token))}`);
}
