/**
 * This browser and its notifications, for the client pages (docs/client-app.md):
 * can it have them, is it on already, and turning it on. The same worker
 * (public/sw.js) and keys as the staff app's; which visits it hears of is the
 * server's to say (src/lib/client-push.ts).
 */
import { detectPlatform, isStandalone } from "@/app/b/use-install";

const SW = "/sw.js";

/** The VAPID public key (base64url) as the bytes subscribe() wants. */
function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const raw = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => !!a && a.byteLength === b.byteLength && new Uint8Array(a).every((x, i) => x === b[i]);

/** «ios»: an iPhone's browser, where only the app on the home screen gets notifications; «none»: a browser without them. */
export type PushEnv = "ios" | "none" | "ok";
export function pushEnv(): PushEnv {
  if (detectPlatform(navigator.userAgent, navigator.maxTouchPoints) === "ios" && !isStandalone()) return "ios";
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window ? "ok" : "none";
}

export function deviceLabel(): string {
  const ua = navigator.userAgent;
  const p = detectPlatform(ua, navigator.maxTouchPoints);
  return p === "ios" ? (/iPad/.test(ua) ? "iPad" : "iPhone") : p === "android" ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "";
}

/** The subscription this browser has already, allowed and all; null when it is not on. Asks nobody. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushEnv() !== "ok" || Notification.permission !== "granted") return null;
  const reg = await navigator.serviceWorker.getRegistration("/");
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** Turn it on: the phone's question, the worker, the subscription. «denied» when he (or the browser before him) said no. */
export async function subscribePhone(publicKey: string): Promise<PushSubscription | "denied"> {
  if ((await Notification.requestPermission()) !== "granted") return "denied";
  await navigator.serviceWorker.register(SW, { scope: "/", updateViaCache: "none" });
  const reg = (await navigator.serviceWorker.getRegistration("/")) ?? (await navigator.serviceWorker.ready);
  // the worker must be running before the phone can subscribe
  if (!reg.active)
    await new Promise<void>((done) => {
      const w = reg.installing ?? reg.waiting;
      if (!w) return done();
      w.addEventListener("statechange", () => w.state === "activated" && done());
      setTimeout(done, 5000);
    });
  const key = keyBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  // made with other keys (they were replaced): start again
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  return sub ?? reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

/** One JSON request of ours; `ok` false for any refusal and for no network. */
export async function send(url: string, method: "POST" | "PUT" | "PATCH", body: unknown, headers: Record<string, string> = {}): Promise<{ ok: boolean; status: number; json: Record<string, unknown> }> {
  try {
    const r = await fetch(url, { method, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), cache: "no-store" });
    return { ok: r.ok, status: r.status, json: ((await r.json().catch(() => null)) ?? {}) as Record<string, unknown> };
  } catch {
    return { ok: false, status: 0, json: {} };
  }
}
