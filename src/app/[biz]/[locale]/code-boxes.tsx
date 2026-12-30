"use client";

/**
 * The code's four boxes, in the booking and in «Мои записи»: ONE real input
 * drawn as four boxes, so the phone's «code from Messages» and a paste work
 * as on any field; no maxLength: a pasted «… code is 1234 …» keeps its four
 * digits.
 *
 * As in ProcuLink (Dim, 30.12.2026): a wrong code turns the boxes red, the
 * line under them says so, and they empty themselves for the next try; a
 * right one closes into a tick. The line always has its room, so nothing
 * under it moves.
 */
import { type RefObject, useEffect, useRef, useState } from "react";

/** How long a wrong code stays to be seen, and the tick of a right one before the next screen. */
const WRONG_MS = 900;
const RIGHT_MS = 750;

export const lessMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
/** The tick has its moment; none for who asked for less motion. */
export const rightShown = () => new Promise<void>((go) => setTimeout(go, lessMotion() ? 0 : RIGHT_MS));

type Props = {
  id: string;
  label: string;
  code: string;
  /** the wrong answers so far: one more turns the boxes red and empties them */
  wrong: number;
  right: boolean;
  error: string;
  note: string;
  input: RefObject<HTMLInputElement | null>;
  /** the digits as he types or pastes them */
  onType: (code: string) => void;
  /** a wrong code has been seen: the boxes are empty again, the line stays */
  onEmpty: () => void;
};

export function CodeBoxes({ id, label, code, wrong, right, error, note, input, onType, onEmpty }: Props) {
  const [red, setRed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (!wrong) return;
    setRed(true);
    // selected meanwhile: a digit typed at once starts the code again
    input.current?.focus();
    input.current?.select();
    timer.current = setTimeout(() => {
      setRed(false);
      onEmpty();
    }, WRONG_MS);
    return () => clearTimeout(timer.current);
  }, [wrong]);
  // the box the next digit goes into (the last one once all four are in)
  const cur = Math.min(code.length, 3);
  return (
    <div className={`otp-field${error ? " err" : ""}`}>
      <label className="flabel" htmlFor={id}>
        {label}
      </label>
      <div className={`otp${red ? " is-wrong" : ""}${right ? " is-right" : ""}`}>
        <input
          ref={input}
          className="otp-in"
          id={id}
          name="code"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="one-time-code"
          autoFocus
          readOnly={right}
          value={code}
          aria-invalid={!!error}
          aria-describedby={`${id}-line`}
          onChange={(e) => {
            clearTimeout(timer.current);
            setRed(false);
            onType(e.target.value.replace(/\D/g, "").slice(0, 4));
          }}
        />
        <span className="otp-boxes" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={`otp-box${code[i] ? " has" : ""}${i === cur && !red ? " cur" : ""}`}>
              {code[i] ? <b>{code[i]}</b> : i === cur ? <i className="otp-caret" /> : null}
            </span>
          ))}
        </span>
        <span className="otp-tick" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </span>
      </div>
      <span id={`${id}-line`} className={error ? "ferr" : "hint"} role={error ? "alert" : "status"}>
        {error || note}
      </span>
    </div>
  );
}
