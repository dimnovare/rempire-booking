"use client";

/**
 * «EN» on the visit page's band: the booking pages' own language sheet
 * (booking-flow.tsx, sheetView). A choice opens this visit's page in that
 * language, with anything after «?» kept (round 20, board 9).
 */
import { useEffect, useState } from "react";
import { CheckIcon, CrossIcon } from "@/components/brand";
import { LOCALES, type Locale } from "@/lib/i18n";

const NAMES: Record<Locale, string> = { ru: "Русский", et: "Eesti", en: "English" };

export function VisitLang({ locale, path, label, close, base = "" }: { locale: Locale; path: string; label: string; close: string; base?: string }) {
  const [open, setOpen] = useState(false);
  // Escape closes it, as the booking's sheet
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const go = (l: Locale) => {
    if (l === locale) return setOpen(false);
    window.location.assign(`${base}/${l}${path}${window.location.search}`);
  };
  return (
    <>
      <button type="button" className="rbtn vb-lang" aria-label={`${label}: ${locale.toUpperCase()}`} onClick={() => setOpen(true)}>
        {locale.toUpperCase()}
      </button>
      {open && (
        <div className="sheet-wrap">
          <button type="button" className="sheet-scrim" aria-label={close} tabIndex={-1} onClick={() => setOpen(false)} />
          <div className="sheet" role="dialog" aria-modal="true" aria-label={label}>
            <button type="button" className="sheet-x" aria-label={close} autoFocus onClick={() => setOpen(false)}>
              <span>
                <CrossIcon size={16} />
              </span>
            </button>
            <h2 className="t2">{label}</h2>
            <div className="opts">
              {LOCALES.map((l) => (
                <button key={l} type="button" className="opt" lang={l} aria-pressed={locale === l} onClick={() => go(l)}>
                  {NAMES[l]}
                  {locale === l && <CheckIcon size={20} width={2.6} />}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
