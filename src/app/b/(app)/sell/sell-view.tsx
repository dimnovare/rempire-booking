"use client";

/**
 * «Продать», in as few taps as a till (the design board «Продать», 25.11):
 * scan first (or type the name, or take a photo), then the product's card
 * with «Клиенту | Себе» next to the price it changes, his share before he
 * sells, and the one big button.
 *
 * Several products in one sale (Dim, 19.12.2026, boards «Several products
 * in one sale» and «Клиенту / Себе», A): each scan or tap adds a line (the
 * same barcode again is one more of it), «Клиенту | Себе» on top is for the
 * whole sale, and the one button sells all of it; «Отменить» takes it all
 * back. Scanning, the search and the photo stay on screen for the next one.
 *
 * Under «Продано» of a sale to a client one quiet line says where its money
 * goes: REMPIRE's terminal, not his own (Renat and Dim, 23.12.2026).
 *
 * A sale never goes twice and is never lost on a bad connection: its `ref`
 * is made here first and kept on this phone until the server has it, and
 * the server treats the same ref as the same sale. A sale that could not be
 * sent waits here («уйдёт, когда будет интернет») and goes when the phone is
 * back online.
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { euroText } from "@/lib/money";
import { hm } from "../../copy.shared";
import { useB } from "../../lang";
import { barcodeAction, photoAction, searchAction, sellAction, undoAction, wakeShopAction, type Found, type SellProduct } from "./actions";
import { Ic } from "./icons";
import { PhotoCamera } from "./photo-camera";
import { Scanner, shrinkPhoto } from "./scanner";

type Mode = "client" | "self";
type Today = { ref: string; lines: { name: string; qty: number }[]; mode: string; totalCents: number; commissionCents: number; status: string; sync: string; noPurchase: boolean; at: string; reversal: boolean };
type PendingLine = { productId: string; variant: string; qty: number; expectCents: number; name: string };
/** `shareCents`: his share as the screen showed it (the server counts the real one); none in a sale kept before 25.11. */
type Pending = { ref: string; mode: Mode; lines: PendingLine[]; totalCents: number; at: number; shareCents?: number };
/** A product in the sale being made, and how many. */
type Line = { p: SellProduct; qty: number };
type Look = "idle" | "looking" | "photo" | "shop_down" | "empty" | "photo_none" | "not_found" | "photo_pick" | "photo_lost";
type Msg = { kind: "ok" | "bad" | "wait"; text: string; /** a sale to a client: where its money goes */ pay?: boolean };

/** The phone's own camera (or gallery) is open, since then: still here on a fresh page = the phone dropped the page under it. */
const AWAY_KEY = "rempire.sell.photo";
const AWAY_MS = 10 * 60_000;

function setAway(on: boolean) {
  try {
    if (on) window.sessionStorage.setItem(AWAY_KEY, String(Date.now()));
    else window.sessionStorage.removeItem(AWAY_KEY);
  } catch {
    /* private mode: no note */
  }
}

const keyOf = (staffId: string) => `rempire.sell.pending.${staffId}`;
/** How often the undo buttons look at the clock: one goes within seconds of its end. */
const TICK = 5_000;

function readPending(staffId: string): Pending[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(keyOf(staffId)) ?? "[]");
    if (!Array.isArray(v)) return [];
    return v
      .filter((p) => p && typeof p.ref === "string")
      .map((p) =>
        // kept before 19.12: one product, no lines
        Array.isArray(p.lines) ? p : { ref: p.ref, mode: p.mode, lines: [{ productId: p.productId, variant: p.variant, qty: p.qty, expectCents: p.expectCents, name: p.name }], totalCents: p.totalCents, at: p.at, shareCents: p.shareCents },
      );
  } catch {
    return [];
  }
}

function writePending(staffId: string, list: Pending[]) {
  try {
    if (list.length) window.localStorage.setItem(keyOf(staffId), JSON.stringify(list));
    else window.localStorage.removeItem(keyOf(staffId));
  } catch {
    /* private mode: the sale still goes now, it just cannot wait for later */
  }
}

/** «s_» + 16 base64url characters, as the server's own refs. */
function newRef(): string {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return `s_${btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

const unitOf = (p: SellProduct, mode: Mode) => (mode === "client" ? p.clientCents : p.selfCents);
const sameProduct = (a: SellProduct, b: SellProduct) => a.productId === b.productId && a.variant === b.variant;
/** «Matte Paste × 2», or the count of products for a sale of several. */
const lineText = (l: { name: string; qty: number }) => `${l.name} × ${l.qty}`;

export function SellView({
  staffId,
  now,
  tz,
  pct,
  undoMin,
  maxQty,
  demo,
  today,
}: {
  staffId: string;
  now: number;
  tz: string;
  pct: string;
  undoMin: number;
  maxQty: number;
  demo: boolean;
  today: Today[];
}) {
  const B = useB();
  const S = B.sell;
  const [mode, setMode] = useState<Mode>("client");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<SellProduct[]>([]);
  const [look, setLook] = useState<Look>("idle");
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [scan, setScan] = useState(false);
  const [cam, setCam] = useState(false);
  /** the photo being looked at, as it went to the shop: on screen until its products are */
  const [shot, setShot] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [clock, setClock] = useState(now);
  const seq = useRef(0);
  const file = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const flying = useRef(new Set<string>());

  /* ---------- the phone's waiting sales ---------- */

  const drop = useCallback(
    (ref: string) => {
      const left = readPending(staffId).filter((p) => p.ref !== ref);
      writePending(staffId, left);
      setPending(left);
    },
    [staffId],
  );

  /** "ok" when the server has it, "keep" to try again later, or what went wrong (the sale is dropped). */
  const send = useCallback(
    async (p: Pending): Promise<"ok" | "keep" | { text: string; unitCents?: number; line?: number }> => {
      if (flying.current.has(p.ref)) return "keep";
      flying.current.add(p.ref);
      try {
        const r = await sellAction({ ref: p.ref, mode: p.mode, lines: p.lines.map(({ productId, variant, qty, expectCents }) => ({ productId, variant, qty, expectCents })) });
        if (r.ok) {
          drop(p.ref);
          return "ok";
        }
        if (r.code === "shop_down") return "keep";
        drop(p.ref);
        // in a sale of several, the product it is about first
        const of = (text: string) => (p.lines.length > 1 && r.line != null && p.lines[r.line] ? `${p.lines[r.line].name}: ${text}` : text);
        if (r.code === "price_changed") return { text: of(S.priceChanged(euroText(r.unitCents))), unitCents: r.unitCents, line: r.line ?? 0 };
        if (r.code === "no_purchase_price") return { text: of(S.noPurchaseHint) };
        if (r.code === "not_found") return { text: of(S.notFound) };
        return { text: B.error };
      } catch {
        // no answer: offline, or the server is restarting; the ref keeps it one sale
        return "keep";
      } finally {
        flying.current.delete(p.ref);
      }
    },
    [B.error, S, drop],
  );

  const flush = useCallback(async () => {
    for (const p of readPending(staffId)) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      await send(p);
    }
  }, [send, staffId]);

  useEffect(() => {
    // what this phone could not send last time goes first
    setPending(readPending(staffId));
    void flush();
    const online = () => void flush();
    window.addEventListener("online", online);
    const t = window.setInterval(() => {
      if (readPending(staffId).length) void flush();
    }, 15_000);
    return () => {
      window.removeEventListener("online", online);
      window.clearInterval(t);
    };
  }, [flush, staffId]);

  /* ---------- finding the product ---------- */

  useEffect(() => {
    const s = q.trim();
    if (s.length < 2) return;
    const n = ++seq.current;
    const t = window.setTimeout(async () => {
      setLook("looking");
      const r: Found = await searchAction(s).catch(() => ({ ok: false, code: "shop_down" }) as const);
      if (n !== seq.current) return;
      if (!r.ok) {
        setFound([]);
        return setLook("shop_down");
      }
      setFound(r.items);
      setLook(r.items.length ? "idle" : "empty");
    }, 300);
    return () => window.clearTimeout(t);
  }, [q]);

  /** Into the sale: a new line, or one more of a product already in it (the same barcode twice is 2). */
  const choose = (p: SellProduct) => {
    setLines((ls) => (ls.some((l) => sameProduct(l.p, p)) ? ls.map((l) => (sameProduct(l.p, p) ? { ...l, qty: Math.min(maxQty, l.qty + 1) } : l)) : [...ls, { p, qty: 1 }]));
    setMsg(null);
    // the list it came from goes: the sale is what the screen shows now, and the next scan or search is ready
    seq.current++;
    setQ("");
    setFound([]);
    setShot(null);
    setLook("idle");
  };
  const setQtyOf = (p: SellProduct, qty: number) => setLines((ls) => ls.map((l) => (sameProduct(l.p, p) ? { ...l, qty: Math.max(1, Math.min(maxQty, qty)) } : l)));
  const removeLine = (p: SellProduct) => setLines((ls) => ls.filter((l) => !sameProduct(l.p, p)));

  const onCode = async (code: string) => {
    setScan(false);
    setShot(null);
    setQ("");
    const n = ++seq.current;
    setLook("looking");
    const r: Found = await barcodeAction(code).catch(() => ({ ok: false, code: "shop_down" }) as const);
    if (n !== seq.current) return;
    if (!r.ok) {
      setFound([]);
      return setLook("shop_down");
    }
    if (!r.items.length) {
      setFound([]);
      return setLook("not_found");
    }
    choose(r.items[0]);
  };

  // the phone's own camera or gallery was open and this is a new page: it was dropped, and the picture with it
  useEffect(() => {
    try {
      const at = Number(window.sessionStorage.getItem(AWAY_KEY));
      if (at && Date.now() - at < AWAY_MS) setLook("photo_lost");
    } catch {
      /* private mode */
    }
    setAway(false);
    const back = () => {
      if (!document.hidden) setAway(false);
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
    };
  }, []);

  /** A photo starts: what the screen showed before goes, and the wait is on it at once. */
  const startPhoto = () => {
    setCam(false);
    setQ("");
    // the last photo's (or search's) products go: under «По фото не нашлось» they could be sold by mistake (e2e/app.spec.ts, 18.12.2026)
    setFound([]);
    setShot(null);
    setLook("photo");
    return ++seq.current;
  };

  const askPhoto = async (dataUrl: string, n = startPhoto()) => {
    setShot(dataUrl);
    const r: Found = await photoAction(dataUrl).catch(() => ({ ok: false, code: "shop_down" }) as const);
    if (n !== seq.current) return;
    if (!r.ok) return setLook("shop_down");
    setFound(r.items);
    setLook(r.items.length ? "photo_pick" : "photo_none");
  };

  const onFile = async (f: File | undefined) => {
    setAway(false);
    if (!f) return;
    const n = startPhoto();
    const small = await shrinkPhoto(f).catch(() => null);
    if (n !== seq.current) return;
    if (!small) return setLook("photo_none");
    await askPhoto(small, n);
  };

  const openCamera = () => {
    setCam(true);
    void wakeShopAction().catch(() => {});
  };
  const pickFile = (input: HTMLInputElement | null) => {
    setAway(true);
    input?.click();
  };
  const dropPhoto = () => {
    seq.current++;
    setShot(null);
    setFound([]);
    setLook("idle");
  };

  /* ---------- the sale ---------- */

  /** the line under the search is about a photo: its picture and its button stand with it */
  const ofPhoto = look === "photo" || look === "photo_pick" || look === "photo_none" || look === "photo_lost" || (look === "shop_down" && shot !== null);

  const units = lines.map((l) => unitOf(l.p, mode));
  const ready = lines.length > 0 && units.every((u) => u != null);
  const total = lines.reduce((n, l, i) => n + (units[i] ?? 0) * l.qty, 0);
  const share = mode === "client" ? lines.reduce((n, l) => n + Math.round(l.qty * l.p.shareCents), 0) : 0;
  const count = lines.reduce((n, l) => n + l.qty, 0);

  const sell = async () => {
    if (!ready) return;
    const sold = lines;
    const p: Pending = {
      ref: newRef(),
      mode,
      lines: sold.map((l, i) => ({ productId: l.p.productId, variant: l.p.variant, qty: l.qty, expectCents: units[i]!, name: l.p.title })),
      totalCents: total,
      at: Date.now(),
      shareCents: share,
    };
    const list = [...readPending(staffId), p];
    writePending(staffId, list);
    setPending(list);
    setBusy(true);
    setMsg(null);
    const r = await send(p);
    setBusy(false);
    // one product as before: «Продано: Matte Paste × 2»; several: «Продано: 3 товара · 71,70 €»
    const what = sold.length === 1 ? lineText({ name: sold[0].p.title, qty: sold[0].qty }) : `${S.items(count)} · ${euroText(total)}`;
    if (r === "ok") {
      setMsg({ kind: "ok", text: `${mode === "client" ? S.sold : S.taken}: ${what}`, pay: mode === "client" });
      setLines([]);
      return;
    }
    if (r === "keep") {
      // not an error: it is kept here and goes by itself
      setMsg({ kind: "wait", text: `${what}: ${S.waiting}`, pay: mode === "client" });
      setLines([]);
      return;
    }
    setMsg({ kind: "bad", text: r.text });
    // a new price: the line shows it, and the next tap is a new sale at that price
    const moved = r.line != null ? sold[r.line] : undefined;
    if (r.unitCents != null && moved) {
      const np = { ...moved.p, ...(mode === "client" ? { clientCents: r.unitCents } : { selfCents: r.unitCents }) };
      setLines((ls) => ls.map((l) => (sameProduct(l.p, np) ? { ...l, p: np } : l)));
    }
  };

  const undo = async (ref: string) => {
    const r = await undoAction(ref).catch(() => null);
    if (!r) return setMsg({ kind: "bad", text: B.error });
    if (!r.ok) setMsg({ kind: "bad", text: r.code === "too_late" ? S.tooLate : B.error });
  };

  /* ---------- today ---------- */

  const waiting = pending.filter((p) => !today.some((t) => t.ref === p.ref));
  const undoEnd = (t: Today) => Date.parse(t.at) + undoMin * 60_000;
  const canUndo = (t: Today) => t.status === "done" && !t.reversal && (t.sync === "queued" || t.sync === "test") && undoEnd(t) > clock;
  const anyUndo = today.some(canUndo);
  // the undo buttons go when their window ends, not at the next reload
  useEffect(() => {
    if (!anyUndo) return;
    const t = window.setInterval(() => setClock(Date.now()), TICK);
    return () => window.clearInterval(t);
  }, [anyUndo]);
  const done = today.filter((t) => t.status === "done");
  const dayCount = waiting.length + done.filter((t) => !t.reversal).length;
  const dayShare = waiting.reduce((n, p) => n + (p.shareCents ?? 0), 0) + done.reduce((n, t) => n + t.commissionCents, 0);
  // what the day's sales came to (an undone one is left out, a reversal takes its own off), as «Мои расчёты» counts a day
  const dayTotal = waiting.reduce((n, p) => n + p.totalCents, 0) + done.reduce((n, t) => n + t.totalCents, 0);

  return (
    <main className="adm-page bx-sell">
      <div className="adm-page-head">
        <h1 className="adm-h1">{S.title}</h1>
        {demo && <span className="adm-tag lime">{S.demoShop}</span>}
      </div>

      {msg && (
        <p className={msg.kind === "ok" ? "adm-ok bx-sell-msg" : msg.kind === "wait" ? "bx-sell-msg is-wait" : "adm-err bx-sell-msg"} role="status">
          {msg.text}
          {msg.pay && <span className="bx-sell-pay">{S.payAt}</span>}
        </p>
      )}

      {lines.length > 0 && (
        <section className="bx-sec bx-cart" aria-label={S.inSale(count)}>
          {/* «Клиенту | Себе» for the whole sale, on top (A) */}
          <div className="bx-seg" role="group" aria-label={S.to}>
            <button type="button" aria-pressed={mode === "client"} onClick={() => setMode("client")}>
              {S.client}
            </button>
            <button type="button" aria-pressed={mode === "self"} onClick={() => setMode("self")}>
              {S.self}
            </button>
          </div>
          <div className="adm-card bx-lines">
            <h2 className="bx-lines-h">{S.inSale(count)}</h2>
            <ul>
              {lines.map((l, i) => {
                const u = units[i];
                return (
                  <li key={`${l.p.productId}:${l.p.variant}`} className="bx-line">
                    <span className="txt">
                      <b>{l.p.title}</b>
                      <small className={u == null ? "is-bad" : undefined}>
                        {u == null
                          ? S.noPurchase
                          : [mode === "self" ? (l.p.selfNoPurchase ? S.noPurchaseZero : S.purchase(euroText(u))) : euroText(u), l.p.stock == null ? "" : S.stock(l.p.stock)].filter(Boolean).join(" · ")}
                      </small>
                    </span>
                    <div className="bx-stepper" role="group" aria-label={`${S.qty}: ${l.p.title}`}>
                      <button type="button" aria-label={`${S.less}: ${l.p.title}`} disabled={l.qty <= 1} onClick={() => setQtyOf(l.p, l.qty - 1)}>
                        <Ic name="minus" size={18} />
                      </button>
                      <output aria-live="polite">{l.qty}</output>
                      <button type="button" aria-label={`${S.more}: ${l.p.title}`} disabled={l.qty >= maxQty} onClick={() => setQtyOf(l.p, l.qty + 1)}>
                        <Ic name="plus" size={18} />
                      </button>
                    </div>
                    <button type="button" className="adm-ibtn bx-x" aria-label={S.remove(l.p.title)} onClick={() => removeLine(l.p)}>
                      <Ic name="x" size={18} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
          {units.some((u) => u == null) && <p className="adm-err">{S.noPurchaseHint}</p>}
          {mode === "self" && <p className="bx-tip">{S.selfHint(pct)}</p>}
        </section>
      )}

        <section className="bx-sell-find">
          <button type="button" className={`adm-btn ${lines.length ? "adm-btn-line" : "adm-btn-lime"} bx-big`} onClick={() => setScan(true)}>
            <Ic name="scan" size={22} />
            {S.scan}
          </button>
          <div className="bx-sell-q">
            <label className="bx-srch">
              <span className="sr">{S.search}</span>
              <Ic name="search" size={16} />
              <input
                type="search"
                enterKeyHint="search"
                autoComplete="off"
                placeholder={S.search}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setShot(null);
                  if (e.target.value.trim().length < 2) {
                    seq.current++;
                    setFound([]);
                    setLook("idle");
                  }
                }}
              />
            </label>
            <button type="button" className="adm-btn adm-btn-line" onClick={openCamera}>
              <Ic name="cam" size={18} />
              {S.photo}
            </button>
          </div>
          {/* the phone's own camera, for when the app's (photo-camera.tsx) is not allowed. capture: the back camera at once, not the gallery (Dim, 18.11) */}
          <input ref={file} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void onFile(e.target.files?.[0]).finally(() => (e.target.value = ""))} />
          <p className="bx-tip bx-sell-tip">
            <span>{S.photoHint}</span>
            {/* a picture taken before, or a screenshot of the product */}
            <button type="button" className="bx-lnk sm" onClick={() => pickFile(gallery.current)}>
              {S.gallery}
            </button>
          </p>
          <input ref={gallery} type="file" accept="image/*" hidden onChange={(e) => void onFile(e.target.files?.[0]).finally(() => (e.target.value = ""))} />
          {look !== "idle" && (
            <div className={ofPhoto ? "bx-shot" : undefined} aria-busy={look === "photo"}>
              {ofPhoto && (
                <span className="bx-shot-pic">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {shot && <img src={shot} alt="" />}
                  {look === "photo" && <i className="bx-shot-spin" />}
                </span>
              )}
              <p className={look === "shop_down" || look === "not_found" || look === "photo_none" || look === "photo_lost" ? "adm-err" : "adm-meta"} role="status">
                {look === "looking" && S.looking}
                {look === "photo" && S.photoLooking}
                {look === "photo_pick" && S.photoPick}
                {look === "empty" && S.nothing}
                {look === "not_found" && S.notFound}
                {look === "photo_none" && S.photoNone}
                {look === "photo_lost" && S.photoLost}
                {look === "shop_down" && S.shopDown}
              </p>
              {look === "photo" && (
                <button type="button" className="adm-btn adm-btn-line bx-shot-act" onClick={dropPhoto}>
                  {B.cancel}
                </button>
              )}
              {(look === "photo_none" || look === "photo_lost") && (
                <button type="button" className="adm-btn adm-btn-line bx-shot-act" onClick={openCamera}>
                  {S.photoAgain}
                </button>
              )}
              {look === "shop_down" && shot && (
                <button type="button" className="adm-btn adm-btn-line bx-shot-act" onClick={() => void askPhoto(shot)}>
                  {S.photoRetry}
                </button>
              )}
            </div>
          )}
          {found.length > 0 && (
            <ul className="bx-box bx-rows">
              {found.map((p) => {
                const u = unitOf(p, mode);
                return (
                  <li key={`${p.productId}:${p.variant}`}>
                    <button type="button" className="bx-row" onClick={() => choose(p)}>
                      <Thumb src={p.photo} />
                      <span className="txt">
                        <span className="plain">{p.title}</span>
                        <small>{u == null ? S.noPurchase : mode === "self" && p.selfNoPurchase ? S.noPurchaseZero : p.stock == null ? "" : S.stock(p.stock)}</small>
                      </span>
                      <span className="end price">{u == null ? "—" : euroText(u)}</span>
                      <span className="bx-chev">
                        <Ic name="right" size={18} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

      <section className="bx-sec">
        <div className="bx-sec-head">
          <h2 className="bx-ch">{S.today}</h2>
          <Link href="/b/money" className="bx-lnk" prefetch={false}>
            {S.toMoney}
            <Ic name="right" size={16} />
          </Link>
        </div>
        {today.length === 0 && waiting.length === 0 ? (
          <p className="adm-meta">{S.noneToday}</p>
        ) : (
          <ul className="bx-box">
            {waiting.map((p) => (
              <li key={p.ref} className="bx-sale">
                <span className="txt">
                  <Lines lines={p.lines} S={S} />
                  <small>
                    {hm(p.at, tz)} · {B.money.mode[p.mode]}
                    {p.mode === "client" && p.shareCents ? ` · ${S.yours(pct, euroText(p.shareCents))}` : p.mode === "self" ? ` · ${S.selfAt}` : ""}
                  </small>
                  {/* kept on this phone, not lost: amber, not red */}
                  <span className="bx-tag amb">
                    <Ic name="clock" size={12} />
                    {S.waiting}
                  </span>
                </span>
                <span className="end">{euroText(p.totalCents)}</span>
              </li>
            ))}
            {today.map((t) => {
              const can = canUndo(t);
              return (
                <li key={t.ref} className={`bx-sale${t.status === "undone" ? " is-off" : ""}`}>
                  <span className="txt">
                    <Lines lines={t.lines} S={S} />
                    <small>
                      {hm(Date.parse(t.at), tz)} · {B.money.mode[t.mode] ?? t.mode}
                      {t.commissionCents ? ` · ${S.yours(pct, euroText(t.commissionCents))}` : t.mode === "self" ? ` · ${S.selfAt}` : ""}
                      {t.noPurchase ? ` · ${S.noPurchaseZero}` : ""}
                      {t.sync === "test" ? ` · ${S.testSale}` : ""}
                      {t.status === "undone" ? ` · ${S.undone}` : ""}
                    </small>
                    {can && (
                      <span className="bx-undo">
                        <button type="button" className="adm-btn adm-btn-ghost bx-xs" onClick={() => void undo(t.ref)}>
                          {S.undo}
                        </button>
                        {/* the end of the window on the salon's clock: true however long the page stays open */}
                        <span>{S.undoTill(hm(undoEnd(t), tz))}</span>
                      </span>
                    )}
                  </span>
                  <span className="end">{euroText(t.totalCents)}</span>
                </li>
              );
            })}
          </ul>
        )}
        {dayCount > 0 && (
          <div className="bx-sell-foot">
            <span>
              {S.count(dayCount)} · {euroText(dayTotal)}
            </span>
            <span>
              {S.dayShare(pct)}: <b>{euroText(dayShare)}</b>
            </span>
          </div>
        )}
      </section>

      {lines.length > 0 && (
        <div className="bx-sell-bar">
          {ready && (
            <p className="bx-sell-sum">
              <span>{mode === "client" ? S.share(pct) : S.fromMoney}</span>
              <b className={mode === "client" ? "is-ok" : undefined}>{euroText(mode === "client" ? share : total)}</b>
            </p>
          )}
          <button type="button" className="adm-btn adm-btn-lime bx-big" disabled={busy || !ready} onClick={() => void sell()}>
            {lines.length === 1
              ? mode === "client"
                ? S.sellFor(euroText(total))
                : S.takeFor(euroText(total))
              : mode === "client"
                ? S.sellMany(count, euroText(total))
                : S.takeMany(count, euroText(total))}
          </button>
        </div>
      )}

      {scan && <Scanner onCode={(c) => void onCode(c)} onClose={() => setScan(false)} />}
      {cam && (
        <PhotoCamera
          onShot={(d) => void askPhoto(d)}
          onPhoneCamera={() => {
            setCam(false);
            pickFile(file.current);
          }}
          onGallery={() => {
            setCam(false);
            pickFile(gallery.current);
          }}
          onClose={() => setCam(false)}
        />
      )}
    </main>
  );
}

/** A sale's products under «Сегодня»: «Matte Paste × 2», or «2 товара» with each under it. */
function Lines({ lines, S }: { lines: { name: string; qty: number }[]; S: ReturnType<typeof useB>["sell"] }) {
  if (lines.length === 1) return <span className="plain">{lineText(lines[0])}</span>;
  return (
    <>
      <span className="plain">{S.items(lines.reduce((n, l) => n + l.qty, 0))}</span>
      <span className="bx-sale-lines">
        {lines.map((l, i) => (
          <span key={i}>{lineText(l)}</span>
        ))}
      </span>
    </>
  );
}

function Thumb({ src }: { src: string | null }) {
  // the shop's own picture (https only, checked in src/lib/shop.ts); none in the fake shop
  return src ? (
    <img className="bx-thumb" src={src} alt="" loading="lazy" referrerPolicy="no-referrer" />
  ) : (
    <span className="bx-thumb bx-thumb-none" aria-hidden="true">
      <Ic name="bag" size={20} />
    </span>
  );
}
