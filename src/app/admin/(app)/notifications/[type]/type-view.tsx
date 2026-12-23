"use client";

/**
 * One message's page (boards «Notification-Type» and round 23, board 1).
 * There is no save bar: every change saves by itself a moment after the
 * last one (autosave.tsx), and «Сохранено · Вернуть» is said beside the
 * title from 900px, in the dark bar on top on a phone. A value that cannot
 * go (an SMS text left empty, a variable that SMS does not know) is said
 * beside its field and is not sent; nor is anything with it, until it is
 * fixed.
 *
 * Two layouts:
 *   - a push to the team and nothing else (the salon's six, the barbers'
 *     five; words.ts pushOnly): one card with the switch, four facts (who,
 *     when, how, in what language) and, beside them, the push as a phone
 *     shows it. The evening plans' hour is the one thing more to set;
 *   - the client's types: the type's switch (and its hour or delay) on top,
 *     then a card per channel side by side, each with its own switch and
 *     when it goes: the reminder's leads on the SMS's and the e-mail's
 *     cards, its «SMS, push or
 *     both» on the push's, the SMS text with its variables and length on
 *     the SMS's, the letter's own text on the e-mail's. Under them the line
 *     on messages already planned, then the preview from a made-up visit.
 *
 * The SMS is drawn here as it is typed, by the outbox's own functions
 * (src/lib/admin/notification-text.ts); the letter and the push come from
 * the server in each language. The letter's own text («Дополнительная
 * информация в Email», under the e-mail's card, folded as in Altegio) is
 * put into the letter here as it is typed (src/lib/letter-kit.ts).
 */
import Link from "next/link";
import { useDeferredValue, useRef, useState } from "react";
import type { Previews, Sample, TypeDetail } from "@/lib/admin/notification-store";
import { checkTemplate, isSmsType, smsCount, smsWords, type SmsVar } from "@/lib/admin/notification-text";
import { typeDef, type NChannel, type Timing, type TypeChange, type TypeKey } from "@/lib/admin/notifications";
import { LOCALES, type Locale } from "@/lib/i18n";
import { EXTRA_MARK, extraBlock } from "@/lib/letter-kit";
import type { Copy } from "../../../copy";
import { cap } from "../../../copy.shared";
import { InfoIcon, PrevIcon } from "../../../icons";
import { useA } from "../../../lang";
import { SaveState, SaveStatus, useAutoSave } from "../../autosave";
import { saveTypeAction } from "../actions";
import { pushFacts, pushOnly, timingText } from "../words";
import "../notifications.css";

type Draft = {
  on: boolean;
  /** the channels with a switch of their own: a type with more than one, but never the reminder's push (its «SMS, push or both») */
  channels: Partial<Record<NChannel, boolean>>;
  /** the reminder's leads: the SMS's and the letter's */
  lead: { sms: number; email: number } | null;
  at: string | null;
  delay: number | null;
  mode: string | null;
  /** the salon's own SMS text; null: the standard one */
  sms: string | null;
  /** the letter's own text as typed ("" none); null: the type has no letter */
  email: string | null;
};

const switchable = (d: TypeDetail, ch: NChannel) => d.channels.length > 1 && !(d.key === "reminder" && ch === "push");

function draftOf(d: TypeDetail): Draft {
  return {
    on: d.on,
    channels: Object.fromEntries(d.channels.filter((c) => switchable(d, c.ch)).map((c) => [c.ch, c.on])),
    lead: d.lead ? { sms: d.lead.sms, email: d.lead.email } : null,
    at: d.at?.value ?? null,
    delay: d.delay?.value ?? null,
    mode: d.mode ?? null,
    sms: d.sms?.template ?? null,
    email: d.email ? d.email.text : null,
  };
}

/** What differs from what was saved: only that is sent, so a change needs only its own channel's right. */
function changeOf(was: Draft, now: Draft): TypeChange {
  const c: TypeChange = {};
  if (now.on !== was.on) c.on = now.on;
  for (const ch of ["sms", "email", "push"] as const) if (now.channels[ch] !== undefined && now.channels[ch] !== was.channels[ch]) (c.channels ??= {})[ch] = now.channels[ch];
  if (now.lead && was.lead) for (const ch of ["sms", "email"] as const) if (now.lead[ch] !== was.lead[ch]) (c.lead ??= {})[ch] = now.lead[ch];
  if (now.at !== null && now.at !== was.at) c.at = now.at;
  if (now.delay !== null && now.delay !== was.delay) c.delay = now.delay;
  if (now.mode !== null && now.mode !== was.mode) c.mode = now.mode as TypeChange["mode"];
  if (now.sms !== was.sms) c.sms = now.sms;
  if (now.email !== null && now.email.trim() !== (was.email ?? "").trim()) c.email = now.email.trim() || null;
  return c;
}

type N = Copy["notif"];

/** What is wrong with the SMS text as typed, in words; null when it may go. */
function smsBadOf(N: N, key: TypeKey, sms: string | null): string | null {
  if (!isSmsType(key) || sms === null) return null;
  const c = checkTemplate(key, sms);
  if (c.ok) return null;
  return c.code === "unknown" ? N.bad.unknown(c.token ?? "") : N.bad[c.code];
}

/** The server's refusal, by the field it names, in words. */
function refusalOf(N: N, field: string, emailMax: number): string {
  if (field === "forbidden") return N.forbidden;
  if (field.startsWith("sms.unknown.")) return N.bad.unknown(field.slice(12));
  if (field === "sms.empty") return N.bad.empty;
  if (field === "sms.long") return N.bad.long;
  if (field === "email.long") return N.extra.long(emailMax);
  return N.notSaved;
}

export function TypeView({ detail: d, sample, previews }: { detail: TypeDetail; sample: Sample; previews: Previews }) {
  const A = useA();
  const N = A.notif;
  const def = typeDef(d.key);
  const [draft, setDraft] = useState<Draft>(() => draftOf(d));
  // what the server holds: a save sends what differs from it, each field by its own right (notification-store.ts mayChange)
  const saved = useRef<Draft>(draft);
  // where a refusal of the server is said: beside the SMS text, beside the letter's text, or under the title
  const [refusedAt, setRefusedAt] = useState<"sms" | "email" | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((x) => ({ ...x, ...patch }));

  const auto = useAutoSave<Draft>(
    draft,
    setDraft,
    async (v) => {
      const r = await saveTypeAction(d.key, changeOf(saved.current, v));
      if (r.ok) {
        saved.current = v;
        setRefusedAt(null);
        return { ok: true };
      }
      setRefusedAt(r.field.startsWith("sms") ? "sms" : r.field.startsWith("email") ? "email" : null);
      return { ok: false, text: refusalOf(N, r.field, d.email?.max ?? 0) };
    },
    { check: (v) => smsBadOf(N, d.key, v.sms), label: N.types[d.key] },
  );
  // what to fix is said beside its field once the typing stops (autosave.tsx: «4» on its way to «45» is not wrong yet)
  const badAt = auto.phase !== "bad" ? null : smsBadOf(N, d.key, draft.sms) ? "sms" : (refusedAt ?? "page");

  const smsType = isSmsType(d.key) ? d.key : null;
  // the SMS as it would go now, with the made-up visit
  const values = { ...sample.values, link: d.key === "reminder" ? sample.visitLink : d.key === "review_request" ? sample.reviewLink : sample.bookLink };
  const words = smsType ? (smsWords(smsType, values, draft.sms) ?? "") : "";

  /** When a channel goes, from what is on the page now. */
  const timingOf = (ch: NChannel): Timing => {
    const now = d.channels.find((c) => c.ch === ch)!.timing;
    if (d.key === "reminder" && draft.lead) return ch === "push" ? now : { kind: "lead", min: draft.lead[ch] };
    if (draft.at && now.kind === "at") return { kind: "at", time: draft.at };
    if (draft.at && now.kind === "fallback") return { ...now, time: draft.at };
    if (draft.delay !== null && now.kind === "delay") return { kind: "delay", min: draft.delay };
    if (draft.delay !== null && now.kind === "delayFallback") return { ...now, min: draft.delay };
    return now;
  };

  // one line under the cards: what a change does to messages already planned
  const later =
    d.key === "reminder"
      ? N.later.reminder
      : d.at
        ? `${N.later.default} ${N.later.at}`
        : d.delay
          ? `${N.later.default} ${d.key === "review_request" ? N.later.delayReview : N.later.delay}`
          : N.later.default;
  const head = (ch: NChannel) => (ch === "push" ? N.pushTo[d.audience] : N.ch[ch]);
  const sub = (ch: NChannel) => (ch === "sms" ? (draft.sms ? N.chSub.smsOwn : N.chSub.sms) : ch === "email" ? N.chSub.email : d.audience === "client" ? N.chSub.pushClient : N.chSub.pushStaff);
  const one = pushOnly(def.channels);

  const typeSwitch = (
    <label className="ntf-on">
      <input type="checkbox" role="switch" className="cc-sw" aria-label={N.types[d.key]} checked={draft.on} disabled={!d.may} onChange={(e) => set({ on: e.target.checked })} />
      <span aria-hidden="true">{draft.on ? N.on : cap(N.sub.off)}</span>
    </label>
  );
  /** The type's one hour or one delay: every channel of it goes by it. */
  const whenSelect = (id: string) =>
    d.at ? (
      <select id={id} className="ntf-sel" value={draft.at ?? ""} disabled={!d.may} onChange={(e) => set({ at: e.target.value })}>
        {d.at.options.map((t) => (
          <option key={t} value={t}>
            {N.sub.at(t)}
          </option>
        ))}
      </select>
    ) : d.delay ? (
      <select id={id} className="ntf-sel" value={String(draft.delay ?? "")} disabled={!d.may} onChange={(e) => set({ delay: Number(e.target.value) })}>
        {d.delay.options.map((m) => (
          <option key={m} value={m}>
            {N.sub.after(N.dur(m))}
          </option>
        ))}
      </select>
    ) : null;

  // the cards' form sends what waits when the focus leaves a field, as the other autosaving pages
  const form = {
    onBlur: auto.flush,
    onSubmit: (e: React.FormEvent) => {
      e.preventDefault();
      auto.flush();
    },
  };

  return (
    <div className="ntf ntf-type">
      <Link className="adm-back ntf-back" href="/admin/notifications" prefetch={false}>
        <PrevIcon />
        {N.back}
      </Link>
      <div className="ntf-head">
        <div className="adm-titlerow ntf-titlerow">
          <h1 className="adm-h1">{N.types[d.key]}</h1>
          {/* from 900px what the last change did, at the title's right end; a phone has it in the dark bar on top */}
          <SaveStatus where="head" />
        </div>
        <p className="ntf-crumb">{`${N.groups[d.audience]} · ${def.channels.map((c) => N.chLow[c]).join(", ")}`}</p>
      </div>
      {/* a push alone says it all in its facts; a client's type keeps its rules in a line (the SMS only when the rest did not go …) */}
      {!one && <p className="ntf-about">{N.about[d.key]}</p>}
      {!d.may && <p className="adm-note">{N.readOnly}</p>}
      {/* round 21 (board 10): an e-mail that needs the confirmation's address, with the confirmation off */}
      {!d.confirmationSends && d.channels.some((c) => c.needsConfirmation) && (
        <p className="adm-note ntf-held-note">
          {N.heldNote}{" "}
          <Link className="adm-link" href="/admin/notifications/confirmation" prefetch={false}>
            {N.heldLink}
          </Link>
        </p>
      )}
      {badAt === "page" && (
        <div className="ntf-refused">
          <SaveState auto={auto} />
        </div>
      )}

      <form className="ntf-form" {...form}>
        {one ? (
          <PushCard d={d} N={N} sample={sample} previews={previews} typeSwitch={typeSwitch} when={whenSelect("ntf-at")} timing={timingOf("push")} />
        ) : (
          <>
            <div className="ntf-typebar">
              {typeSwitch}
              {(d.at || d.delay) && (
                <label className="ntf-when">
                  <span>{N.when}</span>
                  {whenSelect("ntf-when")}
                </label>
              )}
            </div>
            {/* side by side from 1100px, as many columns as channels; one under another before */}
            <div className={`ntf-chans${draft.on ? "" : " is-off"}`} style={{ "--ntf-n": def.channels.length } as React.CSSProperties}>
              {def.channels.map((ch) => {
                const own = switchable(d, ch);
                // switched off, or the reminder's push with «SMS only»: dimmed, and still there to switch back
                const off = (own && draft.channels[ch] === false) || (d.key === "reminder" && ch === "push" && draft.mode === "sms");
                return (
                  <section key={ch} className={`adm-card ntf-ch${off ? " is-off" : ""}`} aria-labelledby={`ntf-ch-${ch}`}>
                    <div className="ntf-ch-h">
                      <div>
                        <h2 id={`ntf-ch-${ch}`}>{head(ch)}</h2>
                        <p>{sub(ch)}</p>
                      </div>
                      {own && (
                        <input
                          type="checkbox"
                          role="switch"
                          className="cc-sw"
                          aria-label={`${N.send}: ${N.ch[ch]}`}
                          checked={draft.channels[ch] !== false}
                          disabled={!d.rights[ch]}
                          onChange={(e) => set({ channels: { ...draft.channels, [ch]: e.target.checked } })}
                        />
                      )}
                    </div>
                    {/* the SMS's lead and the letter's, each on its own card (Renat, 23.12.2026: 2 and 12 hours) */}
                    {d.key === "reminder" && ch !== "push" && draft.lead && d.lead ? (
                      <label className="ntf-ch-row">
                        <span>{N.one.when}</span>
                        <select className="ntf-sel" value={String(draft.lead[ch])} disabled={!d.rights[ch]} onChange={(e) => set({ lead: { ...draft.lead!, [ch]: Number(e.target.value) } })}>
                          {(ch === "sms" ? d.lead.options : d.lead.emailOptions).map((m) => (
                            <option key={m} value={m}>
                              {N.lead(N.dur(m))}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <p className="ntf-ch-row">
                        <span>{N.one.when}</span>
                        <span className="ntf-ch-when">{timingText(N, timingOf(ch), true)}</span>
                      </p>
                    )}
                    {d.key === "reminder" && ch === "email" && <p className="adm-meta">{N.emailOwnTime}</p>}
                    {!d.confirmationSends && d.channels.some((c) => c.ch === ch && c.needsConfirmation) && <p className="adm-meta ntf-held">{cap(N.held)}</p>}
                    {d.key === "reminder" && ch === "push" && draft.mode && (
                      <>
                        <div className="adm-seg ntf-seg" role="group" aria-label={N.mode}>
                          {["sms", "push", "both"].map((v) => (
                            <button key={v} type="button" aria-pressed={draft.mode === v} disabled={!d.rights.system} onClick={() => set({ mode: v })}>
                              {N.modeBy[v]}
                            </button>
                          ))}
                        </div>
                        <p className="adm-meta">{N.modeHint[draft.mode]}</p>
                        {!d.rights.system && <p className="adm-meta">{N.modeRight}</p>}
                      </>
                    )}
                    {ch === "email" && d.email && draft.email !== null && (
                      <EmailExtra text={draft.email} max={d.email.max} may={d.rights.email} bad={badAt === "email" ? auto.text : null} set={(email) => set({ email })} />
                    )}
                    {ch === "sms" && smsType && d.sms && <SmsText d={d} draft={draft} set={set} words={words} bad={badAt === "sms" ? auto.text : null} />}
                  </section>
                );
              })}
            </div>
          </>
        )}
      </form>

      <p className="ntf-later">
        <InfoIcon size={14} />
        <span>{later}</span>
      </p>

      {!one && <Preview d={d} sample={sample} previews={previews} words={words} extra={draft.email ?? ""} />}
    </div>
  );
}

/**
 * A push to the team and nothing else (round 23, board 1): the switch, four
 * facts and the one line that there is nothing more, on the left; the push
 * as a phone shows it on the right (one under the other on a phone).
 */
function PushCard({ d, N, sample, previews, typeSwitch, when, timing }: { d: TypeDetail; N: N; sample: Sample; previews: Previews; typeSwitch: React.ReactNode; when: React.ReactNode; timing: Timing }) {
  const facts = pushFacts(N, d.key, d.audience, timing);
  return (
    <div className="adm-card ntf-one">
      <div className="ntf-one-main">
        {/* the line under the switch is the row's, not the label's: a tap beside «Включено» switches nothing */}
        <div className="ntf-one-on">{typeSwitch}</div>
        <dl className="ntf-facts">
          <div>
            <dt>{N.one.who}</dt>
            <dd>
              {facts.who}
              {d.loginsOff && <small>{cap(N.loginsOff)}</small>}
            </dd>
          </div>
          <div>
            {/* the evening plans' hour is the one thing to set besides the switch */}
            <dt className={d.at ? "is-field" : undefined}>{d.at ? <label htmlFor="ntf-at">{N.one.when}</label> : N.one.when}</dt>
            <dd>{d.at ? when : facts.when}</dd>
          </div>
          <div>
            <dt>{N.one.how}</dt>
            <dd>{facts.how}</dd>
          </div>
          <div>
            <dt>{N.one.lang}</dt>
            <dd>{facts.lang}</dd>
          </div>
        </dl>
        <p className="ntf-one-note">{d.at ? N.one.nothingButTime : N.one.nothing}</p>
      </div>
      <PushPreview sample={sample} previews={previews} />
    </div>
  );
}

/** The push on a lock screen, in each language: today's preview of a push, without the phone around it. */
function PushPreview({ sample, previews }: { sample: Sample; previews: Previews }) {
  const A = useA();
  const N = A.notif;
  const [lang, setLang] = useState<Locale>(A.lang);
  const push = previews.push[lang];
  return (
    <aside className="ntf-one-pv" aria-labelledby="ntf-pv-h">
      <div className="ntf-one-pv-top">
        <h2 id="ntf-pv-h">{N.one.onPhone}</h2>
        <div className="ntf-pv-langs" role="group" aria-label={A.loc.langs}>
          {LOCALES.map((l) => (
            <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)}>
              {l.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
      {push ? (
        <div className="ntf-push ntf-one-push">
          <span className="ntf-push-app" aria-hidden="true">
            R
          </span>
          <div>
            <p className="ntf-push-t">
              <b>{push.title}</b>
              <small>{N.one.justNow}</small>
            </p>
            <p>{push.body}</p>
          </div>
        </div>
      ) : (
        <p className="adm-meta">{N.noPreview}</p>
      )}
      <p className="ntf-sample">{N.sample(sample.staff, sample.values.time ?? "")}</p>
    </aside>
  );
}

/** The SMS text on the SMS's card: its variables, its length as it would go, and the way back to the standard words. */
function SmsText({ d, draft, set, words, bad }: { d: TypeDetail; draft: Draft; set: (p: Partial<Draft>) => void; words: string; bad: string | null }) {
  const A = useA();
  const N = A.notif;
  const box = useRef<HTMLTextAreaElement>(null);
  const standard = d.sms!.standard;
  const text = draft.sms ?? standard;
  const count = smsCount(words);
  const may = d.rights.sms;
  const put = (v: string) => set({ sms: v.trim() === standard ? null : v });
  const insert = (name: SmsVar) => {
    const el = box.current;
    const token = `{${name}}`;
    const from = el?.selectionStart ?? text.length;
    const to = el?.selectionEnd ?? text.length;
    put(text.slice(0, from) + token + text.slice(to));
    // the cursor after the variable, once the text is redrawn (no rAF: a hidden pane may never fire it)
    window.setTimeout(() => {
      el?.focus();
      el?.setSelectionRange(from + token.length, from + token.length);
    }, 0);
  };
  return (
    <div className="ntf-sms">
      <div className="ntf-sms-top">
        <h3>
          {N.smsText} <small>{N.smsTextSub}</small>
        </h3>
        {draft.sms !== null && may && (
          <button type="button" className="ntf-reset" onClick={() => set({ sms: null })}>
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M4 9h11a5 5 0 010 10H9M4 9l4-4M4 9l4 4" />
            </svg>
            {N.standard}
          </button>
        )}
      </div>
      <textarea
        ref={box}
        className="ntf-text"
        value={text}
        rows={4}
        maxLength={700}
        spellCheck={false}
        disabled={!may}
        aria-label={N.smsText}
        aria-invalid={bad ? true : undefined}
        aria-describedby={bad ? "ntf-sms-bad ntf-sms-count" : "ntf-sms-count"}
        onChange={(e) => put(e.target.value)}
      />
      {bad && (
        <p className="adm-err" id="ntf-sms-bad">
          {bad}
        </p>
      )}
      <div className="ntf-counter" id="ntf-sms-count">
        <span className="ntf-meter">
          <span className={`ntf-meter-bar${count.parts > 1 ? " is-many" : ""}`} aria-hidden="true">
            <i style={{ width: `${Math.min(100, (count.chars / count.limit) * 100)}%` }} />
          </span>
          {N.counter(count.chars, count.limit, count.parts)}
        </span>
        <span className="adm-meta">{N.sampleNote}</span>
      </div>
      {count.unicode && <p className="adm-meta">{N.unicode}</p>}
      {count.parts > 1 && <p className="adm-meta ntf-warn">{N.manyParts(count.parts)}</p>}
      {draft.sms === null && <p className="adm-meta">{N.standardNote}</p>}
      <div className="ntf-vars">
        <span>{N.insert}</span>
        {d.sms!.vars.map((v) => (
          <button key={v} type="button" className="ntf-var" disabled={!may} onClick={() => insert(v)}>
            <b>{`{${v}}`}</b> {N.vars[v]}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * «Дополнительная информация в Email»: the salon's own text in this type's
 * letter, folded until opened (open when there is one), as Altegio has it.
 */
function EmailExtra({ text, max, may, bad, set }: { text: string; max: number; may: boolean; bad: string | null; set: (v: string) => void }) {
  const N = useA().notif;
  const filled = text.trim() !== "";
  // open at first when there is a text; then it stays as the user leaves it, even while he clears it
  const [startOpen] = useState(filled);
  return (
    <details className="ntf-extra" open={startOpen || undefined}>
      <summary>
        <span>{N.extra.title}</span>
        <small>{filled ? N.extra.set : N.extra.none}</small>
      </summary>
      <div className="ntf-extra-body">
        <textarea
          className="ntf-text"
          value={text}
          rows={4}
          maxLength={max}
          disabled={!may}
          aria-label={N.extra.title}
          aria-invalid={bad ? true : undefined}
          aria-describedby="ntf-extra-hint"
          onChange={(e) => set(e.target.value)}
        />
        {bad && <p className="adm-err">{bad}</p>}
        <p className="adm-meta ntf-extra-hint" id="ntf-extra-hint">
          <span>{N.extra.hint}</span>
          <span className="ntf-extra-count">{N.extra.count([...text].length, max)}</span>
        </p>
      </div>
    </details>
  );
}

function Preview({ d, sample, previews, words, extra }: { d: TypeDetail; sample: Sample; previews: Previews; words: string; extra: string }) {
  const A = useA();
  const N = A.notif;
  const chans = d.channels.map((c) => c.ch);
  const [ch, setCh] = useState<NChannel>(chans[0]);
  const [lang, setLang] = useState<Locale>(A.lang);
  const [device, setDevice] = useState<"iphone" | "android">("iphone");
  const salon = sample.values.salon || "REMPIRE";
  // the letter's own text where the server drew the mark; deferred, so typing stays quick
  const own = useDeferredValue(extra);
  const raw = previews.email[lang];
  const letter = raw ? { ...raw, html: raw.html.split(extraBlock(EXTRA_MARK)).join(extraBlock(own)) } : undefined;
  const push = previews.push[lang];
  return (
    <aside className="adm-card ntf-preview" aria-labelledby="ntf-pv-h">
      <div className="ntf-pv-top">
        <h2 id="ntf-pv-h">{N.preview}</h2>
        {ch !== "email" && (
          <div className="ntf-dev" role="group" aria-label={N.preview}>
            {(["iphone", "android"] as const).map((v) => (
              <button key={v} type="button" aria-pressed={device === v} onClick={() => setDevice(v)}>
                {v === "iphone" ? "iPhone" : "Android"}
              </button>
            ))}
          </div>
        )}
      </div>
      {chans.length > 1 && (
        <div className="ntf-pv-tabs" role="tablist" aria-label={N.preview}>
          {chans.map((c) => (
            <button key={c} type="button" role="tab" aria-selected={ch === c} onClick={() => setCh(c)}>
              {N.ch[c]}
            </button>
          ))}
        </div>
      )}
      {ch !== "sms" && (
        <div className="ntf-pv-langs" role="group" aria-label={A.loc.langs}>
          {LOCALES.map((l) => (
            <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)}>
              {l.toUpperCase()}
            </button>
          ))}
        </div>
      )}

      {ch === "email" ? (
        letter ? (
          <div className="ntf-mail">
            <p className="ntf-subj">
              <span>{N.subject}:</span> <b>{letter.subject}</b>
            </p>
            <iframe title={letter.subject} className="ntf-frame" sandbox="" srcDoc={letter.html} />
          </div>
        ) : (
          <p className="adm-meta">{N.noPreview}</p>
        )
      ) : (
        <div className={`ntf-phone is-${device}`}>
          <div className="ntf-phone-bar" aria-hidden="true">
            <span>12:30</span>
          </div>
          {ch === "sms" ? (
            <>
              <div className="ntf-phone-who">
                <span className="ntf-ava" aria-hidden="true">
                  {salon.charAt(0)}
                </span>
                <b>{salon}</b>
              </div>
              <div className="ntf-phone-body">
                <p className="ntf-stamp">{N.smsAt}</p>
                <p className="ntf-bubble">{words ? linkify(words) : N.noPreview}</p>
              </div>
            </>
          ) : push ? (
            <div className="ntf-phone-body ntf-lock">
              <div className="ntf-push">
                <span className="ntf-push-app" aria-hidden="true">
                  R
                </span>
                <div>
                  <b>{push.title}</b>
                  <p>{push.body}</p>
                </div>
              </div>
            </div>
          ) : (
            <p className="adm-meta">{N.noPreview}</p>
          )}
        </div>
      )}
      <p className="ntf-sample">{N.sample(sample.staff, sample.values.time ?? "")}</p>
    </aside>
  );
}

/** A link in the bubble looks like one, as the phone draws it. */
function linkify(text: string): React.ReactNode[] {
  return text.split(/(https?:\/\/\S+)/).map((part, i) => (/^https?:\/\//.test(part) ? <u key={i}>{part}</u> : part));
}
