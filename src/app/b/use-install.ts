"use client";

/**
 * Where the app runs: iPhone or Android, in the browser or installed
 * (display-mode standalone), and Chrome's own install prompt when it offers
 * one (beforeinstallprompt, Android). Safari has no prompt: the guide shows
 * the Share steps instead.
 *
 * installed: Chrome on Android says whether this site's own app is already on
 * the phone (getInstalledRelatedApps, the manifest's related_applications),
 * and then never offers its prompt; the client's install line hides
 * (Dim, 21.12.2026). Elsewhere it stays false: unknown.
 *
 * added: this very page saw the install (appinstalled). The page itself is
 * still in the browser, and Android may need some seconds more to finish.
 */
import { useCallback, useEffect, useState } from "react";

type Prompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

export type Platform = "ios" | "android" | "other";

// Chrome fires the event once, early, maybe before this page's code runs: keep it
let saved: Prompt | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    saved = e as Prompt;
  });
}

export function detectPlatform(ua: string, touchPoints = 0): Platform {
  if (/iPhone|iPad|iPod/.test(ua)) return "ios";
  // iPadOS says «Macintosh» but has touch
  if (/Macintosh/.test(ua) && touchPoints > 1) return "ios";
  if (/Android/.test(ua)) return "android";
  return "other";
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

/** Whether this site's own app is installed, as far as the browser tells (Chrome on Android); false when it does not say. */
export async function appInstalled(nav: Navigator = navigator): Promise<boolean> {
  const ask = (nav as Navigator & { getInstalledRelatedApps?: () => Promise<unknown[]> }).getInstalledRelatedApps;
  if (typeof ask !== "function") return false;
  try {
    const apps = await ask.call(nav);
    return Array.isArray(apps) && apps.length > 0;
  } catch {
    return false;
  }
}

export function useInstall() {
  const [platform, setPlatform] = useState<Platform>("other");
  const [standalone, setStandalone] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [added, setAdded] = useState(false);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  useEffect(() => {
    let live = true;
    setPlatform(detectPlatform(navigator.userAgent, navigator.maxTouchPoints));
    setStandalone(isStandalone());
    setPrompt(saved);
    void appInstalled().then((yes) => {
      if (live && yes) setInstalled(true);
    });
    const onPrompt = (e: Event) => {
      e.preventDefault();
      saved = e as Prompt;
      setPrompt(saved);
    };
    const onInstalled = () => {
      saved = null;
      setPrompt(null);
      setStandalone(true);
      setAdded(true);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      live = false;
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);
  const install = useCallback(async () => {
    if (!prompt) return;
    await prompt.prompt();
    await prompt.userChoice.catch(() => null);
    saved = null;
    setPrompt(null);
  }, [prompt]);
  return { platform, standalone, installed, added, prompt, install };
}
