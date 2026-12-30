"use client";

/**
 * The code from the SMS, typed in by the phone (Dim, 30.12.2026).
 *
 * Android (Chrome, Samsung Internet, the installed app): the page asks for
 * the SMS (WebOTP). When it comes, the phone asks once whether the page may
 * read it; «Allow» fills the code in and sends it. The page has to be
 * waiting before the SMS leaves, so `listen` is called with the request
 * that sends it.
 *
 * iPhone: nothing to do here. The keyboard offers the code for a field with
 * autocomplete="one-time-code".
 *
 * Both go by the SMS's last line, «@<this address> #1234»
 * (src/lib/booking-code.ts, codeLine): a code is offered only on the
 * address that sent it. Anywhere else, or after «No», he types it.
 */
import { useEffect, useRef, useState } from "react";

function waitForSms(got: (code: string) => void): () => void {
  if (typeof window === "undefined" || !("OTPCredential" in window) || !navigator.credentials) return () => {};
  const stop = new AbortController();
  const ask = { otp: { transport: ["sms"] }, signal: stop.signal } as CredentialRequestOptions;
  navigator.credentials.get(ask).then(
    (c) => {
      const code = String((c as { code?: unknown } | null)?.code ?? "");
      if (!stop.signal.aborted && /^\d{4}$/.test(code)) got(code);
    },
    () => {}, // «No», no SMS, or stopped: he types it
  );
  return () => stop.abort();
}

/** `listen` waits for the next SMS, `stop` gives up; `take` gets the code once the code step is `ready` for it. */
export function useSmsCode(ready: boolean, take: (code: string) => void) {
  const [came, setCame] = useState("");
  const stop = useRef(() => {});
  useEffect(() => () => stop.current(), []);
  useEffect(() => {
    if (!ready || !came) return;
    setCame("");
    take(came);
  }, [ready, came]);
  return {
    listen: () => {
      stop.current();
      setCame("");
      stop.current = waitForSms(setCame);
    },
    stop: () => {
      stop.current();
      setCame("");
    },
  };
}
