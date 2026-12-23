/**
 * The words of a type's timing, for the list's line under its name and the
 * type page's cards: «SMS за 2 часа, e-mail за 12 часов», «в 10:00 в день
 * рождения». From what is in force (src/lib/admin/notifications.ts,
 * `timing`); no hooks, the dictionary is handed in.
 */
import type { Audience, NChannel, Timing, TypeKey } from "@/lib/admin/notifications";
import type { Copy } from "../../copy";
import { cap } from "../../copy.shared";

type N = Copy["notif"];

/** One channel's timing; `long` says «до визита» after a lead. */
export function timingText(N: N, t: Timing, long = false): string {
  switch (t.kind) {
    case "now":
      return N.sub.now;
    case "lead":
      return long ? N.leadLong(N.dur(t.min)) : N.lead(N.dur(t.min));
    case "withSms":
      return N.sub.withSms;
    case "delay":
      return N.sub.after(N.dur(t.min));
    case "at":
      return N.sub.at(t.time);
    case "fallback":
      return N.sub.smsFallback(t.time, N.dur(t.min));
    case "delayFallback":
      return N.sub.smsAfterFallback(N.dur(t.min), N.dur(t.after));
  }
}

/** The list's line under a type's name. */
export function summary(N: N, key: TypeKey, channels: { ch: NChannel; on: boolean; timing: Timing }[]): string {
  const first = channels[0]?.timing;
  switch (key) {
    case "reminder": {
      const on = channels.filter((c) => c.on);
      return on.length ? on.map((c) => `${N.chLow[c.ch]} ${timingText(N, c.timing)}`).join(", ") : N.sub.off;
    }
    case "confirmation":
      return N.sub.confirmation;
    case "moved":
      return first?.kind === "delay" ? N.sub.moved(N.dur(first.min)) : N.sub.now;
    case "birthday":
      return first?.kind === "at" ? N.sub.birthday(first.time) : N.sub.now;
    case "no_show":
      return first?.kind === "delay" ? N.sub.noShow(N.dur(first.min)) : N.sub.now;
    case "review_request":
      return first?.kind === "delay" ? N.sub.review(N.dur(first.min)) : N.sub.now;
    case "day_plan":
    case "own_plan":
      return first?.kind === "at" ? N.sub.plan(first.time) : N.sub.now;
    default:
      return N.sub.now;
  }
}

/** A push to the team and nothing else (the salon's six, the barbers' five): its page is one card (round 23, board 1). */
export const pushOnly = (channels: readonly NChannel[]): boolean => channels.length === 1 && channels[0] === "push";

/**
 * The four facts of a push-only type's card (round 23, board 1): who gets
 * it, when, how and in what language, from its audience and its timing.
 * The evening plan's hour is a select on the page; this is its words.
 */
export function pushFacts(N: N, key: TypeKey, audience: Audience, t: Timing): { who: string; when: string; how: string; lang: string } {
  return {
    who: N.one.to[key] ?? N.one.to[audience],
    when: t.kind === "now" ? (N.one.now[key] ?? cap(N.sub.now)) : cap(timingText(N, t)),
    how: N.one.byPush,
    lang: N.one.inLang,
  };
}

type Ch = { ch: NChannel; on: boolean; timing: Timing; needsConfirmation?: boolean };

/**
 * The e-mails of a type that are on but do not go, as «Подтверждение» is
 * off (round 21, board 10): they go only to an address a confirmation
 * letter was sent to (src/lib/admin/notifications.ts, needsConfirmation).
 */
export const heldOf = (channels: Ch[], confirmationSends: boolean): NChannel[] =>
  confirmationSends ? [] : channels.filter((c) => c.on && c.needsConfirmation).map((c) => c.ch);

/**
 * The list's line with what «Подтверждение» off keeps back: «не уходит:
 * выключено подтверждение» when nothing else of the type goes, else the
 * line of the rest and «e-mail не уходит без подтверждения». `held`: say it
 * as a warning.
 */
export function lineOf(N: N, key: TypeKey, channels: Ch[], confirmationSends: boolean): { text: string; held: boolean } {
  const held = heldOf(channels, confirmationSends);
  if (!held.length) return { text: summary(N, key, channels), held: false };
  const rest = channels.map((c) => (held.includes(c.ch) ? { ...c, on: false } : c));
  if (!rest.some((c) => c.on)) return { text: N.held, held: true };
  return { text: `${summary(N, key, rest)} · ${N.heldMail}`, held: true };
}
