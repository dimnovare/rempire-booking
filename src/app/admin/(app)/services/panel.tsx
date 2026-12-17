"use client";

/**
 * One service beside the table (round 22, the board «Услуги»): the admin's
 * own side panel (sheet.tsx: from 900px a 400px panel on the right, the
 * table still in view and in use beside it; on a phone a sheet from the
 * bottom). A click on another row shows that service in it.
 *
 * It says what a row cannot: who does the service, each with his own price
 * and time («своя» where it is not the base's), who does not, the range
 * the barbers make together and the base it starts from. Nothing is typed
 * here: «Изменить услугу» opens the service's full window (window.tsx),
 * where every field is, as the row's pencil does.
 */
import { effective, ownPrice, ownTime } from "@/lib/admin/service-board";
import type { BoardService, ServicesBoard } from "@/lib/admin/services";
import { useA } from "../../lang";
import { Sheet } from "../sheet";
import { baseOf, basePriceText, initial, priceText, rowSum, timeText } from "./labels";
import type { May } from "./window";

export function ServicePanel({ service, board, may, onEdit, onClose }: { service: BoardService; board: ServicesBoard; may: May; onEdit: () => void; onClose: () => void }) {
  const A = useA();
  const S = A.services;
  const name = A.pick(service.name) || S.crumb;
  const base = baseOf(service);
  const sum = rowSum(service, board.barbers);
  const by = new Map(service.offers.filter((o) => o.offered).map((o) => [o.staffId, o]));
  const others = board.barbers.filter((b) => !by.has(b.id));
  const cat = A.pick(board.categories.find((c) => c.id === service.categoryId)?.name) || S.noCategory;
  const price = priceText(A, sum.price);
  const time = timeText(A, sum.time);
  const ownBase = basePriceText(A, base);

  return (
    <Sheet
      title={name}
      onClose={onClose}
      bar={
        <button type="button" className="sv-btn sv-btn-main sv-pedit" onClick={onEdit}>
          {may.edit ? S.editFull : S.openFull}
        </button>
      }
    >
      <div className="sv-pane">
        <p className="sv-pmeta">
          <span>{cat}</span>
          <span aria-hidden="true">·</span>
          <span className={service.online ? undefined : "is-off"}>{service.online ? S.onlineOn : S.offline}</span>
          {!service.active && <span className="adm-tag">{S.inactive}</span>}
        </p>
        <dl className="sv-ptiles">
          <div>
            <dt>{S.cols.price}</dt>
            <dd>{price}</dd>
            {!sum.nobody && price !== ownBase && <dd className="sv-pbase">{S.baseIs(ownBase)}</dd>}
          </div>
          <div>
            <dt>{S.cols.time}</dt>
            <dd>{time}</dd>
            {!sum.nobody && (sum.time.kind !== "one" || sum.time.min !== base.durationMin) && <dd className="sv-pbase">{S.baseIs(A.mins(base.durationMin))}</dd>}
          </div>
        </dl>

        <div className="sv-phead">
          <h3>{S.staffTitle}</h3>
          <span>{S.nOfM(sum.who.length, board.barbers.length)}</span>
        </div>
        {sum.who.length === 0 ? (
          <p className="sv-nobody">{S.nobody}</p>
        ) : (
          <ul className="sv-plist" aria-label={S.staffTitle}>
            {sum.who.map((b) => {
              const e = effective(base, by.get(b.id)!);
              const one = priceText(A, e.priceMaxCents != null ? { kind: "range", from: e.priceCents, to: e.priceMaxCents } : { kind: "one", cents: e.priceCents });
              return (
                <li key={b.id}>
                  <Face name={b.name} photo={b.photoUrl} />
                  <span className="sv-pwho">
                    <b>{b.name}</b>
                    <small>{A.pick(b.role) || A.visit.barber}</small>
                  </span>
                  <span className="sv-pnum">
                    {one}
                    {ownPrice(base, e) && <span className="sv-own">{S.own}</span>}
                  </span>
                  <span className="sv-pnum">
                    {A.mins(e.durationMin)}
                    {ownTime(base, e) && <span className="sv-own">{S.own}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {others.length > 0 && <p className="sv-pnot">{S.notDoing(others.map((b) => b.name).join(", "))}</p>}
      </div>
    </Sheet>
  );
}

/** A barber's face: his photo, or his initial in a circle. */
export function Face({ name, photo }: { name: string; photo: string | null }) {
  return (
    <span className="sv-face" title={name} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {photo ? <img src={photo} alt="" loading="lazy" /> : initial(name)}
    </span>
  );
}
