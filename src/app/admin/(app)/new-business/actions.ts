"use server";

/**
 * «Добавить бизнес»'s actions (docs/multi-business.md, M5): each step saves
 * on «Дальше». Every action checks the login itself: an owner of the
 * business the wizard works on (new-business.ts, ownsBusiness). The draft
 * is not the session's business, so these never take the form's business
 * from the session; they name it, and the owner check decides.
 */
import { updateTag } from "next/cache";
import { cookies } from "next/headers";
import { deleteBusiness, footprint, needsName } from "@/lib/admin/delete-business";
import { BIZ_COOKIE, SESSION_COOKIE_MAX_AGE } from "@/lib/auth/cookie";
import { removeLogo, saveLogo } from "@/lib/admin/location";
import { PHOTO_MAX_BYTES } from "@/lib/admin/staff";
import { requireAdmin } from "@/lib/auth/current";
import {
  addNewPerson,
  addPersonFrom,
  cleanDrafts,
  createDraftBusiness,
  openBusiness,
  ownsBusiness,
  removePersonFrom,
  saveHours,
  saveNameStep,
  saveServices,
  saveWhere,
  servicesOf,
  serviceTemplates,
  suggestSlug,
  weekOf,
  DEFAULT_WEEK,
  type DraftInput,
  type ServiceDraft,
  type Week,
  type WhereInput,
} from "@/lib/admin/new-business";
import type { BusinessKind } from "@/lib/availability";
import { query } from "@/lib/db";
import { bizTag } from "@/lib/public-business";

type Res<T = object> = ({ ok: true } & T) | { ok: false; field: string };

/** The login, an owner of the business it works from. */
async function owner() {
  const { user, business } = await requireAdmin();
  return user.role === "owner" ? { user, business } : null;
}

const fresh = async (id: string) => {
  const [b] = await query<{ slug: string }>("select slug from businesses where id = $1", [id]);
  if (b) updateTag(bizTag(b.slug));
};

/**
 * Step 2's logo, for the business being set up (not the open one): the picture «Бренд» takes
 * (settings/actions.ts, uploadLogoAction), shrunk by the browser, stored and shown the same way.
 */
export async function uploadDraftLogoAction(id: string, form: FormData): Promise<Res<{ url: string }>> {
  const me = await owner();
  if (!me || !(await ownsBusiness(query, me.user.id, String(id)))) return { ok: false, field: "forbidden" };
  const file = form?.get?.("image");
  if (!(file instanceof Blob) || file.size < 1 || file.size > PHOTO_MAX_BYTES) return { ok: false, field: "logo" };
  const r = await saveLogo({ id: String(id) }, new Uint8Array(await file.arrayBuffer()), me.user);
  if (!r.ok) return r;
  await fresh(String(id));
  return { ok: true, url: r.url };
}

/** «Убрать»: back to the name's first letter. */
export async function removeDraftLogoAction(id: string): Promise<Res> {
  const me = await owner();
  if (!me || !(await ownsBusiness(query, me.user.id, String(id)))) return { ok: false, field: "forbidden" };
  const r = await removeLogo({ id: String(id) }, me.user);
  if (!r.ok) return r;
  await fresh(String(id));
  return { ok: true };
}

/** The link a name suggests, as he types. */
export async function suggestSlugAction(name: string, exceptId?: string | null): Promise<string> {
  if (!(await owner())) return "";
  return suggestSlug(query, String(name ?? ""), exceptId ?? null);
}

/** Step 1, the first time: the draft is made. */
export async function createBusinessAction(input: DraftInput): Promise<Res<{ id: string }>> {
  const me = await owner();
  if (!me) return { ok: false, field: "forbidden" };
  const r = await createDraftBusiness(query, me.user.id, me.business.id, input);
  return r.ok ? { ok: true, id: r.id } : r;
}

/** Steps 1–4 again or for the first time; 5 is its own actions; 6 is «Открыть запись». */
export async function saveStepAction(id: string, step: number, data: unknown): Promise<Res> {
  const me = await owner();
  if (!me || !(await ownsBusiness(query, me.user.id, String(id)))) return { ok: false, field: "forbidden" };
  let r: Res;
  if (step === 1) r = await saveNameStep(query, id, data as DraftInput);
  else if (step === 2) r = await saveWhere(query, id, data as WhereInput);
  else if (step === 3) r = await saveHours(query, id, data);
  else if (step === 4) {
    const drafts = cleanDrafts(data);
    r = drafts ? await saveServices(query, id, drafts) : { ok: false, field: "services" };
  } else if (step === 5) {
    const [n] = await query<{ n: number }>("select count(*)::int as n from staff where business_id = $1 and active", [id]);
    if (!Number(n?.n)) return { ok: false, field: "people" };
    await query("update businesses set setup_step = greatest(setup_step, 5) where id = $1", [id]);
    r = { ok: true };
  } else r = { ok: false, field: "step" };
  if (r.ok) await fresh(id);
  return r;
}

/** Step 3's «Как в REMPIRE»: the week the business it starts from is open. */
export async function weekFromAction(fromId: string): Promise<Week> {
  const me = await owner();
  if (!me || !(await ownsBusiness(query, me.user.id, String(fromId)))) return DEFAULT_WEEK;
  return weekOf(query, fromId);
}

/** Step 4's two lists: the source's services, or the ready list for the kind. */
export async function serviceListAction(kind: BusinessKind, fromId: string | null): Promise<ServiceDraft[]> {
  const me = await owner();
  if (!me) return [];
  if (fromId && (await ownsBusiness(query, me.user.id, fromId))) return servicesOf(query, fromId);
  return serviceTemplates(kind);
}

/** Step 5: a new person by name and e-mail. */
export async function addPersonAction(id: string, input: { name: string; email?: string }): Promise<Res<{ staffId: string }>> {
  const me = await owner();
  if (!me || !(await ownsBusiness(query, me.user.id, String(id)))) return { ok: false, field: "forbidden" };
  const r = await addNewPerson(query, id, input, me.user.id);
  if (r.ok) await fresh(id);
  return r;
}

/** Step 5's «Уже работает у вас», and the barber card's «Работает также в». */
export async function linkPersonAction(id: string, staffId: string): Promise<Res<{ staffId: string }>> {
  const me = await owner();
  if (!me) return { ok: false, field: "forbidden" };
  const r = await addPersonFrom(query, String(id), String(staffId), me.user.id);
  if (r.ok) await fresh(id);
  return r;
}

/** Step 6: «Открыть запись». */
export async function openBusinessAction(id: string): Promise<Res> {
  const me = await owner();
  if (!me || !(await ownsBusiness(query, me.user.id, String(id)))) return { ok: false, field: "forbidden" };
  const r = await openBusiness(query, id, me.user.id);
  if (r.ok) await fresh(id);
  return r;
}

/** The barber card's «Работает также в» → «Убрать»: his place in that business ends; his visits there stay. */
export async function unlinkPersonAction(businessId: string, staffId: string): Promise<Res> {
  const me = await owner();
  if (!me || !(await ownsBusiness(query, me.user.id, String(businessId)))) return { ok: false, field: "forbidden" };
  const r = await removePersonFrom(query, String(businessId), String(staffId), me.user.id);
  if (r.ok) await fresh(businessId);
  return r;
}

/**
 * «Удалить бизнес» / «Удалить черновик» (src/lib/admin/delete-business.ts): an owner of it. One with
 * visits, clients or invoices asks for its name typed. This device goes back to the login's own business.
 */
export async function deleteBusinessAction(id: string, typedName?: string): Promise<Res<{ to: string }>> {
  const me = await owner();
  const bid = String(id ?? "");
  if (!me || !(await ownsBusiness(query, me.user.id, bid))) return { ok: false, field: "forbidden" };
  const fp = await footprint(query, bid);
  if (!fp) return { ok: false, field: "refused:not_found" };
  if (needsName(fp) && String(typedName ?? "").trim().toLowerCase() !== fp.name.trim().toLowerCase()) return { ok: false, field: "confirm" };
  const [b] = await query<{ slug: string }>("select slug from businesses where id = $1", [bid]);
  const r = await deleteBusiness(null, bid, me.user.id);
  if (!r.ok) return { ok: false, field: `refused:${r.why}` };
  if (b) updateTag(bizTag(b.slug));
  const [s] = await query<{ business_id: string }>("select business_id from sessions where id = $1", [me.user.sessionId]);
  if (s) (await cookies()).set(BIZ_COOKIE, s.business_id, { path: "/", sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: SESSION_COOKIE_MAX_AGE });
  return { ok: true, to: "/admin" };
}
