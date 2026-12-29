/** How much room a visit has, and where one dragged over the grid lands (src/app/admin/(app)/visit-room.ts). */
import { describe, expect, it } from "vitest";
import { edgePull, landAt, roomAt } from "@/app/admin/(app)/visit-room";
import { usualLength } from "@/lib/visit-length";

const MIN = 60_000;
const at = (hm: string) => (Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3))) * MIN;
const NIGHT = 24 * 60 * MIN;
const busy = (from: string, to: string, name: string | null = "Test Client") => ({ from: at(from), to: at(to), name });

describe("the room after a visit's start", () => {
  it("is up to the next visit, whatever the order they come in", () => {
    expect(roomAt(at("16:00"), [busy("18:00", "19:00"), busy("17:15", "18:00"), busy("15:00", "16:00")], NIGHT)).toEqual({ max: 75, next: at("17:15"), taken: false });
  });
  it("leaves the minutes his services keep free after them", () => {
    expect(roomAt(at("16:00"), [busy("17:15", "18:00")], NIGHT, 10).max).toBe(65);
  });
  it("is not stopped by a break, which only asks, nor by a visit of the next day", () => {
    const tomorrow = { from: NIGHT + at("10:00"), to: NIGHT + at("11:00"), name: "Test Client" };
    expect(roomAt(at("16:00"), [busy("16:30", "17:00", null), tomorrow], NIGHT)).toEqual({ max: 480, next: null, taken: false });
  });
  it("is never longer than a visit may be, and none inside another visit", () => {
    expect(roomAt(at("08:00"), [], NIGHT).max).toBe(720);
    expect(roomAt(at("16:30"), [busy("16:00", "17:00")], NIGHT)).toMatchObject({ max: 0, taken: true });
    expect(roomAt(at("17:00"), [busy("16:00", "17:00")], NIGHT)).toMatchObject({ max: 420, taken: false });
  });
});

describe("where a dragged visit lands", () => {
  const day = [
    [600, 660],
    [720, 780],
  ] as const;
  it("under the mouse where it fits", () => {
    expect(landAt(660, 60, day)).toBe(660);
    expect(landAt(800, 60, day)).toBe(800);
    expect(landAt(800, 60, [])).toBe(800);
  });
  it("else right before or after the visit in its way, the nearer of the two", () => {
    expect(landAt(690, 45, day)).toBe(675);
    expect(landAt(765, 45, day)).toBe(780);
    expect(landAt(590, 45, day)).toBe(555);
  });
  it("nowhere when there is no room near", () => {
    expect(landAt(690, 90, [[600, 660], [720, 1000]], 30)).toBeNull();
    // not over midnight either
    expect(landAt(1430, 60, [], 30)).toBeNull();
    expect(landAt(-20, 60, [], 10)).toBeNull();
  });
});

describe("the grid under a carried visit", () => {
  // the finger at 100…600 of the screen; the zones are 56px at either end
  it("stands still while the finger is away from its ends", () => {
    for (const p of [156, 300, 544]) expect(edgePull(p, 100, 600)).toBe(0);
  });
  it("runs towards the end the finger is at, faster the nearer it is, and no faster past it", () => {
    expect(edgePull(128, 100, 600)).toBe(-0.5);
    expect(edgePull(572, 100, 600)).toBe(0.5);
    expect(edgePull(100, 100, 600)).toBe(-1);
    expect(edgePull(20, 100, 600)).toBe(-1);
    expect(edgePull(900, 100, 600)).toBe(1);
  });
  it("still has a still middle on a very low screen", () => {
    expect(edgePull(140, 100, 180)).toBe(0);
    expect(edgePull(105, 100, 180)).toBeLessThan(0);
  });
});

describe("the length nobody says", () => {
  const o = { now: 45, kept: 45, next: 45, services: false, staff: false };
  it("stays in a move, follows other services, and is another barber's own only where it was the usual one", () => {
    expect(usualLength(o)).toBe(45);
    expect(usualLength({ ...o, now: 90 })).toBe(90);
    expect(usualLength({ ...o, next: 75, services: true })).toBe(75);
    expect(usualLength({ ...o, now: 90, next: 75, services: true })).toBe(120);
    expect(usualLength({ ...o, next: 60, staff: true })).toBe(60);
    expect(usualLength({ ...o, now: 90, next: 60, staff: true })).toBe(90);
  });
});
