/**
 * /admin/new-business: «Добавить бизнес», step 1 (docs/multi-business.md,
 * M5). An owner only; the switch's list links here. Drafts not finished
 * are listed under it, to go on with. The other steps are /admin/new-business/<id>.
 */
import { Suspense } from "react";
import { dbConfigured } from "@/lib/db";
import { Wait } from "../../lang";
import { loadWizard } from "./load";
import { Wizard } from "./wizard";

export default function NewBusinessPage() {
  return (
    <main className="adm-page">
      <Suspense fallback={<Wait />}>
        <Loaded />
      </Suspense>
    </main>
  );
}

async function Loaded() {
  if (!dbConfigured()) return null;
  const r = await loadWizard(null, null);
  if (r.kind !== "ok") return <p className="adm-err">{r.kind === "refused" ? r.text : ""}</p>;
  return <Wizard {...r.props} />;
}
