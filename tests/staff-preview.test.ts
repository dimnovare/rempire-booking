/** A pasted link to the staff address shows the app's name and a picture (Dim, 30.12.2026). */
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { isOgCard } from "@/lib/og-cards";
import { staffPreview } from "@/lib/staff-preview";

afterEach(() => vi.unstubAllEnvs());

it("is built on the staff address, with a card that exists", () => {
  vi.stubEnv("SITE_URL", "https://booking.example.com");
  vi.stubEnv("STAFF_URL", "https://staff.example.com");
  const m = staffPreview();
  expect(m.metadataBase.origin).toBe("https://staff.example.com");
  expect(m.openGraph.title).toBe("REMPIRE Team");
  expect(isOgCard(m.openGraph.images[0].url.split("/").at(-1)!)).toBe(true);
  expect(m.twitter.images).toEqual([m.openGraph.images[0].url]);
});

it.each(["b", "admin"])("/%s carries it, and stays closed to search engines", (half) => {
  const src = readFileSync(new URL(`../src/app/${half}/layout.tsx`, import.meta.url), "utf8");
  expect(src).toContain("...staffPreview()");
  expect(src).toContain("robots: { index: false, follow: false");
});
