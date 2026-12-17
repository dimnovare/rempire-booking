"use client";

/**
 * «Найти раздел» at the top of the sidebar, from 900px (round 22, board 18;
 * Dim: a computer has no «Ещё», so it had no way to the search). The same
 * search as a phone's «Ещё» (more/find.tsx): the same pages, built on the
 * server by the login's rights (more/find-list.ts), the same ranking and
 * guesses (src/lib/admin/more-find.ts), in the login's language.
 *
 * Typing drops the answer under the field, over the sidebar and the page: the
 * pages found directly, then «Возможно, вы искали» with what led to each
 * guess, the other keyboard said once; nothing at all offers the nearest
 * pages under «Попробуйте эти разделы», with «Показать все разделы» (the
 * sidebar's menu of every section). A tab's group is the wide screen's
 * (FindEntry.wide): no «вкладка внизу» here.
 *
 * Keys, as a combobox: ↓ ↑ move, Enter opens (the first page when none was
 * moved to), Esc closes and clears. Ctrl+K (⌘K on a Mac) comes here from
 * anywhere but an open dialog; «/» from anywhere one is not typing. The
 * sidebar does not fold, so there is no icon-only state.
 */
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { findPages, type FindHit } from "@/lib/admin/more-find";
import { SearchIcon, XIcon } from "../icons";
import { useA } from "../lang";
import { useFrame } from "./frame";
import { LangSheet } from "./more/account-rows";
import { Marked } from "./more/find";
import type { FindEntry } from "./more/find-list";
import { SectionIcon } from "./sections";
import "./side-find.css";

const noSub = () => () => {};
const onMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Typing in a field: «/» is a letter there, not the way here. */
function typing(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT";
}

export function SideFind({ pages, onAll }: { pages: FindEntry[]; onAll: () => void }) {
  const A = useA();
  const M = A.more;
  const frame = useFrame();
  const router = useRouter();
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [focused, setFocused] = useState(false);
  const [moved, setMoved] = useState<{ q: string; at: number } | null>(null);
  const [lang, setLang] = useState(false);
  const mac = useSyncExternalStore(noSub, onMac, () => false);

  const typed = q.trim();
  const found = typed ? findPages(pages, typed) : null;
  const open = focused && !!found;
  const options = found ? [...found.direct, ...found.maybe] : [];
  // the page moved to with the arrows, for what is typed now; else the first
  const at = moved && moved.q === q && moved.at < options.length ? moved.at : 0;
  const optionId = (i: number) => `${id}-o${i}`;

  // Ctrl+K / ⌘K from anywhere but an open dialog; «/» from anywhere one is not typing
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const input = field.current;
      // the sidebar is drawn from 900px only
      if (!input || input.getClientRects().length === 0) return;
      const chord = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k";
      const slash = e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e.target);
      if (!chord && !slash) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      input.focus();
      input.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const clear = () => {
    setQ("");
    setMoved(null);
  };
  const go = (e: FindEntry) => {
    clear();
    field.current?.blur();
    if (e.href === null) {
      if (e.open === "sale") frame.open("sale");
      else setLang(true);
    } else if (e.href.startsWith("/b")) {
      // the barber app's half has its own root layout: a whole page
      window.location.assign(e.href);
    } else {
      router.push(e.href);
    }
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      clear();
      field.current?.blur();
    } else if (!options.length) {
      return;
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setMoved({ q, at: (at + step + options.length) % options.length });
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(options[at].page);
    }
  };

  /** What led to a guess, in grey: the word typed, quoted; another name as it is. */
  const whyOf = (h: FindHit<FindEntry>) => (!h.note ? "" : h.why === "word" ? `«${h.note}»` : h.note);
  const option = (h: FindHit<FindEntry>, i: number) => {
    const e = h.page;
    // a wide screen's group: a tab has none here, «Основные показатели» says «Отчёты»
    const group = e.wide ?? e.group;
    const span = h.group && h.group[1] <= group.length ? h.group : null;
    const why = whyOf(h);
    return (
      <li key={e.id} id={optionId(i)} role="option" aria-selected={i === at} className="sf-opt" onClick={() => go(e)}>
        <span className="sf-ic" aria-hidden="true">
          <SectionIcon name={e.icon} size={16} />
        </span>
        <span className="sf-tx">
          <span className="sf-name">
            <Marked text={e.name} at={h.name} />
          </span>
          {(group || why) && (
            <small>
              <Marked text={group} at={span} />
              {why && (
                <span className="sf-why">
                  {group ? " · " : ""}
                  {why}
                </span>
              )}
            </small>
          )}
        </span>
      </li>
    );
  };
  const showAll = (
    <button
      type="button"
      className="sf-all"
      onClick={() => {
        clear();
        field.current?.blur();
        onAll();
      }}
    >
      {M.findAll}
    </button>
  );

  return (
    <div
      className="sf"
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <div className={`sf-field${q ? " is-on" : ""}`} role="search" aria-label={M.find}>
        <SearchIcon size={16} />
        <input
          ref={field}
          type="text"
          role="combobox"
          aria-label={M.find}
          aria-expanded={open}
          aria-controls={open ? `${id}-list` : undefined}
          aria-autocomplete="list"
          aria-activedescendant={open && options.length ? optionId(at) : undefined}
          aria-keyshortcuts="Control+K Meta+K /"
          autoComplete="off"
          spellCheck={false}
          maxLength={40}
          placeholder={M.find}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {q ? (
          <button type="button" className="sf-x" aria-label={M.findClear} title={M.findClear} onMouseDown={(e) => e.preventDefault()} onClick={clear}>
            <XIcon size={12} />
          </button>
        ) : (
          <kbd className="sf-kbd" aria-hidden="true">
            {mac ? "⌘K" : "Ctrl K"}
          </kbd>
        )}
      </div>

      {open && found && (
        // a mouse press here keeps the field's focus, so the list stays open and the arrows keep working
        <div className="sf-pop" onMouseDown={(e) => e.preventDefault()}>
          {!options.length ? (
            // under 3 letters nothing is guessed: no answer is just that
            <div className="sf-none" role="status">
              <b>{M.findNone(typed)}</b>
              <span>{M.findHow}</span>
              {showAll}
            </div>
          ) : (
            <>
              {found.near && (
                <div className="sf-none" role="status">
                  <b>{M.findNone(typed)}</b>
                  <span>{M.findHow}</span>
                </div>
              )}
              <div id={`${id}-list`} role="listbox" aria-label={found.near ? M.findNear : M.findResults} className="sf-list">
                {found.direct.length > 0 && (
                  <ul role="group" aria-label={M.findResults}>
                    {found.direct.map((h, i) => option(h, i))}
                  </ul>
                )}
                {found.maybe.length > 0 && (
                  // the guesses, or the nearest pages, under their own heading
                  <ul role="group" aria-labelledby={`${id}-mh`}>
                    <li role="presentation" id={`${id}-mh`} className="sf-h">
                      {found.near ? M.findNear : M.findMaybe}
                    </li>
                    {found.layout && (
                      <li role="presentation" className="sf-layout">
                        {M.findLayout(found.layout)}
                      </li>
                    )}
                    {found.maybe.map((h, i) => option(h, found.direct.length + i))}
                  </ul>
                )}
              </div>
              {found.near && showAll}
            </>
          )}
        </div>
      )}
      {lang && <LangSheet onClose={() => setLang(false)} />}
    </div>
  );
}
