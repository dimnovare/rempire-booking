"use client";

/**
 * «Keep REMPIRE on your phone» (docs/apps.md): an extra we offer, never in
 * the way (Dim, round 20, 14.12.2026). One quiet line, always the last
 * thing on the screen: after booking, and at the foot of the visit page
 * below the salon's contacts. A tap opens it in place; «Не сейчас» hides it
 * on this device for good. Only on a phone, never inside the installed app.
 *
 * Android: Chrome's own prompt behind one button, when Chrome offers it;
 * else one line about the browser's menu. iPhone: Safari has no prompt, so
 * the two Share steps. The prompt is caught as soon as the page's code
 * loads (use-install.ts), which also keeps Chrome's own banner away.
 */
import { useEffect, useId, useState } from "react";
import { useInstall } from "@/app/b/use-install";
import { ChevronIcon } from "@/components/brand";
import type { Copy } from "@/lib/i18n";

const KEY = "rempire-booking:install-hidden";

const PhoneMark = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
    <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
    <path d="M11 18.5h2" />
  </svg>
);

export function InstallOffer({ c }: { c: Copy["install"] }) {
  const { platform, standalone, prompt, install } = useInstall();
  // hidden until this device's own answer is known
  const [hidden, setHidden] = useState(true);
  const [open, setOpen] = useState(false);
  const body = useId();
  useEffect(() => {
    try {
      setHidden(localStorage.getItem(KEY) === "1");
    } catch {
      setHidden(false); // private mode: offer it
    }
  }, []);
  if (hidden || standalone || platform === "other") return null;
  const later = () => {
    try {
      localStorage.setItem(KEY, "1");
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
            <ol>
              {c.ios.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          ) : (
            <p>{c.android}</p>
          )}
          <button type="button" className="install-later" onClick={later}>
            {c.later}
          </button>
        </div>
      )}
    </section>
  );
}
