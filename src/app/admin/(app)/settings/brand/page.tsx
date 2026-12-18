/**
 * /admin/settings/brand «Бренд и фото», the first page of «Настройки →
 * Локация» (docs/altegio-pages.md, «Бренд» and «Галерея»): the salon's name
 * in online booking, its words in three languages, its logo and, since
 * round 21 (board 2), the gallery: up to eight photos on the salon's page,
 * at #gallery. The page is brand-view.tsx.
 */
import { Suspense } from "react";
import { footprint, refusal } from "@/lib/admin/delete-business";
import { ownsBusiness } from "@/lib/admin/new-business";
import { requireAdmin } from "@/lib/auth/current";
import { dbConfigured, query } from "@/lib/db";
import { adminLang } from "../../../lang-server";
import { Wait } from "../../../lang";
import { DeleteBusiness } from "../../new-business/delete-business";
import { loadLocation } from "../load";
import { BrandView } from "./brand-view";

export default function BrandPage() {
  return (
    <main className="adm-page adm-wide adm-loc">
      <Suspense fallback={<Wait />}>
        <Loaded />
      </Suspense>
      <Suspense fallback={null}>
        <DeleteHere />
      </Suspense>
    </main>
  );
}

async function Loaded() {
  return loadLocation((loc, view) => <BrandView initial={{ name: loc.name, about: loc.about }} logo={loc.logo} photos={loc.photos} view={view} />);
}


/**
 * «Удалить бизнес» at the foot (Dim, 18.12: "we also need to be able to delete businesses"): for an owner
 * of it, and only for a business that may go (src/lib/admin/delete-business.ts: never the main one, never a
 * login's own). REMPIRE's page shows nothing here.
 */
async function DeleteHere() {
  if (!dbConfigured()) return null;
  const { user, business } = await requireAdmin();
  if (user.role !== "owner" || !(await ownsBusiness(query, user.id, business.id))) return null;
  if (await refusal(query, business.id, user.id)) return null;
  const fp = await footprint(query, business.id);
  if (!fp) return null;
  return (
    <div className="nb-del-row">
      <DeleteBusiness id={business.id} name={fp.name} lang={await adminLang()} draft={fp.status === "draft"} counts={fp} />
    </div>
  );
}
