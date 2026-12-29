/**
 * The salon's blacklist (Renat, 23.12.2026; migration 065). A barber adds a
 * client of his with a reason; every barber then sees the mark on that
 * client's visits, in the day, in the visit and on his card, and decides
 * for himself. It stops nothing: the client is not told, is not deleted,
 * and books online as before.
 *
 * Rights (src/lib/auth/rights.ts), none of its own:
 *   seen by    a login with «Доступ к данным клиентов» (each reader cuts it);
 *   added by   one that may change the note about the client
 *              («Редактировать примечание»), for a client it is shown;
 *   taken off  by the login that added him, or by the owner.
 *
 * The change log says that it happened, by whom and how long the reason
 * was, never its words (as the note's), so anonymising a client leaves
 * nothing about him there.
 */
import { can, type Holder } from "./auth/rights";
import type { Business } from "./availability";
import { clientSeen } from "./admin/client-scope";
import { isUuid } from "./admin/visits";
import { columnClientsSeen, isMyClient } from "./barber/book";
import { withTx } from "./db";

export const REASON_MAX = 300;

/** May this login take him off: it added him, or it is the owner. */
export const mayUnlist = (who: Holder, addedBy: string | null): boolean => who.role === "owner" || (!!who.id && who.id === addedBy);

/** `reason`: nothing written, and the other barbers have to know why. */
export type BlacklistOutcome = "ok" | "not_found" | "forbidden" | "reason";
type Login = Holder & { id: string };

/**
 * Put a client on the list, or take him off (`reason` null). `staffId`: from
 * the barber app, where he must be a client of that column (`opened`: a
 * colleague's, from a visit he has open); without it (the admin) he must be one the login is shown. Adding one who is on it already
 * keeps the first barber's words; taking off one who is not is «ok».
 */
export async function setBlacklist(business: Business, who: Login, clientId: string, reason: string | null, staffId?: string, now = Date.now(), opened = false): Promise<BlacklistOutcome> {
  if (!isUuid(clientId)) return "not_found";
  if (!can(who, "visit.client_data")) return "forbidden";
  if (reason !== null && !can(who, "clients.note.edit")) return "forbidden";
  const words = (reason ?? "").replace(/\s+/g, " ").trim().slice(0, REASON_MAX);
  if (reason !== null && !words) return "reason";
  return withTx(async (tx) => {
    const his = staffId === undefined ? await clientSeen(tx, business.id, who, clientId) : (opened || columnClientsSeen(who, staffId)) && (await isMyClient(tx, business.id, staffId, clientId));
    if (!his) return "not_found";
    const [c] = await tx<{ on_list: boolean; by: string | null }>(
      `select blacklisted_at is not null as on_list, blacklisted_by as by from clients
        where id = $1 and business_id = $2 and merged_into is null and anonymised_at is null for update`,
      [clientId, business.id],
    );
    if (!c) return "not_found";
    const from = staffId === undefined ? { by: "admin" } : { by: "barber", staff_id: staffId };
    if (reason === null) {
      if (!c.on_list) return "ok";
      if (!mayUnlist(who, c.by)) return "forbidden";
      await tx("update clients set blacklisted_at = null, blacklisted_by = null, blacklisted_by_name = '', blacklist_reason = '', updated_at = now() where id = $1", [clientId]);
      await tx("insert into audit (actor, entity, entity_id, action, after) values ($1, 'client', $2, 'blacklist_remove', $3::jsonb)", [who.id, clientId, JSON.stringify(from)]);
      return "ok";
    }
    if (c.on_list) return "ok";
    // his name as the visit's history says it: the login's, else its barber's, else the e-mail's first part
    const [me] = await tx<{ name: string | null }>(
      `select coalesce(nullif(u.name, ''), s.display_name, split_part(u.email, '@', 1)) as name
         from member_logins u left join staff s on s.id = u.staff_id where u.business_id = $1 and u.id::text = $2`,
      [business.id, who.id],
    );
    await tx("update clients set blacklisted_at = $2, blacklisted_by = $3, blacklisted_by_name = $4, blacklist_reason = $5, updated_at = now() where id = $1", [
      clientId,
      new Date(now),
      me ? who.id : null,
      (me?.name ?? "").trim().slice(0, 120),
      words,
    ]);
    await tx("insert into audit (actor, entity, entity_id, action, after) values ($1, 'client', $2, 'blacklist_add', $3::jsonb)", [who.id, clientId, JSON.stringify({ ...from, length: words.length })]);
    return "ok";
  });
}
