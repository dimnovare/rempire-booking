"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useA } from "../../lang";
import { useFrame } from "../frame";
import { makeDraftsAction, makeMonthDraftAction, retrySaleAction } from "./actions";
import { INV_ROOT } from "./common";

/** «Сделать» in a barber's row of «Месяц по барберам» (round 22, board 16): his month's draft, then it opens. */
export function MakeOne({ receiverId, month, who }: { receiverId: string; month: string; who: string }) {
  const A = useA();
  const M = A.inv.mv;
  const router = useRouter();
  const frame = useFrame();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await makeMonthDraftAction(receiverId, month);
      if (r.ok && r.id) return router.push(`${INV_ROOT}/${r.id}`);
      if (r.ok) {
        frame.say(r.reason === "nothing" ? M.nothing : M.exists);
        router.refresh();
      } else frame.say(A.inv.fail[r.code] ?? A.error, true);
    } catch {
      frame.say(A.error, true);
    }
    setBusy(false);
  };
  return (
    <button type="button" className="iv-btn is-sm" disabled={busy} aria-label={M.makeFor(who)} onClick={() => void go()}>
      {M.make}
    </button>
  );
}

/** «Сделать черновики»: one per receiver with something to bill; one that exists is left as it is. */
export function MakeDrafts({ month, hint }: { month: string; hint: string }) {
  const A = useA();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const go = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await makeDraftsAction(month);
      const text = [A.inv.madeDrafts(r.made), ...r.problems.map(A.inv.problem)].join(" ");
      setMsg({ ok: r.problems.length === 0, text });
    } catch {
      setMsg({ ok: false, text: A.error });
    }
    setBusy(false);
  };
  return (
    <div className="adm-inv-drafts">
      <button type="button" className="iv-btn" disabled={busy} onClick={() => void go()}>
        {A.inv.makeDrafts}
      </button>
      {msg ? (
        <p className={msg.ok ? "iv-ok" : "iv-err"} role="status">
          {msg.text}
        </p>
      ) : (
        <p className="iv-mute">{hint}</p>
      )}
    </div>
  );
}

/** `sale`: the sale the row is one product of; a retry sends the whole sale again (one shop order). */
type Failed = { id: string; sale: string; staffName: string; name: string; qty: number; total: string; at: string; error: string };

/** Sales the shop said no to: recorded here, the stock there did not go down. */
export function FailedSales({ rows }: { rows: Failed[] }) {
  const A = useA();
  const [busy, setBusy] = useState<string | null>(null);
  const [gone, setGone] = useState<string[]>([]);
  const retry = async (id: string) => {
    setBusy(id);
    const sale = rows.find((r) => r.id === id)?.sale;
    try {
      // the sale's other products went again with it
      if (await retrySaleAction(id)) setGone((g) => [...g, ...rows.filter((r) => r.id === id || (sale != null && r.sale === sale)).map((r) => r.id)]);
    } catch {
      /* stays in the list */
    }
    setBusy(null);
  };
  const left = rows.filter((r) => !gone.includes(r.id));
  if (!left.length) return null;
  return (
    <div className="adm-card">
      <h2 className="iv-h6">{A.inv.failed}</h2>
      <p className="iv-mute">{A.inv.failedHint}</p>
      <ul className="adm-list">
        {left.map((r) => (
          <li key={r.id} className="adm-inv-failed">
            <span className="txt">
              <span className="plain">
                {r.name} × {r.qty}
              </span>
              <small>
                {r.staffName} · {r.at} · {r.total}
                {r.error ? ` · ${r.error}` : ""}
              </small>
            </span>
            <button type="button" className="iv-btn is-sm" disabled={busy === r.id} onClick={() => void retry(r.id)}>
              {A.inv.retry}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
