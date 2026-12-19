/**
 * «Запросы»' filter (requests-view.tsx, requestsPicked): the barbers and the
 * kinds, any number of each (Dim, 19.12.2026); none picked is every request,
 * and a barber and a kind together narrow it. Pure: no database.
 */
import { describe, expect, it } from "vitest";
import { requestKind, requestsPicked, type RequestKind, type RequestWhat } from "@/lib/barber/request-words";

const off = (offKind: "block" | "vacation" | "sick"): RequestWhat => ({ kind: "time_off", action: "add", offKind, from: 0, to: 1 });
const ROWS: { id: string; staffId: string; what: RequestWhat }[] = [
  { id: "a", staffId: "s1", what: off("vacation") },
  { id: "b", staffId: "s1", what: off("block") },
  { id: "c", staffId: "s2", what: { kind: "hours", days: {} } },
  { id: "d", staffId: "s3", what: { kind: "price", serviceId: "x", service: {}, fromCents: 4500, toCents: 5000, fromMin: 30, toMin: 30 } },
  { id: "e", staffId: "s2", what: off("sick") },
  { id: "f", staffId: "s3", what: { kind: "special", action: "add", from: 0, to: 1, extraCents: 500 } },
];
const ids = (staff: string[], kinds: RequestKind[] = []) => requestsPicked(ROWS, staff, kinds).map((r) => r.id);

describe("«Запросы»: the barbers and the kinds", () => {
  it("names each request's chip: vacation and sick days are «off», a break its own", () => {
    expect(ROWS.map((r) => requestKind(r.what))).toEqual(["off", "break", "hours", "price", "off", "special"]);
  });

  it("nothing picked is every request", () => {
    expect(ids([])).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("two barbers: either one's; two kinds: either kind", () => {
    expect(ids(["s1", "s3"])).toEqual(["a", "b", "d", "f"]);
    expect(ids([], ["break", "price"])).toEqual(["b", "d"]);
    expect(ids([], ["off"])).toEqual(["a", "e"]);
  });

  it("a barber and a kind together: both", () => {
    expect(ids(["s2"], ["off"])).toEqual(["e"]);
    expect(ids(["s1", "s2"], ["off", "hours"])).toEqual(["a", "c", "e"]);
    // a barber with nothing of that kind, or one not in the list: nothing of his
    expect(ids(["s3"], ["off"])).toEqual([]);
    expect(ids(["gone"])).toEqual([]);
  });
});
