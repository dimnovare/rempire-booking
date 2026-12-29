"use client";

/**
 * A visit in the barber's day and in «Мой день» of an owner who cuts: the
 * one visit page of the app (the admin's visit-sheet.tsx; Dim, decision
 * round 11; as in Altegio, 29.12.2026), with the barber app's words and his
 * own actions (visit-actions.ts). A colleague's visit from «Весь салон»
 * opens in it too, whole, as in Altegio (Dim, 29.12.2026): with that
 * barber's photo and name, and without «Записать снова», which books into
 * his own column.
 *
 *   head       «Перенести» and «Отменить запись» (with a reason) for a visit
 *              still to come. One the client has come to is moved by
 *              «Изменить», or carried over the grid, as in Altegio;
 *   statuses   Ожидание · Пришёл · Не пришёл · Подтвердил, written at once;
 *   client     his card (client-sheet.tsx), the blacklist's band, how often
 *              he came and did not come (client-marks.tsx);
 *   notes      the client's shared note and this visit's own, changed in place;
 *   services   from his own list; a tap on one opens its price (edit-sheet.tsx);
 *   foot       «Изменить» opens edit-visit.tsx (edit-sheet.tsx).
 *
 * What opens from it lies over it (`under`): the page stays where it was.
 * What the login may do comes from the day (may.tsx, barberMay); the server
 * asks the same rights again.
 */
import { useState } from "react";
import type { Offer } from "@/lib/barber/book";
import { INTL } from "@/lib/i18n";
import type { BVisit } from "@/lib/barber/day";
import { BlackBand, countWords } from "../../admin/(app)/client-marks";
import { useStatus } from "../../admin/(app)/use-status";
import { CAME, CHIP, chipOf } from "../../admin/(app)/visit-kit";
import { VisitSheetView, type SheetAnswer } from "../../admin/(app)/visit-sheet";
import { pick3 } from "../copy.shared";
import { useB } from "../lang";
import { useMay } from "./may";
import { saveClientNote, saveVisitNote, setVisitServices, setVisitStatus } from "./visit-actions";

export type VisitSheetProps = {
  v: BVisit;
  tz: string;
  /** its barber's services, with his prices and times: what «+ Добавить услугу» offers */
  offers: Offer[];
  /** whose visit it is; `colleague`: not the login's own */
  staff: { name: string; photoUrl: string | null };
  colleague?: boolean;
  /** another window lies over it */
  under: boolean;
  /** a colleague's visit on its way from the server: `v` is what its block says (day-view.tsx, `blockOnly`) */
  coming?: boolean;
  canBook: boolean;
  onClose: () => void;
  onMove: () => void;
  /** «Изменить»: the time, the length and the services together; a tap on a service: the services alone */
  onEdit: () => void;
  onLines: () => void;
  onCancel: () => void;
  onAgain: () => void;
  onClient: () => void;
  /** a toast of the day's */
  onSaved: (text: string, bad?: boolean) => void;
};

export function VisitSheet({ v, tz, offers, staff, colleague = false, under, coming = false, canBook, onClose, onMove, onEdit, onLines, onCancel, onAgain, onClient, onSaved }: VisitSheetProps) {
  const B = useB();
  const may = useMay();

  // the visit as written here; taken anew when the day's data comes again
  const fresh = () => ({ status: v.status, confirmed: v.confirmed, ids: v.services.map((s) => s.serviceId), totalCents: v.totalCents, extraCents: v.extraCents, end: v.end });
  const [st, setSt] = useState(fresh);
  const key = `${v.status}|${v.confirmed}|${v.services.map((s) => s.serviceId).join()}|${v.totalCents}|${v.end}`;
  const [seen, setSeen] = useState(key);
  if (seen !== key) {
    setSeen(key);
    setSt(fresh());
  }

  // a status pressed shows at once
  const [pressed, press] = useStatus(
    async (c) => {
      const [status, confirmed] = CHIP[c];
      if (!(await setVisitStatus(v.id, status, confirmed))) return false;
      setSt((x) => ({ ...x, status, confirmed }));
      return true;
    },
    (c) => (c ? onSaved(B.vs.chips[c]) : onSaved(B.vs.error, true)),
  );
  const [status, confirmed] = pressed ? CHIP[pressed] : [st.status, st.confirmed];

  /** whose client he is: of the barber of a colleague's visit */
  const from = colleague ? v.id : undefined;
  // «Перенести» and «Отменить запись» in the head: a visit still to come
  const ahead = status === "booked" || status === "pending";
  // a visit the client has come to has a right of its own
  const canEdit = may.edit && (!CAME.has(status) || may.editCame);
  const name = (n: BVisit["services"][number]["name"]) => pick3(n, B.lang);
  const lineOf = (id: string) => {
    const booked = v.services.find((s) => s.serviceId === id);
    if (booked) return { id, name: name(booked.name), cents: booked.priceCents, minutes: booked.durationMin };
    const o = offers.find((x) => x.id === id);
    return { id, name: o ? name(o.name) : "", cents: o?.priceCents ?? 0, minutes: o?.durationMin ?? 0 };
  };

  const services = async (ids: string[], force: boolean): Promise<SheetAnswer> => {
    const r = await setVisitServices(v.id, ids, force);
    if (r.ok) {
      setSt((x) => ({ ...x, ids, totalCents: r.totalCents, extraCents: r.extraCents, end: r.end }));
      return { ok: true };
    }
    if (r.code === "outside_hours" || r.code === "time_off") return { ok: false, warn: r.code === "time_off" ? B.book.overBlock : B.book.outsideHours };
    return {
      ok: false,
      problem: r.code === "overlap" ? B.book.overlap : r.code === "not_offered" ? B.book.notOffered : r.code === "not_found" || r.code === "cancelled" ? B.book.gone : r.code === "forbidden" ? B.rights.none : B.error,
    };
  };

  return (
    <VisitSheetView
      w={B.vs}
      intl={INTL[B.lang]}
      tz={tz}
      clientName={v.clientName}
      start={v.start}
      end={st.end}
      staff={staff}
      own={!colleague}
      phone={v.clientPhone}
      callable={!!v.clientPhone && may.call}
      phoneUnconfirmed={v.phoneUnconfirmed}
      showNoPhone={may.card}
      // «8 визитов»: with this barber; it comes with the day, so the row stands there when the visit opens
      card={may.card ? (coming ? {} : { open: onClient, visits: v.clientVisits }) : null}
      band={v.blacklist && <BlackBand w={B.marks} intl={INTL[B.lang]} tz={tz} b={v.blacklist} />}
      // over the whole salon where the day says so (client-marks.ts); a client with nothing to count is not in it
      marks={v.counts ? { noShows: v.counts.noShows, rest: countWords(B.marks, v.counts) } : v.clientVisits !== null ? { noShows: 0, rest: [] } : null}
      clientNote={v.clientNote}
      saveClientNote={may.card && may.clientNote ? (text) => saveClientNote(v.clientId, text, from) : undefined}
      comment={v.comment}
      staffNote={v.staffNote}
      saveStaffNote={canEdit && may.note ? (text) => saveVisitNote(v.id, text) : undefined}
      gone={false}
      chip={chipOf(status, confirmed)}
      onChip={canEdit ? press : undefined}
      lines={st.ids.map(lineOf)}
      extraCents={st.extraCents}
      totalCents={st.totalCents}
      offers={canEdit && may.services && (offers.length || coming) ? offers.map((o) => ({ id: o.id, name: name(o.name), cents: o.priceCents, minutes: o.durationMin })) : null}
      onServices={services}
      onMove={ahead && may.move ? onMove : undefined}
      onEdit={canEdit && (may.length || (may.services && (offers.length > 0 || coming)) || may.move || may.price) ? onEdit : undefined}
      onLines={canEdit && ((may.services && offers.length > 0) || may.price) ? onLines : undefined}
      onCancelOpen={ahead && may.cancel ? onCancel : undefined}
      onAgain={canBook ? onAgain : undefined}
      source={B.visit.source[v.source] ?? v.source}
      meta={v.reminder ? "" : B.visit.reminderOff}
      under={under}
      coming={coming}
      onClose={onClose}
      say={onSaved}
    />
  );
}
