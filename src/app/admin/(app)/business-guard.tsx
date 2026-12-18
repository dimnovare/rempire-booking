"use client";

/**
 * A tab left open in business A after another tab switched to B
 * (docs/multi-business.md, review focus 1): its saves must never land in
 * B. Two locks, one in the browser and one on the server:
 *
 *   - every Server Action this page sends carries the business it was
 *     drawn for (BIZ_HEADER; Next sends actions with window.fetch, which
 *     this wraps once). requireAdmin and requireStaffUser refuse another
 *     business than the session's (src/lib/auth/current.ts) and send the
 *     tab to its start page with ?moved=1, where a note says why nothing
 *     was saved;
 *   - the switch tells this browser's other tabs at once
 *     (BroadcastChannel), and a tab that comes back to the front checks
 *     the cookie the switch leaves (BIZ_COOKIE): a tab whose business is no
 *     longer the open one is covered by «Бизнес сменён, обновите
 *     страницу» with one button that reloads it.
 *
 * Mounted once by each staff frame (the admin's and the barber app's).
 */
import "./business-switch.css";
import { useEffect, useState } from "react";
import { BIZ_COOKIE, BIZ_HEADER } from "@/lib/auth/cookie";
import type { Locale } from "@/lib/i18n";
import { COPY } from "../copy";

const CHANNEL = "rb-business";
/** the business this tab was drawn for; the wrapped fetch reads it */
let drawnFor = "";
let wrapped = false;

function wrapFetch() {
  if (wrapped || typeof window === "undefined") return;
  wrapped = true;
  const plain = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (drawnFor && init?.headers) {
      const h = new Headers(init.headers);
      // a Server Action (Next's own header): it says which business its page shows
      if (h.has("next-action")) {
        h.set(BIZ_HEADER, drawnFor);
        return plain(input, { ...init, headers: h });
      }
    }
    return plain(input, init);
  };
}

const cookieBusiness = () => document.cookie.split("; ").find((c) => c.startsWith(`${BIZ_COOKIE}=`))?.slice(BIZ_COOKIE.length + 1) ?? "";

/** Called by the switch before the page goes: the other tabs hear it now. */
export function announceSwitch(id: string, name: string) {
  // this tab is leaving for it: its own guard is not to cover it
  drawnFor = id;
  try {
    const ch = new BroadcastChannel(CHANNEL);
    ch.postMessage({ id, name });
    ch.close();
  } catch {
    /* an old browser: the cookie tells the other tabs when they come back */
  }
}

export function BusinessGuard({ id, lang }: { id: string; lang: Locale }) {
  // its words by the language: a server layout cannot hand functions to a client component
  const words = COPY[lang].places;
  const [moved, setMoved] = useState<{ name: string } | null>(null);
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    drawnFor = id;
    wrapFetch();
    // the page was just drawn for the open business: an old cookie (another login, an old switch) says nothing
    if (cookieBusiness() !== id) document.cookie = `${BIZ_COOKIE}=${id}; path=/; max-age=${400 * 86_400}; samesite=lax${window.location.protocol === "https:" ? "; secure" : ""}`;
    // the server refused a save from here (?moved=1): say so once, and take it out of the address
    const url = new URL(window.location.href);
    if (url.searchParams.get("moved") === "1") {
      setRefused(true);
      url.searchParams.delete("moved");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    }
    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel(CHANNEL);
      ch.onmessage = (e: MessageEvent<{ id?: string; name?: string }>) => {
        if (e.data?.id && e.data.id !== drawnFor) setMoved({ name: String(e.data.name ?? "") });
      };
    } catch {
      ch = null;
    }
    const check = () => {
      if (document.visibilityState !== "visible") return;
      const now = cookieBusiness();
      if (now && now !== drawnFor) setMoved((m) => m ?? { name: "" });
    };
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      ch?.close();
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [id]);

  useEffect(() => {
    if (!refused) return;
    const t = setTimeout(() => setRefused(false), 8000);
    return () => clearTimeout(t);
  }, [refused]);

  return (
    <>
      {refused && !moved && (
        <p className="bs-note" role="status">
          {words.refused}
        </p>
      )}
      {moved && (
        <div className="bs-moved" role="alertdialog" aria-modal="true" aria-label={words.movedAny}>
          <div className="bs-moved-card">
            <p>{moved.name ? words.moved(moved.name) : words.movedAny}</p>
            <button type="button" autoFocus onClick={() => window.location.reload()}>
              {words.reload}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
