"use client";

/**
 * Auto-save for a part that edits something that already exists (a barber's
 * profile, prices, week; a service). There is no «Сохранить»: a change is
 * sent a moment after the last keystroke, or at once when the field is left.
 * A value that cannot be saved is not sent.
 *
 * What happened is said in ONE place, at the top (Dim, 18.12.2026, the
 * board «Saving without a button»): on a phone at the right end of the dark
 * bar on top, from 900px in the head of the card or page being edited, next
 * to its title (`SaveStatus`). Never a pop-up, never at the bottom. While
 * typing it says nothing; «Сохраняется…» only when a save takes longer than
 * half a second; then «✓ Сохранено» with «Вернуть» for a few seconds
 * (UNDO_FOR), and the field that was saved gets a small green tick for two
 * (SAVED_TICK). What could not be saved stays until it is fixed or sent:
 * «Не сохранено · Повторить» when the connection failed (the field is
 * marked), or what to check when a value is wrong.
 *
 * The part's own line (`SaveState`) says only what to fix, beside the form.
 * A sheet on a phone covers the bar on top, so a part in a sheet keeps its
 * whole line in the sheet's bottom bar with «Готово» (`own`), and says
 * nothing on top.
 *
 * Not for anything that creates a record or reaches a client (a new visit,
 * a move, a new login): those keep their one button.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useA } from "../lang";
import { TickIcon } from "../icons";

/** A save's answer: `field` names what to check; `text`, when the part words a refusal itself, is said as it is. */
type Result = { ok: boolean; field?: string; text?: string } | boolean;
type Phase = "idle" | "pending" | "saved" | "bad" | "failed";

/** After the last change, before it is sent. */
const DELAY = 800;
/** A save that takes longer than this says «Сохраняется…»; a quicker one goes straight to «Сохранено». */
const SLOW = 500;
/** How long «Сохранено» and «Вернуть» stay. */
const UNDO_FOR = 8000;
/** How long the field that was saved keeps its green tick. */
const SAVED_TICK = 2000;
/** The fields that get the tick and the mark (a switch or a box shows its own state). */
const MARKABLE = "textarea, select, input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit])";

/* ---------- the one status on top: every part's news, the newest is shown ---------- */

type News = { id: number; kind: "pending" | "saving" | "saved" | "failed" | "bad"; text: string; undo?: () => void; retry?: () => void; focus?: () => void; at: number };
const NONE: News[] = [];
let news: News[] = NONE;
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const put = (n: News) => {
  news = [...news.filter((x) => x.id !== n.id), n];
  emit();
};
const drop = (id: number) => {
  if (!news.some((x) => x.id === id)) return;
  news = news.filter((x) => x.id !== id);
  emit();
};
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};

export type AutoSave = { phase: Phase; text: string; canUndo: boolean; undo: () => void; retry: () => void; flush: () => void };

/**
 * `value` is the form's state and `set` its setter (for «Вернуть»); `save`
 * sends one value. `check` returns what is wrong with a value, or null;
 * `off` turns it all off (a form that creates has its own button); `own`:
 * the part's own line says everything and the top says nothing (a sheet).
 */
export function useAutoSave<T>(value: T, set: (v: T) => void, save: (v: T) => Promise<Result>, opts?: { check?: (v: T) => string | null; label?: string; off?: boolean; own?: boolean }): AutoSave {
  const A = useA();
  const [phase, setPhase] = useState<Phase>("idle");
  const [text, setText] = useState("");
  const [canUndo, setCanUndo] = useState(false);
  const [slow, setSlow] = useState(false);
  const key = JSON.stringify(value);
  const check = opts?.check;
  const off = opts?.off === true;
  const own = opts?.own === true;
  const id = useRef(0);
  if (!id.current) id.current = ++seq;

  // what timers and the last save on the way out need: always the latest
  const r = useRef({
    value,
    key,
    saved: key,
    before: null as T | null,
    at: 0,
    undoing: false,
    busy: false,
    timer: 0,
    fade: 0,
    slow: 0,
    tick: 0,
    // the field the last change was typed in: it gets the tick, or the mark when it could not be sent
    el: null as HTMLElement | null,
    save,
    check,
    run: async () => {},
  });

  /** The field's mark: «saved» for a moment, or «unsent» until it goes through. */
  const mark = (how: "saved" | "unsent" | null) => {
    const s = r.current;
    const el = s.el;
    window.clearTimeout(s.tick);
    if (!el) return;
    el.removeAttribute("data-saved");
    if (el.hasAttribute("data-unsent")) {
      el.removeAttribute("data-unsent");
      el.removeAttribute("aria-invalid");
    }
    if (!el.isConnected || !el.matches(MARKABLE)) return;
    if (how === "unsent") {
      el.setAttribute("data-unsent", "");
      el.setAttribute("aria-invalid", "true");
    } else if (how === "saved") {
      el.setAttribute("data-saved", "");
      s.tick = window.setTimeout(() => el.removeAttribute("data-saved"), SAVED_TICK);
    }
  };

  const run = async () => {
    const s = r.current;
    window.clearTimeout(s.timer);
    s.timer = 0;
    if (s.busy || s.key === s.saved) return;
    const wrong = s.check?.(s.value);
    if (wrong) {
      setPhase("bad");
      setText(wrong);
      return;
    }
    s.busy = true;
    window.clearTimeout(s.slow);
    s.slow = window.setTimeout(() => setSlow(true), SLOW);
    const sentKey = s.key;
    let ok = false;
    let field: string | undefined;
    let said: string | undefined;
    let threw = false;
    try {
      const res = await s.save(s.value);
      ok = typeof res === "boolean" ? res : res.ok;
      field = typeof res === "object" && !res.ok ? res.field : undefined;
      said = typeof res === "object" && !res.ok ? res.text : undefined;
    } catch {
      threw = true;
    }
    s.busy = false;
    window.clearTimeout(s.slow);
    setSlow(false);
    if (ok) {
      // «Вернуть» goes back to before this run of changes, not to its last keystroke
      if (s.undoing) s.before = null;
      else if (s.before == null || Date.now() - s.at > UNDO_FOR) s.before = JSON.parse(s.saved) as T;
      s.undoing = false;
      s.at = Date.now();
      s.saved = sentKey;
    }
    // changed while this one was on its way: the newer value goes next
    if (s.key !== sentKey) return void s.run();
    if (threw) {
      mark("unsent");
      return setPhase("failed");
    }
    if (!ok) {
      setText(said || (field ? A.visit.invalid(field.split(":")[0]) : A.error));
      return setPhase("bad");
    }
    mark("saved");
    setPhase("saved");
    setCanUndo(s.before != null);
    window.clearTimeout(s.fade);
    s.fade = window.setTimeout(() => {
      setCanUndo(false);
      setPhase((p) => (p === "saved" ? "idle" : p));
    }, UNDO_FOR);
  };

  useEffect(() => {
    const s = r.current;
    s.value = value;
    s.key = key;
    s.save = save;
    s.check = check;
    s.run = run;
  });

  // a change: wait a moment, then send
  useEffect(() => {
    const s = r.current;
    if (off) return;
    window.clearTimeout(s.timer);
    s.timer = 0;
    if (key === s.saved) {
      // typed and put back: nothing to save
      setPhase((p) => (p === "pending" || p === "bad" ? "idle" : p));
      return;
    }
    // the field being typed in («Вернуть» is a button: the field that changed last stays the one)
    const at = document.activeElement;
    if (at instanceof HTMLElement && at.matches("input, textarea, select")) {
      if (s.el && s.el !== at) mark(null);
      s.el = at;
    }
    // a value on its way to a good one («4» before «45») is not called wrong
    // until the typing stops; one that is already called wrong stays so
    const wrong = check?.(value);
    if (wrong) setText(wrong);
    setPhase((p) => (wrong && p === "bad" ? "bad" : "pending"));
    setCanUndo(false);
    s.timer = window.setTimeout(() => void s.run(), DELAY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, off]);

  const flush = useCallback(() => {
    if (r.current.timer) void r.current.run();
  }, []);
  const retry = useCallback(() => void r.current.run(), []);
  const undo = useCallback(() => {
    const b = r.current.before;
    if (b == null) return;
    r.current.undoing = true;
    setCanUndo(false);
    set(b);
  }, [set]);
  const focus = useCallback(() => {
    const el = r.current.el;
    if (el?.isConnected) el.focus();
  }, []);

  // tell the top what happened. A new change is news too: while it waits the top says nothing, not an
  // older part's «Сохранено»; a value put back or the end of «Сохранено» clears it
  useEffect(() => {
    const n = id.current;
    if (off || own) return drop(n);
    const at = Date.now();
    if (phase === "pending") put({ id: n, kind: slow ? "saving" : "pending", text: slow ? A.auto.saving : "", at });
    else if (phase === "saved") put({ id: n, kind: "saved", text: A.saved, undo: canUndo ? undo : undefined, at });
    else if (phase === "failed") put({ id: n, kind: "failed", text: A.auto.failed, retry, focus, at });
    else if (phase === "bad") put({ id: n, kind: "bad", text, focus, at });
    else drop(n);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, slow, canUndo, text, off, own, undo, retry, focus]);

  // on the way out (another page, the phone goes to another app): send what is waiting
  useEffect(() => {
    const s = r.current;
    const n = id.current;
    const hidden = () => {
      if (document.visibilityState === "hidden" && s.timer) void s.run();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.clearTimeout(s.fade);
      window.clearTimeout(s.slow);
      if (s.timer) void s.run();
      // a page kept hidden for «back» must not come back saying «Сохранено»
      setPhase((p) => (p === "saved" ? "idle" : p));
      setCanUndo(false);
      mark(null);
      drop(n);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { phase, text, canUndo, undo, retry, flush };
}

/**
 * The part's own line, beside its form: what to fix when a value is wrong.
 * In a sheet or a window over the page (`onDone` or `full`: it covers the
 * bar on top) it says everything, as the top would: «Сохраняется…»,
 * «Сохранено» with «Вернуть как было», «Не сохранилось» with «Повторить»;
 * a sheet also gets «Готово».
 */
export function SaveState({ auto, onDone, full }: { auto: AutoSave; onDone?: () => void; full?: boolean }) {
  const A = useA();
  const { phase } = auto;
  if (!onDone && !full) {
    if (phase !== "bad") return null;
    // the top says «Не сохранено» to a screen reader; here only the words of what to fix
    return (
      <div className="adm-auto">
        <div className="adm-auto-st">
          <span className="bad">{auto.text}</span>
        </div>
      </div>
    );
  }
  return (
    <div className="adm-auto">
      <div className="adm-auto-st">
        <span role="status" aria-live="polite" className={phase === "saved" ? "ok" : phase === "bad" || phase === "failed" ? "bad" : undefined}>
          {phase === "idle" && A.auto.idle}
          {phase === "pending" && A.auto.saving}
          {phase === "saved" && (
            <>
              <TickIcon size={14} />
              {A.saved}
            </>
          )}
          {phase === "bad" && auto.text}
          {phase === "failed" && A.auto.failed}
        </span>
        {phase === "saved" && auto.canUndo && (
          <button type="button" className="adm-auto-act" onClick={auto.undo}>
            {A.auto.undo}
          </button>
        )}
        {phase === "failed" && (
          <button type="button" className="adm-auto-act" onClick={auto.retry}>
            {A.auto.retry}
          </button>
        )}
      </div>
      {onDone && (
        <button
          type="button"
          className="adm-btn adm-btn-lime only-narrow"
          onClick={() => {
            auto.flush();
            onDone();
          }}
        >
          {A.auto.done}
        </button>
      )}
    </div>
  );
}

/**
 * A part that saves by its own code (a new invoice line): what it did, told
 * to the top as useAutoSave tells it. `null`: nothing to say.
 */
export function useSaveNews(kind: "saving" | "saved" | "bad" | null, text = "") {
  const A = useA();
  const id = useRef(0);
  if (!id.current) id.current = ++seq;
  useEffect(() => {
    const n = id.current;
    if (!kind) return drop(n);
    put({ id: n, kind, text: text || (kind === "saved" ? A.saved : kind === "saving" ? A.auto.saving : A.error), at: Date.now() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, text]);
  useEffect(() => {
    const n = id.current;
    return () => drop(n);
  }, []);
}

/**
 * The one status: `top` in the phone's dark bar on top (gone from 900px with
 * the bar), `head` beside the title of the card or page being edited from
 * 900px, `both` in a bar that is both (the invoices' own, whose phone bar
 * covers the app's). Only one is on screen at a time, so one live region
 * speaks. A title scrolled out of view takes its status along, so then it
 * keeps to the window's top right corner (`is-away`) until the title is back.
 */
export function SaveStatus({ where }: { where: "top" | "head" | "both" }) {
  const A = useA();
  const list = useSyncExternalStore(
    subscribe,
    () => news,
    () => NONE,
  );
  const n = list.length ? list.reduce((a, b) => (b.at > a.at ? b : a)) : null;
  const box = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  useEffect(() => {
    // the row it sits in, not itself: once it keeps to the corner it is no longer in the row
    const row = box.current?.parentElement;
    if (where === "top" || !row || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setAway(!e.isIntersecting));
    io.observe(row);
    return () => io.disconnect();
  }, [where]);
  const said = !!n && n.kind !== "pending";
  return (
    <div ref={box} className={`adm-savest is-${where}${where === "top" ? " only-narrow" : where === "head" ? " only-wide" : ""}${n ? ` is-${n.kind}` : ""}${away && said ? " is-away" : ""}`}>
      <span role="status" aria-live="polite" className="adm-savest-m" title={n?.kind === "bad" || n?.kind === "failed" ? n.text : undefined}>
        {n?.kind === "saving" && (
          <>
            <span className="adm-savest-spin" aria-hidden="true" />
            {n.text}
          </>
        )}
        {n?.kind === "saved" && (
          <>
            <TickIcon size={where === "top" ? 15 : 16} />
            {n.text}
          </>
        )}
        {n?.kind === "failed" && A.auto.notSaved("")}
        {n?.kind === "bad" && (n.focus ? <button type="button" className="adm-savest-fix" onClick={n.focus}>{n.text}</button> : n.text)}
      </span>
      {n?.kind === "saved" && n.undo && (
        <button type="button" className="adm-savest-act" onClick={n.undo}>
          {A.auto.back}
        </button>
      )}
      {n?.kind === "failed" && n.retry && (
        <button type="button" className="adm-savest-act" onClick={n.retry}>
          {A.auto.retry}
        </button>
      )}
    </div>
  );
}
