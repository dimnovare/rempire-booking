"use client";

/**
 * «Изменить запись» in the barber's day: the app's one window of a visit's
 * time, length and services (the admin's edit-visit.tsx) with his own
 * actions (visit-actions.ts), which touch his column only. «Перенести» in
 * the visit opens the same window at its day and time.
 */
import type { Offer } from "@/lib/barber/book";
import type { BDay, BVisit } from "@/lib/barber/day";
import { savedText } from "../../admin/(app)/edit-toast";
import { EditVisit, type EditPatch } from "../../admin/(app)/edit-visit";
import { CAME } from "../../admin/(app)/visit-kit";
import { pick3 } from "../copy.shared";
import { useB } from "../lang";
import { useMay } from "./may";
import { changeVisit, freeDays, freeStarts } from "./visit-actions";

export function EditSheet({
  v,
  day,
  tz,
  today,
  offers,
  first,
  onClose,
  onDone,
}: {
  v: BVisit;
  /** the visit's day, for who is before and after */
  day: BDay;
  tz: string;
  today: string;
  offers: Offer[];
  first: "edit" | "when";
  onClose: () => void;
  onDone: (text: string, start: number, back: EditPatch) => void;
}) {
  const B = useB();
  const may = useMay();
  const ahead = v.status === "booked" || v.status === "pending";
  const canEdit = may.edit && (!CAME.has(v.status) || may.editCame);
  return (
    <EditVisit
      lang={B.lang}
      tz={tz}
      today={today}
      clientName={v.clientName}
      start={v.start}
      end={v.end}
      lines={v.services.map((s) => ({ id: s.serviceId, name: pick3(s.name, B.lang), cents: s.priceCents, minutes: s.durationMin }))}
      extraCents={v.extraCents}
      near={[
        ...day.visits.filter((x) => x.id !== v.id).map((x) => ({ from: x.start, to: x.end, name: x.clientName })),
        ...day.blocks.map((b) => ({ from: b.from, to: b.to, name: null })),
      ]}
      offers={canEdit && may.services && offers.length ? offers.map((o) => ({ id: o.id, name: pick3(o.name, B.lang), cents: o.priceCents, minutes: o.durationMin })) : null}
      canLength={canEdit && may.length}
      canMove={ahead && may.move}
      first={first}
      look={async (date, what) => {
        const r = await freeStarts(date, { visitId: v.id, ...what });
        return r.ok ? { starts: r.starts, busy: r.busy, tidy: r.bufferMin } : null;
      }}
      freeDays={(month, what) => freeDays(month, { visitId: v.id, ...what })}
      save={(patch, force) => changeVisit(v.id, { ...patch, force })}
      onSaved={(now, back) => onDone(savedText(B.lang, tz, v.clientName, v, now), now.start, back)}
      onClose={onClose}
    />
  );
}
