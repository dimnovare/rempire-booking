import { describe, expect, it } from "vitest";
import { pickedWord, toggled, toggledGroup } from "@/app/admin/(app)/multi-pick";
import { listParam, listValue } from "@/lib/list-param";

describe("a filter of ticks (Dim 19.12.2026: any number of values)", () => {
  const opts = [
    { id: "g", name: "Группа", members: ["a", "b"] },
    { id: "a", name: "Альфа" },
    { id: "b", name: "Бета" },
    { id: "c", name: "Гамма" },
  ];

  it("a tick goes on, and off again", () => {
    expect(toggled([], "a")).toEqual(["a"]);
    expect(toggled(["a", "c"], "a")).toEqual(["c"]);
  });

  it("a group ticks the members missing, and all off when every one was ticked", () => {
    expect(toggledGroup(["c"], ["a", "b"])).toEqual(["c", "a", "b"]);
    expect(toggledGroup(["a"], ["a", "b"])).toEqual(["a", "b"]);
    expect(toggledGroup(["a", "b", "c"], ["a", "b"])).toEqual(["c"]);
  });

  it("the button says all, the one value's name, or the label and how many", () => {
    expect(pickedWord("Статус", "Все", [], opts)).toBe("Все");
    expect(pickedWord("Статус", "Все", ["b"], opts)).toBe("Бета");
    expect(pickedWord("Статус", "Все", ["a", "c"], opts)).toBe("Статус: 2");
    expect(pickedWord("Статус", "Все", ["gone"], opts)).toBe("Статус: 1");
  });
});

describe("several values in an address", () => {
  it("reads commas and a repeated name, each once, blanks dropped", () => {
    expect(listParam("overdue,issued")).toEqual(["overdue", "issued"]);
    expect(listParam(["a", "b,a", " ", "c"])).toEqual(["a", "b", "c"]);
    expect(listParam("overdue")).toEqual(["overdue"]);
    expect(listParam(undefined)).toEqual([]);
    expect(listParam(5)).toEqual([]);
  });

  it("keeps at most the limit", () => {
    expect(listParam("a,b,c,d", 2)).toEqual(["a", "b"]);
  });

  it("writes them comma-joined, or nothing", () => {
    expect(listValue(["a", "b"])).toBe("a,b");
    expect(listValue([])).toBeNull();
  });
});
