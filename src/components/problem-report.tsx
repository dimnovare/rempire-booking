/**
 * «Сообщить о проблеме» (docs/test-run.md; src/lib/problem-reports.ts): the
 * testers' way to say what went wrong, on staging only, gone at the move
 * (src/lib/test-run.ts: ALLOW_INDEXING=yes).
 *
 * Staging looks like production (Dim, 17.12.2026): there is no «Тестовая
 * версия» line any more, so the report has no banner to live in. This is
 * its sheet, mounted once in the admin's frame and once in the barber
 * app's; it shows nothing until a quiet row asks for it
 * (openProblemReport in problem-report-view.tsx):
 *
 *   - the admin from 900px: the thin row at the foot of the sidebar
 *     (src/app/admin/(app)/sidebar.tsx);
 *   - the admin on a phone: the last row of «Ещё», over «Выйти»
 *     (src/app/admin/(app)/more/page.tsx);
 *   - the barber app: a button on its «Ещё» (src/app/b/(app)/more/page.tsx).
 *
 * A sync server wrapper: it reads only the switch, so a layout can hold it
 * without waiting for the request; the words come from useA()/useB().
 */
import { testRun } from "@/lib/test-run";
import { AdminProblemReport, BarberProblemReport } from "./problem-report-view";

export function ProblemReport({ app }: { app: "admin" | "b" }) {
  if (!testRun()) return null;
  return app === "b" ? <BarberProblemReport /> : <AdminProblemReport />;
}
