"use client";

/**
 * «Move to another time» and «Cancel the visit» on the client's own page.
 *
 * In good time the first is a plain link and the second asks once («Cancel
 * this visit?»). Less than late_change_min before the visit (2 hours;
 * src/lib/late.ts) each opens the same panel instead: call the salon and warn
 * the barber (Renat, 23.12.2026), with the call as the main button. He may
 * still do it online («Cancel anyway», «Move anyway»); the salon then sees
 * the change as late, which the page does not tell him.
 */
import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";

export type ChangeWords = {
  move: string;
  cancel: string;
  sure: string;
  yes: string;
  keep: string;
  call: string;
  lateTitle: string;
  lateMove: string;
  lateCancel: string;
  moveAnyway: string;
  cancelAnyway: string;
};
export type Asking = "move" | "cancel" | null;

function Confirm({ yes }: { yes: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn btn-danger" disabled={pending}>
      {yes}
    </button>
  );
}

export function ChangeButtons({
  cancel,
  moveHref,
  late,
  phone,
  ask = null,
  w,
}: {
  cancel: () => Promise<void>;
  /** the page that moves the visit; asked late, it is told that he was asked */
  moveHref: string;
  late: boolean;
  /** the salon's number for «tel:»; empty: no call button */
  phone: string;
  /** the panel open from the start: he was sent back here to be asked (actions.ts, move/page.tsx) */
  ask?: Asking;
  w: ChangeWords;
}) {
  const [asking, setAsking] = useState<Asking>(ask);
  const box = useRef<HTMLFormElement>(null);
  // The question opens below the fold on a phone, under the browser's own
  // bar (real iPhone and Galaxy, 23.11): bring it up, or the first tap
  // seems to do nothing.
  useEffect(() => {
    if (!asking) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.current?.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
  }, [asking]);

  const moveButton = late ? (
    <button type="button" className="btn btn-soft" onClick={() => setAsking("move")}>
      {w.move}
    </button>
  ) : (
    <a className="btn btn-soft" href={moveHref}>
      {w.move}
    </a>
  );
  if (!asking) {
    return (
      <>
        {moveButton}
        <button type="button" className="btn btn-danger" onClick={() => setAsking("cancel")}>
          {w.cancel}
        </button>
      </>
    );
  }
  if (!late) {
    return (
      <>
        {moveButton}
        <form ref={box} action={cancel} className="taken">
          <h3>{w.sure}</h3>
          <Confirm yes={w.yes} />
          <button type="button" className="btn btn-primary" onClick={() => setAsking(null)}>
            {w.keep}
          </button>
        </form>
      </>
    );
  }
  return (
    <form ref={box} action={cancel} className="taken">
      <h3>{w.lateTitle}</h3>
      <p>{asking === "move" ? w.lateMove : w.lateCancel}</p>
      {phone && (
        <a className="btn btn-primary" href={`tel:${phone}`}>
          {w.call}
        </a>
      )}
      <button type="button" className="btn btn-soft" onClick={() => setAsking(null)}>
        {w.keep}
      </button>
      {asking === "move" ? (
        <a className="btn btn-danger" href={`${moveHref}?asked=1`}>
          {w.moveAnyway}
        </a>
      ) : (
        <Confirm yes={w.cancelAnyway} />
      )}
    </form>
  );
}
