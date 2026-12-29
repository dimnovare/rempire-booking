"use client";

/**
 * «Мои записи» before a sign-in (board 2, screens 2 and 3): his number, then
 * the code from the SMS, in the booking's own code step's look
 * (booking-flow.tsx, codeScreen; booking-details.css). POST /api/me/signin
 * does both; the page comes back signed in.
 *
 * The number this browser booked with last is typed in for him.
 */
import { useEffect, useRef, useState } from "react";
import { COPY, type Locale } from "@/lib/i18n";
import { phoneText } from "@/lib/phone";
import { currentSubscription, deviceLabel, send } from "../phone-push";

const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}-${Math.random()}`);

export function SignIn({ locale, slug, api }: { locale: Locale; slug: string; api: string }) {
  const c = COPY[locale];
  const [phone, setPhone] = useState("+372 ");
  const [to, setTo] = useState<{ phone: string; resendAt: number } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0);
  const key = useRef("");
  const tried = useRef("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`rempire-booking:client${slug ? `:${slug}` : ""}`) || "null");
      if (saved && typeof saved.phone === "string" && saved.phone.trim()) setPhone(saved.phone);
    } catch {
      /* private mode: he types it */
    }
  }, [slug]);
  useEffect(() => {
    if (!to) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [to]);

  /** One request, by what it asks for: a code, or the sign-in with the code typed. */
  const ask = async (typed: string | null, again = false) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setNote("");
    const r = await send(`/api/me/signin${api}`, "POST", { phone, locale, ...(typed === null ? {} : { code: typed }) }, { "Idempotency-Key": key.current });
    if (r.status === 200) {
      // a phone whose notifications are on already hears of all his visits from now on
      try {
        const sub = await currentSubscription();
        if (sub) await send(`/api/me/phone${api}`, "PUT", { subscription: sub.toJSON(), label: deviceLabel() });
      } catch {
        /* «Уведомления» turns it on */
      }
      window.location.reload();
      return; // busy until the page is back
    }
    setBusy(false);
    if (r.status === 202) {
      const at = Date.now();
      setTo({ phone: String(r.json.to ?? ""), resendAt: at + Math.max(0, Number(r.json.resendIn) || 0) * 1000 });
      setNow(at);
      setCode("");
      tried.current = "";
      if (again) setNote(c.codeResent);
      return;
    }
    const e = r.json.error;
    if (e === "code_wrong") {
      setError(c.codeWrong(Number(r.json.left) || 0));
      requestAnimationFrame(() => input.current?.select());
    } else if (e === "code_expired" || e === "code_tries") {
      setError(e === "code_expired" ? c.codeExpired : c.me.codeTries);
      setTo((t) => (t ? { ...t, resendAt: 0 } : t));
    } else {
      setError(
        e === "invalid" ? c.errPhone : e === "phone_country" ? c.me.codeCountry : e === "phone_unreachable" ? c.codeNoSms : e === "code_limit" ? c.me.codeLimit : e === "unavailable" ? c.me.unavailable : c.errGeneric,
      );
    }
  };

  const confirm = (typed: string) => {
    if (typed.length !== 4) {
      setError(c.codeEmpty);
      input.current?.focus();
      return;
    }
    tried.current = typed;
    void ask(typed);
  };

  if (!to) {
    return (
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault();
          key.current = newKey();
          void ask(null);
        }}
      >
        <div className="blk top">
          <h1 className="t1">{c.me.title}</h1>
          <p className="lead">{c.me.lead}</p>
          <div className={`field${error ? " err" : ""}`}>
            <label className="flabel me-label" htmlFor="me-phone">
              {c.phone}
            </label>
            <input
              className="input"
              id="me-phone"
              name="tel"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phone}
              aria-invalid={!!error}
              aria-describedby="me-phone-line"
              onChange={(e) => {
                setPhone(e.target.value);
                setError("");
              }}
            />
            <span id="me-phone-line" className={error ? "ferr" : "sub me-once"} role={error ? "alert" : undefined}>
              {error || c.me.once}
            </span>
          </div>
        </div>
        <div className="pay">
          <div className="pay-in">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? c.me.sending : c.me.getCode}
            </button>
          </div>
        </div>
      </form>
    );
  }

  const wait = Math.max(0, Math.ceil((to.resendAt - now) / 1000));
  const cur = Math.min(code.length, 3);
  return (
    <form
      noValidate
      onSubmit={(ev) => {
        ev.preventDefault();
        confirm(code);
      }}
    >
      <div className="blk top code-card">
        <h1 className="t1">{c.codeTitle}</h1>
        {/* (one piece: a number does not break over two lines) */}
        <p className="lead">{c.codeSent(phoneText(to.phone).replace(/ /g, "\u00a0"))}</p>
        <div className={`otp-field${error ? " err" : ""}`}>
          <label className="flabel" htmlFor="me-code">
            {c.codeLabel}
          </label>
          {/* one real input drawn as four boxes, as in the booking: the phone's «code from Messages» and a paste work */}
          <div className="otp">
            <input
              ref={input}
              className="otp-in"
              id="me-code"
              name="code"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="one-time-code"
              autoFocus
              value={code}
              aria-invalid={!!error}
              aria-describedby="me-code-line"
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, "").slice(0, 4);
                if (v !== code) setError("");
                setCode(v);
                setNote("");
                // the fourth digit sends it, unless it is the code just tried
                if (v.length === 4 && v !== tried.current) confirm(v);
              }}
            />
            <span className="otp-boxes" aria-hidden="true">
              {[0, 1, 2, 3].map((i) => (
                <span key={i} className={`otp-box${i === cur ? " cur" : ""}`}>
                  {code[i] ?? (i === cur ? <i className="otp-caret" /> : null)}
                </span>
              ))}
            </span>
          </div>
          <span id="me-code-line" className={error ? "ferr" : "hint"} role={error ? "alert" : "status"}>
            {error || note}
          </span>
        </div>
        <div className="code-acts">
          <button type="button" className="code-q" disabled={busy || wait > 0} onClick={() => void ask(null, true)}>
            {wait > 0 ? c.codeResendIn(wait) : c.codeResend}
          </button>
          <button
            type="button"
            className="code-q code-change"
            onClick={() => {
              setTo(null);
              setError("");
              setNote("");
            }}
          >
            {c.codeChange}
          </button>
        </div>
      </div>
      <div className="pay">
        <div className="pay-in">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? c.codeChecking : c.codeConfirm}
          </button>
        </div>
      </div>
    </form>
  );
}
