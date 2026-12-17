"use client";

/** «Продажа товара» on a phone's «Ещё», the first tile: it opens the same form the sidebar's tile opens on a wide screen. */
import { useA } from "../../lang";
import { useFrame } from "../frame";
import { SectionIcon } from "../sections";

export function SaleRow() {
  const A = useA();
  const frame = useFrame();
  return (
    <button type="button" className="adm-item mo-row mo-tile" aria-haspopup="dialog" onClick={() => frame.open("sale")}>
      <span className="mo-ic" aria-hidden="true">
        <SectionIcon name="bag" size={17} />
      </span>
      <span className="tx">
        <b>{A.sale.title}</b>
      </span>
    </button>
  );
}
