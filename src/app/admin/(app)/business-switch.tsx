"use client";

/**
 * The business switch (docs/multi-business.md, M2): several businesses
 * under one login. From 900px the business's name at the top of the
 * sidebar opens the list (sidebar.tsx); on a phone a row of «Ещё» does
 * (more/page.tsx, and the barber app's /b/more). The list is a panel like
 * the bell's: every business of this login with its logo, «Черновик» for
 * one not finished, a red dot while it has unread bell rows, a tick on the
 * open one; for an owner «Добавить бизнес» under it.
 *
 * Who sees it at all (who.ts, showsSwitch): an owner always, anyone else
 * with two businesses or more.
 *
 * A tap switches this device's session (switchBusinessAction) and loads
 * the same section's start page (src/lib/section-start.ts): the ids in the
 * address are the old business's. Other tabs of this browser hear of it
 * (business-guard.tsx) and stop saving into the old business.
 *
 * Its words come with it (the admin's «places»), so the barber app, which
 * has its own copy, passes the same ones.
 */
import "./business-switch.css";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { TowerMark } from "@/components/brand";
import { sectionStart } from "@/lib/section-start";
import type { Locale } from "@/lib/i18n";
import { COPY, type Copy } from "../copy";
import { announceSwitch } from "./business-guard";
import { switchBusinessAction } from "./switch-actions";
import type { Place, Who } from "./who";

export type SwitchWords = Copy["places"];
export type SwitchInfo = Pick<Who, "business" | "places" | "canAdd">;

/** The switch shows: an owner always («Добавить бизнес» is in it), anyone else with two businesses or more. */
export const showsSwitch = (who: Pick<SwitchInfo, "places" | "canAdd">) => who.canAdd || who.places.length > 1;

/** The page that adds a business (new-business/), for an owner. */
export const ADD_HREF = "/admin/new-business";

const initial = (name: string) => (name.trim().match(/[\p{L}\p{N}]/u)?.[0] ?? "•").toUpperCase();

/** A business's face: its logo, REMPIRE's tower, or its initial. */
function Face({ place }: { place: Pick<Place, "name" | "logo" | "own"> }) {
  if (place.own)
    return (
      <span className="bs-face" aria-hidden="true">
        <TowerMark />
      </span>
    );
  return (
    <span className={`bs-face${place.logo ? " is-logo" : ""}`} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {place.logo ? <img src={place.logo} alt="" /> : initial(place.name)}
    </span>
  );
}

function Caret() {
  return (
    <svg viewBox="0 0 12 12" width={12} height={12} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 4.5l3 3 3-3" />
    </svg>
  );
}

/** The list, in <body>: opened by the sidebar's head or by a row of «Ещё». */
function SwitchPanel({ info, words, onClose }: { info: SwitchInfo; words: SwitchWords; onClose: () => void }) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    panel.current?.focus();
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const pick = async (p: Place) => {
    if (busy) return;
    if (p.id === info.business.id) return onClose();
    setBusy(p.id);
    setFailed(false);
    const r = await switchBusinessAction(p.id).catch(() => ({ ok: false }));
    if (!r.ok) {
      setBusy(null);
      setFailed(true);
      return;
    }
    announceSwitch(p.id, p.name);
    window.location.assign(sectionStart(window.location.pathname));
  };

  return createPortal(
    <>
      <div className="bs-shade" onClick={onClose} aria-hidden="true" />
      <div ref={panel} className="bs-panel" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="bs-head">
          <h2 id={titleId}>{words.title}</h2>
          <button type="button" className="bs-x" onClick={onClose} aria-label={words.close}>
            <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <ul className="bs-list">
          {info.places.map((p) => {
            const here = p.id === info.business.id;
            return (
              <li key={p.id}>
                <button type="button" className="bs-row" aria-current={here ? "true" : undefined} disabled={!!busy} onClick={() => pick(p)}>
                  <Face place={p} />
                  <span className="bs-name">
                    <b>{p.name}</b>
                    {here ? <small>{words.current}</small> : busy === p.id ? <small>{words.switching}</small> : null}
                  </span>
                  {p.draft && <span className="bs-tag">{words.draft}</span>}
                  {!here && p.unread > 0 && <span className="bs-unread" role="img" aria-label={words.unread(p.unread)} />}
                  {here && (
                    <span className="bs-tick" aria-hidden="true">
                      <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5 12.5l4.5 4.5L19 7.5" />
                      </svg>
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        {failed && (
          <p className="bs-error" role="alert">
            {words.failed}
          </p>
        )}
        {info.canAdd && (
          <div className="bs-add">
            {/* a plain link: the six steps are a page of their own */}
            <a href={ADD_HREF}>
              <span className="bs-plus" aria-hidden="true">
                +
              </span>
              {words.add}
            </a>
          </div>
        )}
      </div>
    </>,
    document.body,
  );
}

/**
 * The sidebar's head from 900px: the brand as a button that opens the
 * list. REMPIRE keeps its tower and name; another business shows its logo
 * or its initial and its name.
 */
export function SwitchHead({ info, words }: { info: SwitchInfo; words: SwitchWords }) {
  const [open, setOpen] = useState(false);
  const unread = info.places.some((p) => p.id !== info.business.id && p.unread > 0);
  return (
    <>
      <button type="button" className="sb-brand sb-switch" aria-haspopup="dialog" aria-expanded={open} aria-label={words.open(info.business.name)} onClick={() => setOpen(true)}>
        <BrandMark info={info} />
        <span className="sb-name">{info.business.own ? "REMPIRE" : info.business.name}</span>
        <span className="bs-caret">
          <Caret />
        </span>
        {unread && <span className="bs-dot" />}
      </button>
      {open && <SwitchPanel info={info} words={words} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The sidebar's mark: REMPIRE's tower, another business's logo or initial. */
export function BrandMark({ info }: { info: Pick<SwitchInfo, "business"> }) {
  const b = info.business;
  if (b.own)
    return (
      <span className="sb-mark">
        <TowerMark />
      </span>
    );
  return (
    <span className={`sb-mark ${b.logo ? "bs-logo" : "bs-letter"}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {b.logo ? <img src={b.logo} alt="" /> : initial(b.name)}
    </span>
  );
}

/** A phone's row: in the admin's «Ещё» and the barber app's. */
export function SwitchRow({ info, lang }: { info: SwitchInfo; lang: Locale }) {
  // its words by the language, not as a prop: a server page cannot hand functions to a client component
  const words = COPY[lang].places;
  const [open, setOpen] = useState(false);
  const unread = info.places.some((p) => p.id !== info.business.id && p.unread > 0);
  return (
    <>
      <button type="button" className="mo-row bs-more" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <Face place={info.business} />
        <span className="tx">
          <b>{words.row}</b>
          <small>{info.business.name}</small>
        </span>
        {unread && <span className="bs-unread" aria-hidden="true" />}
      </button>
      {open && <SwitchPanel info={info} words={words} onClose={() => setOpen(false)} />}
    </>
  );
}
