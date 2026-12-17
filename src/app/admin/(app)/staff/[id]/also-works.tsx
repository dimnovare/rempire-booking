"use client";

/**
 * «Работает также в» on a barber's card (docs/multi-business.md, M6), for
 * an owner only: the other businesses this person works in, and a way to
 * add him to another business of the owner's, or to end that. One person,
 * one login: his row there gets his name, photo and bio, that business's
 * hours and services; slots never book him in two places at once
 * (src/lib/admin/new-business.ts, addPersonFrom).
 */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { Locale } from "@/lib/i18n";
import { linkPersonAction, unlinkPersonAction } from "../../new-business/actions";

const WORDS = {
  ru: { title: "Работает также в", none: "Только здесь.", add: "Добавить в бизнес", pick: "Бизнес", go: "Добавить", remove: "Убрать", failed: "Не получилось. Попробуйте ещё раз.", off: "не работает" },
  et: { title: "Töötab ka", none: "Ainult siin.", add: "Lisa ettevõttesse", pick: "Ettevõte", go: "Lisa", remove: "Eemalda", failed: "Ei õnnestunud. Proovi uuesti.", off: "ei tööta" },
  en: { title: "Also works at", none: "Only here.", add: "Add to a business", pick: "Business", go: "Add", remove: "Remove", failed: "Could not do it. Try again.", off: "not working" },
} as const;

export type AlsoPlace = { staffId: string; businessId: string; businessName: string; active: boolean };

export function AlsoWorks({ lang, staffId, places, offer }: { lang: Locale; staffId: string; places: AlsoPlace[]; offer: { id: string; name: string }[] }) {
  const W = WORDS[lang];
  const router = useRouter();
  const [busy, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const [to, setTo] = useState(offer[0]?.id ?? "");
  const run = (fn: () => Promise<{ ok: boolean }>) =>
    start(async () => {
      setFailed(false);
      const r = await fn().catch(() => ({ ok: false }));
      if (!r.ok) return setFailed(true);
      router.refresh();
    });
  const live = places.filter((p) => p.active);
  return (
    <section className="adm-part sp-also" aria-labelledby="sp-also">
      <h2 id="sp-also" className="adm-card-h">
        {W.title}
      </h2>
      {live.length === 0 ? (
        <p className="adm-meta">{W.none}</p>
      ) : (
        <ul className="sp-also-list">
          {live.map((p) => (
            <li key={p.staffId}>
              <b>{p.businessName}</b>
              <button type="button" className="adm-txt warn" disabled={busy} onClick={() => run(() => unlinkPersonAction(p.businessId, p.staffId))}>
                {W.remove}
              </button>
            </li>
          ))}
        </ul>
      )}
      {offer.length > 0 && (
        <div className="sp-also-add">
          <label className="adm-field">
            <span>{W.add}</span>
            <select value={to} onChange={(e) => setTo(e.target.value)} aria-label={W.pick}>
              {offer.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="adm-btn adm-btn-line adm-btn-sm" disabled={busy || !to} onClick={() => run(() => linkPersonAction(to, staffId))}>
            {W.go}
          </button>
        </div>
      )}
      {failed && (
        <p className="adm-err" role="alert">
          {W.failed}
        </p>
      )}
    </section>
  );
}
