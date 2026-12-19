"use client";

/**
 * «Процент с продаж», to the design board 5 of round 20: on top the salon's
 * % for new barbers with «Изменить»; then a row per working barber: his %
 * now (big, tabular figures), since when, and «Изменить». The sheet: the
 * chips 15 / 17 / 20 / 25 % and «другой», «С какого дня» (today unless
 * changed, not before the 1st of this month), the line that says until when
 * the old % stays, the history from–to, and «Сохранить» in the salon's
 * lime. The rules themselves are the server's (setCommission); this only
 * says them before the tap.
 *
 * Below 900px (Dim, 19.12.2026, board «Процент с продаж on a phone»: the
 * table ran off a 360px screen) the table is a list: a row per barber with
 * where his % comes from, a change ahead, the % on the right and ›; the
 * whole row opens the same sheet. «Для новых барберов» is a row of the kind.
 */
import { useState } from "react";
import type { CommissionRow } from "@/lib/billing/commission";
import { bpText } from "@/lib/money";
import { addDays } from "@/lib/tz";
import { NextIcon } from "../../../icons";
import { useA } from "../../../lang";
import { saveMoneyAction, setCommissionAction } from "../actions";
import { dmy } from "../common";
import { Dialog, IvTop } from "../ui";
import "./commission.css";

type Money = { commission_bp: number; commission_basis: string; billing_day: number };

/** the chips, in bp */
const CHIPS = [1500, 1700, 2000, 2500];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** «17», «17,5», «17.25» → bp; null when it is not a % from 0 to 50 with at most two decimals. */
function bpOf(s: string): number | null {
  const t = s.trim().replace(",", ".");
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return null;
  const bp = Math.round(Number(t) * 100);
  return bp <= 5000 ? bp : null;
}

/** 1750 → «17,5», for the «другой» field */
const pctField = (bp: number) => String(bp / 100).replace(".", ",");

export function CommissionView({ rows, today, money }: { rows: CommissionRow[]; today: string; money: Money }) {
  const A = useA();
  const C = A.comm;
  const [open, setOpen] = useState<CommissionRow | null>(null);
  const [salon, setSalon] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  return (
    <>
      <IvTop title={C.title} />
      <div className="iv-body cm-body">
        <p className="iv-mute">{C.lead}</p>
        {note && (
          <p className="iv-ok" role="status">
            {note}
          </p>
        )}
        <section className="iv-card cm-salon only-wide" aria-label={C.forNew}>
          <span>
            {C.forNew}: <b className="cm-pct">{bpText(money.commission_bp)}</b>
          </span>
          <button type="button" className="iv-btn is-sm" onClick={() => setSalon(true)}>
            {C.change}
          </button>
        </section>

        <div className="only-narrow cm-phone">
          <button type="button" className="cm-row cm-one" aria-haspopup="dialog" onClick={() => setSalon(true)}>
            <span className="tx">
              <b>{C.forNew}</b>
              <small>{C.forNewHint}</small>
            </span>
            <span className="cm-pct">{bpText(money.commission_bp)}</span>
            <NextIcon />
          </button>
          {rows.length > 0 && (
            <>
              <h2 className="cm-lbl">{C.barbers}</h2>
              <ul className="cm-list">
                {rows.map((r) => (
                  <li key={r.staffId}>
                    <button type="button" className="cm-row" aria-haspopup="dialog" onClick={() => setOpen(r)}>
                      <span className="tx">
                        <b>{r.name}</b>
                        <small>{r.validFrom ? C.own(dmy(r.validFrom)) : C.salon}</small>
                        {r.next && <small className="nx">{C.next(bpText(r.next.bp), dmy(r.next.from))}</small>}
                      </span>
                      <span className="cm-pct">{bpText(r.bp)}</span>
                      <NextIcon />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        {rows.length === 0 ? (
          <p className="iv-mute">{C.none}</p>
        ) : (
          <div className="iv-tablewrap only-wide">
            <table className="iv-table cm-table">
              <thead>
                <tr>
                  <th>{C.barber}</th>
                  <th className="n">{C.now}</th>
                  <th>{C.since}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.staffId} className="is-link" onClick={() => setOpen(r)}>
                    <td className="b">{r.name}</td>
                    <td className="n">
                      <span className="cm-pct">{bpText(r.bp)}</span>
                    </td>
                    <td className="cm-since">
                      {r.validFrom ? C.from(dmy(r.validFrom)) : C.salon}
                      {r.next && <small>{C.next(bpText(r.next.bp), dmy(r.next.from))}</small>}
                    </td>
                    <td className="n">
                      <button
                        type="button"
                        className="iv-btn is-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpen(r);
                        }}
                      >
                        {C.change}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {open && (
        <RateSheet
          key={open.staffId}
          row={open}
          today={today}
          salonBp={money.commission_bp}
          onClose={() => setOpen(null)}
          onSaved={(n) => {
            setNote(C.saved(n));
            setOpen(null);
          }}
        />
      )}
      {salon && (
        <SalonSheet
          money={money}
          onClose={() => setSalon(false)}
          onSaved={() => {
            setNote(C.saved(0));
            setSalon(false);
          }}
        />
      )}
    </>
  );
}

/** The chips and «другой»: the chosen % in bp, or null while «другой» holds no %. */
function PctPick({ value, onChange }: { value: { bp: number | null; other: string }; onChange: (v: { bp: number | null; other: string }) => void }) {
  const C = useA().comm;
  const typed = value.other.trim() !== "";
  return (
    <div className="cm-pick">
      <h3 className="cm-h3">{C.newPct}</h3>
      <div className="cm-chips" role="group" aria-label={C.newPct}>
        {CHIPS.map((bp) => (
          <button key={bp} type="button" className="cm-chip" aria-pressed={!typed && value.bp === bp} onClick={() => onChange({ bp, other: "" })}>
            {bpText(bp)}
          </button>
        ))}
        <label className={`cm-other${typed ? " is-on" : ""}`}>
          {C.other}
          <input inputMode="decimal" maxLength={5} aria-label={C.otherLabel} value={value.other} onChange={(e) => onChange({ bp: value.bp, other: e.target.value })} />%
        </label>
      </div>
    </div>
  );
}

const chosenOf = (v: { bp: number | null; other: string }) => (v.other.trim() ? bpOf(v.other) : v.bp);

function RateSheet({ row, today, salonBp, onClose, onSaved }: { row: CommissionRow; today: string; salonBp: number; onClose: () => void; onSaved: (recounted: number) => void }) {
  const A = useA();
  const C = A.comm;
  const first = `${today.slice(0, 8)}01`;
  const [pick, setPick] = useState<{ bp: number | null; other: string }>({ bp: row.bp, other: CHIPS.includes(row.bp) ? "" : pctField(row.bp) });
  const [day, setDay] = useState(today);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const bp = chosenOf(pick);
  const okDay = DAY.test(day) && day >= first;
  // the % in force the day before the start day: his own period then, else the salon's
  const prev = okDay ? addDays(day, -1) : null;
  const before = prev ? (row.history.find((h) => h.from <= prev)?.bp ?? salonBp) : null;

  const save = async () => {
    if (busy) return;
    if (bp === null || !DAY.test(day)) return setErr(C.errors.invalid);
    if (day < first) return setErr(C.errors.too_early);
    setBusy(true);
    setErr(null);
    try {
      const r = await setCommissionAction(row.staffId, bp, day);
      if (r.ok) return onSaved(r.recounted);
      setErr(C.errors[r.code] ?? A.error);
    } catch {
      setErr(A.error);
    }
    setBusy(false);
  };

  return (
    <Dialog
      title={C.sheet(row.name)}
      onClose={() => !busy && onClose()}
      foot={
        <>
          <button type="button" className="iv-btn" disabled={busy} onClick={onClose}>
            {A.cancel}
          </button>
          <button type="button" className="iv-btn is-main cm-save" disabled={busy} onClick={() => void save()}>
            {C.save}
          </button>
        </>
      }
    >
      <PctPick
        value={pick}
        onChange={(v) => {
          setPick(v);
          setErr(null);
        }}
      />
      <label className="cm-day">
        <span className="cm-h3">{C.day}</span>
        <input
          type="date"
          min={first}
          value={day}
          onChange={(e) => {
            setDay(e.target.value);
            setErr(null);
          }}
        />
      </label>
      {prev && before !== null && (
        <p className="iv-mute cm-until">
          {C.until(bpText(before), dmy(prev))}
          {day <= today && (
            <>
              {" "}
              {C.recount(dmy(day))}
            </>
          )}
        </p>
      )}
      {err && (
        <p className="iv-err" role="alert">
          {err}
        </p>
      )}
      <div className="cm-hist">
        <h3 className="cm-h3">{C.history}</h3>
        {row.history.length ? (
          row.history.map((h) => (
            <div key={h.from} className="cm-h">
              <b>{bpText(h.bp)}</b>
              <span>{C.period(dmy(h.from), h.to ? dmy(h.to) : null)}</span>
            </div>
          ))
        ) : (
          <p className="iv-mute">{C.noHistory}</p>
        )}
      </div>
    </Dialog>
  );
}

function SalonSheet({ money, onClose, onSaved }: { money: Money; onClose: () => void; onSaved: () => void }) {
  const A = useA();
  const C = A.comm;
  const [pick, setPick] = useState<{ bp: number | null; other: string }>({ bp: money.commission_bp, other: CHIPS.includes(money.commission_bp) ? "" : pctField(money.commission_bp) });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const bp = chosenOf(pick);

  const save = async () => {
    if (busy) return;
    if (bp === null) return setErr(C.errors.invalid);
    setBusy(true);
    setErr(null);
    try {
      // the same switch as «Настройки»: what it is counted on and the drafts' day stay as they are
      const r = await saveMoneyAction({ commission_bp: bp, commission_basis: money.commission_basis, billing_day: money.billing_day });
      if (r.ok) return onSaved();
      setErr(A.inv.bad(r.field));
    } catch {
      setErr(A.error);
    }
    setBusy(false);
  };

  return (
    <Dialog
      title={C.salonSheet}
      onClose={() => !busy && onClose()}
      foot={
        <>
          <button type="button" className="iv-btn" disabled={busy} onClick={onClose}>
            {A.cancel}
          </button>
          <button type="button" className="iv-btn is-main cm-save" disabled={busy} onClick={() => void save()}>
            {C.save}
          </button>
        </>
      }
    >
      <PctPick
        value={pick}
        onChange={(v) => {
          setPick(v);
          setErr(null);
        }}
      />
      <p className="iv-mute">{C.salonHint}</p>
      {err && (
        <p className="iv-err" role="alert">
          {err}
        </p>
      )}
    </Dialog>
  );
}
