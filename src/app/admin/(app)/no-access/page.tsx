/**
 * /admin/no-access «Нет доступа»: where a section's door sends a login that
 * has no right to it (src/lib/auth/current.ts, NO_ACCESS): «Счета» without
 * «Счета и компании» (round 20). The other sections say it in their own
 * place (no-rights.tsx); every page, file and action of «Счета» asks a door
 * that sends the login on, so it is said here. The menus never lead here.
 */
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth/current";
import { dbConfigured } from "@/lib/db";
import { Title, Wait } from "../../lang";
import { getA } from "../../lang-server";
import { NoRights } from "../no-rights";

export default function NoAccessPage() {
  return (
    <main className="adm-page">
      <Suspense fallback={<Wait />}>
        <Loaded />
      </Suspense>
    </main>
  );
}

async function Loaded() {
  const A = await getA();
  // a barber's login or none goes where requireAdmin sends it, as on every page of the salon's side
  if (dbConfigured()) await requireAdmin();
  return (
    <>
      <Title text={A.rights.none} />
      <NoRights />
    </>
  );
}
