"use client";

/**
 * «Счета» in its own frame (the owner, 19.11.2026): from 900px the section's
 * sidebar stands where the salon's was, to the design board «Счета, список»:
 * 260px of indigo, our mark and «REMPIRE», the section's pages as 48px rows
 * (the open one darker) and, at the foot, «В салон» back to the journal.
 * The salon's month, tiles and menu are not shown here.
 *
 * Under the head, «Найти раздел» with Ctrl+K and «/», as in the salon's
 * sidebar (side-find.tsx): every admin page on a computer has the search.
 *
 * sidebar.tsx shows it for every address under /admin/invoices. A phone has
 * no sidebar: the same pages open from «☰» in the page's top bar (ui.tsx,
 * IvTop), drawn by the same InvPagesNav.
 */
import Link from "next/link";
import { TowerMark } from "@/components/brand";
import { useA } from "../../lang";
import type { FindEntry } from "../more/find-list";
import { SideFind } from "../side-find";
import { INV_PAGES, InvIcon, invPageOf } from "./common";

/** `find`: the pages «Найти раздел» looks through; `onAll`: its «Показать все разделы». */
export function InvoiceSide({ path, demo, owner, find, onAll }: { path: string; demo: boolean; owner: boolean; find: FindEntry[]; onAll: () => void }) {
  const A = useA();
  return (
    <aside className="sb iv-side" aria-label={A.frame.sidebar}>
      <InvBrand demo={demo} />
      <SideFind pages={find} onAll={onAll} />
      <InvPagesNav path={path} owner={owner} />
    </aside>
  );
}

/** Our mark and «REMPIRE», with the demo tag. */
export function InvBrand({ demo, children }: { demo: boolean; children?: React.ReactNode }) {
  const A = useA();
  return (
    <div className="iv-brand">
      <span className="iv-mark">
        <TowerMark />
      </span>
      <span>REMPIRE</span>
      {demo && (
        <span className="adm-tag lime" title={A.demo}>
          {A.demoTag}
        </span>
      )}
      {children}
    </div>
  );
}

/**
 * The section's pages and, at the foot, «В салон». «Процент с продаж» is the
 * owner's alone and stands after «Товары и услуги» (round 21, board 10 card
 * 3; it was at the foot beside «В салон»). `onPick`: a link was followed (the
 * phone's menu closes).
 */
export function InvPagesNav({ path, owner, onPick }: { path: string; owner: boolean; onPick?: () => void }) {
  const A = useA();
  const here = invPageOf(path);
  return (
    <>
      <nav className="iv-nav" aria-label={A.inv.title}>
        {INV_PAGES.filter((p) => owner || !p.owner).map((p) => (
          <Link key={p.key} href={p.href} prefetch={false} aria-current={here === p.key ? "page" : undefined} onClick={onPick}>
            <InvIcon name={p.key} />
            <span>{A.inv.menu[p.key]}</span>
          </Link>
        ))}
      </nav>
      <div className="iv-foot">
        <Link href="/admin" prefetch={false} onClick={onPick}>
          <InvIcon name="back" />
          <span>{A.inv.toSalon}</span>
        </Link>
      </div>
    </>
  );
}
