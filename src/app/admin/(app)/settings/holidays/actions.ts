"use server";

/**
 * «Настройки → Праздники»: switch a day on or off, add one, delete an
 * added one. The login and holidaysMay (the group «Настройки» and its
 * «Доступ к системным настройкам») are asked here; the rules and the
 * audit rows are src/lib/holidays.ts.
 */
import { refresh } from "next/cache";
import { requireAdmin } from "@/lib/auth/current";
import { query } from "@/lib/db";
import { addHoliday, holidaysMay, removeHoliday, setHolidayActive, type HolidayCode } from "@/lib/holidays";

type Result = { ok: true } | { ok: false; code: HolidayCode | "forbidden" };

async function ctx() {
  const { user, business } = await requireAdmin();
  return holidaysMay(user) ? { user, business } : null;
}

const s = (v: unknown, max: number) => String(v ?? "").slice(0, max);

export async function setHolidayOnAction(id: string, on: boolean): Promise<Result> {
  const c = await ctx();
  if (!c) return { ok: false, code: "forbidden" };
  const r = await setHolidayActive(query, c.business.id, c.user.id, s(id, 40), on === true);
  if (r.ok) refresh();
  return r;
}

export async function addHolidayAction(input: { day: string; name: { ru?: string; et?: string; en?: string } }): Promise<Result> {
  const c = await ctx();
  if (!c) return { ok: false, code: "forbidden" };
  const n = input?.name ?? {};
  const r = await addHoliday(query, c.business.id, c.user.id, { day: s(input?.day, 10), name: { ru: s(n.ru, 200), et: s(n.et, 200), en: s(n.en, 200) } });
  if (r.ok) refresh();
  return r.ok ? { ok: true } : r;
}

export async function removeHolidayAction(id: string): Promise<Result> {
  const c = await ctx();
  if (!c) return { ok: false, code: "forbidden" };
  const r = await removeHoliday(query, c.business.id, c.user.id, s(id, 40));
  if (r.ok) refresh();
  return r;
}
