"use client";

/**
 * A filter that takes any number of its values (Dim, 19.12.2026: «all
 * filters … should have the option to filter by chosen, so having a
 * checkbox is almost a must»). Nothing ticked is everything.
 *
 *   - `MultiPop`: from 900px, a button that says what is picked («Все
 *     сотрудники», «Renat», «Статус: 2») and opens a menu of ticks. A tick
 *     answers at once; the menu stays open for the next one. «Сбросить» at
 *     its foot when anything is ticked.
 *   - `TickList`: a phone's filter sheet, the same choice as a fieldset of
 *     checkboxes (44px rows), set in the sheet's draft until «Показать».
 *
 * A choice may be a group («Клиенту о визите»): its box ticks or unticks
 * every member at once, and shows a dash while only some are ticked; its
 * members follow it, indented. A group is not a value itself.
 *
 * Its look is the «mp-» block of report-bar.css: the journal's «jr-» ticks,
 * at every width.
 */
import { useEffect, useRef } from "react";
import { CaretIcon, TickIcon } from "../icons";
import { useA } from "../lang";
import { Pop } from "./pop";
import "./report-bar.css";

/** A value to tick, or a group of them (`members`: the values it ticks). */
export type PickOption = { id: string; name: string; members?: readonly string[] };

/** The list with `id` ticked if it was not, and taken off if it was. */
export const toggled = (ids: readonly string[], id: string): string[] => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);

/** A group's box: every member ticked takes them all off; otherwise it ticks the ones missing. */
export const toggledGroup = (ids: readonly string[], members: readonly string[]): string[] =>
  members.every((m) => ids.includes(m)) ? ids.filter((x) => !members.includes(x)) : [...ids, ...members.filter((m) => !ids.includes(m))];

/** How a group's box stands: all its members ticked, some, or none. */
const groupState = (ids: readonly string[], members: readonly string[]): "on" | "some" | "off" => {
  const n = members.filter((m) => ids.includes(m)).length;
  return n === 0 ? "off" : n === members.length ? "on" : "some";
};

/**
 * What the button says: `all` with nothing ticked, the one value's own name,
 * or «Статус: 2» (`label` and how many) for more.
 */
export function pickedWord(label: string, all: string, picked: readonly string[], options: readonly PickOption[]): string {
  if (picked.length === 0) return all;
  if (picked.length === 1) return options.find((o) => o.id === picked[0] && !o.members)?.name ?? `${label}: 1`;
  return `${label}: ${picked.length}`;
}

/** Each option once in the order drawn: a group, then its members under it. */
function rows(options: readonly PickOption[]) {
  return options.map((o) => ({ o, sub: !o.members && options.some((g) => g.members?.includes(o.id)) }));
}

export function MultiPop({
  name,
  label,
  all,
  picked,
  options,
  onChange,
  place = "left",
  className,
  word: own,
}: {
  /** the menu's name, and the button's when its words do not say it */
  name: string;
  /** the filter's word for a count: «Статус» → «Статус: 2» */
  label: string;
  /** what the button says with nothing ticked: «Все сотрудники» */
  all: string;
  picked: readonly string[];
  options: readonly PickOption[];
  onChange: (next: string[]) => void;
  place?: "left" | "up";
  className?: string;
  /** the button's words, when the page already has its own («Сотрудников выбрано: 2»); else `pickedWord` */
  word?: string;
}) {
  const A = useA();
  const word = own ?? pickedWord(label, all, picked, options);
  return (
    <span className="mp">
      <Pop
        kind="menu"
        name={name}
        label={word === all ? undefined : word.startsWith(`${name}:`) ? word : `${name}: ${word}`}
        place={place}
        className={`mp-btn${picked.length > 0 ? " is-set" : ""}${className ? ` ${className}` : ""}`}
        button={
          <>
            <span>{word}</span>
            <CaretIcon size={10} />
          </>
        }
      >
        {() => (
          <>
            {rows(options).map(({ o, sub }) => {
              const state = o.members ? groupState(picked, o.members) : picked.includes(o.id) ? "on" : "off";
              return (
                <button
                  key={o.id}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={state === "some" ? "mixed" : state === "on"}
                  className={`jr-item${o.members ? " mp-group" : ""}${sub ? " mp-sub" : ""}`}
                  onClick={() => onChange(o.members ? toggledGroup(picked, o.members) : toggled(picked, o.id))}
                >
                  <span className={`jr-box${state === "on" ? " is-on" : state === "some" ? " is-some" : ""}`}>
                    <TickIcon size={10} />
                  </span>
                  <span>{o.name}</span>
                </button>
              );
            })}
            {picked.length > 0 && (
              <button type="button" role="menuitem" className="jr-item mp-clear" onClick={() => onChange([])}>
                <span>{A.listBar.clear}</span>
              </button>
            )}
          </>
        )}
      </Pop>
    </span>
  );
}

/** A checkbox that can show «some»: a group's box on a phone. */
function GroupBox({ state, onChange }: { state: "on" | "some" | "off"; onChange: () => void }) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = state === "some";
  }, [state]);
  return <input ref={box} type="checkbox" checked={state === "on"} aria-checked={state === "some" ? "mixed" : state === "on"} onChange={onChange} />;
}

/** The same choice in a phone's filter sheet: a fieldset of checkboxes. */
export function TickList({ legend, picked, options, onChange }: { legend: string; picked: readonly string[]; options: readonly PickOption[]; onChange: (next: string[]) => void }) {
  return (
    <fieldset className="mp-list">
      <legend>{legend}</legend>
      {rows(options).map(({ o, sub }) => (
        <label key={o.id} className={`adm-check${o.members ? " mp-group" : ""}${sub ? " mp-sub" : ""}`}>
          {o.members ? (
            <GroupBox state={groupState(picked, o.members)} onChange={() => onChange(toggledGroup(picked, o.members!))} />
          ) : (
            <input type="checkbox" checked={picked.includes(o.id)} onChange={() => onChange(toggled(picked, o.id))} />
          )}
          <span>{o.name}</span>
        </label>
      ))}
    </fieldset>
  );
}
