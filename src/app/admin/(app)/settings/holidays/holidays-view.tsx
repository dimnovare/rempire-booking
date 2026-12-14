"use client";

/**
 * «Праздники» (round 20, board 6): the year's days in date order, each with
 * its switch; a day Renat added carries «добавлен вами» and a ×, which asks
 * first. «+ Добавить день» opens a small card: the date and a name (one
 * name is the name in all three languages unless another is typed).
 */
import Link from "next/link";
import { useEffect, useId, useState, useTransition } from "react";
import type { Holiday } from "@/lib/holidays";
import { PlusIcon, XIcon } from "../../../icons";
import { useA } from "../../../lang";
import { Titled } from "../../star";
import { addHolidayAction, removeHolidayAction, setHolidayOnAction } from "./actions";
import "./holidays.css";

type Lang = "ru" | "et" | "en";
const LANGS: Lang[] = ["ru", "et", "en"];

export function HolidaysView({ year, years, list }: { year: number; years: number[]; list: Holiday[] }) {
  const A = useA();
  const H = A.holidays;
  const lang = A.lang as Lang;
  const id = useId();
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // a switch shows its new place at once; the list from the server follows
  const [flip, setFlip] = useState<Record<string, boolean>>({});
  const [day, setDay] = useState("");
  const [name, setName] = useState<Record<Lang, string>>({ ru: "", et: "", en: "" });

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  const fmt = new Intl.DateTimeFormat(A.intl, { weekday: "short", timeZone: "UTC" });
  const when = (d: string) => `${fmt.format(new Date(`${d}T12:00:00Z`)).replace(/\.$/, "")} ${d.slice(8, 10)}.${d.slice(5, 7)}`;
  const nameIn = (h: Holiday) => h.name[lang] || h.name.ru || h.name.et || h.name.en || "";
  const bad = (code: string) => setToast({ text: H.errors[code] ?? A.error, bad: true });

  const toggle = (h: Holiday, on: boolean) => {
    setFlip((f) => ({ ...f, [h.id]: on }));
    start(async () => {
      const r = await setHolidayOnAction(h.id, on).catch(() => ({ ok: false as const, code: "x" }));
      if (!r.ok) {
        setFlip((f) => ({ ...f, [h.id]: !on }));
        bad(r.code);
      }
    });
  };
  const add = () =>
    start(async () => {
      const r = await addHolidayAction({ day, name }).catch(() => ({ ok: false as const, code: "x" }));
      if (!r.ok) return bad(r.code);
      setAdding(false);
      setDay("");
      setName({ ru: "", et: "", en: "" });
      setToast({ text: H.added });
    });
  const remove = (h: Holiday) =>
    start(async () => {
      const r = await removeHolidayAction(h.id).catch(() => ({ ok: false as const, code: "x" }));
      setConfirm(null);
      if (!r.ok) return bad(r.code);
      setToast({ text: H.removed });
    });

  return (
    <div className="loc hol">
      <div className="adm-page-head loc-top">
        <div className="cb-titles">
          <Titled page="holidays">
            <h1 className="adm-h1">{A.nav.holidays}</h1>
          </Titled>
          <p className="cb-crumb only-wide">{A.loc.crumb}</p>
        </div>
      </div>
      <p className="adm-meta hol-lead">{H.lead}</p>

      <div className="hol-bar">
        <div className="adm-seg" role="group" aria-label={H.year}>
          {years.map((y) => (
            <Link key={y} href={y === years[0] ? "/admin/settings/holidays" : `/admin/settings/holidays?y=${y}`} aria-current={y === year ? "page" : undefined} className={y === year ? "is-on" : undefined}>
              {y}
            </Link>
          ))}
        </div>
        {!adding && (
          <button type="button" className="adm-btn adm-btn-line adm-btn-sm adm-btn-auto" onClick={() => setAdding(true)}>
            <PlusIcon size={16} />
            {H.add.replace(/^\+\s*/, "")}
          </button>
        )}
      </div>

      {adding && (
        <section className="adm-card hol-add" aria-labelledby={`${id}-add`}>
          <h2 className="loc-h" id={`${id}-add`}>
            {H.addTitle}
          </h2>
          <label className="adm-field">
            <span>{H.day}</span>
            <input type="date" value={day} min={`${year}-01-01`} max={`${year}-12-31`} onChange={(e) => setDay(e.target.value)} />
          </label>
          <div className="hol-names">
            {LANGS.map((l) => (
              <label key={l} className="adm-field">
                <span>
                  {H.name} · {l.toUpperCase()}
                </span>
                <input value={name[l]} maxLength={60} aria-describedby={`${id}-hint`} onChange={(e) => setName({ ...name, [l]: e.target.value })} />
              </label>
            ))}
          </div>
          <small className="adm-meta" id={`${id}-hint`}>
            {H.nameHint}
          </small>
          <div className="adm-btns">
            <button type="button" className="adm-btn adm-btn-lime adm-btn-auto" disabled={pending || !day || !LANGS.some((l) => name[l].trim())} onClick={add}>
              {H.save}
            </button>
            <button type="button" className="adm-btn adm-btn-ghost adm-btn-auto" onClick={() => setAdding(false)}>
              {H.cancel}
            </button>
          </div>
        </section>
      )}

      {list.length === 0 ? (
        <p className="adm-meta">{H.none}</p>
      ) : (
        <ul className="adm-card hol-list">
          {list.map((h) => {
            const on = flip[h.id] ?? h.active;
            const n = nameIn(h);
            return (
              <li key={h.id} className={on ? undefined : "is-off"}>
                <div className="hol-row">
                  <span className="hol-day">{when(h.day)}</span>
                  <span className="hol-name">
                    <b>{n}</b>
                    <span className="adm-tag">{h.own ? H.own : H.kinds[h.kind]}</span>
                  </span>
                  {h.own && confirm !== h.id && (
                    <button type="button" className="adm-ibtn" aria-label={H.remove(n)} onClick={() => setConfirm(h.id)}>
                      <XIcon />
                    </button>
                  )}
                  <input type="checkbox" className="adm-sw" checked={on} aria-label={n} onChange={(e) => toggle(h, e.target.checked)} />
                </div>
                {confirm === h.id && (
                  <div className="hol-confirm">
                    <span>{H.removeQ}</span>
                    <div className="adm-btns">
                      <button type="button" className="adm-btn adm-btn-sm adm-btn-warn adm-btn-auto" disabled={pending} onClick={() => remove(h)}>
                        {H.removeYes}
                      </button>
                      <button type="button" className="adm-btn adm-btn-sm adm-btn-ghost adm-btn-auto" onClick={() => setConfirm(null)}>
                        {H.keep}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {toast && (
        <p className={`adm-toast${toast.bad ? " is-bad" : ""}`} role="status">
          {toast.text}
        </p>
      )}
    </div>
  );
}
