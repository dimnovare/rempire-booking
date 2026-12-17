"use client";

/**
 * «Карточка клиента»: two columns, as on the design board.
 *
 * Left, the form: every field of the client, saved together by itself a
 * moment after the last change or when a field is left (autosave.tsx; Dim,
 * 17.12.2026: no «Сохранить»). The foot says «Сохраняется…», the small
 * green «Сохранено», or what to fix; the card asks before it is left with a
 * change that could not be saved. The discount is stored and shown only:
 * it changes no price anywhere.
 *
 * Right, what saves by itself, each thing at once: the photo (shrunk in the
 * browser before it is sent) and the comments (a dated history beside the
 * one note). His numbers, which nobody types, are tiles under his name on
 * every tab (drawer.tsx; round 22).
 *
 * «Удалить» asks first; a client with visits or purchases is refused,
 * plainly, and stays. Then the card offers «Обезличить» instead (a client
 * who asked to be erased): its question says what stays and what goes, and
 * that it cannot be undone. A client with a visit ahead is refused until
 * the salon cancels or moves it. An anonymised client's card has no form:
 * only the line saying so and the way to his history (his numbers are on
 * top, as on every card).
 */
import Link from "next/link";
import { useCallback, useId, useRef, useState } from "react";
import type { ClientComment } from "@/lib/admin/client-card";
import { parseBirthday } from "@/lib/birthday";
import { LOCALES } from "@/lib/i18n";
import { normalizePhone } from "@/lib/phone";
import { LANG_NAMES } from "../../../copy";
import { PlusIcon, XIcon } from "../../../icons";
import { useA } from "../../../lang";
import { SaveState, useAutoSave } from "../../autosave";
import { useFrame } from "../../frame";
import { shrinkPhoto } from "../../photo-shrink";
import { addCommentAction, anonymiseClientAction, deleteClientAction, deleteCommentAction, removeClientPhotoAction, saveCardAction, uploadClientPhotoAction } from "../actions";
import { CLIENTS_CHANGED, type CardFields } from "../card-fields";
import { Ask, Switch, useCard, useFmt, useGuard } from "./parts";

/** The library's limits (src/lib/admin/), handed down by the page. */
export type CardLimits = { note: number; label: number; labels: number; cardNo: number; comment: number; message: number };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WHOLE_RE = /^\d{1,3}$/;

export function CardTab({
  initial,
  used,
  limits,
  photoV,
  comments,
  today,
  onSaved,
  anonymisedAt,
}: {
  initial: CardFields;
  used: string[];
  limits: CardLimits;
  photoV: string | null;
  comments: ClientComment[];
  today: string;
  onSaved: (name: string) => void;
  /** when he was anonymised, ms; null: he was not */
  anonymisedAt: number | null;
}) {
  const A = useA();
  const C = A.clients;
  const K = C.card;
  const card = useCard();
  const frame = useFrame();
  const fmt = useFmt(card.tz);
  const form = useId();
  // what is saved, and what is in the fields
  const [base, setBase] = useState(initial);
  const [d, setD] = useState(initial);
  // the phone was refused as another client's: who that is, for the way to his card
  const [taken, setTaken] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  // «Обезличить», asked once «Удалить» was refused for his history
  const [anon, setAnon] = useState(false);
  const baseRef = useRef(base);
  baseRef.current = base;
  const reset = useCallback(() => setD(baseRef.current), []);

  /** What cannot be saved, said before the server is asked. */
  const check = (v: CardFields): string | null => {
    if (!v.name.trim()) return A.auto.needName;
    // masked for this login (no right to the card's phones and e-mail): shown, not changed, so not checked
    if (card.may.contacts) {
      if (v.phone.trim() && !normalizePhone(v.phone)) return A.visit.invalid("phone");
      if (v.phone2.trim() && !normalizePhone(v.phone2)) return A.visit.invalid("phone2");
      if (v.email.trim() && !EMAIL_RE.test(v.email.trim())) return A.visit.invalid("email");
    }
    if (!parseBirthday(v.birthday, today).ok) return A.visit.invalid("birthday");
    const pct = v.discount.trim();
    if (pct && (!WHOLE_RE.test(pct) || Number(pct) > 100)) return A.visit.invalid("discount");
    return null;
  };

  // the form saves by itself (Dim, 17.12.2026), as the admin's other edits: no «Сохранить», the small
  // green «Сохранено» where it was. A login that may change neither the card nor the note saves nothing
  const may = card.may.edit || card.may.note;
  const auto = useAutoSave<CardFields>(
    d,
    setD,
    async (v) => {
      const r = await saveCardAction(card.id, v);
      if (!r.ok) {
        setTaken(r.field === "phoneTaken" ? (r.clientId ?? null) : null);
        return { ok: false, field: r.field, text: r.field === "phoneTaken" ? C.taken : undefined };
      }
      // as it was kept: the phone in full, the name without spare spaces (the fields keep what was typed)
      setBase(r.card);
      setTaken(null);
      onSaved(r.card.name);
      window.dispatchEvent(new Event(CLIENTS_CHANGED));
      return { ok: true };
    },
    { check, label: K.tabs.card, off: !may || anonymisedAt != null },
  );
  // what could not be saved (a field to fix, no connection), or is waiting and cannot be, is asked about
  // before the card is left; what is waiting and can be saved is sent as the card goes
  useGuard("card", auto.phase === "bad" || auto.phase === "failed" || (auto.phase === "pending" && check(d) !== null), reset);

  if (anonymisedAt != null)
    return (
      <div className="cc-scroll">
        <div className="cc-cols">
          <div className="cc-left">
            <p className="cc-meta">{K.anonNote(fmt.long(anonymisedAt))}</p>
          </div>
          <div className="cc-right">
            <button type="button" className="cc-link" onClick={() => card.go("history")}>
              {K.seeHistory}
            </button>
          </div>
        </div>
      </div>
    );

  const set = (patch: Partial<CardFields>) => setD((cur) => ({ ...cur, ...patch }));

  const remove = async () => {
    const r = await deleteClientAction(card.id);
    if (!r.ok) {
      if (r.code !== "has_history") return A.error;
      // his history stays: this question closes and «Обезличить» is asked instead, saying why
      setAnon(true);
      return null;
    }
    frame.say(K.deleted);
    window.dispatchEvent(new Event(CLIENTS_CHANGED));
    card.gone();
  };

  const anonymise = async () => {
    const r = await anonymiseClientAction(card.id);
    if (!r.ok) return r.code === "upcoming" ? { refused: K.anonUpcoming } : r.code === "already" ? { refused: K.anonAlready } : A.error;
    frame.say(K.anonDone);
    window.dispatchEvent(new Event(CLIENTS_CHANGED));
    // he is in the list no more: back to it, as after «Удалить»
    card.gone();
  };

  return (
    <>
      <div className="cc-scroll">
        <div className="cc-cols">
          <form
            id={form}
            className="cc-left"
            noValidate
            onSubmit={(e) => {
              // Enter sends what is waiting at once
              e.preventDefault();
              auto.flush();
            }}
            onBlur={auto.flush}
          >
            <label className="cc-field">
              <span>{A.visit.name}</span>
              <input autoComplete="off" maxLength={120} value={d.name} onChange={(e) => set({ name: e.target.value })} />
            </label>
            <div className="cc-pair">
              <label className="cc-field">
                <span>{A.visit.phone}</span>
                <input type="tel" inputMode="tel" autoComplete="off" maxLength={40} placeholder="+372" value={d.phone} readOnly={!card.may.contacts} onChange={(e) => set({ phone: e.target.value })} />
              </label>
              <label className="cc-field">
                <span>{K.phone2}</span>
                <input type="tel" inputMode="tel" autoComplete="off" maxLength={40} value={d.phone2} readOnly={!card.may.contacts} onChange={(e) => set({ phone2: e.target.value })} />
              </label>
              <label className="cc-field">
                <span>{C.email}</span>
                <input type="email" inputMode="email" autoComplete="off" maxLength={254} value={d.email} readOnly={!card.may.contacts} onChange={(e) => set({ email: e.target.value })} />
              </label>
              <label className="cc-field">
                <span>{K.birthday}</span>
                <input inputMode="numeric" autoComplete="off" maxLength={12} placeholder="01.01.2000" title={K.birthdayHint} value={d.birthday} onChange={(e) => set({ birthday: e.target.value })} />
              </label>
              <label className="cc-field">
                <span>{K.gender}</span>
                <select value={d.gender} onChange={(e) => set({ gender: e.target.value })}>
                  <option value="">{K.genders.none}</option>
                  <option value="male">{K.genders.male}</option>
                  <option value="female">{K.genders.female}</option>
                </select>
              </label>
              <label className="cc-field">
                <span>{K.importance}</span>
                <select value={d.importance} onChange={(e) => set({ importance: e.target.value })}>
                  <option value="">{K.classes.none}</option>
                  <option value="bronze">{K.classes.bronze}</option>
                  <option value="silver">{K.classes.silver}</option>
                  <option value="gold">{K.classes.gold}</option>
                </select>
              </label>
              <label className="cc-field">
                <span>{K.cardNo}</span>
                <input autoComplete="off" maxLength={limits.cardNo} value={d.cardNo} onChange={(e) => set({ cardNo: e.target.value })} />
              </label>
              <label className="cc-field">
                <span>{K.discount}</span>
                {/* stored and shown only: no price anywhere reads it (src/lib/admin/clients.ts) */}
                <input inputMode="numeric" autoComplete="off" maxLength={3} placeholder="0" title={K.discountHint} value={d.discount} onChange={(e) => set({ discount: e.target.value })} />
              </label>
              <label className="cc-field">
                <span>{K.lang}</span>
                <select value={d.locale} onChange={(e) => set({ locale: e.target.value as CardFields["locale"] })}>
                  {LOCALES.map((l) => (
                    <option key={l} value={l} lang={l}>
                      {LANG_NAMES[l]}
                    </option>
                  ))}
                </select>
              </label>
              <Labels labels={d.labels} used={used} limits={limits} onChange={(labels) => set({ labels })} />
            </div>
            <Switch checked={d.noOnline} onChange={(noOnline) => set({ noOnline })}>
              {K.noOnline}
            </Switch>
            <div className="cc-field">
              <label htmlFor={`${form}-note`}>{K.note}</label>
              <textarea id={`${form}-note`} rows={4} maxLength={limits.note} aria-describedby={`${form}-note-hint`} value={d.note} onChange={(e) => set({ note: e.target.value })} />
              <small id={`${form}-note-hint`}>{C.noteHint}</small>
            </div>
          </form>

          <div className="cc-right">
            <Photo v={photoV} name={base.name} />
            {card.may.comments && <Comments comments={comments} max={limits.comment} />}
            <button type="button" className="cc-link" onClick={() => card.go("history")}>
              {K.seeHistory}
            </button>
          </div>
        </div>
      </div>

      <footer className="cc-foot">
        {card.may.del ? (
          <button type="button" className="cc-btn" onClick={() => setAsking(true)}>
            {A.remove}
          </button>
        ) : (
          <span />
        )}
        {/* where «Сохранить» was: «Сохраняется…», the green «Сохранено», or what to fix (with the way to the client who has the phone) */}
        {may && (
          <div className="cc-foot-end">
            <SaveState auto={auto} />
            {auto.phase === "bad" && taken && (
              <Link className="cc-link" href={`/admin/clients/${taken}`} prefetch={false}>
                {C.openHim}
              </Link>
            )}
          </div>
        )}
      </footer>
      {asking && <Ask title={K.deleteTitle} text={K.deleteAsk(base.name)} yes={K.deleteYes} onYes={remove} onClose={() => setAsking(false)} />}
      {anon && <Ask title={K.anonTitle} text={K.anonAsk(base.name)} yes={K.anonYes} onYes={anonymise} onClose={() => setAnon(false)} />}
    </>
  );
}

/** Categories: the words he carries as chips with a cross, and one field to add a word (the ones in use are offered). */
function Labels({ labels, used, limits, onChange }: { labels: string[]; used: string[]; limits: CardLimits; onChange: (labels: string[]) => void }) {
  const A = useA();
  const C = A.clients;
  const list = useId();
  const [text, setText] = useState("");
  const sameWord = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();
  const has = (s: string) => labels.some((x) => sameWord(x, s));
  const full = labels.length >= limits.labels;
  const add = () => {
    const s = text.replace(/\s+/g, " ").trim().slice(0, limits.label).trim();
    setText("");
    if (s && !has(s) && !full) onChange([...labels, s]);
  };
  return (
    <div className="cc-field cc-labels">
      <label htmlFor={`${list}-in`}>{C.labels}</label>
      <div className="cc-label-add">
        <input
          id={`${list}-in`}
          list={list}
          autoComplete="off"
          enterKeyHint="done"
          maxLength={limits.label}
          placeholder={C.labelPh}
          title={full ? C.labelsFull(limits.labels) : C.labelsHint}
          disabled={full}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter adds the word; it does not save the card
            if (e.key !== "Enter") return;
            e.preventDefault();
            add();
          }}
        />
        <datalist id={list}>
          {used
            .filter((u) => !has(u))
            .map((u) => (
              <option key={u} value={u} />
            ))}
        </datalist>
        <button type="button" className="cc-btn cc-btn-ico" aria-label={C.labelNew} title={C.labelNew} disabled={full || !text.trim()} onClick={add}>
          <PlusIcon size={14} />
        </button>
      </div>
      {labels.length > 0 && (
        <ul className="cc-chips">
          {labels.map((s) => (
            <li key={s}>
              <span>{s}</span>
              <button type="button" aria-label={C.labelRemove(s)} title={C.labelRemove(s)} onClick={() => onChange(labels.filter((x) => x !== s))}>
                <XIcon size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** His photo: kept at once, on its own. Served only to a login (/admin/clients/<id>/photo). */
function Photo({ v, name }: { v: string | null; name: string }) {
  const A = useA();
  const K = A.clients.card;
  const card = useCard();
  const input = useRef<HTMLInputElement>(null);
  // what the last upload or removal here made of it; null: as the page says
  const [mine, setMine] = useState<{ v: string | null } | null>(null);
  const [state, setState] = useState<{ busy: boolean; err: string }>({ busy: false, err: "" });
  const [sent, setSent] = useState(v);
  if (sent !== v) {
    setSent(v);
    setMine(null);
  }
  const now = mine ? mine.v : v;

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setState({ busy: true, err: "" });
    try {
      const body = new FormData();
      // on the card's white, where a see-through picture would else turn black
      body.set("photo", await shrinkPhoto(file, "#fff"), "photo.jpg");
      const r = await uploadClientPhotoAction(card.id, body);
      if (r.ok) setMine({ v: r.v });
      setState({ busy: false, err: r.ok ? "" : K.photoBad });
    } catch {
      setState({ busy: false, err: K.photoBad });
    }
  };
  const remove = async () => {
    setState({ busy: true, err: "" });
    const ok = await removeClientPhotoAction(card.id).catch(() => false);
    if (ok) setMine({ v: null });
    setState({ busy: false, err: ok ? "" : A.error });
  };

  return (
    <div className="cc-photo">
      <span className="cc-photo-box" role="img" aria-label={K.photo}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {now ? <img src={`/admin/clients/${card.id}/photo?v=${now}`} alt="" /> : (name.trim() || "?").charAt(0).toUpperCase()}
      </span>
      <div className="cc-photo-acts">
        <input ref={input} type="file" accept="image/*" hidden onChange={pick} />
        <button type="button" className="cc-btn" disabled={state.busy} onClick={() => input.current?.click()}>
          {state.busy ? K.photoBusy : now ? K.photoChange : K.photoAdd}
        </button>
        {now && !state.busy && (
          <button type="button" className="cc-link" onClick={() => void remove()}>
            {K.photoRemove}
          </button>
        )}
        {state.err && (
          <p className="adm-err" role="alert">
            {state.err}
          </p>
        )}
      </div>
    </div>
  );
}

/** The comments: a new one on top, then the history, newest first. Each is kept or deleted at once. */
function Comments({ comments, max }: { comments: ClientComment[]; max: number }) {
  const A = useA();
  const K = A.clients.card;
  const card = useCard();
  const fmt = useFmt(card.tz);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [asking, setAsking] = useState<string | null>(null);

  const add = async () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    setErr("");
    try {
      const r = await addCommentAction(card.id, text);
      if (r.ok) setText("");
      else setErr(A.error);
    } catch {
      setErr(A.error);
    }
    setBusy(false);
  };

  return (
    <section className="cc-comments" aria-label={K.comments}>
      <h2 className="cc-h">{K.comments}</h2>
      {card.may.commentAdd && (
        <>
          <label className="cc-field">
            <span>{K.commentNew}</span>
            <textarea rows={3} maxLength={max} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <button type="button" className="cc-btn cc-btn-start" disabled={busy} onClick={() => void add()}>
            {A.add}
          </button>
        </>
      )}
      {err && (
        <p className="adm-err" role="alert">
          {err}
        </p>
      )}
      {comments.length === 0 ? (
        <p className="cc-meta">{K.commentNone}</p>
      ) : (
        <ul className="cc-comment-list">
          {comments.map((c) => (
            <li key={c.id}>
              <div className="cc-comment-head">
                <span>
                  {c.author ? `${c.author} · ` : ""}
                  {fmt.moment(c.at)}
                </span>
                {(c.mine ? card.may.commentDelOwn : card.may.commentDelOthers) && (
                  <button type="button" aria-label={K.commentDelete} title={K.commentDelete} onClick={() => setAsking(c.id)}>
                    <XIcon size={14} />
                  </button>
                )}
              </div>
              <p>{c.text}</p>
            </li>
          ))}
        </ul>
      )}
      {asking && (
        <Ask
          title={K.commentDelete}
          text={K.commentAsk}
          yes={A.remove}
          onYes={async () => ((await deleteCommentAction(card.id, asking)) ? null : A.error)}
          onClose={() => setAsking(null)}
        />
      )}
    </section>
  );
}
