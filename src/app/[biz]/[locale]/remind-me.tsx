"use client";

/**
 * «Включить уведомления» (docs/apps.md, step 4; docs/client-app.md; Dim,
 * 29.12.2026, board 1): the last white block of the confirmation screen and
 * of the visit page, and only when the salon offers notifications (the page
 * passes the key, or nothing).
 *
 * One tap asks the phone's permission, starts the client app's worker
 * (public/sw.js) and turns this phone on for this one visit, by the visit's
 * own link (/api/visit/<token>/push); then one row says it is on, with
 * «Настроить» to the phone's three switches (/{locale}/me/notifications). A
 * phone that is on already is added to this visit without asking again, so a
 * regular client sees the row at once.
 *
 * An iPhone gets notifications only in the app on the home screen, so its
 * browser shows the three steps there instead. The visit goes along: a
 * cookie keeps its link (KeepVisit below and POST /api/bookings), and
 * «Add to Home Screen» copies the site's cookies into the app.
 *
 * The line under the button says what the salon really sends (`tells`,
 * «Уведомления» in the admin), never more.
 */
import { useEffect, useState } from "react";
import { detectPlatform, isStandalone } from "@/app/b/use-install";
import { BellIcon, CheckIcon } from "@/components/brand";
import type { PushTells } from "@/lib/admin/notifications";
import type { Copy } from "@/lib/i18n";
import { IosSteps } from "./install-offer";
import { currentSubscription, deviceLabel, pushEnv, send, subscribePhone, type PushEnv } from "./phone-push";

/** What the notifications will tell him, by what the salon has on. */
export function remindLead(c: Copy["remind"], t: PushTells): string {
  const l = c.leads;
  if (t.reminder) return t.moved ? l.remMoved : t.cancelled ? l.remCancelled : l.rem;
  return t.moved ? l.moved : t.cancelled ? l.cancelled : l.other;
}

export function RemindMe({ token, publicKey, tells, settings, c, install }: { token: string; publicKey: string; tells: PushTells; settings: string; c: Copy["remind"]; install: Copy["install"] }) {
  const [env, setEnv] = useState<"checking" | PushEnv>("checking");
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const api = `/api/visit/${token}/push`;

  useEffect(() => {
    let gone = false;
    (async () => {
      const e = pushEnv();
      // a phone that is on already: it hears of this visit too
      const sub = e === "ok" ? await currentSubscription() : null;
      const ok = sub ? (await send(api, "POST", { subscription: sub.toJSON(), label: deviceLabel() })).ok : false;
      if (gone) return;
      setOn(ok);
      setEnv(e);
    })().catch(() => !gone && setEnv("none"));
    return () => {
      gone = true;
    };
  }, [api]);

  if (env === "checking" || env === "none") return null;
  if (env === "ios") {
    return (
      <section className="remind" aria-label={c.iosTitle}>
        <IosNotify lead={remindLead(c, tells)} c={c} install={install} then />
      </section>
    );
  }

  const enable = async () => {
    setBusy(true);
    setNote("");
    try {
      const sub = await subscribePhone(publicKey);
      if (sub === "denied") return setNote(c.denied);
      if ((await send(api, "POST", { subscription: sub.toJSON(), label: deviceLabel() })).ok) setOn(true);
      else setNote(c.failed);
    } catch {
      setNote(c.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="remind" aria-label={c.title}>
      {on ? (
        <div className="remind-row">
          <span className="sum-ico">
            <CheckIcon size={20} />
          </span>
          <span className="remind-on" role="status">
            {c.on}
          </span>
          <a className="link remind-set" href={settings}>
            {c.set}
          </a>
        </div>
      ) : (
        <>
          <button type="button" className="btn btn-soft" disabled={busy} onClick={enable}>
            <BellIcon />
            {c.ask}
          </button>
          <p>{remindLead(c, tells)}</p>
        </>
      )}
      {note && (
        <p className="remind-err" role="alert">
          {note}
        </p>
      )}
    </section>
  );
}

/** «Уведомления на iPhone»: what they are for, and the way to the home screen. `then`: his visit will be there. */
export function IosNotify({ lead, c, install, then = false }: { lead: string; c: Copy["remind"]; install: Copy["install"]; then?: boolean }) {
  return (
    <>
      <div className="remind-row">
        <span className="sum-ico">
          <BellIcon />
        </span>
        <span className="remind-on">{c.iosTitle}</span>
      </div>
      <p>
        {lead} {c.iosAdd}
      </p>
      <IosSteps c={install} />
      {then && <p>{c.iosThen}</p>}
    </>
  );
}

/**
 * The visit page in an iPhone's browser: keep this visit's link in a cookie
 * (/api/visit/<token>/keep), so the app he adds to the home screen from here
 * opens with it. Nothing is drawn.
 */
export function KeepVisit({ token }: { token: string }) {
  useEffect(() => {
    if (detectPlatform(navigator.userAgent, navigator.maxTouchPoints) !== "ios" || isStandalone()) return;
    void send(`/api/visit/${token}/keep`, "POST", {});
  }, [token]);
  return null;
}
