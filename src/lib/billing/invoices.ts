/**
 * C5: REMPIRE's invoices to the barbers, replacing Isolta (decision 7;
 * docs/phase-c.md).
 *
 *   draft      made on the billing day for the month before (planInvoiceDrafts,
 *              from the cron), or by Renat's «Собрать черновики». One per
 *              receiver and month: the chair rent, every sale not billed yet
 *              (a client sale only as his 17 % taken off: the client paid
 *              on REMPIRE's terminal, 23.12.2026; a product taken for
 *              himself at the purchase price; Renat's minus rows).
 *              Renat changes, adds or takes off lines. It starts on the
 *              receiver's company, else the default one; «От кого» moves
 *              it to another (changeDraftIssuer, round 20).
 *   issued     «Выставить»: the next number of the issuer's series, from
 *              invoice_counters in the same transaction (no gaps, no twins),
 *              both parties frozen as printed, the PDF letter queued in the
 *              outbox. Never edited again. Refused, as Isolta refuses to
 *              send, while the issuer has no IBAN or no address, and while
 *              its total is not above zero (nothing_due).
 *   paid       «Оплачен» when the money is in.
 *   credited   a credit invoice (its own number, every line negated) took it
 *              back. Its sales and its month are free again for a new draft.
 *   discarded  a draft thrown away. Nothing is deleted.
 *
 * «Новый счёт» → the receiver (Dim, 19.11.2026: Renat's whole routine in
 * Isolta) is openDraft(): the draft he has open, else the month being
 * invoiced as above, else a free invoice (015): dated today, beside the
 * month's own, with only the lines he types.
 *
 * VAT (decision 13): a line carries the issuer's rate only when the issuer is
 * VAT-registered and the receiver's vat_mode is 'vat'; a product line takes
 * the rate it was sold at. Every amount is what the barber pays, VAT inside
 * (src/lib/money.ts), so «no VAT» changes the split, not the total.
 */
import { getBusinessById, type Business } from "../availability";
import { query, withTx, type Querier } from "../db";
import { amountText, bpText, isBasis, lineAmounts } from "../money";
import { addDays, localParts, startOfDay, todayIn, zonedToUtc } from "../tz";
import { TEST_NUMBER_PREFIX, testRun } from "../test-run";
import { counterYear, formatNumber, issuerById, listReceivers, receiverById, rentOn, type Issuer, type Receiver } from "./parties";

type Env = Record<string, string | undefined>;

export type InvoiceStatus = "draft" | "issued" | "paid" | "credited" | "discarded";
/** `product`: a client sale, which bills only the barber's share of it, as a minus (shareLine); `self`: a product he took. */
export type LineKind = "rent" | "product" | "self" | "other";

export type Party = { name: string; regCode: string; vatNumber: string; address: string; email: string; phone?: string; iban?: string; bankName?: string; note?: string };

export type InvoiceLine = {
  id: string;
  position: number;
  kind: LineKind;
  text: string;
  qty: number;
  unitCents: number;
  discountCents: number;
  vatBp: number;
  grossCents: number;
  netCents: number;
  vatCents: number;
  saleId: string | null;
  rentMonth: string | null;
  dropped: boolean;
  /** the sold product's barcode, for a line that bills a sale; null for a typed line */
  itemNo: string | null;
};

export type Invoice = {
  id: string;
  issuerId: string;
  receiverId: string;
  receiverName: string;
  staffId: string | null;
  staffName: string | null;
  kind: "invoice" | "credit";
  creditOf: string | null;
  creditOfNumber: string | null;
  creditedBy: string | null;
  status: InvoiceStatus;
  /** a free invoice: beside the month's own, only typed lines (015) */
  free: boolean;
  number: string | null;
  periodFrom: string;
  periodTo: string;
  issuedOn: string | null;
  dueOn: string | null;
  seller: Party | null;
  buyer: Party | null;
  locale: "ru" | "et" | "en";
  netCents: number;
  vatCents: number;
  grossCents: number;
  note: string;
  sentAt: string | null;
  paidAt: string | null;
  emailStatus: string | null;
  /** brought over from Isolta as history (027): never sent from here, its events start at the import */
  imported: boolean;
};

type Fail<C extends string = string> = { ok: false; code: C };

/* ---------- months ---------- */

const pad = (n: number) => String(n).padStart(2, "0");

/** «2026-10» → its first and last day. */
export function monthRange(ym: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12 || y < 2000 || y > 2999) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${pad(last)}` };
}

export const monthOf = (date: string) => date.slice(0, 7);

export function shiftMonth(ym: string, by: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/** The moments a month starts and ends on the salon's clock. */
export function monthMoments(ym: string, tz: string): { from: Date; to: Date } {
  const r = monthRange(ym)!;
  return { from: new Date(startOfDay(r.from, tz)), to: new Date(startOfDay(addDays(r.to, 1), tz)) };
}

/* ---------- reading ---------- */

type InvoiceRow = {
  id: string;
  issuer_id: string;
  receiver_id: string;
  receiver_name: string;
  staff_id: string | null;
  staff_name: string | null;
  kind: "invoice" | "credit";
  credit_of: string | null;
  credit_of_number: string | null;
  credited_by: string | null;
  status: InvoiceStatus;
  free: boolean;
  number: string | null;
  period_from: string;
  period_to: string;
  issued_on: string | null;
  due_on: string | null;
  seller: Party | null;
  buyer: Party | null;
  locale: "ru" | "et" | "en";
  net_cents: number;
  vat_cents: number;
  gross_cents: number;
  note: string;
  sent_at: Date | null;
  paid_at: Date | null;
  email_status: string | null;
  source: string;
};

const INVOICE_SQL = `
  select i.id, i.issuer_id, i.receiver_id, r.legal_name as receiver_name, i.staff_id, s.display_name as staff_name,
         i.kind, i.credit_of, o.number as credit_of_number, c.id as credited_by, i.status, i.free, i.number,
         to_char(i.period_from, 'YYYY-MM-DD') as period_from, to_char(i.period_to, 'YYYY-MM-DD') as period_to,
         to_char(i.issued_on, 'YYYY-MM-DD') as issued_on, to_char(i.due_on, 'YYYY-MM-DD') as due_on,
         i.seller, i.buyer, i.locale, i.net_cents, i.vat_cents, i.gross_cents, i.note, i.sent_at, i.paid_at, i.source,
         (select n.status from notifications n where n.kind = 'invoice' and n.payload->>'invoiceId' = i.id::text order by n.created_at desc limit 1) as email_status
    from invoices i
    join invoice_receivers r on r.id = i.receiver_id
    left join staff s on s.id = i.staff_id
    left join invoices o on o.id = i.credit_of
    left join invoices c on c.credit_of = i.id`;

const invoiceOf = (r: InvoiceRow): Invoice => ({
  id: r.id,
  issuerId: r.issuer_id,
  receiverId: r.receiver_id,
  receiverName: r.receiver_name,
  staffId: r.staff_id,
  staffName: r.staff_name,
  kind: r.kind,
  creditOf: r.credit_of,
  creditOfNumber: r.credit_of_number,
  creditedBy: r.credited_by,
  status: r.status,
  free: r.free,
  number: r.number,
  periodFrom: r.period_from,
  periodTo: r.period_to,
  issuedOn: r.issued_on,
  dueOn: r.due_on,
  seller: r.seller,
  buyer: r.buyer,
  locale: r.locale,
  netCents: r.net_cents,
  vatCents: r.vat_cents,
  grossCents: r.gross_cents,
  note: r.note,
  sentAt: r.sent_at ? new Date(r.sent_at).toISOString() : null,
  paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
  emailStatus: r.email_status,
  imported: r.source === "isolta",
});

type LineRow = {
  id: string;
  position: number;
  kind: LineKind;
  text: string;
  qty: number;
  unit_cents: number;
  discount_cents: number;
  vat_bp: number;
  gross_cents: number;
  net_cents: number;
  vat_cents: number;
  sale_id: string | null;
  rent_month: string | null;
  dropped: boolean;
  item_no: string | null;
};

const lineOf = (r: LineRow): InvoiceLine => ({
  id: r.id,
  position: r.position,
  kind: r.kind,
  text: r.text,
  qty: r.qty,
  unitCents: r.unit_cents,
  discountCents: r.discount_cents,
  vatBp: r.vat_bp,
  grossCents: r.gross_cents,
  netCents: r.net_cents,
  vatCents: r.vat_cents,
  saleId: r.sale_id,
  rentMonth: r.rent_month,
  dropped: r.dropped,
  itemNo: r.item_no,
});

export async function invoiceById(q: Querier, businessId: string, id: string): Promise<Invoice | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [r] = await q<InvoiceRow>(`${INVOICE_SQL} where i.id = $1 and i.business_id = $2`, [id, businessId]);
  return r ? invoiceOf(r) : null;
}

export async function invoiceLines(q: Querier, invoiceId: string, withDropped = false): Promise<InvoiceLine[]> {
  const rows = await q<LineRow>(
    `select l.id, l.position, l.kind, l.text, l.qty, l.unit_cents, l.discount_cents, l.vat_bp, l.gross_cents, l.net_cents, l.vat_cents, l.sale_id,
            to_char(l.rent_month, 'YYYY-MM-DD') as rent_month, l.dropped, p.barcode as item_no
       from invoice_lines l left join product_sales p on p.id = l.sale_id
      where l.invoice_id = $1 ${withDropped ? "" : "and not l.dropped"} order by l.position`,
    [invoiceId],
  );
  return rows.map(lineOf);
}

/** Invoices for a month (by the month they bill; a free one by its day), or one barber's, or all of them, newest first. */
export async function listInvoices(q: Querier, businessId: string, opts: { month?: string; staffId?: string; issuedOnly?: boolean } = {}): Promise<Invoice[]> {
  const where = ["i.business_id = $1"];
  const params: unknown[] = [businessId];
  if (opts.month) {
    const r = monthRange(opts.month);
    if (r) {
      params.push(r.from, r.to);
      where.push(`i.period_from between $${params.length - 1}::date and $${params.length}::date`);
    }
  }
  if (opts.staffId) {
    params.push(opts.staffId);
    where.push(`i.staff_id = $${params.length}`);
  }
  if (opts.issuedOnly) where.push("i.status not in ('draft', 'discarded')");
  const rows = await q<InvoiceRow>(`${INVOICE_SQL} where ${where.join(" and ")} order by i.period_from desc, i.number desc nulls first, r.legal_name`, params);
  return rows.map(invoiceOf);
}

/* ---------- drafts ---------- */

/** The VAT rate of a line on this receiver's invoices from this issuer. */
export function vatFor(issuer: Pick<Issuer, "vatNumber" | "vatBp">, receiver: Pick<Receiver, "vatMode">, saleVatBp?: number): number {
  if (!issuer.vatNumber || receiver.vatMode === "none") return 0;
  return saleVatBp ?? issuer.vatBp;
}

const LIVE = "('draft', 'issued', 'paid')";

/** Estonian with an English line, as the PDF (the accountant reads Estonian). */
const RENT_TEXT = (month: string) => `Töökoha üür ${month.slice(5, 7)}.${month.slice(0, 4)} / Chair rent`;
const SELF_TEXT = (name: string) => `${name} (enda tarbeks / for own use)`.slice(0, 200);
/** the test run: the shop had no purchase price, so the line is 0 € and says so */
const SELF_NO_PURCHASE_TEXT = (name: string) => `${name} (enda tarbeks, ostuhind puudub / for own use, no purchase price)`.slice(0, 200);

/**
 * A client sale on his invoice (23.12.2026). The client paid REMPIRE's
 * terminal, so the price is no debt of his: the line is only his share, as a
 * minus price (a 20 € product: 1 × −3,40). A minus row (qty −1) gives it
 * back. The text names the share, the product and the price it is counted
 * from. A long product name is cut, never the price after it.
 */
const SHARE_HEAD = (bp: number) => `Vahendustasu ${bpText(bp)}: `;
export function shareLine(s: { name: string; qty: number; unitCents: number; listCents: number; basis: string | null; bp: number; shareCents: number }): Pick<NewLine, "kind" | "text" | "qty" | "unitCents" | "discountCents"> {
  const back = s.qty < 0;
  const price = isBasis(s.basis) && s.basis === "gross-list" ? s.listCents : s.unitCents;
  const tail = `, ${Math.abs(s.qty)} × ${amountText(price)} €${back ? " (tagastus)" : ""} / Commission${back ? " (return)" : ""}`;
  const head = SHARE_HEAD(s.bp);
  // ten characters spare: another % may be a longer one (followSaleShares)
  const text = `${head}${s.name.slice(0, 190 - head.length - tail.length)}${tail}`;
  return { kind: "product", text, qty: back ? -1 : 1, unitCents: -Math.abs(s.shareCents), discountCents: 0 };
}

type NewLine = { kind: LineKind; text: string; qty: number; unitCents: number; discountCents: number; vatBp: number; saleId?: string | null; rentMonth?: string | null };

async function insertLines(tx: Querier, invoiceId: string, lines: NewLine[], start = 0) {
  for (const [i, l] of lines.entries()) {
    const a = lineAmounts(l);
    await tx(
      `insert into invoice_lines (invoice_id, position, kind, text, qty, unit_cents, discount_cents, vat_bp, gross_cents, net_cents, vat_cents, sale_id, rent_month)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::date)`,
      [invoiceId, start + i, l.kind, l.text.slice(0, 200), l.qty, l.unitCents, l.discountCents, l.vatBp, a.gross, a.net, a.vat, l.saleId ?? null, l.rentMonth ?? null],
    );
  }
}

/** Sum the lines that count into the invoice. */
async function retotal(tx: Querier, invoiceId: string) {
  await tx(
    `update invoices i set net_cents = t.net, vat_cents = t.vat, gross_cents = t.gross, updated_at = now()
       from (select coalesce(sum(net_cents), 0)::int as net, coalesce(sum(vat_cents), 0)::int as vat, coalesce(sum(gross_cents), 0)::int as gross
               from invoice_lines where invoice_id = $1 and not dropped) t
      where i.id = $1`,
    [invoiceId],
  );
}

/** A sale whose barber's share was counted again: its old and new commission_cents (signed like its qty) and %. */
export type ShareChange = { saleId: string; before: number; after: number; bpBefore: number; bpAfter: number };

/**
 * Round 20: a barber's % changed from a day on and his sales since were
 * counted again (setCommission, src/lib/billing/commission.ts). A draft
 * that bills one of them follows it: the line's minus price becomes the
 * sale's new share (its text the new %), the line's amounts are split again
 * at its own rate, and the draft's totals are the sum of its lines again
 * (retotal), with one audit row per draft. Only a line that is still the
 * sale's old share (shareLine): one Renat typed himself stays as he wrote
 * it. A dropped line is not counted anyway, and an issued invoice is never
 * touched (the caller has refused before anything on one could change).
 * Returns the lines changed.
 */
export async function followSaleShares(tx: Querier, changes: readonly ShareChange[], actor: string, after: Record<string, unknown> = {}): Promise<number> {
  const drafts = new Map<string, number>();
  for (const c of changes) {
    if (c.before === c.after && c.bpBefore === c.bpAfter) continue;
    const lines = await tx<{ id: string; invoice_id: string; text: string; qty: number; vat_bp: number }>(
      `select l.id, l.invoice_id, l.text, l.qty, l.vat_bp from invoice_lines l join invoices i on i.id = l.invoice_id
        where l.sale_id = $1 and l.kind = 'product' and not l.dropped and i.status = 'draft'
          and abs(l.qty) = 1 and l.discount_cents = 0 and l.unit_cents = $2
        for update`,
      [c.saleId, -Math.abs(c.before)],
    );
    for (const l of lines) {
      const unitCents = -Math.abs(c.after);
      const head = SHARE_HEAD(c.bpBefore);
      const text = l.text.startsWith(head) ? `${SHARE_HEAD(c.bpAfter)}${l.text.slice(head.length)}`.slice(0, 200) : l.text;
      const a = lineAmounts({ qty: l.qty, unitCents, discountCents: 0, vatBp: l.vat_bp });
      await tx("update invoice_lines set text = $2, unit_cents = $3, gross_cents = $4, net_cents = $5, vat_cents = $6 where id = $1", [l.id, text, unitCents, a.gross, a.net, a.vat]);
      drafts.set(l.invoice_id, (drafts.get(l.invoice_id) ?? 0) + 1);
    }
  }
  let n = 0;
  for (const [invoiceId, lines] of drafts) {
    await retotal(tx, invoiceId);
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'invoice', $2, 'commission', $3::jsonb)`, [actor, invoiceId, JSON.stringify({ lines, ...after })]);
    n += lines;
  }
  return n;
}

async function defaultIssuer(q: Querier, businessId: string): Promise<Issuer | null> {
  const [r] = await q<{ id: string }>("select id from invoice_issuers where business_id = $1 and is_default and active", [businessId]);
  return r ? issuerById(q, businessId, r.id) : null;
}

export type DraftResult = { ok: true; id: string } | { ok: true; id: null; reason: "nothing" | "exists" } | Fail<"no_issuer" | "no_receiver">;

/**
 * A draft for one receiver and month: the rent, then every sale of his not
 * billed yet up to the end of that month (older ones a credit freed included).
 */
export async function buildDraft(business: Business, receiverId: string, month: string, actor: string | null): Promise<DraftResult> {
  const range = monthRange(month);
  if (!range) return { ok: false, code: "no_receiver" };
  return withTx(async (tx) => {
    const receiver = await receiverById(tx, business.id, receiverId);
    if (!receiver || !receiver.active) return { ok: false as const, code: "no_receiver" as const };
    // one draft at a time per barber: his sales go into one place
    if (receiver.staffId) await tx("select 1 from staff where id = $1 for update", [receiver.staffId]);
    const issuer = receiver.issuerId ? await issuerById(tx, business.id, receiver.issuerId) : await defaultIssuer(tx, business.id);
    if (!issuer || !issuer.active) return { ok: false as const, code: "no_issuer" as const };
    const [exists] = await tx<{ id: string }>(`select id from invoices where receiver_id = $1 and period_from = $2::date and kind = 'invoice' and not free and status in ${LIVE}`, [receiverId, range.from]);
    if (exists) return { ok: true as const, id: null, reason: "exists" as const };

    const lines: NewLine[] = [];
    if (receiver.staffId) {
      const rent = await rentOn(tx, receiver.staffId, range.from);
      const [billed] = await tx(
        `select 1 from invoice_lines l join invoices i on i.id = l.invoice_id
          where i.staff_id = $1 and l.kind = 'rent' and l.rent_month = $2::date and not l.dropped and i.status in ${LIVE}`,
        [receiver.staffId, range.from],
      );
      if (rent && rent.amountCents > 0 && !billed) {
        lines.push({ kind: "rent", text: RENT_TEXT(range.from), qty: 1, unitCents: rent.amountCents, discountCents: 0, vatBp: vatFor(issuer, receiver), rentMonth: range.from });
      }
      const end = new Date(startOfDay(addDays(range.to, 1), business.timezone));
      const sales = await tx<{ id: string; mode: "client" | "self"; name: string; qty: number; unit_cents: number; list_cents: number; vat_bp: number; commission_bp: number; commission_basis: string | null; commission_cents: number; purchase_cents: number | null }>(
        `select p.id, p.mode, p.name, p.qty, p.unit_cents, p.list_cents, p.vat_bp, p.commission_bp, p.commission_basis, p.commission_cents, p.purchase_cents from product_sales p
          where p.staff_id = $1 and p.status = 'done' and p.created_at < $2
            and not exists (select 1 from invoice_lines l join invoices i on i.id = l.invoice_id
                             where l.sale_id = p.id and not l.dropped and i.status in ${LIVE})
          order by p.created_at`,
        [receiver.staffId, end],
      );
      for (const s of sales) {
        const line =
          s.mode === "self"
            ? { kind: "self" as const, text: s.purchase_cents == null ? SELF_NO_PURCHASE_TEXT(s.name) : SELF_TEXT(s.name), qty: s.qty, unitCents: s.unit_cents, discountCents: 0 }
            : shareLine({ name: s.name, qty: s.qty, unitCents: s.unit_cents, listCents: s.list_cents, basis: s.commission_basis, bp: s.commission_bp, shareCents: s.commission_cents });
        lines.push({ ...line, vatBp: vatFor(issuer, receiver, s.vat_bp), saleId: s.id });
      }
    }
    if (!lines.length) return { ok: true as const, id: null, reason: "nothing" as const };
    const [inv] = await tx<{ id: string }>(
      `insert into invoices (business_id, issuer_id, receiver_id, staff_id, period_from, period_to, locale, created_by)
       values ($1, $2, $3, $4, $5::date, $6::date, $7, $8) returning id`,
      [business.id, issuer.id, receiver.id, receiver.staffId, range.from, range.to, receiver.locale, actor && /^[0-9a-f-]{36}$/i.test(actor) ? actor : null],
    );
    await insertLines(tx, inv.id, lines);
    await retotal(tx, inv.id);
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'invoice', $2, 'draft', $3::jsonb)`, [actor ?? "cron", inv.id, JSON.stringify({ month, lines: lines.length })]);
    return { ok: true as const, id: inv.id };
  });
}

export type OpenDraftResult = { ok: true; id: string; made: "found" | "month" | "free" } | Fail<"no_issuer" | "no_receiver">;

/**
 * «Новый счёт» → the receiver: the draft to open for him now.
 *   found  he has a draft already: that one (the newest);
 *   month  the month being invoiced (the one before today's) had none: it
 *          is built as the cron would, with the rent and the sales;
 *   free   nothing is due, or the month is invoiced already: an empty free
 *          invoice dated today, for whatever is typed into it.
 */
export async function openDraft(business: Business, receiverId: string, actor: string | null, now = Date.now()): Promise<OpenDraftResult> {
  if (!/^[0-9a-f-]{36}$/i.test(receiverId)) return { ok: false, code: "no_receiver" };
  const [open] = await query<{ id: string }>(
    "select id from invoices where business_id = $1 and receiver_id = $2 and status = 'draft' order by created_at desc limit 1",
    [business.id, receiverId],
  );
  if (open) return { ok: true, id: open.id, made: "found" };
  const today = todayIn(business.timezone, now);
  const month = await buildDraft(business, receiverId, shiftMonth(today.slice(0, 7), -1), actor);
  if (!month.ok) return month;
  if (month.id) return { ok: true, id: month.id, made: "month" };
  return withTx(async (tx) => {
    const receiver = await receiverById(tx, business.id, receiverId);
    if (!receiver || !receiver.active) return { ok: false as const, code: "no_receiver" as const };
    const issuer = receiver.issuerId ? await issuerById(tx, business.id, receiver.issuerId) : await defaultIssuer(tx, business.id);
    if (!issuer || !issuer.active) return { ok: false as const, code: "no_issuer" as const };
    const [inv] = await tx<{ id: string }>(
      `insert into invoices (business_id, issuer_id, receiver_id, staff_id, period_from, period_to, locale, created_by, free)
       values ($1, $2, $3, $4, $5::date, $5::date, $6, $7, true) returning id`,
      [business.id, issuer.id, receiver.id, receiver.staffId, today, receiver.locale, actor && /^[0-9a-f-]{36}$/i.test(actor) ? actor : null],
    );
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'invoice', $2, 'draft', $3::jsonb)`, [actor ?? "cron", inv.id, JSON.stringify({ free: true, day: today })]);
    return { ok: true as const, id: inv.id, made: "free" as const };
  });
}

/** «Собрать черновики»: a draft for every active barber receiver that has something for the month. */
export async function makeDrafts(business: Business, month: string, actor: string | null): Promise<{ made: number; exists: number; nothing: number; problems: { receiver: string; code: string }[] }> {
  const out = { made: 0, exists: 0, nothing: 0, problems: [] as { receiver: string; code: string }[] };
  for (const r of await listReceivers(query, business.id)) {
    if (!r.active || !r.staffId) continue;
    const d = await buildDraft(business, r.id, month, actor);
    if (!d.ok) out.problems.push({ receiver: r.legalName, code: d.code });
    else if (d.id !== null) out.made++;
    else if (d.reason === "exists") out.exists++;
    else out.nothing++;
  }
  return out;
}

/**
 * The cron: from the billing day on, the month before gets its drafts, once.
 * A draft Renat discarded is not made again by itself. A free invoice dated
 * the 1st (Isolta's imported ones are free, 027) is not the month's own and
 * does not stand in its way.
 */
export async function planInvoiceDrafts(q: Querier, now = Date.now()): Promise<number> {
  let made = 0;
  for (const b of await q<{ id: string }>("select id from businesses")) {
    const business = await getBusinessById(q, b.id);
    if (!business) continue;
    const today = todayIn(business.timezone, now);
    if (Number(today.slice(8, 10)) < business.settings.billing_day) continue;
    const month = shiftMonth(monthOf(today), -1);
    const range = monthRange(month)!;
    const due = await q<{ id: string }>(
      `select r.id from invoice_receivers r
        where r.business_id = $1 and r.active and r.staff_id is not null
          and not exists (select 1 from invoices i where i.receiver_id = r.id and i.period_from = $2::date and i.kind = 'invoice' and not i.free)`,
      [business.id, range.from],
    );
    for (const r of due) {
      const d = await buildDraft(business, r.id, month, null);
      if (d.ok && d.id) made++;
    }
  }
  return made;
}

export type MonthInvoices = { barbers: number; drafts: number; issued: number };

/**
 * «Рабочий стол», the month's card: how many barbers get a month's invoice
 * (an active receiver with a barber, as «Сделать черновики» counts them) and
 * how many of them have the one for `month` already, as a draft or issued
 * (paid and credited count as issued). A free invoice is not the month's.
 */
export async function monthInvoices(q: Querier, businessId: string, month: string): Promise<MonthInvoices> {
  const range = monthRange(month);
  if (!range) return { barbers: 0, drafts: 0, issued: 0 };
  const [r] = await q<MonthInvoices>(
    `select count(*)::int as barbers,
            count(*) filter (where m.status = 'draft')::int as drafts,
            count(*) filter (where m.status is not null and m.status <> 'draft')::int as issued
       from invoice_receivers r
       left join lateral (
         select i.status from invoices i
          where i.receiver_id = r.id and i.period_from = $2::date and i.kind = 'invoice' and not i.free and i.status <> 'discarded'
          order by case i.status when 'draft' then 0 when 'credited' then 2 else 1 end
          limit 1
       ) m on true
      where r.business_id = $1 and r.active and r.staff_id is not null`,
    [businessId, range.from],
  );
  return r ?? { barbers: 0, drafts: 0, issued: 0 };
}

/* ---------- changing a draft ---------- */

export type LineInput = { text: string; qty: number; unitCents: number; discountCents: number };

async function lockDraft(tx: Querier, businessId: string, invoiceId: string) {
  const [inv] = await tx<{ id: string; status: InvoiceStatus; issuer_id: string; receiver_id: string; free: boolean }>(
    "select id, status, issuer_id, receiver_id, free from invoices where id = $1 and business_id = $2 for update",
    [invoiceId, businessId],
  );
  return inv && inv.status === "draft" ? inv : null;
}

function cleanLine(l: LineInput): LineInput | null {
  const text = String(l.text ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const qty = Number(l.qty);
  const unit = Number(l.unitCents);
  const disc = Number(l.discountCents ?? 0);
  if (!text || !Number.isInteger(qty) || qty === 0 || Math.abs(qty) > 999) return null;
  if (!Number.isInteger(unit) || Math.abs(unit) > 10_000_000 || !Number.isInteger(disc) || Math.abs(disc) > 10_000_000) return null;
  return { text, qty, unitCents: unit, discountCents: disc };
}

export async function updateDraftLine(business: Business, lineId: string, input: LineInput, actor: string, picked?: LinePicked): Promise<{ ok: true } | Fail<"invalid" | "not_draft">> {
  const l = cleanLine(input);
  if (!l || !/^[0-9a-f-]{36}$/i.test(lineId)) return { ok: false, code: "invalid" };
  return withTx(async (tx) => {
    const [line] = await tx<{ invoice_id: string; vat_bp: number; sale_id: string | null; rent_month: string | null }>("select invoice_id, vat_bp, sale_id, rent_month from invoice_lines where id = $1 and not dropped", [lineId]);
    const inv = line ? await lockDraft(tx, business.id, line.invoice_id) : null;
    if (!line || !inv) return { ok: false as const, code: "not_draft" as const };
    let vatBp = line.vat_bp;
    // a typed line whose name was picked from a list takes that item's rate; a sale's or the rent's own line keeps its own
    if (picked && !line.sale_id && !line.rent_month) {
      const issuer = await issuerById(tx, business.id, inv.issuer_id);
      const receiver = await receiverById(tx, business.id, inv.receiver_id);
      if (issuer && receiver) vatBp = vatFor(issuer, receiver, picked.saleVatBp);
    }
    const a = lineAmounts({ ...l, vatBp });
    await tx(`update invoice_lines set text = $2, qty = $3, unit_cents = $4, discount_cents = $5, gross_cents = $6, net_cents = $7, vat_cents = $8, vat_bp = $9 where id = $1`, [
      lineId,
      l.text,
      l.qty,
      l.unitCents,
      l.discountCents,
      a.gross,
      a.net,
      a.vat,
      vatBp,
    ]);
    await retotal(tx, line.invoice_id);
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'invoice', $2, 'line_edit', $3::jsonb)`, [actor, line.invoice_id, JSON.stringify({ lineId, qty: l.qty, unitCents: l.unitCents })]);
    return { ok: true as const };
  });
}

/** Take a line off a draft: its sale or month is free for the next invoice. */
export async function dropDraftLine(business: Business, lineId: string, actor: string): Promise<{ ok: true } | Fail<"not_draft">> {
  if (!/^[0-9a-f-]{36}$/i.test(lineId)) return { ok: false, code: "not_draft" };
  return withTx(async (tx) => {
    const [line] = await tx<{ invoice_id: string }>("select invoice_id from invoice_lines where id = $1 and not dropped", [lineId]);
    if (!line || !(await lockDraft(tx, business.id, line.invoice_id))) return { ok: false as const, code: "not_draft" as const };
    await tx("update invoice_lines set dropped = true where id = $1", [lineId]);
    await retotal(tx, line.invoice_id);
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'invoice', $2, 'line_drop', $3::jsonb)`, [actor, line.invoice_id, JSON.stringify({ lineId })]);
    return { ok: true as const };
  });
}

/**
 * What a line's name was picked from (docs/one-place.md): one of the shop's
 * products, with the rate it is sold at, or one of the salon's services
 * (no rate of its own). A typed line has none.
 */
export type LinePicked = { saleVatBp?: number };

/**
 * Renat's own line on a draft («Другое»), at the invoice's VAT: the
 * issuer's rate, or the picked product's own (vatFor decides, as for a
 * sale's line); none when the receiver's invoices carry no VAT.
 */
export async function addDraftLine(business: Business, invoiceId: string, input: LineInput, actor: string, picked?: LinePicked): Promise<{ ok: true } | Fail<"invalid" | "not_draft">> {
  const l = cleanLine(input);
  if (!l) return { ok: false, code: "invalid" };
  return withTx(async (tx) => {
    const inv = await lockDraft(tx, business.id, invoiceId);
    if (!inv) return { ok: false as const, code: "not_draft" as const };
    const issuer = await issuerById(tx, business.id, inv.issuer_id);
    const receiver = await receiverById(tx, business.id, inv.receiver_id);
    if (!issuer || !receiver) return { ok: false as const, code: "not_draft" as const };
    const [{ n }] = await tx<{ n: number }>("select coalesce(max(position), -1)::int + 1 as n from invoice_lines where invoice_id = $1", [invoiceId]);
    await insertLines(tx, invoiceId, [{ kind: "other", ...l, vatBp: vatFor(issuer, receiver, picked?.saleVatBp) }], n);
    await retotal(tx, invoiceId);
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'invoice', $2, 'line_add', $3::jsonb)`, [actor, invoiceId, JSON.stringify({ qty: l.qty, unitCents: l.unitCents })]);
    return { ok: true as const };
  });
}

/** The longest «Заметка к счёту», as Isolta's (invoices.note, 045). */
export const INVOICE_NOTE_MAX = 4000;

/**
 * «Заметка к счёту»: the staff's own words about a draft, kept with it and
 * never printed (pdf.ts), at most INVOICE_NOTE_MAX characters, as Isolta's
 * «Заметка (не будет видна на инвойсе)» (045). Longer is cut there.
 */
export async function setDraftNote(business: Business, invoiceId: string, note: string, actor: string): Promise<boolean> {
  return withTx(async (tx) => {
    if (!(await lockDraft(tx, business.id, invoiceId))) return false;
    await tx("update invoices set note = $2, updated_at = now() where id = $1", [invoiceId, String(note ?? "").replace(/\r\n/g, "\n").trim().slice(0, INVOICE_NOTE_MAX)]);
    await tx(`insert into audit (actor, entity, entity_id, action) values ($1, 'invoice', $2, 'note')`, [actor, invoiceId]);
    return true;
  });
}

export type ReceiverChange = { ok: true } | Fail<"not_draft" | "not_free" | "no_receiver" | "no_issuer">;

/**
 * Another receiver for a free draft (the × on his card). Only a free one:
 * a month's draft is its barber's rent and sales, and stays his. The typed
 * lines stay; their VAT follows the new receiver (none for one whose
 * invoices carry no VAT, else each line's own rate or the issuer's).
 */
export async function setDraftReceiver(business: Business, invoiceId: string, receiverId: string, actor: string): Promise<ReceiverChange> {
  if (!/^[0-9a-f-]{36}$/i.test(invoiceId) || !/^[0-9a-f-]{36}$/i.test(receiverId)) return { ok: false, code: "no_receiver" };
  return withTx(async (tx) => {
    const inv = await lockDraft(tx, business.id, invoiceId);
    if (!inv) return { ok: false as const, code: "not_draft" as const };
    if (!inv.free) return { ok: false as const, code: "not_free" as const };
    if (inv.receiver_id === receiverId) return { ok: true as const };
    const receiver = await receiverById(tx, business.id, receiverId);
    if (!receiver || !receiver.active) return { ok: false as const, code: "no_receiver" as const };
    const issuer = receiver.issuerId ? await issuerById(tx, business.id, receiver.issuerId) : await defaultIssuer(tx, business.id);
    if (!issuer || !issuer.active) return { ok: false as const, code: "no_issuer" as const };
    await tx("update invoices set receiver_id = $2, issuer_id = $3, staff_id = $4, locale = $5, updated_at = now() where id = $1", [invoiceId, receiver.id, issuer.id, receiver.staffId, receiver.locale]);
    for (const l of await invoiceLines(tx, invoiceId)) {
      const vatBp = vatFor(issuer, receiver, l.vatBp || undefined);
      if (vatBp === l.vatBp) continue;
      const a = lineAmounts({ ...l, vatBp });
      await tx("update invoice_lines set vat_bp = $2, gross_cents = $3, net_cents = $4, vat_cents = $5 where id = $1", [l.id, vatBp, a.gross, a.net, a.vat]);
    }
    await retotal(tx, invoiceId);
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'invoice', $2, 'receiver', $3::jsonb)`, [actor, invoiceId, JSON.stringify({ receiver: receiver.id })]);
    return { ok: true as const };
  });
}

export type IssuerChange = { ok: true } | Fail<"not_draft" | "no_issuer" | "not_found">;

/**
 * «От кого» (round 20): a draft moves to another of REMPIRE's companies,
 * one that is on. Every line's VAT is counted again for it (vatFor): a
 * sold product's line at the rate it was sold at, the rent at the
 * company's rate, a typed line at its own rate if it had one other than
 * the old company's (a product picked from the shop), else the company's;
 * none at all from a company with no KMKR. The totals follow; what the
 * barber pays stays, only its split changes. An issued invoice keeps its
 * company: its number came from that company's series. The audit row is an
 * «edit» of the seller's legal name (words the change log has).
 */
export async function changeDraftIssuer(business: Business, invoiceId: string, issuerId: string, actor: string): Promise<IssuerChange> {
  if (!/^[0-9a-f-]{36}$/i.test(invoiceId)) return { ok: false, code: "not_found" };
  return withTx(async (tx) => {
    const [inv] = await tx<{ status: InvoiceStatus; issuer_id: string; receiver_id: string }>("select status, issuer_id, receiver_id from invoices where id = $1 and business_id = $2 for update", [invoiceId, business.id]);
    if (!inv || inv.status === "discarded") return { ok: false as const, code: "not_found" as const };
    if (inv.status !== "draft") return { ok: false as const, code: "not_draft" as const };
    const issuer = await issuerById(tx, business.id, issuerId);
    if (!issuer || !issuer.active) return { ok: false as const, code: "no_issuer" as const };
    if (issuer.id === inv.issuer_id) return { ok: true as const };
    const was = await issuerById(tx, business.id, inv.issuer_id);
    const receiver = await receiverById(tx, business.id, inv.receiver_id);
    if (!receiver) return { ok: false as const, code: "not_found" as const };
    const lines = await invoiceLines(tx, invoiceId);
    const sold = new Map(
      (await tx<{ id: string; vat_bp: number }>("select id, vat_bp from product_sales where id = any($1::uuid[])", [lines.flatMap((l) => (l.saleId ? [l.saleId] : []))])).map((s) => [s.id, s.vat_bp]),
    );
    await tx("update invoices set issuer_id = $2, updated_at = now() where id = $1", [invoiceId, issuer.id]);
    for (const l of lines) {
      const own = l.saleId ? sold.get(l.saleId) : l.kind !== "rent" && l.vatBp && l.vatBp !== was?.vatBp ? l.vatBp : undefined;
      const vatBp = vatFor(issuer, receiver, own);
      if (vatBp === l.vatBp) continue;
      const a = lineAmounts({ ...l, vatBp });
      await tx("update invoice_lines set vat_bp = $2, gross_cents = $3, net_cents = $4, vat_cents = $5 where id = $1", [l.id, vatBp, a.gross, a.net, a.vat]);
    }
    await retotal(tx, invoiceId);
    await tx(`insert into audit (actor, entity, entity_id, action, before, after) values ($1, 'invoice', $2, 'edit', $3::jsonb, $4::jsonb)`, [
      actor,
      invoiceId,
      JSON.stringify({ legalName: was?.legalName ?? "" }),
      JSON.stringify({ legalName: issuer.legalName }),
    ]);
    return { ok: true as const };
  });
}

export type CopyResult = { ok: true; id: string } | Fail<"not_found" | "no_receiver" | "no_issuer">;

/**
 * «Сделать копию счёта»: a new free draft dated today for the same
 * receiver, with the rent and the typed lines as typed ones. A sale is
 * billed once, on the invoice it stands on, so its line is left out: copied,
 * it would give the barber the same share twice, or charge him twice for
 * what he took. The lines point at no month; their VAT is counted anew by
 * today's rules, and the number comes only when the copy is issued.
 */
export async function copyInvoice(business: Business, invoiceId: string, actor: string, now = Date.now()): Promise<CopyResult> {
  if (!/^[0-9a-f-]{36}$/i.test(invoiceId)) return { ok: false, code: "not_found" };
  return withTx(async (tx) => {
    const src = await invoiceById(tx, business.id, invoiceId);
    if (!src || src.status === "discarded" || src.kind !== "invoice") return { ok: false as const, code: "not_found" as const };
    const receiver = await receiverById(tx, business.id, src.receiverId);
    if (!receiver || !receiver.active) return { ok: false as const, code: "no_receiver" as const };
    const issuer = receiver.issuerId ? await issuerById(tx, business.id, receiver.issuerId) : await defaultIssuer(tx, business.id);
    if (!issuer || !issuer.active) return { ok: false as const, code: "no_issuer" as const };
    const today = todayIn(business.timezone, now);
    const [inv] = await tx<{ id: string }>(
      `insert into invoices (business_id, issuer_id, receiver_id, staff_id, period_from, period_to, locale, note, created_by, free)
       values ($1, $2, $3, $4, $5::date, $5::date, $6, $7, $8, true) returning id`,
      [business.id, issuer.id, receiver.id, receiver.staffId, today, receiver.locale, src.note, /^[0-9a-f-]{36}$/i.test(actor) ? actor : null],
    );
    const lines = (await invoiceLines(tx, invoiceId)).filter((l) => !l.saleId);
    await insertLines(
      tx,
      inv.id,
      lines.map((l) => ({ kind: "other" as const, text: l.text, qty: l.qty, unitCents: l.unitCents, discountCents: l.discountCents, vatBp: vatFor(issuer, receiver, l.vatBp || undefined) })),
    );
    await retotal(tx, inv.id);
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'invoice', $2, 'draft', $3::jsonb)`, [actor, inv.id, JSON.stringify({ free: true, day: today, copyOf: invoiceId, lines: lines.length })]);
    return { ok: true as const, id: inv.id };
  });
}

export async function discardDraft(business: Business, invoiceId: string, actor: string): Promise<boolean> {
  return withTx(async (tx) => {
    if (!(await lockDraft(tx, business.id, invoiceId))) return false;
    await tx("update invoices set status = 'discarded', updated_at = now() where id = $1", [invoiceId]);
    await tx(`insert into audit (actor, entity, entity_id, action) values ($1, 'invoice', $2, 'discard')`, [actor, invoiceId]);
    return true;
  });
}

/* ---------- issuing ---------- */

export const partyOfIssuer = (i: Issuer): Party => ({
  name: i.legalName,
  regCode: i.regCode,
  vatNumber: i.vatNumber,
  address: i.address,
  email: i.email,
  phone: i.phone,
  iban: i.iban,
  bankName: i.bankName,
  note: i.note,
});
export const partyOfReceiver = (r: Receiver): Party => ({ name: r.legalName, regCode: r.regCode, vatNumber: r.vatNumber, address: r.address, email: r.email });

/**
 * The next number in the issuer's series: one row lock, so no gaps and no twins.
 * On staging (src/lib/test-run.ts) a counter of its own and a TEST- prefix,
 * so a test never uses up a real number.
 */
async function nextNumber(tx: Querier, issuer: Issuer, year: number, env: Env = process.env): Promise<string> {
  const test = testRun(env);
  const [c] = await tx<{ last: number }>(
    `insert into invoice_counters (issuer_id, year, test, last) values ($1, $2, $3, 1)
     on conflict (issuer_id, year, test) do update set last = invoice_counters.last + 1
     returning last`,
    [issuer.id, counterYear(issuer, year), test],
  );
  return (test ? TEST_NUMBER_PREFIX : "") + formatNumber(issuer, year, c.last);
}

/**
 * The number a draft would get if it were issued now, for its head (Isolta's
 * draft reads «Инвойс 423»): the next one of the issuer's series this year,
 * as nextNumber() would hand it out. Read only: nothing is reserved, so an
 * invoice issued before this one takes it and this one gets the one after.
 */
export async function upcomingNumber(q: Querier, issuer: Pick<Issuer, "id" | "prefix" | "digits" | "yearly">, year: number, env: Env = process.env): Promise<string> {
  const test = testRun(env);
  const [c] = await q<{ last: number }>("select last from invoice_counters where issuer_id = $1 and year = $2 and test = $3", [issuer.id, counterYear(issuer, year), test]);
  return (test ? TEST_NUMBER_PREFIX : "") + formatNumber(issuer, year, (c?.last ?? 0) + 1);
}

/** The letter with the PDF, built at send time by the outbox (src/lib/outbox.ts). Its id, for the audit row that names it. */
async function queueInvoiceLetter(tx: Querier, businessId: string, invoiceId: string, email: string, locale: string): Promise<string> {
  const [n] = await tx<{ id: string }>(
    `insert into notifications (business_id, channel, kind, recipient, locale, payload) values ($1, 'email', 'invoice', $2, $3, $4::jsonb) returning id`,
    [businessId, email, locale === "ru" || locale === "en" ? locale : "et", JSON.stringify({ invoiceId })],
  );
  return n.id;
}

/**
 * What stops an invoice from going out, as Isolta refuses to send one: no
 * bank account to pay to («Невозможно отправить инвойс без указания номера
 * банковского счета»), then no sender's address («Добавить адрес
 * отправителя инвойса»). Both are the issuer's, set in «Счета» →
 * «Настройки». A draft may be made and changed without them.
 */
export function issueBlock(issuer: Pick<Issuer, "iban" | "address">): "no_bank" | "no_address" | null {
  if (!issuer.iban.trim()) return "no_bank";
  if (!issuer.address.trim()) return "no_address";
  return null;
}

export type IssueResult = { ok: true; number: string } | Fail<"not_draft" | "empty" | "nothing_due" | "no_email" | "no_issuer" | "issuer_off" | "no_bank" | "no_address">;

/**
 * «Выставить»: number, frozen parties, due date, the letter queued. Refused,
 * before a number is taken, without the issuer's IBAN and address
 * (issueBlock), and when the total is not above zero (nothing_due): since
 * 23.12.2026 a month's shares can come to more than the rent and what he
 * took. Then REMPIRE owes him, and an invoice to him is not the paper for
 * it. A sale's line taken off goes on his next invoice (dropDraftLine).
 */
export async function issueInvoice(business: Business, invoiceId: string, actor: string, now = Date.now()): Promise<IssueResult> {
  return withTx(async (tx) => {
    const inv = await lockDraft(tx, business.id, invoiceId);
    if (!inv) return { ok: false as const, code: "not_draft" as const };
    await retotal(tx, invoiceId);
    const [t] = await tx<{ n: number; gross: number }>("select count(*)::int as n, coalesce(sum(gross_cents), 0)::int as gross from invoice_lines where invoice_id = $1 and not dropped", [invoiceId]);
    if (!t.n) return { ok: false as const, code: "empty" as const };
    if (t.gross <= 0) return { ok: false as const, code: "nothing_due" as const };
    const issuer = await issuerById(tx, business.id, inv.issuer_id);
    const receiver = await receiverById(tx, business.id, inv.receiver_id);
    if (!issuer || !receiver) return { ok: false as const, code: "no_issuer" as const };
    // a company switched off since the draft was made: «От кого» moves it to one that is on first
    if (!issuer.active) return { ok: false as const, code: "issuer_off" as const };
    const blocked = issueBlock(issuer);
    if (blocked) return { ok: false as const, code: blocked };
    if (!receiver.email) return { ok: false as const, code: "no_email" as const };
    const today = todayIn(business.timezone, now);
    const number = await nextNumber(tx, issuer, Number(today.slice(0, 4)));
    await tx(
      `update invoices set status = 'issued', number = $2, issued_on = $3::date, due_on = $4::date, seller = $5::jsonb, buyer = $6::jsonb,
              issued_by = $7, updated_at = now()
        where id = $1`,
      [invoiceId, number, today, addDays(today, receiver.termsDays), JSON.stringify(partyOfIssuer(issuer)), JSON.stringify(partyOfReceiver(receiver)), /^[0-9a-f-]{36}$/i.test(actor) ? actor : null],
    );
    await queueInvoiceLetter(tx, business.id, invoiceId, receiver.email, receiver.locale);
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'invoice', $2, 'issue', $3::jsonb)`, [actor, invoiceId, JSON.stringify({ number, gross: t.gross })]);
    return { ok: true as const, number };
  });
}

/**
 * «Платежи»: the moment a payment dated `day` (YYYY-MM-DD) is kept at. Today
 * is this moment; an earlier day is its noon on the salon's clock. Null for
 * what is not a day, a day after today, or one before the invoice's own date.
 */
export function paidMoment(day: string, issuedOn: string | null, tz: string, now = Date.now()): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T12:00:00Z`))) return null;
  const today = todayIn(tz, now);
  if (day > today || (issuedOn && day < issuedOn)) return null;
  return day === today ? now : zonedToUtc(day, "12:00", tz);
}

/** «Оплачен» (or back, if tapped by mistake). The invoice itself does not change. */
export async function setPaid(business: Business, invoiceId: string, paid: boolean, actor: string, now = Date.now()): Promise<boolean> {
  return withTx(async (tx) => {
    const rows = await tx<{ id: string }>(
      paid
        ? `update invoices set paid_at = $3, status = case when status = 'issued' then 'paid' else status end, updated_at = now()
            where id = $1 and business_id = $2 and status in ('issued', 'credited') and paid_at is null returning id`
        : `update invoices set paid_at = null, status = case when status = 'paid' then 'issued' else status end, updated_at = now()
            where id = $1 and business_id = $2 and status in ('paid', 'credited') and paid_at is not null returning id`,
      paid ? [invoiceId, business.id, new Date(now)] : [invoiceId, business.id],
    );
    if (rows.length) await tx(`insert into audit (actor, entity, entity_id, action) values ($1, 'invoice', $2, $3)`, [actor, invoiceId, paid ? "paid" : "unpaid"]);
    return rows.length > 0;
  });
}

export type CreditResult = { ok: true; id: string; number: string } | Fail<"not_issued" | "already" | "no_issuer" | "no_bank" | "no_address">;

/**
 * A correction: a credit invoice with every line negated, issued at once
 * with its own number, sent like an invoice. The original turns «credited»;
 * its sales and its month go back to «not billed», for a new draft.
 * Refused as an invoice is, before a number is taken, while the issuer has
 * no IBAN or no address (issueBlock): the credit note prints them too.
 */
export async function creditInvoice(business: Business, invoiceId: string, actor: string, now = Date.now()): Promise<CreditResult> {
  return withTx(async (tx) => {
    const [orig] = await tx<{ id: string; status: InvoiceStatus; kind: string; issuer_id: string; receiver_id: string; staff_id: string | null; period_from: string; period_to: string; locale: string; number: string; buyer: Party }>(
      `select id, status, kind, issuer_id, receiver_id, staff_id, to_char(period_from, 'YYYY-MM-DD') as period_from, to_char(period_to, 'YYYY-MM-DD') as period_to, locale, number, buyer
         from invoices where id = $1 and business_id = $2 for update`,
      [invoiceId, business.id],
    );
    if (orig?.status === "credited") return { ok: false as const, code: "already" as const };
    if (!orig || orig.kind !== "invoice" || (orig.status !== "issued" && orig.status !== "paid")) return { ok: false as const, code: "not_issued" as const };
    const [done] = await tx("select 1 from invoices where credit_of = $1", [invoiceId]);
    if (done) return { ok: false as const, code: "already" as const };
    const issuer = await issuerById(tx, business.id, orig.issuer_id);
    const receiver = await receiverById(tx, business.id, orig.receiver_id);
    if (!issuer || !receiver) return { ok: false as const, code: "no_issuer" as const };
    const blocked = issueBlock(issuer);
    if (blocked) return { ok: false as const, code: blocked };
    const lines = await invoiceLines(tx, invoiceId);
    const today = todayIn(business.timezone, now);
    const number = await nextNumber(tx, issuer, Number(today.slice(0, 4)));
    const email = receiver.email || orig.buyer?.email || "";
    const [cr] = await tx<{ id: string }>(
      `insert into invoices (business_id, issuer_id, receiver_id, staff_id, kind, credit_of, status, number, period_from, period_to, issued_on, due_on,
                             seller, buyer, locale, note, created_by, issued_by)
       values ($1, $2, $3, $4, 'credit', $5, 'issued', $6, $7::date, $8::date, $9::date, $9::date, $10::jsonb, $11::jsonb, $12, $13, $14, $14)
       returning id`,
      [
        business.id,
        orig.issuer_id,
        orig.receiver_id,
        orig.staff_id,
        invoiceId,
        number,
        orig.period_from,
        orig.period_to,
        today,
        JSON.stringify(partyOfIssuer(issuer)),
        JSON.stringify(orig.buyer ?? partyOfReceiver(receiver)),
        orig.locale,
        `Kreeditarve arvele ${orig.number} / Credit note for invoice ${orig.number}`.slice(0, 300),
        /^[0-9a-f-]{36}$/i.test(actor) ? actor : null,
      ],
    );
    await insertLines(
      tx,
      cr.id,
      lines.map((l) => ({ kind: l.kind, text: l.text, qty: -l.qty, unitCents: l.unitCents, discountCents: -l.discountCents, vatBp: l.vatBp })),
    );
    await retotal(tx, cr.id);
    await tx("update invoices set status = 'credited', updated_at = now() where id = $1", [invoiceId]);
    if (email) await queueInvoiceLetter(tx, business.id, cr.id, email, orig.locale);
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'invoice', $2, 'credit', $3::jsonb)`, [actor, invoiceId, JSON.stringify({ credit: cr.id, number })]);
    return { ok: true as const, id: cr.id, number };
  });
}

/**
 * «Отправить ещё раз» (a barber lost the letter, the first try failed for
 * good, or he has a new address): the same invoice, to the receiver's
 * e-mail as it is now, as Isolta's send window takes «Получатель» from the
 * contact card. The invoice stays as it was issued, its frozen buyer and
 * that buyer's e-mail included; only when the receiver has no address any
 * more does the letter go to the one the invoice was issued to. The
 * «resend» audit row names the letter (`letter`), so the event can say
 * where it went without the address being copied into the audit log.
 */
export async function resendInvoice(business: Business, invoiceId: string, actor: string): Promise<boolean> {
  const inv = await invoiceById(query, business.id, invoiceId);
  if (!inv || inv.status === "draft" || inv.status === "discarded") return false;
  const receiver = await receiverById(query, business.id, inv.receiverId);
  const email = receiver?.email || inv.buyer?.email || "";
  if (!email) return false;
  await withTx(async (tx) => {
    const letter = await queueInvoiceLetter(tx, business.id, invoiceId, email, inv.locale);
    await tx(`insert into audit (actor, entity, entity_id, action, after) values ($1, 'invoice', $2, 'resend', $3::jsonb)`, [actor, invoiceId, JSON.stringify({ letter })]);
  });
  return true;
}

/** The outbox marks the letter sent on the invoice too. */
export async function markInvoiceSent(q: Querier, invoiceId: string, now = Date.now()): Promise<void> {
  await q("update invoices set sent_at = coalesce(sent_at, $2) where id = $1", [invoiceId, new Date(now)]);
}

/** The local day an instant falls on, for printing a paid date. */
export const localDay = (iso: string, tz: string) => localParts(Date.parse(iso), tz).date;
