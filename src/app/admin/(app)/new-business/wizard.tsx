"use client";

/**
 * «Добавить бизнес» in six short steps (docs/multi-business.md, M5). Each
 * step: the progress line «Шаг 2 из 6», «Назад», its fields with their
 * labels, and one yellow «Дальше» that saves the step and opens the next
 * (?step=). Made for a phone first: one column, nothing wider than it.
 *
 * The draft is made by step 1's «Дальше»; until then nothing is saved. A
 * draft left at any step opens again at the step after its last saved one
 * (page.tsx).
 */
import "./new-business.css";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { OtherPerson } from "@/lib/admin/new-business";
import type { BusinessKind } from "@/lib/availability";
import type { Locale } from "@/lib/i18n";
import { switchBusinessAction } from "../switch-actions";
import { announceSwitch } from "../business-guard";
import { TopBrandAs } from "../top-brand";
import { COPY } from "../../copy";
import { BinIcon, PencilIcon } from "../../icons";
import { shrinkPhoto } from "../photo-shrink";
import {
  addPersonAction,
  createBusinessAction,
  linkPersonAction,
  openBusinessAction,
  removeDraftLogoAction,
  saveStepAction,
  serviceListAction,
  suggestSlugAction,
  uploadDraftLogoAction,
  weekFromAction,
} from "./actions";
import { NB_WORDS, type NbWords } from "./words";
import { slugFromName } from "@/lib/slug";
import { DeleteBusiness } from "./delete-business";

type L3 = Record<Locale, string>;
type Week = Record<number, [string, string][]>;
type Row = { name: L3; durationMin: number; priceCents: number };

/** What the page hands over: the draft as saved (null before step 1), and what the steps offer. */
export type WizardProps = {
  words: NbWords;
  lang: Locale;
  step: number;
  /** where a business's link starts: `https://<booking domain>` */
  origin: string;
  /** the business the wizard starts from («Как в REMPIRE») */
  from: { id: string; name: string };
  draft: {
    id: string;
    slug: string;
    name: string;
    kind: BusinessKind;
    status: "draft" | "open";
    locales: Locale[];
    where: { address: string; phone: string; email: string; logo: string };
    company: { same: boolean; legalName: string; regCode: string };
    week: Week | null;
    services: Row[];
    people: { staffId: string; name: string; email: string | null; elsewhere: string | null }[];
  } | null;
  elsewhere: OtherPerson[];
  drafts: { id: string; name: string; step: number }[];
};

const KINDS: BusinessKind[] = ["barber", "tattoo", "beauty", "other"];
const LANGS: Locale[] = ["ru", "et", "en"];
const DEFAULT_WEEK: Week = { 1: [["10:00", "20:00"]], 2: [["10:00", "20:00"]], 3: [["10:00", "20:00"]], 4: [["10:00", "20:00"]], 5: [["10:00", "20:00"]], 6: [["10:00", "20:00"]], 7: [] };

/* Dim 18.12: icons read at their real size, from the options sheet (barber: scissors and a comb; tattoo: a coil
   machine, tilted; beauty: a hair dryer); «Другое» keeps its «+». Shown only here: the business's own mark is
   its logo or its first letter. */
const KIND_ICON: Record<BusinessKind, string> = {
  barber:
    "M5 19.8a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4zM11.4 19.8a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4zM6.3 15.7L12 3.2M10.1 15.7L4.4 3.2M15.6 3.2h2.6v17.6h-2.6zM18.2 6h2.4M18.2 9h2.4M18.2 12h2.4M18.2 15h2.4M18.2 18h2.4",
  tattoo:
    "M14.66 2.61L3.75 8.91M15.66 4.34L12.89 5.94L16.09 11.49L18.86 9.89zM11.68 6.64L8.91 8.24L12.11 13.79L14.88 12.19zM19.86 11.62L12.59 15.82L6.85 14.28M3.75 8.91L7.85 16.01M9.24 15.21L6.46 16.81L9.16 21.49L11.94 19.89zM10.55 20.69L11.65 22.59",
  beauty: "M9 3.6a5.4 5.4 0 1 0 0 10.8h4.4l7-1.6V5.2l-7-1.6zM7.4 14.4l-1.3 6.4h3.6l1.5-6.4M21.6 7v4",
  other: "M12 4v16M4 12h16",
};

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width={26} height={26} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** What the page hands over: no words (functions cannot cross from a server page), the wizard takes them by `lang`. */
export type WizardData = Omit<WizardProps, "words">;

export function Wizard(data: WizardData) {
  const p: WizardProps = { ...data, words: NB_WORDS[data.lang] };
  const W = p.words;
  const router = useRouter();
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const go = (step: number, id = p.draft?.id) => router.push(id ? `/admin/new-business/${id}?step=${step}` : "/admin/new-business");
  /** Save a step, then the next one; a refusal names its field. */
  const save = (fn: () => Promise<{ ok: true } | { ok: false; field: string }>, next: number, id?: () => string | undefined) =>
    start(async () => {
      setErr(null);
      const r = await fn().catch(() => ({ ok: false as const, field: "error" }));
      if (!r.ok) return setErr(r.field);
      go(next, id?.() ?? p.draft?.id);
    });

  return (
    <div className="nb">
      {/* the top bar shows the business being set up, not the open one (REMPIRE until «Перейти в …») */}
      <TopBrandAs name={p.draft?.name || W.title} blank={!p.draft?.name} />
      <header className="nb-head">
        <p className="nb-step">{W.step(p.step, 6)}</p>
        <div className="nb-bar" aria-hidden="true">
          <span style={{ width: `${(p.step / 6) * 100}%` }} />
        </div>
        <h1 className="adm-h1">{W.steps[p.step - 1]}</h1>
      </header>
      {p.step === 1 && <StepName {...p} busy={busy} err={err} save={save} />}
      {p.step === 2 && p.draft && <StepWhere {...p} busy={busy} err={err} save={save} />}
      {p.step === 3 && p.draft && <StepHours {...p} busy={busy} err={err} save={save} />}
      {p.step === 4 && p.draft && <StepServices {...p} busy={busy} err={err} save={save} />}
      {p.step === 5 && p.draft && <StepPeople {...p} busy={busy} err={err} save={save} />}
      {p.step === 6 && p.draft && <StepCheck {...p} />}
      {/* a draft can go, to start again (Dim, 18.12); an opened business is deleted from «Настройки → Бренд» */}
      {p.draft && p.draft.status === "draft" && (
        <div className="nb-del-row">
          <DeleteBusiness id={p.draft.id} name={p.draft.name} lang={p.lang} draft />
        </div>
      )}
      {p.step === 1 && !p.draft && p.drafts.length > 0 && (
        <section className="nb-drafts" aria-labelledby="nb-drafts">
          <h2 id="nb-drafts" className="adm-h2">
            {W.drafts}
          </h2>
          <ul>
            {p.drafts.map((d) => (
              <li key={d.id}>
                <a className="adm-link" href={`/admin/new-business/${d.id}`}>
                  {W.draftGo(d.name, d.step)}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

type StepProps = WizardProps & {
  busy: boolean;
  err: string | null;
  save: (fn: () => Promise<{ ok: true } | { ok: false; field: string }>, next: number, id?: () => string | undefined) => void;
};

/** «Назад» and the one yellow «Дальше», at the foot of every step. */
function Foot({ words, step, draft, busy, label }: { words: NbWords; step: number; draft: WizardProps["draft"]; busy: boolean; label?: string }) {
  const back = step === 1 ? "/admin" : draft ? `/admin/new-business/${draft.id}?step=${step - 1}` : "/admin/new-business";
  return (
    <div className="nb-foot">
      <a className="adm-btn adm-btn-line nb-back" href={back}>
        {words.back}
      </a>
      <button type="submit" className="adm-btn adm-btn-lime nb-next" disabled={busy}>
        {busy ? words.saving : (label ?? words.next)}
      </button>
    </div>
  );
}

function Err({ text }: { text: string | null }) {
  return text ? (
    <p className="adm-err" role="alert">
      {text}
    </p>
  ) : null;
}

/* ---------- 1. name, kind, languages, link ---------- */

function StepName({ words: W, origin, draft, busy, err, save, step }: StepProps) {
  const [name, setName] = useState(draft?.name ?? "");
  const [kind, setKind] = useState<BusinessKind>(draft?.kind ?? "barber");
  const [langs, setLangs] = useState<Locale[]>(draft?.locales ?? ["ru", "et", "en"]);
  const [slug, setSlug] = useState(draft?.slug ?? "");
  const typed = useRef(!!draft);
  const locked = draft?.status === "open";
  const made = useRef<string | undefined>(undefined);

  // the link follows the name until it is typed by hand: at once from the name (src/lib/slug.ts), then
  // the server's word on whether it is free (a taken one gets its «-2»); Dim, 18.12: on staging the
  // server's answer came after «Дальше» was already pressed, and the browser asked to fill the field in
  const follow = (n: string) => {
    if (!typed.current && !locked) setSlug(n.trim().length >= 2 ? slugFromName(n) : "");
  };
  useEffect(() => {
    if (typed.current || locked || name.trim().length < 2) return;
    const t = setTimeout(() => {
      suggestSlugAction(name, draft?.id ?? null).then((s) => {
        if (!typed.current && s) setSlug(s);
      });
    }, 300);
    return () => clearTimeout(t);
  }, [name, draft?.id, locked]);

  const [ownErr, setOwnErr] = useState<string | null>(null);
  const shownErr = ownErr ?? err;
  const fieldErr = shownErr?.startsWith("slug:") ? W.slugErr[shownErr.slice(5) as keyof NbWords["slugErr"]] : shownErr === "name" ? W.nameErr : shownErr === "locales" ? W.langErr : shownErr ? W.error : null;
  return (
    <form
      className="adm-form nb-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        // our own words for what is missing, not the browser's English bubble
        const missing = name.trim().length < 2 ? "name" : !langs.length ? "locales" : null;
        if (missing) {
          setOwnErr(missing);
          document.querySelector<HTMLElement>(missing === "name" ? '.nb-form input[name="name"]' : ".nb-checks input")?.focus();
          return;
        }
        setOwnErr(null);
        const input = { name, kind, slug: slug || slugFromName(name), locales: langs };
        if (draft) save(() => saveStepAction(draft.id, 1, input), 2);
        else
          save(
            async () => {
              const r = await createBusinessAction(input);
              if (r.ok) made.current = r.id;
              return r;
            },
            2,
            () => made.current,
          );
      }}
    >
      <label className="adm-field">
        <span>{W.name}</span>
        <input
          name="name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            follow(e.target.value);
          }}
          placeholder={W.namePh}
          autoComplete="organization"
          maxLength={60}
          required
          aria-invalid={shownErr === "name" || undefined}
        />
      </label>
      <fieldset className="nb-set">
        <legend>{W.kind}</legend>
        <div className="nb-tiles">
          {KINDS.map((k) => (
            <button key={k} type="button" className="nb-tile" aria-pressed={kind === k} onClick={() => setKind(k)}>
              <Icon d={KIND_ICON[k]} />
              <span>{W.kinds[k]}</span>
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset className="nb-set">
        <legend>{W.languages}</legend>
        <div className="nb-checks">
          {LANGS.map((l) => (
            <label key={l} className="nb-check">
              <input type="checkbox" checked={langs.includes(l)} onChange={(e) => setLangs((xs) => (e.target.checked ? LANGS.filter((x) => xs.includes(x) || x === l) : xs.filter((x) => x !== l)))} />
              <span>{W.langNames[l]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="adm-field">
        <span>{W.link}</span>
        <span className="nb-link">
          <span className="nb-link-host">{origin.replace(/^https?:\/\//, "")}/</span>
          <input
            name="slug"
            value={slug}
            readOnly={locked}
            onChange={(e) => {
              typed.current = true;
              setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""));
            }}
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={40}
            required
          />
        </span>
        <small className="nb-hint">{W.linkHint}</small>
      </label>
      <Err text={fieldErr} />
      <Foot words={W} step={step} draft={draft} busy={busy} />
    </form>
  );
}

/* ---------- 2. where ---------- */

function StepWhere({ words: W, lang, from, draft, busy, err, save, step }: StepProps) {
  const d = draft!;
  const [f, setF] = useState({ address: d.where.address, phone: d.where.phone, email: d.where.email, legalName: d.company.legalName, regCode: d.company.regCode });
  const [company, setCompany] = useState<"same" | "own">(d.company.same ? "same" : "own");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const text: Record<string, string> = { address: W.addressErr, phone: W.phoneErr, email: W.emailErr, legalName: W.legalErr };
  const initial = (d.name.trim().match(/[\p{L}\p{N}]/u)?.[0] ?? "•").toUpperCase();
  return (
    <form
      className="adm-form nb-form"
      onSubmit={(e) => {
        e.preventDefault();
        save(() => saveStepAction(d.id, 2, { ...f, company }), 3);
      }}
    >
      <label className="adm-field">
        <span>{W.address}</span>
        <input name="address" value={f.address} onChange={set("address")} autoComplete="street-address" required />
      </label>
      <label className="adm-field">
        <span>{W.phone}</span>
        <input name="phone" type="tel" value={f.phone} onChange={set("phone")} autoComplete="tel" placeholder="+372" />
      </label>
      <label className="adm-field">
        <span>{W.email}</span>
        <input name="email" type="email" value={f.email} onChange={set("email")} autoComplete="email" />
      </label>
      <LogoPick words={W} lang={lang} id={d.id} initial={d.where.logo} letter={initial} />
      <fieldset className="nb-set">
        <legend>{W.company}</legend>
        <div className="nb-checks">
          <label className="nb-check">
            <input type="radio" name="company" checked={company === "same"} onChange={() => setCompany("same")} />
            <span>{W.companySame(from.name)}</span>
          </label>
          <label className="nb-check">
            <input type="radio" name="company" checked={company === "own"} onChange={() => setCompany("own")} />
            <span>{W.companyOwn}</span>
          </label>
        </div>
        {company === "own" && (
          <div className="nb-sub">
            <label className="adm-field">
              <span>{W.legalName}</span>
              <input name="legalName" value={f.legalName} onChange={set("legalName")} autoComplete="organization" />
            </label>
            <label className="adm-field">
              <span>{W.regCode}</span>
              <input name="regCode" value={f.regCode} onChange={set("regCode")} inputMode="numeric" />
            </label>
          </div>
        )}
      </fieldset>
      <Err text={err ? (text[err] ?? W.error) : null} />
      <Foot words={W} step={step} draft={draft} busy={busy} />
    </form>
  );
}

/**
 * Step 2's logo: a picture, as «Бренд» takes it (settings/brand/brand-view.tsx, LogoCard): shrunk in the
 * browser, a see-through one kept see-through, a JPEG one on the disc's own dark; sent the moment it is
 * picked, for the business being set up. Shown in the letter's square, on its dark, as the booking page
 * shows it; «Убрать» goes back to the letter. Dim 18.12: no link field any more.
 */
function LogoPick({ words: W, lang, id, initial, letter }: { words: NbWords; lang: Locale; id: string; initial: string; letter: string }) {
  const B = COPY[lang].loc.brand;
  const [url, setUrl] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<string | null>(null);
  const seq = useRef(0);

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // so the same file can be picked again
    if (!file) return;
    const n = ++seq.current;
    setBusy(true);
    setBad(null);
    try {
      const blob = await shrinkPhoto(file, "#1f1f1f", { w: 512, h: 512, alpha: true });
      const form = new FormData();
      form.set("image", blob, "logo");
      const r = await uploadDraftLogoAction(id, form);
      if (n !== seq.current) return;
      if (r.ok) setUrl(r.url);
      else setBad(B.logoBad);
    } catch {
      if (n === seq.current) setBad(B.logoBad);
    } finally {
      if (n === seq.current) setBusy(false);
    }
  };

  const remove = async () => {
    const n = ++seq.current;
    setBusy(true);
    setBad(null);
    try {
      const r = await removeDraftLogoAction(id);
      if (n !== seq.current) return;
      if (r.ok) setUrl("");
      else setBad(W.error);
    } catch {
      if (n === seq.current) setBad(W.error);
    } finally {
      if (n === seq.current) setBusy(false);
    }
  };

  return (
    <div className="nb-logo">
      <span className={url ? "nb-face is-own" : "nb-face"}>
        {/* a new element per picture (key): the old one is never shown in the new one's place while it loads */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {url ? <img key={url} src={url} alt={B.logo} width={56} height={56} /> : <span aria-hidden="true">{letter}</span>}
      </span>
      <div className="nb-logo-txt">
        <span className="nb-logo-h">{W.logo}</span>
        <div className="nb-logo-btns">
          <label className={`adm-btn adm-btn-line adm-btn-sm${busy ? " is-busy" : ""}`}>
            <input type="file" accept="image/*" className="sr" disabled={busy} onChange={pick} />
            <PencilIcon />
            {busy ? B.logoBusy : url ? B.logoChange : B.logoAdd}
          </label>
          {url && !busy && (
            <button type="button" className="adm-btn adm-btn-line adm-btn-sm" onClick={remove}>
              <BinIcon />
              {W.logoRemove}
            </button>
          )}
        </div>
        {bad ? (
          <p className="adm-err" role="alert">
            {bad}
          </p>
        ) : (
          <small className="nb-hint">{url ? B.logoHint : `${W.logoHint} ${B.logoHint}`}</small>
        )}
      </div>
    </div>
  );
}

/* ---------- 3. hours ---------- */

function StepHours({ words: W, from, draft, busy, err, save, step }: StepProps) {
  const d = draft!;
  const [week, setWeek] = useState<Week>(d.week ?? DEFAULT_WEEK);
  const [pick, setPick] = useState<"copy" | "default" | null>(d.week ? null : "default");
  const day = (n: number, v: [string, string][]) => setWeek((w) => ({ ...w, [n]: v }));
  return (
    <form
      className="adm-form nb-form"
      onSubmit={(e) => {
        e.preventDefault();
        save(() => saveStepAction(d.id, 3, week), 4);
      }}
    >
      <div className="nb-choice" role="group">
        <button
          type="button"
          className="adm-chip"
          aria-pressed={pick === "copy"}
          onClick={async () => {
            setPick("copy");
            setWeek(await weekFromAction(from.id));
          }}
        >
          {W.hoursCopy(from.name)}
        </button>
        <button
          type="button"
          className="adm-chip"
          aria-pressed={pick === "default"}
          onClick={() => {
            setPick("default");
            setWeek(DEFAULT_WEEK);
          }}
        >
          {W.hoursDefault}
        </button>
      </div>
      <ul className="nb-week">
        {[1, 2, 3, 4, 5, 6, 7].map((n) => {
          const span = week[n]?.[0] ?? null;
          return (
            <li key={n} className="nb-day">
              <label className="nb-check">
                <input type="checkbox" checked={!!span} onChange={(e) => day(n, e.target.checked ? [["10:00", "20:00"]] : [])} />
                <b>{W.days[n - 1]}</b>
              </label>
              {span ? (
                <span className="nb-times">
                  <input type="time" aria-label={`${W.days[n - 1]} ⟶`} value={span[0]} onChange={(e) => day(n, [[e.target.value, span[1]]])} step={900} />
                  <span aria-hidden="true">–</span>
                  <input type="time" aria-label={`${W.days[n - 1]} ⟵`} value={span[1]} onChange={(e) => day(n, [[span[0], e.target.value]])} step={900} />
                </span>
              ) : (
                <span className="nb-off">{W.dayOff}</span>
              )}
            </li>
          );
        })}
      </ul>
      <small className="nb-hint">{W.hoursHint}</small>
      <Err text={err ? (err === "week" ? W.hoursErr : W.error) : null} />
      <Foot words={W} step={step} draft={draft} busy={busy} />
    </form>
  );
}

/* ---------- 4. services ---------- */

function StepServices({ words: W, lang, from, draft, busy, err, save, step }: StepProps) {
  const d = draft!;
  const [rows, setRows] = useState<Row[]>(d.services.length ? d.services.map(({ name, durationMin, priceCents }) => ({ name, durationMin, priceCents })) : []);
  const [pick, setPick] = useState<"copy" | "ready" | null>(null);
  useEffect(() => {
    // a first visit: the ready list for its kind, ready to change
    if (!d.services.length) serviceListAction(d.kind, null).then((r) => (setRows(r), setPick("ready")));
  }, [d.kind, d.services.length]);
  const edit = (i: number, patch: Partial<Row>) => setRows((xs) => xs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <form
      className="adm-form nb-form"
      onSubmit={(e) => {
        e.preventDefault();
        save(() => saveStepAction(d.id, 4, rows), 5);
      }}
    >
      <div className="nb-choice" role="group">
        <button type="button" className="adm-chip" aria-pressed={pick === "copy"} onClick={async () => (setPick("copy"), setRows(await serviceListAction(d.kind, from.id)))}>
          {W.servicesCopy(from.name)}
        </button>
        <button type="button" className="adm-chip" aria-pressed={pick === "ready"} onClick={async () => (setPick("ready"), setRows(await serviceListAction(d.kind, null)))}>
          {W.servicesReady}
        </button>
      </div>
      <ul className="nb-svcs">
        {rows.map((r, i) => (
          <li key={i} className="nb-svc">
            <label className="adm-field nb-svc-name">
              <span>{W.svcName}</span>
              <input value={r.name[lang]} onChange={(e) => edit(i, { name: { ...r.name, [lang]: e.target.value } })} maxLength={80} required />
            </label>
            <label className="adm-field">
              <span>{W.svcMin}</span>
              <input type="number" inputMode="numeric" min={5} max={720} step={5} value={r.durationMin} onChange={(e) => edit(i, { durationMin: Number(e.target.value) })} required />
            </label>
            <label className="adm-field">
              <span>{W.svcPrice}</span>
              <input type="number" inputMode="decimal" min={0} step="0.5" value={r.priceCents / 100} onChange={(e) => edit(i, { priceCents: Math.round(Number(e.target.value) * 100) })} required />
            </label>
            <button type="button" className="adm-txt warn nb-svc-x" onClick={() => setRows((xs) => xs.filter((_, j) => j !== i))}>
              {W.svcRemove}
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="adm-btn adm-btn-line" onClick={() => setRows((xs) => [...xs, { name: { ru: "", et: "", en: "" }, durationMin: 30, priceCents: 0 }])}>
        {W.svcAdd}
      </button>
      <Err text={err ? (err === "services" ? W.svcErr : W.error) : null} />
      <Foot words={W} step={step} draft={draft} busy={busy} />
    </form>
  );
}

/* ---------- 5. people ---------- */

function StepPeople({ words: W, draft, elsewhere, busy, err, save, step }: StepProps) {
  const d = draft!;
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [addErr, setAddErr] = useState<string | null>(null);
  const [adding, startAdd] = useTransition();
  const add = (fn: () => Promise<{ ok: boolean }>) =>
    startAdd(async () => {
      setAddErr(null);
      const r = await fn().catch(() => ({ ok: false }));
      if (!r.ok) return setAddErr(W.personErr);
      setName("");
      setEmail("");
      router.refresh();
    });
  return (
    <form
      className="adm-form nb-form"
      onSubmit={(e) => {
        e.preventDefault();
        save(() => saveStepAction(d.id, 5, null), 6);
      }}
    >
      <section className="nb-people" aria-labelledby="nb-now">
        <h2 id="nb-now" className="adm-h2">
          {W.peopleNow}
        </h2>
        {d.people.length === 0 ? (
          <p className="nb-hint">{W.peopleNone}</p>
        ) : (
          <ul>
            {d.people.map((x) => (
              <li key={x.staffId}>
                <b>{x.name}</b>
                {x.elsewhere ? <small>{W.alsoIn(x.elsewhere)}</small> : x.email ? <small>{x.email}</small> : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="nb-people" aria-labelledby="nb-already">
        <h2 id="nb-already" className="adm-h2">
          {W.already}
        </h2>
        <small className="nb-hint">{W.alreadyHint}</small>
        {elsewhere.length === 0 ? (
          <p className="nb-hint">{W.nobodyElse}</p>
        ) : (
          <ul>
            {elsewhere.map((o) => (
              <li key={o.staffId} className="nb-other">
                <span>
                  <b>{o.name}</b>
                  <small>{o.businessName}</small>
                </span>
                <button type="button" className="adm-btn adm-btn-line adm-btn-sm" disabled={adding} onClick={() => add(() => linkPersonAction(d.id, o.staffId))}>
                  {W.addThis}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <fieldset className="nb-set">
        <legend>{W.addNew}</legend>
        <label className="adm-field">
          <span>{W.personName}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={60} />
        </label>
        <label className="adm-field">
          <span>{W.personEmail}</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        </label>
        <button type="button" className="adm-btn adm-btn-line" disabled={adding || name.trim().length < 2} onClick={() => add(() => addPersonAction(d.id, { name, email }))}>
          {W.addPerson}
        </button>
        <Err text={addErr} />
      </fieldset>
      <Err text={err ? (err === "people" ? W.peopleErr : W.error) : null} />
      <Foot words={W} step={step} draft={draft} busy={busy} />
    </form>
  );
}

/* ---------- 6. check and open ---------- */

function StepCheck({ words: W, lang, origin, draft, step }: WizardProps) {
  const d = draft!;
  const [busy, start] = useTransition();
  // «Перейти в …» waits on its own: the open's refresh never greys it out
  const [going, startGo] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(d.status === "open");
  const [copied, setCopied] = useState<string | null>(null);
  const link = `${origin}/${d.slug}`;
  const snippet = `<a href="${link}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#e9fc53;color:#2b3134;font:600 16px sans-serif;text-decoration:none">${W.bookNow}</a>`;
  const copy = (what: string, key: string) => {
    void navigator.clipboard?.writeText(what).then(() => setCopied(key), () => setCopied(null));
  };
  return (
    <div className="adm-form nb-form">
      <dl className="nb-sum">
        <dt>{W.summary.name}</dt>
        <dd>{d.name}</dd>
        <dt>{W.summary.where}</dt>
        <dd>{d.where.address}</dd>
        <dt>{W.summary.services}</dt>
        <dd>{d.services.map((s) => s.name[lang]).join(", ")}</dd>
        <dt>{W.summary.people}</dt>
        <dd>{d.people.map((x) => x.name).join(", ")}</dd>
      </dl>
      <label className="adm-field">
        <span>{W.checkLink}</span>
        <span className="nb-copy">
          <input readOnly value={link} onFocus={(e) => e.target.select()} />
          <button type="button" className="adm-btn adm-btn-line adm-btn-sm" onClick={() => copy(link, "link")}>
            {copied === "link" ? W.copied : W.copy}
          </button>
        </span>
      </label>
      <label className="adm-field">
        <span>{W.snippet}</span>
        <textarea readOnly rows={3} value={snippet} onFocus={(e) => e.target.select()} />
        <small className="nb-hint">{W.snippetHint}</small>
        <button type="button" className="adm-btn adm-btn-line adm-btn-sm nb-copy-btn" onClick={() => copy(snippet, "snippet")}>
          {copied === "snippet" ? W.copied : W.copy}
        </button>
      </label>
      <a className="adm-link" href={`${link}/${d.locales[0] ?? "ru"}`} target="_blank" rel="noopener">
        {W.preview}
      </a>
      {!open && <small className="nb-hint">{W.draftNote}</small>}
      {err && (
        <p className="adm-err" role="alert">
          {err}
        </p>
      )}
      {open ? (
        <>
          <p className="adm-ok" role="status">
            {W.opened}
          </p>
          <button
            type="button"
            className="adm-btn adm-btn-lime"
            disabled={going}
            onClick={() =>
              startGo(async () => {
                const r = await switchBusinessAction(d.id);
                if (r.ok) {
                  announceSwitch(d.id, d.name);
                  window.location.assign("/admin");
                }
              })
            }
          >
            {W.goThere(d.name)}
          </button>
        </>
      ) : (
        <div className="nb-foot">
          <a className="adm-btn adm-btn-line nb-back" href={`/admin/new-business/${d.id}?step=${step - 1}`}>
            {W.back}
          </a>
          <button
            type="button"
            className="adm-btn adm-btn-lime nb-next"
            disabled={busy}
            onClick={() =>
              start(async () => {
                setErr(null);
                const r = await openBusinessAction(d.id).catch(() => ({ ok: false as const, field: "error" }));
                if (r.ok) setOpen(true);
                else setErr(r.field === "services" || r.field === "staff" ? W.openErr[r.field] : W.error);
              })
            }
          >
            {busy ? W.saving : W.open}
          </button>
        </div>
      )}
    </div>
  );
}
