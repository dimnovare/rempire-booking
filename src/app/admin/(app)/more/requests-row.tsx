"use client";

/**
 * «Запросы» on a phone's «Ещё» (Dim, decision round 11: the tab gave its
 * place to «Отчёты»), a tile since round 22. While requests wait for an
 * answer the tile says how many in its corner, in red, as the dot on «Ещё»
 * does (src/components/app-bar.tsx); the count is the frame's, read once
 * per page by the layout.
 */
import Link from "next/link";
import { useA } from "../../lang";
import { useFrame } from "../frame";
import { SectionIcon } from "../sections";
import "./requests-row.css";

export function RequestsRow() {
  const A = useA();
  const { waiting } = useFrame();
  return (
    <Link className="adm-item mo-row mo-tile" href="/admin/requests" prefetch={false}>
      <span className="mo-ic" aria-hidden="true">
        <SectionIcon name="req" size={17} />
      </span>
      <span className="tx">
        <b>{A.nav.requests}</b>
      </span>
      {waiting > 0 && (
        <span className="mo-count" role="img" aria-label={A.app.waiting(waiting)} title={A.app.waiting(waiting)}>
          {waiting}
        </span>
      )}
    </Link>
  );
}
