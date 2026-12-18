"use client";

/**
 * «Напоминание» on the details step (board 19, Dim 17.12.2026): a field like
 * the step's others, its label above a rounded 50 px box with a chevron, and
 * the line under it that says when and how the reminder comes.
 *
 *   - On a computer (a fine pointer, wider than 768 px) the box opens a list
 *     of our own instead of the OS one: a rounded panel in the page's font,
 *     the chosen lead ticked. Arrows, Home/End, Enter or Space, Esc, and
 *     type-ahead, as a native list; a click elsewhere closes it. A button
 *     with aria-haspopup="listbox" and aria-expanded opens a role="listbox"
 *     whose options carry aria-selected; the list has the focus and names
 *     the active option with aria-activedescendant.
 *   - On a phone the native <select> stays: the OS picker is the right
 *     control there. It wears the same box.
 *
 * The options are the flow's own (booking-flow.tsx, `okLeads` and «no
 * reminder»); this only shows them and reports the one picked.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { CheckIcon, ChevronIcon } from "@/components/brand";

export type RemindOption = { value: string; label: string };

/** A computer: a fine pointer and a window wider than a tablet's. The OS list stays below that. */
export const DESK_QUERY = "(pointer: fine) and (min-width: 769px)";

/** Whether a media query matches now, and again whenever that changes; false while rendered on the server. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (on) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", on);
      return () => m.removeEventListener("change", on);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** How long typed letters count as one word for the type-ahead, as a native list. */
const TYPE_MS = 700;

export function RemindField({
  id,
  label,
  hint,
  options,
  value,
  onChange,
  desk,
}: {
  id: string;
  label: string;
  /** the line under the box: when and how the reminder comes, or that none will */
  hint: string;
  options: RemindOption[];
  value: string;
  onChange: (value: string) => void;
  /** a computer: the list of our own; else the native <select> */
  desk: boolean;
}) {
  const uid = useId();
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;
  const listId = `${id}-list`;
  const optId = (i: number) => `${id}-o${i}-${uid.replace(/[^a-zA-Z0-9]/g, "")}`;
  const chosen = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(chosen);
  const [up, setUp] = useState(false);
  const wrap = useRef<HTMLDivElement | null>(null);
  const trig = useRef<HTMLButtonElement | null>(null);
  const list = useRef<HTMLUListElement | null>(null);
  const typed = useRef({ s: "", t: 0 });

  // the list goes with the computer's layout (a window made narrow, a tablet turned)
  if (!desk && open) setOpen(false);

  // opened: the focus on the list, and the list where it fits, under the box or above it (the bar
  // at the window's bottom counts as the window's end); the active option in sight
  useLayoutEffect(() => {
    if (!open) return;
    const el = list.current;
    const box = trig.current?.getBoundingClientRect();
    if (el && box) {
      const barTop = document.querySelector(".pay-in")?.getBoundingClientRect().top ?? window.innerHeight;
      const end = Math.min(window.innerHeight, barTop);
      const h = el.offsetHeight + 8;
      setUp(end - box.bottom < h && box.top - (document.querySelector(".hd")?.getBoundingClientRect().bottom ?? 0) >= h);
      el.focus({ preventScroll: true });
    }
  }, [open]);
  useEffect(() => {
    if (!open) return;
    document.getElementById(optId(active))?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active]);
  // opened downward with no room under it: the page moves up so the whole list shows
  useEffect(() => {
    if (open && !up) list.current?.scrollIntoView({ block: "nearest" });
  }, [open, up]);

  // a press anywhere else closes it, as a native list
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const show = (at = chosen) => {
    setActive(at);
    setOpen(true);
  };
  const close = (focus = true) => {
    setOpen(false);
    if (focus) trig.current?.focus();
  };
  const choose = (i: number) => {
    const o = options[i];
    if (o && o.value !== value) onChange(o.value);
    close();
  };
  /** The option the typed letters lead to from `from`, or -1: one letter again and again goes round those starting with it. */
  const typeAhead = (ch: string, from: number) => {
    const now = Date.now();
    const s = now - typed.current.t > TYPE_MS ? ch : typed.current.s + ch;
    typed.current = { s, t: now };
    const low = s.toLocaleLowerCase();
    const same = [...low].every((x) => x === low[0]);
    const needle = same ? low[0] : low;
    const n = options.length;
    for (let k = 0; k < n; k++) {
      const i = (from + (same ? 1 : 0) + k) % n;
      if (options[i].label.toLocaleLowerCase().startsWith(needle)) return i;
    }
    return -1;
  };
  const printable = (e: React.KeyboardEvent) => e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;

  const onTrigKey = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      show();
    } else if (printable(e) && e.key !== " ") {
      e.preventDefault();
      const i = typeAhead(e.key, chosen);
      show(i >= 0 ? i : chosen);
    }
  };
  const onListKey = (e: React.KeyboardEvent<HTMLUListElement>) => {
    const last = options.length - 1;
    const busyTyping = Date.now() - typed.current.t <= TYPE_MS && typed.current.s !== "";
    if (e.key === "ArrowDown") setActive((i) => Math.min(last, i + 1));
    else if (e.key === "ArrowUp") setActive((i) => Math.max(0, i - 1));
    else if (e.key === "Home" || e.key === "PageUp") setActive(0);
    else if (e.key === "End" || e.key === "PageDown") setActive(last);
    else if (e.key === "Enter" || (e.key === " " && !busyTyping)) choose(active);
    else if (e.key === "Escape") {
      // closes the list alone, nothing under it
      e.stopPropagation();
      close();
    } else if (printable(e)) {
      const i = typeAhead(e.key, active);
      if (i >= 0) setActive(i);
    } else return;
    e.preventDefault();
  };

  if (!desk) {
    return (
      <div className="field rmd">
        <label className="flabel" htmlFor={id}>
          {label}
        </label>
        <div className="rmd-box">
          <select className="input rmd-sel" id={id} value={value} aria-describedby={hintId} onChange={(e) => onChange(e.target.value)}>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <span className="rmd-chev">
            <ChevronIcon dir="down" size={20} />
          </span>
        </div>
        <span className="hint" id={hintId}>
          {hint}
        </span>
      </div>
    );
  }

  return (
    <div className="field rmd">
      <span className="flabel" id={labelId}>
        {label}
      </span>
      <div className="rmd-box" ref={wrap}>
        <button
          ref={trig}
          type="button"
          id={id}
          className="rmd-trig"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-labelledby={`${labelId} ${id}`}
          aria-describedby={hintId}
          // open: a press on the box keeps the focus in the list, and its click closes it
          onMouseDown={(e) => open && e.preventDefault()}
          onClick={() => (open ? close() : show())}
          onKeyDown={onTrigKey}
        >
          <span>{options[chosen]?.label}</span>
          <span className="rmd-chev">
            <ChevronIcon dir={open ? "up" : "down"} size={20} />
          </span>
        </button>
        {open && (
          <ul
            ref={list}
            id={listId}
            className={`rmd-list${up ? " up" : ""}`}
            role="listbox"
            tabIndex={-1}
            aria-labelledby={labelId}
            aria-activedescendant={optId(active)}
            onKeyDown={onListKey}
            // the focus gone elsewhere (Tab, Shift+Tab, a press outside): closed, as a native list
            onBlur={() => setOpen(false)}
          >
            {options.map((o, i) => (
              <li
                key={o.value}
                id={optId(i)}
                role="option"
                aria-selected={i === chosen}
                className={`rmd-opt${i === active ? " on" : ""}`}
                onPointerMove={() => i !== active && setActive(i)}
                onClick={() => choose(i)}
              >
                <span>{o.label}</span>
                {i === chosen && <CheckIcon size={18} width={2.4} />}
              </li>
            ))}
          </ul>
        )}
      </div>
      <span className="hint" id={hintId}>
        {hint}
      </span>
    </div>
  );
}
