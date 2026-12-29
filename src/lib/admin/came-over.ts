/**
 * «He came over from the old programme» (tools/import-altegio.mjs), or an
 * imported card was merged into his: his visits stayed there, so nothing
 * here may call him new (Dim, 29.12.2026): not the journal's «new»
 * (calendar.ts), not the reports' «Новые клиенты» (dashboards.ts), not the
 * client list's «Новые», which a mailing can go to (client-filter.ts).
 *
 * SQL over the client as `c`. The merged ones are read once for the whole
 * query, not once per row (merged_into has no index).
 */
export const CAME_OVER_SQL = `(c.source = 'import'
         or c.id in (select m.merged_into from clients m where m.source = 'import' and m.merged_into is not null))`;
