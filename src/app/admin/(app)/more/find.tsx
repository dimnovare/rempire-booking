"use client";

/**
 * «Найти раздел» on top of «Ещё» (round 22, board 18; forgiving since Dim's
 * review). While something is typed, the page under the field (who is
 * signed in, the tiles, «Мой вход», the way out) steps aside for the pages
 * that answer: those found by their name or group first, the page and its
 * group under it, the typed part in bold; then, under «Возможно, вы
 * искали», the guesses, with what led to each in grey: the word typed
 * («деньги»), the page's name in another language; the other keyboard is
 * said once above them («Ищем «счет»…»). Nothing at all says so and offers
 * the nearest pages under «Попробуйте эти разделы» (not guesses), with
 * «Показать все разделы»; ✕ in the field brings the tiles back too.
 *
 * A tab's group, «вкладка внизу», is a phone's: a wide screen has no
 * bottom bar, so it shows the page's `wide` group there (none, or «Отчёты»).
 *
 * The pages are the login's own (find-list.ts), built on the server by the
 * rights that draw the tiles; the search itself is here, letter by letter
 * (src/lib/admin/more-find.ts). «Продажа товара» and «Язык» open over the
 * page, as their tiles do.
 */
import Link from "next/link";
import { useState } from "react";
import { findPages, type FindHit, type Span } from "@/lib/admin/more-find";
import { SearchIcon, XIcon } from "../../icons";
import { useA } from "../../lang";
import { useFrame } from "../frame";
import { SectionIcon } from "../sections";
import { LangSheet } from "./account-rows";
import type { FindEntry } from "./find-list";

/** A name or a group with the typed part in bold. */
export function Marked({ text, at }: { text: string; at: Span }) {
  if (!at) return <>{text}</>;
  return (
    <>
      {text.slice(0, at[0])}
      <mark>{text.slice(at[0], at[1])}</mark>
      {text.slice(at[1])}
    </>
  );
}

export function MoreFind({ pages, children }: { pages: FindEntry[]; children: React.ReactNode }) {
  const A = useA();
  const M = A.more;
  const frame = useFrame();
  const [q, setQ] = useState("");
  const [lang, setLang] = useState(false);
  const typed = q.trim();
  const found = typed ? findPages(pages, typed) : null;

  /** What led to a guess, in grey: the word typed, quoted; another name as it is. */
  const whyOf = (h: FindHit<FindEntry>) => (!h.note ? "" : h.why === "word" ? `«${h.note}»` : h.note);
  /** The group line: the group, the typed part in bold, and what led to a guess. */
  const groupLine = (text: string, at: Span, why: string, className?: string) =>
    (text || why) && (
      <small className={className}>
        <Marked text={text} at={at} />
        {why && (
          <span className="mo-why">
            {text ? " · " : ""}
            {why}
          </span>
        )}
      </small>
    );
  const face = (h: FindHit<FindEntry>) => {
    const why = whyOf(h);
    const wide = h.page.wide;
    return (
      <>
        <span className="mo-ic" aria-hidden="true">
          <SectionIcon name={h.page.icon} size={17} />
        </span>
        <span className="tx">
          <span className="mo-hit-name">
            <Marked text={h.page.name} at={h.name} />
          </span>
          {wide === undefined ? (
            groupLine(h.page.group, h.group, why)
          ) : (
            <>
              {groupLine(h.page.group, h.group, why, "only-narrow")}
              {groupLine(wide, h.group && h.group[1] <= wide.length ? h.group : null, why, "only-wide")}
            </>
          )}
        </span>
      </>
    );
  };
  const list = (hits: FindHit<FindEntry>[], label: string, maybe = false) => (
    <ul className={`mo-hits${maybe ? " is-maybe" : ""}`} aria-label={label}>
      {hits.map((h) => {
        const e = h.page;
        return (
          <li key={e.id}>
            {e.href === null ? (
              <button type="button" className="mo-hit" aria-haspopup="dialog" onClick={() => (e.open === "sale" ? frame.open("sale") : setLang(true))}>
                {face(h)}
              </button>
            ) : e.href.startsWith("/b") ? (
              // the barber app's half has its own root layout: a plain link
              <a className="mo-hit" href={e.href}>
                {face(h)}
              </a>
            ) : (
              <Link className="mo-hit" href={e.href} prefetch={false}>
                {face(h)}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      <div className={`mo-find${typed ? " is-on" : ""}`} role="search" aria-label={M.find}>
        <SearchIcon size={18} />
        <input type="search" enterKeyHint="search" autoComplete="off" maxLength={40} aria-label={M.find} placeholder={M.find} value={q} onChange={(e) => setQ(e.target.value)} />
        {q && (
          <button type="button" className="mo-find-x" aria-label={M.findClear} title={M.findClear} onClick={() => setQ("")}>
            <XIcon size={14} />
          </button>
        )}
      </div>

      {found &&
        (!found.direct.length && !found.maybe.length ? (
          // under 3 letters nothing is guessed: no answer is just that
          <div className="mo-find-none" role="status">
            <b>{M.findNone(typed)}</b>
            <span>{M.findHow}</span>
            <button type="button" className="adm-btn adm-btn-line adm-btn-sm" onClick={() => setQ("")}>
              {M.findAll}
            </button>
          </div>
        ) : found.near ? (
          <>
            <div className="mo-find-none" role="status">
              <b>{M.findNone(typed)}</b>
              <span>{M.findHow}</span>
            </div>
            <h2 className="mo-maybe-h">{M.findNear}</h2>
            {list(found.maybe, M.findNear, true)}
            <button type="button" className="adm-btn adm-btn-line adm-btn-sm mo-find-all" onClick={() => setQ("")}>
              {M.findAll}
            </button>
          </>
        ) : (
          <>
            <p className="mo-find-n" role="status">
              {M.findCount(found.direct.length + found.maybe.length)}
            </p>
            {found.direct.length > 0 && list(found.direct, M.findResults)}
            {found.maybe.length > 0 && (
              <>
                <h2 className="mo-maybe-h">{M.findMaybe}</h2>
                {found.layout && <p className="mo-layout">{M.findLayout(found.layout)}</p>}
                {list(found.maybe, M.findMaybe, true)}
              </>
            )}
          </>
        ))}

      {/* the page as it is: kept while a search is on, so an open fold stays open */}
      <div className="mo-all" hidden={!!found}>
        {children}
      </div>
      {lang && <LangSheet onClose={() => setLang(false)} />}
    </>
  );
}
