"use client";

/**
 * «Найти раздел» on top of «Ещё» (round 22, board 18). While something is
 * typed, the page under the field (who is signed in, the tiles, «Мой вход»,
 * the way out) steps aside for a list of the pages that match: the page, and
 * its group under it, the typed part in bold. Nothing found says so, with
 * «Показать все разделы»; ✕ in the field brings the tiles back too.
 *
 * The pages are the login's own (find-list.ts), built on the server by the
 * rights that draw the tiles; the search itself is here, letter by letter
 * (src/lib/admin/more-find.ts: any part of the name or the group, ё = е).
 * «Продажа товара» and «Язык» open over the page, as their tiles do.
 */
import Link from "next/link";
import { useState } from "react";
import { findPages, type Span } from "@/lib/admin/more-find";
import { SearchIcon, XIcon } from "../../icons";
import { useA } from "../../lang";
import { useFrame } from "../frame";
import { SectionIcon } from "../sections";
import { LangSheet } from "./account-rows";
import type { FindEntry } from "./find-list";

/** A name or a group with the typed part in bold. */
function Marked({ text, at }: { text: string; at: Span }) {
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
  const hits = typed ? findPages(pages, typed) : null;

  const face = (e: FindEntry, name: Span, group: Span) => (
    <>
      <span className="mo-ic" aria-hidden="true">
        <SectionIcon name={e.icon} size={17} />
      </span>
      <span className="tx">
        <span className="mo-hit-name">
          <Marked text={e.name} at={name} />
        </span>
        <small>
          <Marked text={e.group} at={group} />
        </small>
      </span>
    </>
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

      {hits &&
        (hits.length ? (
          <>
            <p className="mo-find-n" role="status">
              {M.findCount(hits.length)}
            </p>
            <ul className="mo-hits" aria-label={M.findResults}>
              {hits.map(({ page: e, name, group }) => (
                <li key={e.id}>
                  {e.href === null ? (
                    <button type="button" className="mo-hit" aria-haspopup="dialog" onClick={() => (e.open === "sale" ? frame.open("sale") : setLang(true))}>
                      {face(e, name, group)}
                    </button>
                  ) : e.href.startsWith("/b") ? (
                    // the barber app's half has its own root layout: a plain link
                    <a className="mo-hit" href={e.href}>
                      {face(e, name, group)}
                    </a>
                  ) : (
                    <Link className="mo-hit" href={e.href} prefetch={false}>
                      {face(e, name, group)}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <div className="mo-find-none" role="status">
            <b>{M.findNone(typed)}</b>
            <span>{M.findHow}</span>
            <button type="button" className="adm-btn adm-btn-line adm-btn-sm" onClick={() => setQ("")}>
              {M.findAll}
            </button>
          </div>
        ))}

      {/* the page as it is: kept while a search is on, so an open fold stays open */}
      <div className="mo-all" hidden={!!hits}>
        {children}
      </div>
      {lang && <LangSheet onClose={() => setLang(false)} />}
    </>
  );
}
