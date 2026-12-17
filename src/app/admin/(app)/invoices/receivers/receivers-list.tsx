"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { pageOf, PAGE_SIZES } from "@/lib/billing/list";
import { PlusIcon } from "../../../icons";
import { useA } from "../../../lang";
import { INV_ROOT, PartyIcon } from "../common";
import { Pager } from "../list-view";
import { Field, IvTop } from "../ui";
import { ReceiverDialog, type Opt } from "./receiver-dialog";

export type ReceiverRow = { id: string; name: string; contact: string; phone: string; person: boolean; active: boolean; street: string; postcode: string; town: string; invoices: number; rent: string };

/** The address in one line, «Mardi 1, 10145 Tallinn». */
const addressOf = (r: ReceiverRow) => [r.street, [r.postcode, r.town].filter(Boolean).join(" ")].filter(Boolean).join(", ");

const has = (text: string, q: string) => text.toLocaleLowerCase().includes(q);
/** «5123 4567» finds «+372 5123 4567»: the digits only, from three on. */
const digits = (s: string) => s.replace(/\D/g, "");
const hasPhone = (phone: string, q: string) => digits(q).length >= 3 && digits(phone).includes(digits(q));

/**
 * «Получатели»: a search, the count, one table sorted by name; a row opens the receiver. Round 22
 * (board 16): the receiver, the barber, his rent, the address in one column, the invoices; a barber
 * with no receiver has «+ Создать» under it, the dialog opening with him picked.
 */
export function ReceiversList({ rows, staff, issuers, defaultStaff, without, startNew }: { rows: ReceiverRow[]; staff: (Opt & { active: boolean })[]; issuers: Opt[]; defaultStaff: string; without: Opt[]; startNew: boolean }) {
  const A = useA();
  const R = A.inv.rcv;
  const router = useRouter();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<number>(PAGE_SIZES[0]);
  const [adding, setAdding] = useState(startNew);
  // the barber the new receiver starts with: the first without one, or the one whose «+ Создать» was tapped
  const [forStaff, setForStaff] = useState(defaultStaff);
  const found = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase();
    const by = new Intl.Collator(["ru", "et", "en"], { sensitivity: "base", numeric: true });
    return rows.filter((r) => !needle || has(r.name, needle) || has(r.contact, needle) || has(`${r.street} ${r.postcode} ${r.town}`, needle) || hasPhone(r.phone, needle)).sort((a, b) => Number(b.active) - Number(a.active) || by.compare(a.name, b.name));
  }, [rows, q]);
  const pg = pageOf(found, page, size);
  const open = (id: string) => router.push(`${INV_ROOT}/receivers/${id}`);
  const first = (n: number) => {
    setSize(n);
    setPage(1);
  };

  return (
    <>
      <IvTop title={A.inv.receivers} add={{ label: A.inv.newReceiver, onClick: () => setAdding(true) }}>
        <button type="button" className="iv-btn is-main" onClick={() => setAdding(true)}>
          <PlusIcon />
          {A.inv.newReceiver}
        </button>
      </IvTop>
      <div className="iv-body">
        <p className="iv-mute">{A.inv.receiversHint}</p>
        <div className="iv-tools">
          <Field label={R.search} className="f-search">
            <input
              type="search"
              autoComplete="off"
              maxLength={120}
              aria-label={R.search}
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
            />
          </Field>
        </div>
        <p className="iv-count" role="status">
          {R.countLine(pg.from, pg.to, found.length)}
        </p>
        {rows.length === 0 ? (
          <p className="iv-empty">{R.none}</p>
        ) : found.length === 0 ? (
          <p className="iv-empty">{A.inv.nothingFound}</p>
        ) : (
          <>
            <div className="iv-tablewrap only-wide">
              <table className="iv-table">
                <thead>
                  <tr>
                    <th scope="col" aria-label={R.kind} />
                    <th scope="col">{R.list.receiver}</th>
                    <th scope="col">{R.list.barber}</th>
                    <th scope="col" className="n">
                      {R.list.rent}
                    </th>
                    <th scope="col" className="rv-addr">
                      {R.list.address}
                    </th>
                    <th scope="col" className="n">
                      {R.cols.invoices}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pg.rows.map((r) => (
                    <tr key={r.id} className={`is-link${r.active ? "" : " is-off"}`} onClick={() => open(r.id)}>
                      <td className="ico">
                        <span className="iv-tile-ico is-round" aria-hidden="true">
                          <PartyIcon person={r.person} size={20} />
                        </span>
                      </td>
                      <td className="b">
                        <Link href={`${INV_ROOT}/receivers/${r.id}`} prefetch={false} onClick={(e) => e.stopPropagation()}>
                          {r.name}
                        </Link>
                        {(r.phone || !r.active) && <small>{[r.phone, r.active ? "" : A.inv.off].filter(Boolean).join(", ")}</small>}
                      </td>
                      <td>{r.contact}</td>
                      <td className="n">{r.rent}</td>
                      <td className="rv-addr">{addressOf(r)}</td>
                      <td className="n">{r.invoices}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pager pg={pg} total={found.length} size={size} setSize={first} setPage={setPage} />
            </div>
            <div className="only-narrow">
              <ul className="iv-list">
                {pg.rows.map((r) => (
                  <li key={r.id}>
                    <Link href={`${INV_ROOT}/receivers/${r.id}`} prefetch={false}>
                      <span className="iv-tile-ico is-round" aria-hidden="true">
                        <PartyIcon person={r.person} size={20} />
                      </span>
                      <span className="txt">
                        <b>{r.name}</b>
                        <small>{[r.contact, r.rent ? `${R.list.rent} ${r.rent}` : "", r.phone, addressOf(r), r.active ? "" : A.inv.off].filter(Boolean).join(", ")}</small>
                      </span>
                      <span className="end">{r.invoices}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <Pager pg={pg} total={found.length} size={size} setSize={first} setPage={setPage} />
            </div>
          </>
        )}
        {without.length > 0 && (
          <p className="rv-without">
            <span className="iv-mute">{A.inv.noReceiver}:</span>
            {without.map((s) => (
              <span key={s.id} className="rv-who">
                {s.name}
                <button
                  type="button"
                  className="iv-link"
                  aria-label={R.makeFor(s.name)}
                  onClick={() => {
                    setForStaff(s.id);
                    setAdding(true);
                  }}
                >
                  + {R.make}
                </button>
              </span>
            ))}
          </p>
        )}
      </div>
      {adding && (
        <ReceiverDialog
          defaultStaff={forStaff}
          staff={staff}
          issuers={issuers}
          onClose={() => {
            setAdding(false);
            setForStaff(defaultStaff);
          }}
          onSaved={(id) => {
            setAdding(false);
            open(id);
          }}
        />
      )}
    </>
  );
}
