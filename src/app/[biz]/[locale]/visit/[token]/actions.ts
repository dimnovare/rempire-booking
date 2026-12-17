"use server";

import { redirect } from "next/navigation";
import { businessOfVisitToken, linkBase } from "@/lib/business";
import { isLocale } from "@/lib/i18n";
import { sendPushSoon } from "@/lib/outbox";
import { cancelByClient } from "@/lib/visits";

/**
 * The client cancels from their own link. The token is the only proof
 * needed, and cancelByClient checks it, the status and the cutoff again.
 * The visit's own business, whatever the address (docs/multi-business.md, M4).
 */
export async function cancelVisit(locale: string, token: string): Promise<void> {
  const business = await businessOfVisitToken(String(token));
  // the barber's push goes right after this answer, not at the next cron run
  if (business && (await cancelByClient(business, String(token))) === "cancelled") sendPushSoon();
  redirect(`${linkBase(business)}/${isLocale(locale) ? locale : "ru"}/visit/${encodeURIComponent(String(token))}`);
}
