import { describe, expect, it } from "vitest";
import { FRAME_ANCESTORS, windowAncestors, windowSites } from "@/lib/frame-policy";

// docs/booking-window.md: who may open the booking in a window over their own page
describe("the websites that may show the booking window", () => {
  it("nobody until they are named", () => {
    expect(windowSites({})).toEqual([]);
    expect(windowAncestors([])).toBe(FRAME_ANCESTORS);
  });
  it("https origins only: no wildcard, no path, no http, no bare word", () => {
    expect(windowSites({ BOOKING_WINDOW_SITES: "https://rempire.ee, https://www.rempire.ee ,*,https://*.ee,http://rempire.ee,https://a.ee/x,'none',https://localhost" })).toEqual(["https://rempire.ee", "https://www.rempire.ee"]);
    expect(windowAncestors(["https://rempire.ee"])).toBe("frame-ancestors 'self' https://rempire.ee");
  });
});
