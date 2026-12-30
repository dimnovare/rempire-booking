"use client";

/**
 * «Keep REMPIRE on your phone» (docs/apps.md): an extra we offer, never in
 * the way (Dim, round 20, 14.12.2026). One quiet line, always the last
 * thing on the screen: after booking, and at the foot of the visit page
 * below the salon's contacts. A tap opens it in place; «Не сейчас» hides it
 * on this device for HIDE_DAYS (it was for good until 21.12.2026: Dim tapped
 * it away and had no way back). Only on a phone, never inside the installed
 * app, and not on an Android phone where the app is already installed
 * (Chrome says so: use-install.ts).
 *
 * Android: Chrome's own prompt behind one button, when Chrome offers it;
 * else the two menu steps. iPhone: Safari has no prompt, so the three Share
 * steps. Each step names the button to tap as a chip, with the phone's own
 * sign on it where it has one; no pictures (Dim, 21.12.2026, «three steps,
 * button chips»). The prompt is caught as soon as the page's code
 * loads (use-install.ts), which also keeps Chrome's own banner away.
 */
import { Fragment, useEffect, useId, useState } from "react";
import { useInstall } from "@/app/b/use-install";
import { ChevronIcon } from "@/components/brand";
import type { Copy } from "@/lib/i18n";

const KEY = "rempire-booking:install-hidden";
/** «Не сейчас» lasts this long on the device; then the line comes back. */
export const HIDE_DAYS = 30;

/**
 * Whether «Не сейчас» still holds: the device keeps when it was tapped
 * (ms). The old value «1» (hidden for good, until 21.12.2026) and anything
 * unreadable count as over, so the line comes back.
 */
export function stillHidden(stored: string | null, now: number): boolean {
  const at = Number(stored);
  if (!stored || !Number.isFinite(at) || at < 1e12) return false;
  return now - at < HIDE_DAYS * 86_400_000 && at <= now + 86_400_000;
}

const PhoneMark = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
    <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
    <path d="M11 18.5h2" />
  </svg>
);

const mark = (d: React.ReactNode) => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);
/** Safari's Share: a square with an arrow up */
const ShareMark = () =>
  mark(
    <>
      <path d="M8 10H6.5A1.5 1.5 0 0 0 5 11.5v8A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-8a1.5 1.5 0 0 0-1.5-1.5H16" />
      <path d="M12 14V3M8.5 6.5 12 3l3.5 3.5" />
    </>,
  );
/** «На экран „Домой“» / «Добавить на главный экран»: a square with a plus */
const AddMark = () =>
  mark(
    <>
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="M12 8.5v7M8.5 12h7" />
    </>,
  );
/** Chrome's menu: three dots */
const MenuMark = () =>
  mark(
    <>
      <circle cx="12" cy="5.5" r=".6" />
      <circle cx="12" cy="12" r=".6" />
      <circle cx="12" cy="18.5" r=".6" />
    </>,
  );

type Step = { verb: string; button: string };

/** `notes`: under a step, what to do when the phone does not show its button. */
function Steps({ steps, marks, notes = [] }: { steps: Step[]; marks: (React.ReactNode | null)[]; notes?: React.ReactNode[] }) {
  return (
    <ol className="install-steps">
      {steps.map((s, i) => (
        <li key={s.button}>
          <span className="install-n" aria-hidden="true">
            {i + 1}
          </span>
          <span className="install-step">
            {s.verb}
            <span className="install-chip">
              {marks[i]}
              {s.button}
            </span>
            {notes[i] && <span className="install-note">{notes[i]}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The three Share steps of an iPhone, and where the button hides: here and in «Уведомления на iPhone» (remind-me.tsx). */
export const IosSteps = ({ c }: { c: Copy["install"] }) => (
  <Steps
    steps={c.ios}
    marks={[<ShareMark key="s" />, <AddMark key="a" />, null]}
    notes={[
      c.iosMore,
      // iOS 26 folds the Share list: «Add to Home Screen» is under its round «View More». Its name in each phone's
      // language is Apple's, so it is told by its look (seen on an iPhone 17, 30.12.2026)
      <Fragment key="l">
        {c.iosList}
        <span className="install-down" aria-hidden="true">
          <ChevronIcon dir="down" size={12} />
        </span>
      </Fragment>,
    ]}
  />
);

/** `iosShown`: the page tells an iPhone these very steps already («Уведомления на iPhone»), so there it stays away. */
export function InstallOffer({ c, iosShown = false }: { c: Copy["install"]; iosShown?: boolean }) {
  const { platform, standalone, installed, prompt, install } = useInstall();
  // hidden until this device's own answer is known
  const [hidden, setHidden] = useState(true);
  const [open, setOpen] = useState(false);
  const body = useId();
  useEffect(() => {
    try {
      setHidden(stillHidden(localStorage.getItem(KEY), Date.now()));
    } catch {
      setHidden(false); // private mode: offer it
    }
  }, []);
  if (hidden || standalone || installed || platform === "other" || (iosShown && platform === "ios")) return null;
  const later = () => {
    try {
      localStorage.setItem(KEY, String(Date.now()));
    } catch {
      /* fine */
    }
    setHidden(true);
  };
  return (
    <section className="install" aria-label={c.title}>
      <button type="button" className="install-line" aria-expanded={open} aria-controls={body} onClick={() => setOpen((o) => !o)}>
        <PhoneMark />
        <span className="install-txt">
          <span>{c.title}</span>
          {!open && <span className="tiny">{c.lead}</span>}
        </span>
        <ChevronIcon dir={open ? "up" : "down"} size={18} />
      </button>
      {open && (
        <div className="install-body" id={body}>
          <p>{c.lead}</p>
          {prompt ? (
            <button type="button" className="btn btn-soft btn-auto install-add" onClick={install}>
              {c.add}
            </button>
          ) : platform === "ios" ? (
            <IosSteps c={c} />
          ) : (
            <Steps steps={c.android} marks={[<MenuMark key="m" />, <AddMark key="a" />]} />
          )}
          <button type="button" className="install-later" onClick={later}>
            {c.later}
          </button>
        </div>
      )}
    </section>
  );
}
