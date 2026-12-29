"use client";

/**
 * This phone's three switches and «Выйти» (page.tsx; board 2, screen 5).
 * A switch is saved as it is tapped, and goes back when that did not work.
 *
 * Not on yet: «Включить уведомления» for a client signed in (his phone then
 * hears of every visit of his number); without a sign-in there is nothing
 * they could be about, so the way in is the block below. An iPhone's browser
 * shows the steps to the home screen, a browser that has no notifications
 * says so.
 */
import { useEffect, useState } from "react";
import { BellIcon, ChevronIcon, PersonIcon } from "@/components/brand";
import type { PushTells } from "@/lib/admin/notifications";
import type { Copy } from "@/lib/i18n";
import { currentSubscription, deviceLabel, pushEnv, send, subscribePhone, type PushEnv } from "../../phone-push";
import { IosNotify, remindLead } from "../../remind-me";

const GROUPS = ["visits", "greetings", "news"] as const;
type Group = (typeof GROUPS)[number];
type Switches = Record<Group, boolean>;
const switchesOf = (json: Record<string, unknown>): Switches | null => (json.on === true ? (json.switches as Switches) : null);

type Props = {
  slug: string;
  api: string;
  me: string;
  home: string;
  /** "": the salon sends none */
  publicKey: string;
  tells: PushTells | null;
  /** the number signed in, as it is read; "" for nobody */
  phone: string;
  remind: Copy["remind"];
  install: Copy["install"];
  c: Copy["me"];
};

export function Settings({ slug, api, me, home, publicKey, tells, phone, remind, install, c }: Props) {
  const [env, setEnv] = useState<"checking" | PushEnv>("checking");
  const [endpoint, setEndpoint] = useState("");
  const [on, setOn] = useState<Switches | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const url = `/api/me/phone${api}`;

  useEffect(() => {
    let gone = false;
    (async () => {
      const e: PushEnv = publicKey ? pushEnv() : "none";
      const sub = e === "ok" ? await currentSubscription() : null;
      // signed in: this phone is joined to the sign-in as it is asked
      const r = !sub ? null : phone ? await send(url, "PUT", { subscription: sub.toJSON(), label: deviceLabel() }) : await send(url, "POST", { endpoint: sub.endpoint });
      if (gone) return;
      if (sub && r?.ok) {
        setEndpoint(sub.endpoint);
        setOn(switchesOf(r.json));
      }
      setEnv(e);
    })().catch(() => !gone && setEnv("none"));
    return () => {
      gone = true;
    };
  }, [publicKey, phone, url]);

  const enable = async () => {
    setBusy(true);
    setNote("");
    try {
      const sub = await subscribePhone(publicKey);
      if (sub === "denied") return setNote(remind.denied);
      const r = await send(url, "PUT", { subscription: sub.toJSON(), label: deviceLabel() });
      const now = r.ok ? switchesOf(r.json) : null;
      if (!now) return setNote(remind.failed);
      setEndpoint(sub.endpoint);
      setOn(now);
    } catch {
      setNote(remind.failed);
    } finally {
      setBusy(false);
    }
  };

  const flip = async (group: Group) => {
    if (!on || busy) return;
    const was = on;
    setBusy(true);
    setNote("");
    setOn({ ...on, [group]: !on[group] });
    const r = await send(url, "PATCH", { endpoint, group, on: !was[group] });
    const now = r.ok ? switchesOf(r.json) : null;
    setOn(now ?? was);
    if (!now) setNote(remind.failed);
    setBusy(false);
  };

  const signOut = async () => {
    setBusy(true);
    const r = await send(`/api/me/signout${api}`, "POST", {});
    if (!r.ok) {
      setNote(remind.failed);
      return setBusy(false);
    }
    try {
      // what this browser kept of him: his name and number, his last barber, his visit
      const end = slug ? `:${slug}` : "";
      for (const k of ["client", "last", "visit"]) localStorage.removeItem(`rempire-booking:${k}${end}`);
    } catch {
      /* private mode: nothing kept */
    }
    window.location.assign(home);
  };

  const error = note && (
    <p className="alert me-note" role="alert">
      {note}
    </p>
  );
  return (
    <>
      <div className="blk top me-switches">
        <h1 className="t1">{remind.title}</h1>
        {env === "checking" ? (
          <p className="lead">{c.notifyLead}</p>
        ) : on ? (
          <>
            <p className="lead">{c.notifyLead}</p>
            <ul>
              {GROUPS.map((g) => (
                <li key={g}>
                  <button type="button" role="switch" aria-checked={on[g]} onClick={() => void flip(g)}>
                    <span className="cell-txt">
                      <span>{c.groups[g][0]}</span>
                      <span className="sub">{c.groups[g][1]}</span>
                    </span>
                    <span className="me-sw" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            {error}
          </>
        ) : env === "ios" && tells ? (
          <div className="remind me-ios">
            <IosNotify lead={remindLead(remind, tells)} c={remind} install={install} />
          </div>
        ) : env === "none" ? (
          <p className="lead me-end">{c.notifyNone}</p>
        ) : phone && tells ? (
          <>
            <p className="lead">{remindLead(remind, tells)}</p>
            <button type="button" className="btn btn-soft" disabled={busy} onClick={enable}>
              <BellIcon />
              {remind.ask}
            </button>
            {error}
          </>
        ) : (
          <p className="lead me-end">{c.notifySignIn}</p>
        )}
      </div>
      {phone ? (
        <div className="blk me-signed">
          <span className="cell-txt">
            <span className="sub">{c.signedAs}</span>
            <span>{phone}</span>
          </span>
          <button type="button" className="btn btn-soft me-small" disabled={busy} onClick={signOut}>
            {c.signOut}
          </button>
        </div>
      ) : (
        <a className="blk me-row" href={me}>
          <PersonIcon size={22} />
          <span className="cell-txt">
            <span>{c.signIn}</span>
            <span className="sub">{c.signInSub}</span>
          </span>
          <ChevronIcon dir="right" size={20} />
        </a>
      )}
    </>
  );
}
