/**
 * GET /api/ics/<token>?lang=ru → the visit as a calendar file. Its change
 * link is a client link: the client address when the two addresses are split
 * (src/lib/hosts.ts), else the address it was fetched from.
 */
import { businessOfVisitToken, linkBase } from "@/lib/business";
import { dbConfigured, query } from "@/lib/db";
import { originFor, requestUrlOf } from "@/lib/hosts";
import { isLocale } from "@/lib/i18n";
import { visitIcsFor } from "@/lib/ics";
import { findVisit } from "@/lib/visits";

export async function GET(request: Request, ctx: RouteContext<"/api/ics/[token]">) {
  const { token } = await ctx.params;
  if (!dbConfigured()) return new Response("Not found", { status: 404 });
  const business = await businessOfVisitToken(token);
  const v = business ? await findVisit(query, business.id, token) : null;
  if (!v || !business) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  // the host asked for, from the Host header (src/lib/hosts.ts)
  const url = requestUrlOf(request);
  const lang = url.searchParams.get("lang");
  const locale = isLocale(lang) ? lang : isLocale(v.locale) ? v.locale : "ru";
  const ics = visitIcsFor(v, { businessName: business.name, origin: `${originFor("booking", url)}${linkBase(business)}`, token, locale });
  // named after the visit: with one name for all, Android asks «Download file again?» at the next one (Dim, 30.12.2026)
  const when = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone: business.timezone }).format(Date.parse(v.startsAt)).replace(/\D+/g, "-");
  return new Response(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${business.slug}-${when}.ics"`,
      "Cache-Control": "no-store",
    },
  });
}
