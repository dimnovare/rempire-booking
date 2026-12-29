"use client";

/**
 * «Уведомления: включены ›» at the foot of «Мои записи». A phone that is on
 * already (turned on after a booking) is joined to the sign-in here, so it
 * hears of every visit of the number.
 */
import { useEffect, useState } from "react";
import { BellIcon, ChevronIcon } from "@/components/brand";
import { currentSubscription, deviceLabel, send } from "../phone-push";

export function NotifyRow({ href, api, offered, title, on, off }: { href: string; api: string; offered: boolean; title: string; on: string; off: string }) {
  const [state, setState] = useState("");
  useEffect(() => {
    let gone = false;
    (async () => {
      const sub = offered ? await currentSubscription() : null;
      const r = sub ? await send(`/api/me/phone${api}`, "PUT", { subscription: sub.toJSON(), label: deviceLabel() }) : null;
      if (!gone) setState(r?.ok && r.json.on === true && Object.values(r.json.switches as Record<string, boolean>).some(Boolean) ? on : off);
    })().catch(() => !gone && setState(off));
    return () => {
      gone = true;
    };
  }, [api, offered, on, off]);
  return (
    <a className="blk me-row" href={href}>
      <BellIcon />
      <span className="cell-txt">
        <span>{title}</span>
        {/* a space holds the line until this phone has answered */}
        <span className="sub">{state || "\u00a0"}</span>
      </span>
      <ChevronIcon dir="right" size={20} />
    </a>
  );
}
