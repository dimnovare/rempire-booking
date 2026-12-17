/**
 * «Найти раздел» on a phone's «Ещё» (round 22, board 18): which of the pages
 * a login may open match what is typed. A page matches when its name or its
 * group holds the typed text anywhere, whatever the case, with ё read as е
 * («счёт» finds «Счета» and every page of it). The pages are the login's own
 * list (more/find-list.ts, by the same rights that draw the tiles): nothing
 * here asks the server.
 *
 * No database and no Next.js: the page in the browser and the tests use it.
 */

/** A page as the search sees it: its name and the group it is in («Счета», «вкладка внизу»). */
export type Findable = { name: string; group: string };

/** Where the typed text is in a name or a group: [from, to), or null. */
export type Span = [number, number] | null;

export type FindHit<T extends Findable> = { page: T; name: Span; group: Span };

/**
 * A text as it is compared: lower case, ё as е. Letter for letter the same
 * length as the text it came from, so a place found in it is the same place
 * in the text as shown.
 */
export function findKey(s: string): string {
  const low = s.toLocaleLowerCase("ru");
  // a letter whose lower case is longer (none in our three languages) keeps the text as it was
  return (low.length === s.length ? low : s).replace(/ё/g, "е").replace(/Ё/g, "Е");
}

/** What was typed, as it is looked for: trimmed, its spaces one each. Empty: nothing is looked for. */
export function findQuery(q: string): string {
  return findKey(q.trim().replace(/\s+/g, " "));
}

const spanOf = (text: string, key: string): Span => {
  const at = findKey(text).indexOf(key);
  return at < 0 ? null : [at, at + key.length];
};

/**
 * The pages whose name or group holds `q`, in the list's own order, those
 * found by their name before those found by their group alone. An empty
 * question finds nothing (the page shows its tiles then).
 */
export function findPages<T extends Findable>(pages: readonly T[], q: string): FindHit<T>[] {
  const key = findQuery(q);
  if (!key) return [];
  const hits: FindHit<T>[] = [];
  for (const page of pages) {
    const name = spanOf(page.name, key);
    const group = spanOf(page.group, key);
    if (name || group) hits.push({ page, name, group });
  }
  return [...hits.filter((h) => h.name), ...hits.filter((h) => !h.name)];
}
