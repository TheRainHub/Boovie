import type { BookRecord, ProgressRecord } from "../storage/types";

/**
 * The library as the reader sees it: one entry per book, whether it is on the device as a text, an audiobook or
 * both (`companionId`). Everything here is plain data, checked by scripts/test-works.ts.
 */

export type WorkStatus = "new" | "going" | "done";
export type WorkSort = "recent" | "added" | "title" | "author";

export interface Work {
  /** Id of the text if there is one, else of the audiobook. */
  id: string;
  text?: BookRecord;
  audio?: BookRecord;
  /** The edition whose title and cover are shown: the text (its cover is a book cover) before the audiobook. */
  book: BookRecord;
  /** The edition with the latest place: both editions stand where it does. */
  used: BookRecord;
  progress?: ProgressRecord;
  /** 0..1 */
  pct: number;
  status: WorkStatus;
  addedAt: number;
  /** When it was last opened, or added. */
  recentAt: number;
}

export function groupWorks(books: BookRecord[], progress?: Map<string, ProgressRecord>): Work[] {
  const byId = new Map(books.map((b) => [b.id, b]));
  const seen = new Set<string>();
  const works: Work[] = [];
  for (const b of books) {
    if (seen.has(b.id)) continue;
    const other = b.companionId ? byId.get(b.companionId) : undefined;
    // A pair only when both sides say so and are of different kinds.
    const pair = other && !seen.has(other.id) && other.companionId === b.id && (other.format === "audio") !== (b.format === "audio") ? other : undefined;
    const editions = pair ? [b, pair] : [b];
    editions.forEach((e) => seen.add(e.id));
    const text = editions.find((e) => e.format !== "audio");
    const audio = editions.find((e) => e.format === "audio");
    const book = (text ?? audio)!;
    const at = (e: BookRecord) => progress?.get(e.id)?.updatedAt ?? 0;
    const used = text && audio ? (at(audio) > at(text) ? audio : text) : book;
    const p = progress?.get(used.id);
    const pct = Math.max(0, Math.min(1, (p?.percentage ?? 0) / 100));
    const opened = Math.max(0, ...editions.map((e) => e.lastOpenedAt ?? 0));
    const addedAt = Math.max(...editions.map((e) => e.addedAt));
    works.push({
      id: book.id, text, audio, book, used, progress: p, pct, addedAt,
      status: pct >= 0.995 ? "done" : opened || pct > 0 ? "going" : "new",
      recentAt: Math.max(opened, addedAt),
    });
  }
  return works;
}

export const hasEdition = (w: Work, id: string | undefined) => !!id && (w.text?.id === id || w.audio?.id === id);

/** «Антон Чехов» → «Чехов», of the first author when there are several. */
function surname(author: string): string {
  return author.split(/[,;&]/)[0].trim().split(/\s+/).pop() ?? "";
}

export function sortWorks(works: Work[], sort: WorkSort, locale: string, unknown: (author: string) => boolean = () => false): Work[] {
  const names = new Intl.Collator(locale, { numeric: true, sensitivity: "base", ignorePunctuation: true });
  const byTitle = (a: Work, b: Work) => names.compare(a.book.title, b.book.title);
  const list = [...works];
  switch (sort) {
    case "added": return list.sort((a, b) => b.addedAt - a.addedAt);
    case "title": return list.sort(byTitle);
    // Books without an author come last.
    case "author": return list.sort((a, b) =>
      Number(unknown(a.book.author)) - Number(unknown(b.book.author)) || names.compare(surname(a.book.author), surname(b.book.author)) || byTitle(a, b));
    default: return list.sort((a, b) => b.recentAt - a.recentAt);
  }
}

/* ── Search ──────────────────────────────────────────────────────────────────────────────
   Case, «ё» and punctuation don't matter. Folding keeps every character's place, so a match in the folded text is
   the same stretch of the original. */

const foldChar = (c: string) => {
  const l = c.toLowerCase();
  return l.length === c.length ? l : c;
};

export function fold(s: string): string {
  const l = s.toLowerCase();
  return (l.length === s.length ? l : Array.from(s, foldChar).join("")).replace(/ё/g, "е"); // i18n-ignore
}

const WORD = /[\p{L}\p{N}]/u;
export const wordsOf = (query: string): string[] => fold(query).match(/[\p{L}\p{N}]+/gu) ?? [];

export type Span = [start: number, end: number];

/** The words one after another, whatever punctuation is between them; the last may be the beginning of a word. */
export function findPhrase(folded: string, words: string[], limit = Infinity): Span[] {
  if (!words.length) return [];
  const re = new RegExp(words.join("[^\\p{L}\\p{N}]+"), "gu");
  const out: Span[] = [];
  for (let m = re.exec(folded); m && out.length < limit; m = re.exec(folded)) {
    // From the start of a word: «дама» isn't found in «Адама».
    if (m.index && WORD.test(folded[m.index - 1])) {
      re.lastIndex = m.index + 1;
      continue;
    }
    out.push([m.index, m.index + m[0].length]);
  }
  return out;
}

/** Whether every word of the query is somewhere in the text. */
export function matches(text: string, words: string[]): boolean {
  const f = fold(text);
  return words.length > 0 && words.every((w) => f.includes(w));
}

/** What to mark in a title or a name found by `matches`: the whole phrase, or else each of its words once. */
export function spansIn(text: string, words: string[]): Span[] {
  const f = fold(text);
  const phrase = findPhrase(f, words, 1);
  if (phrase.length) return phrase;
  const spans = words
    .flatMap((w): Span[] => {
      const start = findPhrase(f, [w], 1);
      const at = f.indexOf(w);
      return start.length ? start : at >= 0 ? [[at, at + w.length]] : [];
    })
    .sort((a, b) => a[0] - b[0]);
  return spans.filter((s, i) => !i || s[0] >= spans[i - 1][1]);
}

export interface Snippet {
  before: string;
  match: string;
  after: string;
}

/** A line of text around a match, cut at whole words. `from`/`to`: the paragraph it stays in. */
export function snippetOf(text: string, [start, end]: Span, from = 0, to = text.length): Snippet {
  const tidy = (s: string) => s.replace(/\s+/g, " ");
  let a = Math.max(from, start - 48);
  let b = Math.min(to, end + 80);
  if (a > from) {
    const cut = text.slice(a, start).search(/\s/);
    a = cut < 0 ? start : a + cut + 1;
  }
  if (b < to) {
    const cut = text.slice(end, b).search(/\s\S*$/);
    b = cut < 0 ? end : end + cut;
  }
  return {
    before: (a > from ? "…" : "") + tidy(text.slice(a, start)).trimStart(),
    match: tidy(text.slice(start, end)),
    after: tidy(text.slice(end, b)).trimEnd() + (b < to ? "…" : ""),
  };
}
