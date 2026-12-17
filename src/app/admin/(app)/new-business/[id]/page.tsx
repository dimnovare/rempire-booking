/**
 * /admin/new-business/<id>?step=N: «Добавить бизнес», steps 2–6 of a draft
 * (docs/multi-business.md, M5). Without ?step= it opens at the step after
 * its last saved one, so a draft left at step 3 goes on at step 3.
 */
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { dbConfigured } from "@/lib/db";
import { Wait } from "../../../lang";
import { loadWizard } from "../load";
import { Wizard } from "../wizard";

export default function DraftPage(props: PageProps<"/admin/new-business/[id]">) {
  return (
    <main className="adm-page">
      <Suspense fallback={<Wait />}>
        <Loaded {...props} />
      </Suspense>
    </main>
  );
}

async function Loaded({ params, searchParams }: PageProps<"/admin/new-business/[id]">) {
  if (!dbConfigured()) return null;
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const asked = Number(Array.isArray(sp.step) ? sp.step[0] : sp.step);
  const r = await loadWizard(id, Number.isInteger(asked) ? asked : null);
  if (r.kind === "missing") notFound();
  if (r.kind === "refused") return <p className="adm-err">{r.text}</p>;
  return <Wizard key={`${r.props.step}`} {...r.props} />;
}
