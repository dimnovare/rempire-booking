"use client";

/**
 * «Компании» (round 20, the design board «Invoice companies», its left
 * window): every company REMPIRE invoices from, one row each: the name with
 * «по умолчанию» on the default one, its registry code, its KMKR or «без
 * НДС», and the number its next invoice gets; a switched-off one dimmed,
 * «её старые счета остаются». Nothing is deleted (an invoice points at it).
 *
 * The owner's buttons: «Изменить» opens the company's cards under the list
 * (settings-view.tsx), «+ Добавить компанию» opens them empty, «Сделать
 * основной» moves the default, «Выключить» / «Включить». The default one is
 * never switched off: another is made the default first. Any other login
 * reads the list and opens a company's cards greyed out, as before.
 */
import { useState } from "react";
import type { Issuer } from "@/lib/billing/parties";
import { PlusIcon } from "../../../icons";
import { useA } from "../../../lang";
import { setDefaultIssuerAction, setIssuerActiveAction } from "../actions";
import { PartyIcon } from "../common";

/** The number as printed, «TS-001», «RB2026-0042» (formatNumber in parties.ts, which the browser does not load). */
export const numberText = (d: { prefix: string; digits: string | number; yearly: boolean }, year: number, n: number) => `${d.prefix}${d.yearly ? `${year}-` : ""}${String(n).padStart(Number(d.digits) || 0, "0")}`;

/** «open» while a new company's cards are open. */
export const NEW = "new";

export function Companies({ issuers, year, owner, open, onOpen, onAdd }: { issuers: Issuer[]; year: number; owner: boolean; open: string; onOpen: (id: string) => void; onAdd: () => void }) {
  const A = useA();
  const C = A.inv.co;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const run = async (go: () => Promise<{ ok: true } | { ok: false; code: string }>) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await go();
      if (!r.ok) setErr(C.fail[r.code] ?? A.error);
    } catch {
      setErr(A.error);
    }
    setBusy(false);
  };

  const line = (i: Issuer) => (i.active ? [i.regCode && C.regCode(i.regCode), i.vatNumber ? C.vat(i.vatNumber) : C.noVat, C.next(numberText(i, year, i.lastNumber + 1))].filter(Boolean).join(" · ") : C.offLine);

  return (
    <section className="iv-card" aria-labelledby="iv-co-title">
      <div className="iv-card-head">
        <span className="iv-tile-ico" aria-hidden="true">
          <PartyIcon />
        </span>
        <h2 id="iv-co-title">{C.title}</h2>
      </div>
      <p className="iv-mute">{C.hint}</p>
      <ul className="iv-list">
        {issuers.map((i) => (
          <li key={i.id} aria-current={open === i.id ? "true" : undefined}>
            <div className="row" style={{ flexWrap: "wrap", background: open === i.id ? "rgba(49, 46, 107, .04)" : undefined }}>
              <div className="txt" style={{ flex: "1 1 240px", opacity: i.active ? undefined : 0.55 }}>
                <b>
                  {i.legalName}
                  {i.isDefault && (
                    <>
                      {" "}
                      <span className="inv-st st-issued" style={{ marginLeft: 4, verticalAlign: 1 }}>
                        {C.isDefault}
                      </span>
                    </>
                  )}
                </b>
                <small>{line(i)}</small>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginLeft: "auto" }}>
                <button type="button" className="iv-txt" onClick={() => onOpen(i.id)}>
                  {owner ? C.edit : C.open}
                </button>
                {owner && i.active && !i.isDefault && (
                  <>
                    <button type="button" className="iv-txt" disabled={busy} onClick={() => void run(() => setDefaultIssuerAction(i.id))}>
                      {C.makeDefault}
                    </button>
                    <button type="button" className="iv-txt" disabled={busy} onClick={() => void run(() => setIssuerActiveAction(i.id, false))}>
                      {C.off}
                    </button>
                  </>
                )}
                {owner && !i.active && (
                  <button type="button" className="iv-txt" disabled={busy} onClick={() => void run(() => setIssuerActiveAction(i.id, true))}>
                    {C.on}
                  </button>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {err && (
        <p className="iv-err" role="alert">
          {err}
        </p>
      )}
      {/* under the list, not in the head: on a phone the head has no room for both */}
      {owner && (
        <div className="iv-acts">
          <button type="button" className="iv-btn is-main" disabled={open === NEW} onClick={onAdd}>
            <PlusIcon />
            {C.add}
          </button>
        </div>
      )}
    </section>
  );
}
