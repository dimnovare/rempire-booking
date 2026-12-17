"use client";

/**
 * «Уведомления»: what this client lets us send him
 * (src/lib/client-notify.ts).
 *
 *   - «Рекламные сообщения: не отправлять»: a mass message from the client
 *     base goes to nobody who has it (src/lib/admin/client-bulk.ts); the
 *     tab «Отправить сообщение» shows it as a reminder;
 *   - the channels he accepts: SMS, e-mail, push;
 *   - a switch per kind of message we send a client by ourselves: the
 *     booking's confirmation, the reminder, the letters when the salon
 *     moves or cancels his visit, the birthday greeting and the invitation
 *     after a missed visit (CLIENT_KINDS). No other kind is listed, because
 *     no other is sent.
 *
 * The outbox queues nothing for him by a channel or of a kind that is off
 * here. Saved by itself a moment after a change, like the card (Dim,
 * 17.12.2026: no «Сохранить», the small green «Сохранено» where it was).
 */
import { useCallback, useRef, useState } from "react";
import { CLIENT_KINDS } from "@/lib/client-notify";
import { useA } from "../../../lang";
import { SaveState, useAutoSave } from "../../autosave";
import { saveNotifyAction } from "../actions";
import type { NotifyFields } from "../card-fields";
import { Switch, Tick, useCard, useGuard } from "./parts";

export function NotifyTab({ initial }: { initial: NotifyFields }) {
  const A = useA();
  const K = A.clients.card;
  const card = useCard();
  const [base, setBase] = useState(initial);
  const [d, setD] = useState(initial);
  const baseRef = useRef(base);
  baseRef.current = base;
  const reset = useCallback(() => setD(baseRef.current), []);
  const auto = useAutoSave<NotifyFields>(
    d,
    setD,
    async (v) => {
      const r = await saveNotifyAction(card.id, v);
      if (r.ok) setBase(v);
      return r;
    },
    { label: K.tabs.notify },
  );
  // what could not be saved is asked about before the card is left; what is still waiting is sent as it goes
  useGuard("notify", auto.phase === "bad" || auto.phase === "failed", reset);

  const set = (patch: Partial<NotifyFields>) => setD((cur) => ({ ...cur, ...patch }));

  return (
    <>
      <div className="cc-scroll">
        <div className="cc-notify">
          <h2 className="cc-h1">{K.notifyTitle}</h2>
          <fieldset className="cc-group">
            <legend>{K.ads}</legend>
            <Tick checked={d.adsOff} onChange={(adsOff) => set({ adsOff })}>
              {K.adsNo}
            </Tick>
          </fieldset>
          <fieldset className="cc-group">
            <legend>{K.chTitle}</legend>
            <Tick checked={d.sms} onChange={(sms) => set({ sms })}>
              {K.channels.sms}
            </Tick>
            <Tick checked={d.email} onChange={(email) => set({ email })}>
              {K.channels.email}
            </Tick>
            <Tick checked={d.push} onChange={(push) => set({ push })}>
              {K.channels.push}
            </Tick>
          </fieldset>
          <fieldset className="cc-group">
            <legend>{K.kindsTitle}</legend>
            {CLIENT_KINDS.map((k) => (
              <Switch key={k} checked={d.kinds[k]} onChange={(v) => set({ kinds: { ...d.kinds, [k]: v } })}>
                {K.switches[k]}
              </Switch>
            ))}
          </fieldset>
        </div>
      </div>
      <footer className="cc-foot">
        <span />
        {/* where «Сохранить» was: «Сохраняется…», the green «Сохранено», or what went wrong */}
        <div className="cc-foot-end">
          <SaveState auto={auto} />
        </div>
      </footer>
    </>
  );
}
