"use client";

/**
 * «Изменить запись» in the barber's day: the app's one window of a visit's
 * time, length, services and their prices (the admin's edit-visit.tsx) with
 * his own actions (visit-actions.ts). «Перенести» in the visit opens the same
 * window at its day and time, where the visit can go to another barber too.
 * One of a colleague's, opened in «Весь салон», is changed here the same way
 * (Dim, 29.12.2026: as in Altegio): `staffId`, `offers` and `near` are then
 * that barber's.
 */
import type { Offer } from "@/lib/barber/book";
import type { BVisit } from "@/lib/barber/day";
import type { SalonBarber } from "@/lib/barber/salon";
import { savedText } from "../../admin/(app)/edit-toast";
import { EditVisit, type EditPatch, type Looked, type What } from "../../admin/(app)/edit-visit";
import { CAME } from "../../admin/(app)/visit-kit";
import type { Busy } from "../../admin/(app)/visit-room";
import { pick3 } from "../copy.shared";
import { useB } from "../lang";
import { useMay } from "./may";
import { changeVisit, freeDays, freeStarts } from "./visit-actions";

type Done = (text: string, start: number, back: EditPatch) => void;

const look =
  (visitId: string) =>
  async (date: string, what: What): Promise<Looked> => {
    const r = await freeStarts(date, { visitId, ...what });
    if (!r.ok) return r.code === "not_offered" ? "not_offered" : null;
    return { starts: r.starts, busy: r.busy, tidy: r.bufferMin, ...(r.lines ? { other: { minutes: r.durationMin, lines: r.lines } } : {}) };
  };

export function EditSheet({
  v,
  staffId,
  barbers,
  named,
  near,
  tz,
  today,
  offers,
  first,
  onClose,
  onDone,
}: {
  v: BVisit;
  /** whose day it is, and who the visit can go to */
  staffId: string;
  barbers: SalonBarber[];
  /** a colleague's: his name stands with the time */
  named: boolean;
  /** what else stands in that column that day, for who is before and after */
  near: Busy[];
  tz: string;
  today: string;
  offers: Offer[];
  first: "edit" | "when";
  onClose: () => void;
  onDone: Done;
}) {
  const B = useB();
  const may = useMay();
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
      near={near}
      offers={canEdit && may.services && offers.length ? offers.map((o) => ({ id: o.id, name: pick3(o.name, B.lang), cents: o.priceCents, minutes: o.durationMin })) : null}
      canLength={canEdit && may.length}
      canMove={canEdit && may.move}
      canPrice={canEdit && may.price}
      named={named}
      staffId={staffId}
      barbers={barbers}
      first={first}
      look={look(v.id)}
      freeDays={(month, what) => freeDays(month, { visitId: v.id, ...what })}
      save={(patch, force) => changeVisit(v.id, { ...patch, force })}
      onSaved={(now, back, to) => onDone(savedText(B.lang, tz, v.clientName, v, now, to), now.start, back)}
      onClose={onClose}
    />
  );
}
