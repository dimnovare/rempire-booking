/**
 * «Найти раздел» on a phone's «Ещё» (round 22, board 18; forgiving since
 * Dim's review): which of the pages a login may open answer what is typed.
 *
 * What is typed and every text it is held against are read the same way:
 * lower case, ё as е, õ ä ö ü š ž as o a o u s z, any punctuation as a
 * space, the spaces one each. Then, best first:
 *
 *   1. the name is what was typed, or starts with it;
 *   2. a word of the name starts with it (each word typed starts a word);
 *   3. the name holds it inside a word (3 letters or more);
 *   4. the group holds it («Счета» finds every page of «Счета»).
 *
 * These are found directly. What follows is a guess, shown apart, under
 * «Возможно, вы искали», with what led to it:
 *
 *   5. one of the page's own words (more-synonyms.ts: «деньги», «смс»…);
 *   6. its name, or its group, in one of the other two languages
 *      («Settings», «Seaded»);
 *   7. the same keys on the other keyboard: «cxtn» is «счет»,
 *      «yfcnhjqrb» «настройки», and back (said once for all, `layout`);
 *   8. a slip of the finger: a word of 4 to 6 letters one letter off, of 7
 *      or more two off (a letter wrong, missing, extra, or two swapped),
 *      against a whole word or its start («счот», «клеинты»); only when no
 *      name answers directly, so a word found as it is typed brings no
 *      near-misses of other words with it.
 *
 * Under 3 letters only the starts of words count: no guesses, and nothing
 * offered when nothing answers. At most FIND_MAX pages, the direct ones
 * first. When nothing answers 3 letters or more, the pages nearest to what
 * was typed are offered instead: not guesses, so not shown as such.
 *
 * The pages are the login's own list (more/find-list.ts, by the same rights
 * that draw the tiles): nothing here asks the server, and nothing outside
 * the list is ever offered. No database and no Next.js: the page in the
 * browser and the tests use it.
 */

/**
 * A page as the search sees it: its name and the group it is in («Счета»,
 * «вкладка внизу»); its name and group in the other languages; its own words.
 */
export type Findable = { name: string; group: string; alts?: readonly string[]; altGroups?: readonly string[]; words?: readonly string[] };

/** Where the typed text is in a name or a group, as shown: [from, to), or null. */
export type Span = [number, number] | null;

/** How a page was found: directly by its name or its group, or by a guess. */
export type FindWhy = "name" | "group" | "word" | "lang" | "layout" | "typo";

export type FindHit<T extends Findable> = {
  page: T;
  name: Span;
  group: Span;
  why: FindWhy;
  /** what led to a guess, as it is shown beside it: the word, the other name (the other keyboard is said once, `FindResult.layout`) */
  note?: string;
};

export type FindResult<T extends Findable> = {
  /** found by the name or the group */
  direct: FindHit<T>[];
  /** the guesses; when `direct` is empty and nothing was guessed either, the nearest pages (`near`) */
  maybe: FindHit<T>[];
  /** `maybe` holds no guesses but the pages nearest to what was typed */
  near: boolean;
  /** what the other keyboard reads, when a guess came from it («cxtn» → «счет»): said once, above the guesses */
  layout?: string;
};

/** How many pages an answer shows at most. */
export const FIND_MAX = 8;
/** How many pages are offered when nothing answers. */
export const FIND_NEAR = 4;

/* ---------------------------------------------------------------- reading */

const FOLD: Record<string, string> = { ё: "е", õ: "o", ä: "a", ö: "o", ü: "u", š: "s", ž: "z" };
const LETTER = /[\p{L}\p{N}]/u;

/**
 * A text as it is compared, with where each of its letters was in the text
 * as shown: lower case, ё as е, the Estonian letters as plain ones,
 * punctuation as a space, no space twice, none at the ends.
 */
export function readText(s: string): { key: string; at: number[] } {
  let key = "";
  const at: number[] = [];
  const low = s.toLocaleLowerCase("ru");
  // a letter whose lower case is longer (none in our three languages) is compared as it is
  const text = low.length === s.length ? low : s;
  for (let i = 0; i < text.length; i++) {
    const c = FOLD[text[i]] ?? text[i];
    if (LETTER.test(c)) {
      key += c;
      at.push(i);
    } else if (key && !key.endsWith(" ")) {
      key += " ";
      at.push(i);
    }
  }
  if (key.endsWith(" ")) {
    key = key.slice(0, -1);
    at.pop();
  }
  return { key, at };
}

/** What was typed, as it is looked for. Empty: nothing is looked for. */
export function findQuery(q: string): string {
  return readText(q).key;
}

/** The same keys on the other keyboard: Latin to Russian (Estonian letters too), Russian to Latin. */
const EN_KEYS = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
const RU_KEYS = "йцукенгшщзхъфывапролджэячсмитьбюё";
const TO_RU = new Map<string, string>([...EN_KEYS].map((c, i) => [c, RU_KEYS[i]]));
// the Estonian keyboard has õ ü ö ä where the Russian one has х ъ ж э
for (const [et, ru] of [["õ", "х"], ["ü", "ъ"], ["ö", "ж"], ["ä", "э"]] as const) TO_RU.set(et, ru);
const TO_EN = new Map<string, string>([...RU_KEYS].map((c, i) => [c, EN_KEYS[i]]));

/** What was typed, read as if the keyboard had been the other one; null when that changes nothing. */
export function otherLayout(q: string): string | null {
  const low = q.toLocaleLowerCase("ru");
  const latin = /[a-z]/.test(low);
  const cyr = /[а-яё]/.test(low);
  if (!latin && !cyr && !/[õüöä]/.test(low)) return null;
  let out = "";
  for (const c of low) out += (cyr && !latin ? TO_EN.get(c) : TO_RU.get(c)) ?? c;
  return out === low ? null : out;
}

/**
 * How many letters apart two words are: one wrong, missing or extra, or two
 * side by side swapped, each count one (optimal string alignment). Stops at
 * `most + 1`.
 */
export function editDistance(a: string, b: string, most = Infinity): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  const prev2 = new Array<number>(b.length + 1).fill(0);
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2] + 1);
      cur.push(d);
      low = Math.min(low, d);
    }
    if (low > most) return most + 1;
    for (let j = 0; j <= b.length; j++) prev2[j] = prev[j];
    prev = cur;
  }
  return prev[b.length];
}

/** How far a word typed may be from a word it means: none under 4 letters, one to 6, two from 7. */
export const slipOf = (word: string) => (word.length < 4 ? 0 : word.length < 7 ? 1 : 2);

/** How far a word typed is from a word, or from its start when the word is longer: what a slip is measured by. */
function slipTo(typed: string, word: string, most: number): number {
  const whole = editDistance(typed, word, most);
  if (word.length <= typed.length) return whole;
  return Math.min(whole, editDistance(typed, word.slice(0, typed.length), most));
}

/* ---------------------------------------------------------------- matching */

/** A span of the compared text, as a span of the text shown. */
const shown = (at: number[], from: number, len: number): Span => [at[from], at[from + len - 1] + 1];

/**
 * How well a text answers a question, 0 best: 0 it is the question, 1 it
 * starts with it, 2 a word of it does (or each word asked starts a word of
 * it), 3 it holds it inside a word (3 letters or more); with where. Null: it
 * does not answer.
 */
function direct(text: string, q: string): { rank: number; span: Span } | null {
  const { key, at } = readText(text);
  if (!key) return null;
  if (key === q) return { rank: 0, span: shown(at, 0, q.length) };
  if (key.startsWith(q)) return { rank: 1, span: shown(at, 0, q.length) };
  const word = key.indexOf(` ${q}`);
  if (word >= 0) return { rank: 2, span: shown(at, word + 1, q.length) };
  const asked = q.split(" ");
  if (asked.length > 1) {
    const words = key.split(" ");
    const left = [...words];
    let all = true;
    for (const w of asked) {
      const i = left.findIndex((x) => x.startsWith(w));
      if (i < 0) {
        all = false;
        break;
      }
      left.splice(i, 1);
    }
    if (all) {
      const first = key.split(" ").findIndex((x) => x.startsWith(asked[0]));
      const from = words.slice(0, first).reduce((n, x) => n + x.length + 1, 0);
      return { rank: 2, span: shown(at, from, asked[0].length) };
    }
  }
  if (q.length >= 3) {
    const inside = key.indexOf(q);
    if (inside >= 0) return { rank: 3, span: shown(at, inside, q.length) };
  }
  return null;
}

/** One of a page's own words answers: the question starts it (3 letters or more), is it, or holds it whole. */
function byWord(words: readonly string[], q: string): string | null {
  let best: string | null = null;
  for (const w of words) {
    const k = findQuery(w);
    if (!k) continue;
    if (k === q) return w;
    if (best) continue;
    if (q.length >= 3 && (k.startsWith(q) || k.split(" ").some((x) => x.startsWith(q)))) best = w;
    else if (k.length >= 3 && ` ${q} `.includes(` ${k} `)) best = w;
  }
  return best;
}

/** Each word asked is a slip from a word of the texts (a short one starts one): how far, summed; null if one is not. */
function bySlip(texts: readonly string[], q: string): number | null {
  const words = texts.flatMap((t) => findQuery(t).split(" ")).filter(Boolean);
  let sum = 0;
  let any = false;
  for (const typed of q.split(" ")) {
    const most = slipOf(typed);
    let best = Infinity;
    for (const w of words) {
      if (w.startsWith(typed)) {
        best = 0;
        break;
      }
      if (most) best = Math.min(best, slipTo(typed, w, most));
    }
    if (best > most) return null;
    if (most) any = true;
    sum += best;
  }
  // a question of short words only is no slip: those are starts of words, found directly or not at all
  return any ? sum : null;
}

/**
 * The pages that answer `q`, best first: those found directly (by the name,
 * then the group) and the guesses apart. An empty question finds nothing
 * (the page shows its tiles then).
 */
export function findPages<T extends Findable>(pages: readonly T[], typed: string): FindResult<T> {
  const q = findQuery(typed);
  if (!q) return { direct: [], maybe: [], near: false };
  type Scored = FindHit<T> & { rank: number; order: number };
  const best = new Map<T, Scored>();
  const offer = (h: Scored) => {
    const had = best.get(h.page);
    if (!had || h.rank < had.rank) best.set(h.page, h);
  };
  const guessing = q.length >= 3;
  const layout = guessing ? otherLayout(typed.trim()) : null;
  const lq = layout ? findQuery(layout) : "";

  pages.forEach((page, order) => {
    // 1–4: the name, then the group
    const n = direct(page.name, q);
    if (n) offer({ page, name: n.span, group: null, why: "name", rank: n.rank, order });
    const g = direct(page.group, q);
    if (g) offer({ page, name: null, group: g.span, why: "group", rank: 10 + g.rank, order });
    if (!guessing) return;
    // 5: its own words
    const w = byWord(page.words ?? [], q);
    if (w) offer({ page, name: null, group: null, why: "word", note: w, rank: 20, order });
    // 6: its name in the other languages
    for (const alt of page.alts ?? []) {
      const a = direct(alt, q);
      if (a) offer({ page, name: null, group: null, why: "lang", note: alt, rank: 30 + a.rank, order });
    }
    for (const alt of page.altGroups ?? []) if (direct(alt, q)) offer({ page, name: null, group: null, why: "lang", note: alt, rank: 38, order });
    // 7: the other keyboard, read every way above
    if (lq) {
      const ln = direct(page.name, lq);
      if (ln) offer({ page, name: ln.span, group: null, why: "layout", rank: 40 + ln.rank, order });
      // the word or the other name it found, unless that is just what the other keyboard reads
      const plus = (w: string) => (findQuery(w) === lq ? {} : { note: w });
      const lw = byWord(page.words ?? [], lq);
      if (lw) offer({ page, name: null, group: null, why: "layout", ...plus(lw), rank: 45, order });
      for (const alt of page.alts ?? []) if (direct(alt, lq)) offer({ page, name: null, group: null, why: "layout", ...plus(alt), rank: 46, order });
      const lg = direct(page.group, lq);
      if (lg) offer({ page, name: null, group: lg.span, why: "layout", rank: 48, order });
    }
    // 8: a slip, in the name, the other names, the words; the group last
    const s = bySlip([page.name, ...(page.alts ?? [])], q);
    if (s !== null) offer({ page, name: null, group: null, why: "typo", rank: 50 + s, order });
    const sw = bySlip(page.words ?? [], q);
    if (sw !== null) offer({ page, name: null, group: null, why: "typo", rank: 55 + sw, order });
    const sg = bySlip([page.group], q);
    if (sg !== null) offer({ page, name: null, group: null, why: "typo", rank: 60 + sg, order });
  });

  const all = [...best.values()].sort((a, b) => a.rank - b.rank || a.order - b.order);
  const strip = ({ rank: _r, order: _o, ...h }: Scored): FindHit<T> => h;
  const found = all.filter((h) => h.why === "name" || h.why === "group").slice(0, FIND_MAX);
  const byName = found.some((h) => h.why === "name");
  const guessed = all.filter((h) => h.why !== "name" && h.why !== "group" && !(byName && h.why === "typo")).slice(0, Math.max(0, FIND_MAX - found.length));
  if (found.length || guessed.length || !guessing) {
    const out: FindResult<T> = { direct: found.map(strip), maybe: guessed.map(strip), near: false };
    if (layout && guessed.some((h) => h.why === "layout")) out.layout = layout;
    return out;
  }
  return { direct: [], maybe: nearest(pages, q), near: true };
}

/** Nothing answers: the pages whose words are nearest to what was typed, the list's order between equals. */
function nearest<T extends Findable>(pages: readonly T[], q: string): FindHit<T>[] {
  const typed = q.replace(/ /g, "");
  const scored = pages.map((page, order) => {
    const words = [page.name, ...(page.alts ?? []), ...(page.words ?? [])].flatMap((t) => findQuery(t).split(" ")).filter(Boolean);
    let d = Infinity;
    for (const w of words) d = Math.min(d, slipTo(typed, w, typed.length) / Math.max(typed.length, 1));
    return { page, d, order };
  });
  scored.sort((a, b) => a.d - b.d || a.order - b.order);
  return scored.slice(0, FIND_NEAR).map(({ page }) => ({ page, name: null, group: null, why: "typo" as const }));
}
