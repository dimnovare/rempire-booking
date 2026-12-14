"use client";

/**
 * «Счета» in its own frame (the owner, 19.11.2026): from 900px the section's
 * sidebar stands where the salon's was, to the design board «Счета, список»:
 * 260px of indigo, our mark and «REMPIRE», the section's six pages as 48px
 * rows (the open one darker) and, at the foot, «В салон» back to the
 * journal. The salon's month, tiles and menu are not shown here.
 *
 * sidebar.tsx shows it for every address under /admin/invoices. A phone has
 * no sidebar: the same six pages are a row of chips under a page's title
 * (ui.tsx, IvTop).
 */
import Link from "next/link";
import { TowerMark } from "@/components/brand";
import { useA } from "../../lang";
import { INV_PAGES, INV_ROOT, InvIcon, invPageOf } from "./common";

/** «Процент с продаж» (round 20, board 5): the owner's page, at the foot beside «В салон» */
const COMMISSION = `${INV_ROOT}/commission`;

export function InvoiceSide({
  path,
  demo,
  owner,
}: {
  path: string;
  demo: boolean;
  owner: boolean;
}) {
  const A = useA();
  const here = invPageOf(path);
  const comm = path === COMMISSION || path.startsWith(`${COMMISSION}/`);
  return (
    <aside className="sb iv-side" aria-label={A.frame.sidebar}>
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
      </div>
      <nav className="iv-nav" aria-label={A.inv.title}>
        {INV_PAGES.map((p) => (
          <Link
            key={p.key}
            href={p.href}
            prefetch={false}
            aria-current={here === p.key && !comm ? "page" : undefined}
          >
            <InvIcon name={p.key} />
            <span>{A.inv.menu[p.key]}</span>
          </Link>
        ))}
      </nav>
      <div className="iv-foot">
        {owner && (
          <Link
            href={COMMISSION}
            prefetch={false}
            aria-current={comm ? "page" : undefined}
          >
            <svg
              viewBox="0 0 24 24"
              width={22}
              height={22}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M19 5L5 19M7.5 9.5a2 2 0 100-4 2 2 0 000 4zM16.5 18.5a2 2 0 100-4 2 2 0 000 4z" />
            </svg>
            <span>{A.comm.title}</span>
          </Link>
        )}
        <Link href="/admin" prefetch={false}>
          <InvIcon name="back" />
          <span>{A.inv.toSalon}</span>
        </Link>
      </div>
    </aside>
  );
}
