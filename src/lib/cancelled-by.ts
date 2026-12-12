/**
 * Who cancelled a visit, in words (Dim, decision page round 19,
 * 12.12.2026): the barber's push and the bell (src/lib/push-kinds.ts) and
 * the cancelled visit's card in the admin (visit-window.tsx) say it the
 * same way.
 *
 *   the client, by his own link        «Клиент отменил запись»
 *   a login of the admin or the app    «Отменил: Слава (администратор)»
 *
 * The role word is the login's role (users.role) in small letters; a role
 * we have no word for is left out with its brackets. Nobody named (a row
 * from before round 19, a cancel by the system): no words at all, and the
 * notice stays the plain «Запись отменена».
 *
 * Pure: no database and no Node, so the browser draws it too.
 */
import type { Locale } from "./i18n";

/** «client», or the login that cancelled: its name and its role as they were then. */
export type CancelledBy = "client" | { name: string; role: string };

const WORDS: Record<Locale, { client: string; by: (who: string) => string; roles: Record<string, string> }> = {
  ru: { client: "Клиент отменил запись", by: (who) => `Отменил: ${who}`, roles: { owner: "владелец", admin: "администратор", staff: "барбер" } },
  et: { client: "Klient tühistas broneeringu", by: (who) => `Tühistas: ${who}`, roles: { owner: "omanik", admin: "administraator", staff: "barber" } },
  en: { client: "Cancelled by the client", by: (who) => `Cancelled by ${who}`, roles: { owner: "owner", admin: "administrator", staff: "barber" } },
};

/** Is this a «who cancelled» as a push row or a card carries it? */
export function isCancelledBy(v: unknown): v is CancelledBy {
  if (v === "client") return true;
  if (!v || typeof v !== "object") return false;
  const o = v as { name?: unknown; role?: unknown };
  return typeof o.name === "string" && o.name.trim() !== "" && typeof o.role === "string";
}

/** The name as a lock screen may show it: one line, 40 characters. */
const shortName = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 40);

/** «Клиент отменил запись», «Отменил: Слава (администратор)»; '' when nobody is named. */
export function cancelledByText(by: unknown, locale: Locale): string {
  if (!isCancelledBy(by)) return "";
  const w = WORDS[locale] ?? WORDS.ru;
  if (by === "client") return w.client;
  const role = Object.hasOwn(w.roles, by.role) ? w.roles[by.role] : "";
  return w.by(`${shortName(by.name)}${role ? ` (${role})` : ""}`);
}
