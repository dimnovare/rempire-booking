/**
 * The staging test run (docs/test-run.md): Renat and the barbers use
 * staging on their own phones, with the live shop's products, before the
 * move to rempire.ee.
 *
 * One switch says «this is not the real thing yet»: the same one that keeps
 * staging out of search engines (src/lib/indexing.ts). Until
 * ALLOW_INDEXING=yes is set at the move, every one of these is on:
 *
 *   - the mail guard (mailGuard below, used by src/lib/outbox.ts);
 *   - the SMS and WhatsApp test numbers (SMS_TEST_TO, src/lib/sms.ts);
 *   - TEST-… invoice numbers from a counter of their own, and the «ТЕСТ /
 *     NÄIDIS» stamp on every PDF (src/lib/billing/);
 *   - «Сообщить о проблеме» (src/lib/problem-reports.ts), a quiet row in
 *     the admin's sidebar and «Ещё» and in the barber app's «Ещё»
 *     (src/components/problem-report.tsx).
 *
 * Staging looks like production (Dim, 17.12.2026: «view like it would be in
 * production»): no «Тестовая версия» line on any screen, and no marking in
 * the letters. What stays visible is what the owner needs to know (the
 * plaque's note that its code leads to staging, the notifications page's
 * note about test numbers) and the invoices' stamp, which keeps a test
 * invoice from passing for a real one.
 *
 * The shop link has its own switch, SHOP_SALES (src/lib/sales.ts): reading
 * the live shop's products is fine on staging, selling into it is not.
 */
import type { Querier } from "./db";
import { indexingAllowed } from "./indexing";

type Env = Record<string, string | undefined>;

export function testRun(env: Env = process.env): boolean {
  return !indexingAllowed(env);
}

/** Where a staging letter goes when its real reader is not on the staff (docs/accounts.md). */
export const TEST_INBOX = "rempireshopinfo@gmail.com";

export const TEST_NUMBER_PREFIX = "TEST-";

/** The addresses a staging test run may really write to besides the staff: MAIL_TEST_TO, split by «,» or «;», any case. */
export function testAddresses(env: Env): Set<string> {
  return new Set(
    String(env.MAIL_TEST_TO ?? "")
      .split(/[,;]+/)
      .map((a) => a.trim().toLowerCase())
      .filter(Boolean),
  );
}

/**
 * Who a letter really goes to on staging. Login codes never come through
 * here (they go straight to the person, src/lib/auth/login.ts). The letter
 * itself is never touched: its subject and words are the production ones.
 *   - A staff login's own address (a barber, Renat, the front desk), or one
 *     in MAIL_TEST_TO (the testers' own inboxes): as it is.
 *   - Anyone else (a client, a company on an invoice): to the test inbox
 *     (TEST_MAIL_TO, else TEST_INBOX) instead, because staging's clients are
 *     fake and an address may be somebody's. `originalTo` says who it was
 *     for; the outbox puts it in an X-Original-To header, nowhere a reader
 *     sees it.
 * In production it changes nothing.
 */
export async function mailGuard(q: Querier, to: string, env: Env = process.env): Promise<{ to: string; originalTo: string | null }> {
  if (!testRun(env)) return { to, originalTo: null };
  const addr = to.trim().toLowerCase();
  if (addr && testAddresses(env).has(addr)) return { to, originalTo: null };
  const [staff] = addr ? await q("select 1 from users where email = $1 and active", [addr]) : [];
  if (staff) return { to, originalTo: null };
  return { to: (env.TEST_MAIL_TO ?? "").trim() || TEST_INBOX, originalTo: addr || "?" };
}
