/**
 * /admin/invoices/reports?m=2026-10 «Отчёты» → «Месяц по барберам» (Phase
 * C, C5 and C6; it was the tab «Месяц» at /admin/invoices/month, which
 * leads here now): the month per barber (rent, own use, commission and
 * their total; what he sold to clients beside it, in no sum: the clients
 * paid on REMPIRE's terminal, 23.12.2026; invoiced, paid, open), «Сделать черновики», the month's invoices and drafts, the
 * CSV for the accountant, and the sales the shop did not take. Without `m`
 * it is last month: the one being invoiced.
 *
 * The other report, by receiver for a period, is reports/receivers.
 *
 * Round 22 (board 16): each barber's invoice in his row, its state and the
 * way to it («Открыть», or «Сделать»: his draft alone, makeMonthDraftAction);
 * «3 из 4 счетов сделаны · …» beside the month; who has no receiver under
 * the table. Invoiced, paid and open stand under the state.
 */
import Link from "next/link";
import { Suspense } from "react";
import { requireInvoices } from "@/lib/auth/current";
import { listInvoices } from "@/lib/billing/invoices";
import { listStatus } from "@/lib/billing/list";
import { listIssuers, listReceivers } from "@/lib/billing/parties";
import { monthOverview } from "@/lib/billing/statement";
import { dbConfigured, query } from "@/lib/db";
import { euroText } from "@/lib/money";
import { failedSales } from "@/lib/sales";
import { todayIn } from "@/lib/tz";
import { Title, Wait } from "../../../lang";
import { getA } from "../../../lang-server";
import { dayOf, dmy, INV_ROOT, MonthNav, pickMonth, StatusTag } from "../common";
import { FailedSales, MakeDrafts, MakeOne } from "../month-view";
import { IvTop } from "../ui";
import { RepTabs } from "./tabs";

export default function ReportsPage({ searchParams }: PageProps<"/admin/invoices/reports">) {
  return (
    <main className="iv-page">
      <Suspense fallback={<Wait />}>
        <Loaded searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Loaded({ searchParams }: { searchParams: PageProps<"/admin/invoices/reports">["searchParams"] }) {
  const A = await getA();
  if (!dbConfigured()) return <p className="adm-wait">{A.noDb}</p>;
  const { business } = await requireInvoices();
  const sp = await searchParams;
  const tz = business.timezone;
  const today = todayIn(tz);
  const m = pickMonth(sp.m, today);
  const [rows, invoices, issuers, failed, receivers] = await Promise.all([monthOverview(query, business, m), listInvoices(query, business.id, { month: m }), listIssuers(query, business.id), failedSales(query, business.id), listReceivers(query, business.id)]);
  const live = invoices.filter((i) => i.status !== "discarded");
  const byStaff = new Map<string, typeof live>();
  for (const i of live) if (i.staffId) byStaff.set(i.staffId, [...(byStaff.get(i.staffId) ?? []), i]);
  const C = A.inv.cols;
  const total = (k: "clientCents" | "commissionCents" | "selfCents" | "rentCents" | "owedCents" | "invoicedCents" | "paidCents" | "openCents") => rows.reduce((s, r) => s + r[k], 0);
  const signed = (c: number) => (c < 0 ? `−${euroText(-c)}` : euroText(c));
  /** a sum that never leaves its «€» on the next line */
  const whole = (s: string) => s.replace(/ (?=€)/, "\u00a0");
  const status = (i: (typeof live)[number]) => listStatus(i, today) ?? i.status;
  const M = A.inv.mv;
  // each barber's receiver (the active one), for «Сделать»
  const receiverOf = new Map<string, string>();
  for (const r of receivers) if (r.active && r.staffId && !receiverOf.has(r.staffId)) receiverOf.set(r.staffId, r.id);
  // «3 из 4 счетов сделаны · 1 отправлен · 0 оплачено»: of the barbers who can be billed
  const billed = rows.filter((r) => r.receiverName);
  const made = billed.filter((r) => (byStaff.get(r.staffId) ?? []).some((i) => i.kind === "invoice")).length;
  const mine = live.filter((i) => i.kind === "invoice" && i.staffId && billed.some((r) => r.staffId === i.staffId));
  const sent = mine.filter((i) => i.status !== "draft").length;
  const paid = mine.filter((i) => i.status === "paid").length;
  const without = rows.filter((r) => !r.receiverName).map((r) => r.staffName);

  return (
    <>
      <Title text={A.inv.menu.reports} />
      <IvTop title={A.inv.menu.reports} />
      <div className="iv-body">
        <RepTabs A={A} here="month" />
        <div className="mv-head">
          <MonthNav A={A} m={m} base={`${INV_ROOT}/reports`} />
          {rows.length > 0 && <p className="mv-sum">{M.summary(made, billed.length, sent, paid)}</p>}
        </div>

        {!issuers.length ? (
          <p className="iv-warn">
            <Link className="iv-link" href={`${INV_ROOT}/settings`}>
              {A.inv.noIssuer}
            </Link>
          </p>
        ) : (
          <MakeDrafts month={m} hint={A.inv.autoDrafts(business.settings.billing_day)} />
        )}

        {/* the month per barber: a table on a wide screen, a list on a phone. Round 22 (board 16): each
            barber's invoice in his row, its state and «Открыть» / «Сделать»; what was invoiced, paid and is
            open stand under the state, the month's sums in the foot */}
        {rows.length === 0 ? (
          <p className="iv-empty">{A.inv.noRows}</p>
        ) : (
          <>
            <div className="adm-inv-scroll only-wide">
              <table className="adm-inv-table mv-table">
                <thead>
                  <tr>
                    <th>{C.barber}</th>
                    <th>{C.rent}</th>
                    <th>{C.self}</th>
                    <th>{C.commission}</th>
                    <th>{C.owed}</th>
                    <th className="mv-info">{C.client}</th>
                    <th className="mv-inv">{M.col}</th>
                    <th>
                      <span className="sr">{M.open}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const own = byStaff.get(r.staffId) ?? [];
                    const rcv = receiverOf.get(r.staffId);
                    // the invoice «Открыть» opens: the month's own (not a free one), a draft before an issued one
                    const main = own.find((i) => !i.free && i.status === "draft") ?? own.find((i) => !i.free) ?? own[0];
                    return (
                      <tr key={r.staffId}>
                        <td>
                          <Link href={`${INV_ROOT}/barber/${r.staffId}?m=${m}`} prefetch={false}>
                            {r.staffName}
                          </Link>
                          <small>{r.receiverName ?? <span className="adm-tag warn">{A.inv.noReceiver}</span>}</small>
                        </td>
                        <td>{euroText(r.rentCents)}</td>
                        <td>{signed(r.selfCents)}</td>
                        <td>{signed(0 - r.commissionCents)}</td>
                        <td className="b">{signed(r.owedCents)}</td>
                        <td className="mv-info">{signed(r.clientCents)}</td>
                        <td className="mv-inv">
                          <span className="mv-tags">{own.length ? own.map((i) => <StatusTag key={i.id} A={A} status={status(i)} />) : <span className="inv-st st-none">{M.none}</span>}</span>
                          {(r.invoicedCents > 0 || r.paidCents > 0 || r.openCents > 0) && (
                            <small>
                              {[r.invoicedCents ? `${C.invoiced} ${euroText(r.invoicedCents)}` : "", r.paidCents ? `${C.paid} ${euroText(r.paidCents)}` : "", r.openCents ? `${C.open} ${euroText(r.openCents)}` : ""].filter(Boolean).join(" · ")}
                            </small>
                          )}
                        </td>
                        <td className="mv-act">
                          {main ? (
                            <Link className="iv-btn is-sm" href={`${INV_ROOT}/${main.id}`} prefetch={false} aria-label={M.openFor(r.staffName)}>
                              {M.open}
                            </Link>
                          ) : rcv && issuers.length ? (
                            <MakeOne receiverId={rcv} month={m} who={r.staffName} />
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td>{M.total}</td>
                    <td>{euroText(total("rentCents"))}</td>
                    <td>{signed(total("selfCents"))}</td>
                    <td>{signed(0 - total("commissionCents"))}</td>
                    <td>{signed(total("owedCents"))}</td>
                    <td className="mv-info">{signed(total("clientCents"))}</td>
                    <td className="mv-inv">
                      <small>
                        {C.invoiced} {euroText(total("invoicedCents"))} · {C.paid} {euroText(total("paidCents"))} · {C.open} {euroText(total("openCents"))}
                      </small>
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
            <ul className="iv-list only-narrow">
              {rows.map((r) => (
                <li key={r.staffId}>
                  <Link href={`${INV_ROOT}/barber/${r.staffId}?m=${m}`} prefetch={false}>
                    <span className="txt">
                      <b>{r.staffName}</b>
                      <small>
                        {C.rent} {whole(euroText(r.rentCents))}
                        {r.selfCents ? ` · ${C.self} ${whole(signed(r.selfCents))}` : ""} · {C.commission} {whole(signed(0 - r.commissionCents))}
                      </small>
                      {r.clientCents !== 0 && (
                        <small>
                          {C.client} {signed(r.clientCents)}
                        </small>
                      )}
                      <span className="tags">
                        {!r.receiverName && <span className="adm-tag warn">{A.inv.noReceiver}</span>}
                        {(byStaff.get(r.staffId) ?? []).map((i) => (
                          <StatusTag key={i.id} A={A} status={status(i)} />
                        ))}
                        {!byStaff.get(r.staffId)?.length && <span className="inv-st st-none">{M.none}</span>}
                        {r.failedSales > 0 && <span className="adm-tag warn">{A.inv.failed}</span>}
                      </span>
                    </span>
                    <span className="end">{signed(r.owedCents)}</span>
                  </Link>
                </li>
              ))}
            </ul>
            {/* who cannot have a draft: no receiver to bill */}
            {without.length > 0 && (
              <p className="mv-note">
                <span>{M.noReceiver(without.join(", "))}</span>
                <Link className="iv-link" href={`${INV_ROOT}/receivers?new=1`} prefetch={false}>
                  + {M.addReceiver}
                </Link>
              </p>
            )}
          </>
        )}

        <section className="adm-cards">
          <div className="adm-card">
            <h2 className="iv-h6">{A.inv.invoices}</h2>
            {live.length === 0 ? (
              <p className="iv-mute">{A.inv.noInvoices}</p>
            ) : (
              <ul className="adm-list">
                {live.map((i) => (
                  <li key={i.id}>
                    <Link className="adm-item" href={`${INV_ROOT}/${i.id}`} prefetch={false}>
                      <span className="txt">
                        <span className="plain">
                          {i.number ?? A.inv.draft} · {i.receiverName}
                        </span>
                        <small>
                          {dmy(i.issuedOn)}
                          {i.emailStatus === "failed" ? ` · ${A.inv.mail.failed}` : ""}
                        </small>
                        <span className="tags">
                          <StatusTag A={A} status={status(i)} />
                        </span>
                      </span>
                      <span className="end price">{euroText(i.grossCents)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="adm-card">
            <h2 className="iv-h6">{A.inv.csv}</h2>
            <div className="iv-acts">
              <a className="iv-btn" href={`${INV_ROOT}/csv?m=${m}&kind=invoices`} download>
                {A.inv.csvInvoices}
              </a>
              <a className="iv-btn" href={`${INV_ROOT}/csv?m=${m}&kind=lines`} download>
                {A.inv.csvLines}
              </a>
            </div>
          </div>

          {failed.length > 0 && (
            <FailedSales rows={failed.map((s) => ({ id: s.id, sale: s.saleRef, staffName: s.staffName, name: s.name, qty: s.qty, total: euroText(s.totalCents), at: dayOf(s.createdAt, tz), error: s.syncError ?? "" }))} />
          )}
        </section>
      </div>
    </>
  );
}
