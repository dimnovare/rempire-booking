/**
 * Who is signed in, as the frame says it (docs/apps.md, «One app for
 * Renat»): the name, the picture of the barber the login is linked to, and
 * the role in words, «Владелец и барбер» for an owner who cuts too. The
 * head of «Ещё» shows the role; the sidebar's foot shows the name and the
 * e-mail, as the admin we follow, with the role on a hover.
 *
 * And where (docs/multi-business.md, M2): the business this device has
 * open, every business the login works in with its unread bell rows, and
 * whether it may add one («Добавить бизнес»: an owner). The switch
 * (business-switch.tsx) shows for an owner always, for anyone else with
 * two businesses or more.
 */
import { PRESETS, isRoleCode } from "@/lib/auth/rights-catalogue";
import { unreadElsewhere } from "@/lib/auth/memberships";
import type { StaffUser } from "@/lib/auth/sessions";
import { query } from "@/lib/db";
import { defaultSlug } from "@/lib/default-slug";
import type { Copy } from "../copy";

/** One business in the switch's list. */
export type Place = { id: string; name: string; logo: string | null; draft: boolean; unread: number; /** REMPIRE's own: its tower */ own: boolean };

export type Who = {
  name: string;
  email: string;
  role: string;
  photoUrl: string | null;
  owner: boolean;
  /** the business this device has open; `own` is REMPIRE's (its tower mark and name as before) */
  business: { id: string; name: string; logo: string | null; own: boolean };
  /** every business of this login, the open one included, by name */
  places: Place[];
  /** «Добавить бизнес»: an owner of the open business */
  canAdd: boolean;
};

/** «Владелец», «Администратор»: the login's preset by its name, as «Доступ» has it; «… и барбер» when it is linked to a barber. */
export function roleWords(A: Copy, user: Pick<StaffUser, "role" | "staffId" | "rights">): string {
  const role = user.role !== "staff" && isRoleCode(user.rights.preset) ? PRESETS[user.rights.preset][A.lang] : (A.account.roles[user.role] ?? user.role);
  return user.role !== "staff" && user.staffId ? A.more.andBarber(role) : role;
}

export async function whoAmI(A: Copy, user: StaffUser): Promise<Who> {
  // (a picture that cannot be read is no picture: the initial stands in; dots that cannot be read are none)
  const [[s], unread] = await Promise.all([
    user.staffId
      ? query<{ photo_url: string | null }>("select photo_url from staff where id = $1 and business_id = $2", [user.staffId, user.businessId]).catch(() => [])
      : Promise.resolve([]),
    (user.businesses?.length ?? 0) > 1 ? unreadElsewhere(query, user.id, user.businessId).catch(() => ({}) as Record<string, number>) : Promise.resolve({} as Record<string, number>),
  ]);
  const list = user.businesses ?? [];
  const open = list.find((m) => m.businessId === user.businessId);
  const places: Place[] = list
    .map((m) => ({ id: m.businessId, name: m.name, logo: m.logo, draft: m.draft, unread: unread[m.businessId] ?? 0, own: m.slug === defaultSlug() }))
    .sort((a, b) => a.name.localeCompare(b.name, A.intl));
  return {
    name: user.name || user.email,
    email: user.email,
    role: roleWords(A, user),
    photoUrl: s?.photo_url ?? null,
    owner: user.role === "owner",
    business: { id: user.businessId, name: open?.name ?? "REMPIRE", logo: open?.logo ?? null, own: !open || open.slug === defaultSlug() },
    places,
    canAdd: user.role === "owner",
  };
}
