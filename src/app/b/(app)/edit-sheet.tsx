"use client";

/**
 * «Изменить запись» in the barber's day: the app's one window of a visit's
 * time, length and services (the admin's edit-visit.tsx) with his own
 * actions (visit-actions.ts). «Перенести» in the visit opens the same window
 * at its day and time, where the visit can go to another barber too (Dim,
 * 29.12.2026: as in Altegio).
 *
 * `MoveSheet`: the same window for a colleague's visit in «Весь салон». Only
 * where it stands changes there: no money, no length, no services.
 */
import type { Offer } from "@/lib/barber/book";
import type { BDay, BVisit } from "@/lib/barber/day";
import type { SalonBarber } from "@/lib/barber/salon";
import { savedText } from "../../admin/(app)/edit-toast";
import { EditVisit, type EditPatch, type Looked, type What } from "../../admin/(app)/edit-visit";
import { CAME } from "../../admin/(app)/visit-kit";
import type { Busy } from "../../admin/(app)/visit-room";
import { pick3 } from "../copy.shared";
import { useB } from "../lang";
import { useMay } from "./may";
import type { SVisit } from "./salon-view";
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
  day,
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
  /** the visit's day, for who is before and after */
  day: BDay;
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
      near={[
        ...day.visits.filter((x) => x.id !== v.id).map((x) => ({ from: x.start, to: x.end, name: x.clientName })),
        ...day.blocks.map((b) => ({ from: b.from, to: b.to, name: null })),
      ]}
      offers={canEdit && may.services && offers.length ? offers.map((o) => ({ id: o.id, name: pick3(o.name, B.lang), cents: o.priceCents, minutes: o.durationMin })) : null}
      canLength={canEdit && may.length}
      canMove={canEdit && may.move}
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

export function MoveSheet({ v, barbers, near, tz, today, onClose, onDone }: { v: SVisit; barbers: SalonBarber[]; near: Busy[]; tz: string; today: string; onClose: () => void; onDone: Done }) {
  const B = useB();
  return (
    <EditVisit
      lang={B.lang}
      tz={tz}
      today={today}
      clientName={v.clientName}
      start={v.start}
      end={v.end}
      // what it is, by name only: how long it is stands with its time
      lines={v.v.services.map((s, i) => ({ id: String(i), name: pick3(s, B.lang), cents: 0, minutes: i ? 0 : Math.round((v.end - v.start) / 60_000) }))}
      extraCents={0}
      near={near}
      offers={null}
      canLength={false}
      canMove
      staffId={v.staffId}
      barbers={barbers}
      plain
      first="when"
      look={look(v.id)}
      freeDays={(month, what) => freeDays(month, { visitId: v.id, ...what })}
      save={(patch, force) => changeVisit(v.id, { ...patch, force })}
      onSaved={(now, back, to) => onDone(savedText(B.lang, tz, v.clientName, v, now, to), now.start, back)}
      onClose={onClose}
    />
  );
}
