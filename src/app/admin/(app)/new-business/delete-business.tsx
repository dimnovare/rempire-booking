"use client";

/**
 * «Удалить черновик» at the foot of «Добавить бизнес», «Удалить бизнес» at
 * the foot of «Настройки → Бренд» for a business that is not the main one
 * (src/lib/admin/delete-business.ts says which). The question first; a
 * business with visits, clients or invoices asks for its name typed. Done,
 * the page goes to the login's own business.
 */
import { useState, useTransition } from "react";
import type { Locale } from "@/lib/i18n";
import { Sheet } from "../sheet";
import { deleteBusinessAction } from "./actions";
import { NB_WORDS } from "./words";

export type DeleteCounts = { visits: number; clients: number; invoices: number };

export function DeleteBusiness({ id, name, lang, draft, counts }: { id: string; name: string; lang: Locale; draft: boolean; counts?: DeleteCounts }) {
  const N = NB_WORDS[lang];
  const W = N.del;
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const typeIt = !!counts && counts.visits + counts.clients + counts.invoices > 0;
  const matches = typed.trim().toLowerCase() === name.trim().toLowerCase();
  const close = () => {
    if (busy) return;
    setOpen(false);
    setTyped("");
    setErr(null);
  };
  const go = () =>
    start(async () => {
      setErr(null);
      const r = await deleteBusinessAction(id, typed).catch(() => ({ ok: false as const, field: "error" }));
      if (r.ok) return window.location.assign(r.to);
      const why = r.field.startsWith("refused:") ? W.refused[r.field.slice(8) as keyof typeof W.refused] : null;
      setErr(r.field === "confirm" ? W.nameWrong : (why ?? N.error));
    });
  return (
    <>
      <button type="button" className="nb-del" onClick={() => setOpen(true)}>
        {draft ? W.draft : W.open}
      </button>
      {open && (
        <Sheet
          alert
          title={W.ask(name)}
          onClose={close}
          bar={
            <>
              <button type="button" className="adm-btn adm-btn-line adm-btn-auto" onClick={close} disabled={busy}>
                {W.cancel}
              </button>
              <button type="button" className="adm-btn adm-btn-warnfill adm-btn-auto" onClick={go} disabled={busy || (typeIt && !matches)}>
                {busy ? W.going : W.go}
              </button>
            </>
          }
        >
          <p className="nb-del-text">{draft || !counts ? W.draftText : W.openText(counts.visits, counts.clients, counts.invoices)}</p>
          {typeIt && (
            <label className="adm-field">
              <span>{W.typeName}</span>
              <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={name} autoComplete="off" autoCapitalize="none" spellCheck={false} />
            </label>
          )}
          {err && (
            <p className="adm-err" role="alert">
              {err}
            </p>
          )}
        </Sheet>
      )}
    </>
  );
}
