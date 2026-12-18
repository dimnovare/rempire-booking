/**
 * «Сотрудники» in the open business's own words (docs/multi-business.md,
 * M3): its staff word where «барбер» stands, so a tattoo studio's list is
 * «Тату-мастера» and its card's back link says so, and its name where
 * «REMPIRE» stands (src/lib/brand.ts, rebrand). REMPIRE's words are the
 * words as written, the same object.
 *
 * Only the sections the staff pages read: the rest of the admin keeps its
 * words as they are (some name REMPIRE's company on purpose, «Счета»).
 * No React here: the server pages (lang-server.ts, getStaffA) and the
 * client ones (lang.tsx, StaffWords) call it alike.
 */
import { rebrand, type Brand } from "@/lib/brand";
import type { Copy } from "./copy";

/** The sections «Сотрудники» (src/app/admin/(app)/staff) takes its words from. */
export const STAFF_SECTIONS = ["staff", "staffTable", "visit", "services", "block", "app", "cal"] as const satisfies readonly (keyof Copy)[];

export function staffCopy(A: Copy, brand: Brand | null | undefined): Copy {
  if (!brand || brand.isDefault) return A;
  const out = { ...A } as Record<string, unknown>;
  for (const k of STAFF_SECTIONS) out[k] = rebrand(A[k], brand);
  return out as Copy;
}
