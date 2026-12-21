/**
 * The client's install line (src/app/[biz]/[locale]/install-offer.tsx):
 * «Не сейчас» lasts HIDE_DAYS, and a phone where Chrome says the app is
 * installed has no line (src/app/b/use-install.ts). Dim, 21.12.2026.
 */
import { describe, expect, it } from "vitest";
import { HIDE_DAYS, stillHidden } from "@/app/[biz]/[locale]/install-offer";
import { appInstalled } from "@/app/b/use-install";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-21T10:00:00Z");

describe("«Не сейчас»", () => {
  it("holds for 30 days from the tap, then the line comes back", () => {
    expect(HIDE_DAYS).toBe(30);
    expect(stillHidden(String(NOW), NOW)).toBe(true);
    expect(stillHidden(String(NOW - 29 * DAY), NOW)).toBe(true);
    expect(stillHidden(String(NOW - 30 * DAY), NOW)).toBe(false);
    expect(stillHidden(String(NOW - 400 * DAY), NOW)).toBe(false);
  });

  it("the old «hidden for good» and anything unreadable count as over", () => {
    expect(stillHidden("1", NOW)).toBe(false);
    expect(stillHidden(null, NOW)).toBe(false);
    expect(stillHidden("", NOW)).toBe(false);
    expect(stillHidden("yes", NOW)).toBe(false);
    // a clock set far ahead when it was tapped: not a hide for years
    expect(stillHidden(String(NOW + 10 * DAY), NOW)).toBe(false);
  });
});

describe("the app already on the phone", () => {
  const nav = (ask?: () => Promise<unknown[]>) => (ask ? ({ getInstalledRelatedApps: ask } as unknown as Navigator) : ({} as Navigator));

  it("Chrome lists it: installed", async () => {
    expect(await appInstalled(nav(async () => [{ platform: "webapp", url: "https://x/ru/manifest.webmanifest" }]))).toBe(true);
  });

  it("Chrome lists none, has no such question, or fails: not known to be installed", async () => {
    expect(await appInstalled(nav(async () => []))).toBe(false);
    expect(await appInstalled(nav())).toBe(false);
    expect(
      await appInstalled(
        nav(async () => {
          throw new Error("InvalidStateError");
        }),
      ),
    ).toBe(false);
  });
});
