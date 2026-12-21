/**
 * How the SMS and the e-mail go from this deployment, by its env:
 *
 *   live     a provider really sends (Messaggio; Resend);
 *   console  printed only: a local run, or SMS_TRANSPORT / EMAIL_TRANSPORT
 *            set to «console»;
 *   off      nothing can go: a deployed site without the provider's keys.
 *
 * One answer for both readers, so they never disagree: «Каналы отправки»
 * in the admin (transports in src/lib/admin/notification-store.ts) and the
 * uptime check (src/lib/health.ts), which goes red on the live site when
 * either is not «live».
 */
import { emailTransport } from "./email";
import { smsTransport } from "./sms";

type Env = Record<string, string | undefined>;

export type ChannelState = "live" | "console" | "off";

export function smsState(env: Env = process.env): ChannelState {
  const t = smsTransport(env);
  return t === "messaggio" ? "live" : t === "console" ? "console" : "off";
}

export function emailState(env: Env = process.env): ChannelState {
  const t = emailTransport(env);
  return t === "resend" ? "live" : t === "console" ? "console" : "off";
}
