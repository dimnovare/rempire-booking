"use client";

/**
 * The «Сообщить о проблеме» sheet (src/components/problem-report.tsx decides
 * whether it is there at all). The admin's sheet and the barber app's are
 * their own, so it looks and closes like every other sheet there. A row
 * anywhere in the same app opens it with openProblemReport(): the sheet
 * lives here, outside the sidebar, so the sidebar's own layer never clips
 * or covers it.
 */
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useA } from "@/app/admin/lang";
import { Sheet } from "@/app/admin/(app)/sheet";
import { useB } from "@/app/b/lang";
import { BSheet } from "@/app/b/(app)/sheet";
import { reportProblemAction, reportsInfoAction } from "./problem-report-actions";

type Words = { report: string; ask: string; send: string; sent: string; fail: string; tooMany: string };

const REPORT_EVENT = "rmp:report";

/** Opens the sheet of the app this page is in. With none mounted (production), nothing happens. */
export function openProblemReport() {
  window.dispatchEvent(new Event(REPORT_EVENT));
}

/** Whether a row asked for the sheet, and the way to close it again. */
function useAsked(): [boolean, () => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const ask = () => setOpen(true);
    window.addEventListener(REPORT_EVENT, ask);
    return () => window.removeEventListener(REPORT_EVENT, ask);
  }, []);
  return [open, useCallback(() => setOpen(false), [])];
}

export function AdminProblemReport() {
  const A = useA();
  const [open, close] = useAsked();
  // Renat's way to what came in: a link in the sheet, how many are still open
  const [all, setAll] = useState<number | null>(null);
  useEffect(() => {
    if (open) void reportsInfoAction().then(setAll, () => setAll(null));
  }, [open]);
  if (!open) return null;
  return (
    <Sheet title={A.test.report} onClose={close}>
      <ReportForm app="admin" t={A.test} />
      {all !== null && (
        <p className="adm-meta">
          <a href="/admin/reports">{`${A.test.all} (${all})`}</a>
        </p>
      )}
    </Sheet>
  );
}

export function BarberProblemReport() {
  const B = useB();
  const [open, close] = useAsked();
  if (!open) return null;
  return (
    <BSheet title={B.test.report} onClose={close}>
      <ReportForm app="b" t={B.test} />
    </BSheet>
  );
}

/** What went wrong, sent with an explicit «Отправить» (no autosave: a half-typed report is not a report). */
function ReportForm({ app, t }: { app: "admin" | "b"; t: Words }) {
  const path = usePathname();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await reportProblemAction({ app, path, text });
      if (r.ok) {
        setText("");
        setMsg({ ok: true, text: t.sent });
      } else setMsg({ ok: false, text: r.code === "too_many" ? t.tooMany : t.fail });
    } catch {
      setMsg({ ok: false, text: t.fail });
    }
    setBusy(false);
  };

  return (
    <div className="adm-form">
      <label className="adm-field">
        <span>{t.ask}</span>
        <textarea rows={5} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {msg && (
        <p className={msg.ok ? "adm-ok" : "adm-err"} role="status">
          {msg.text}
        </p>
      )}
      <button type="button" className="adm-btn adm-btn-lime" disabled={busy || !text.trim()} onClick={() => void send()}>
        {t.send}
      </button>
    </div>
  );
}
