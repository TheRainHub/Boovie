"use client";

import { getChapters } from "./repository";
import { findPhrase, fold, snippetOf, type Snippet, type Work } from "./works";

/** A place in a book's text where the searched phrase is. */
export interface TextHit {
  work: Work;
  chapterIndex: number;
  chapter: string;
  /** Characters of the chapter's text, as the reader counts them (reader/quotes.ts). */
  start: number;
  end: number;
  snippet: Snippet;
}

interface ChapterText {
  index: number;
  title: string;
  text: string;
  /** Where paragraphs and other blocks begin, so a line of one isn't glued to the next. */
  blocks: number[];
}

const BLOCKS = new Set(["P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "BLOCKQUOTE", "SECTION", "TR", "TD", "TH", "DT", "DD", "BR", "HR", "FIGURE", "FIGCAPTION", "PRE"]);

function plain(html: string): Pick<ChapterText, "text" | "blocks"> {
  const box = document.createElement("template");
  box.innerHTML = html;
  const parts: string[] = [];
  const blocks: number[] = [];
  let length = 0;
  const walk = document.createTreeWalker(box.content, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) {
      parts.push((n as Text).data);
      length += (n as Text).data.length;
    } else if (BLOCKS.has((n as Element).tagName) && blocks.at(-1) !== length) blocks.push(length);
  }
  return { text: parts.join(""), blocks };
}

/** The texts read so far, kept while a search is open: typing another letter doesn't read the books again. */
const texts = new Map<string, ChapterText[]>();
const ROOM = 24_000_000;
let held = 0;

export function forgetTexts(): void {
  texts.clear();
  held = 0;
}

/** Lets the screen draw and keys through after every few milliseconds of work. */
function breather(slice = 12): () => Promise<void> {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < slice) return;
    await new Promise((r) => setTimeout(r, 0));
    since = performance.now();
  };
}

async function textOf(bookId: string, signal: AbortSignal, breathe: () => Promise<void>): Promise<ChapterText[]> {
  const known = texts.get(bookId);
  if (known) return known;
  const rows = await getChapters(bookId);
  const list: ChapterText[] = [];
  for (const c of rows) {
    if (signal.aborted) return [];
    list.push({ index: c.index, title: c.title, ...plain(c.contentOrBlobRef) });
    await breathe();
  }
  const size = list.reduce((n, c) => n + c.text.length, 0);
  if (held + size <= ROOM && !texts.has(bookId)) {
    texts.set(bookId, list);
    held += size;
  }
  return list;
}

const PER_BOOK = 3;
const MOST = 24;

/**
 * Looks for the phrase in the texts on the device, book by book, handing over what is found so far after each one.
 * A PDF keeps no text here and is left out.
 */
export async function searchTexts(works: Work[], words: string[], signal: AbortSignal, onHits: (hits: TextHit[]) => void): Promise<void> {
  const hits: TextHit[] = [];
  const breathe = breather();
  for (const work of works) {
    if (signal.aborted || hits.length >= MOST) return;
    if (!work.text || work.text.format === "pdf") continue;
    const chapters = await textOf(work.text.id, signal, breathe);
    if (signal.aborted) return;
    const before = hits.length;
    for (const c of chapters) {
      const left = Math.min(PER_BOOK - (hits.length - before), MOST - hits.length);
      if (left <= 0 || signal.aborted) break;
      for (const span of findPhrase(fold(c.text), words, left)) {
        const from = c.blocks.findLast((b) => b <= span[0]) ?? 0;
        const to = c.blocks.find((b) => b >= span[1]) ?? c.text.length;
        hits.push({ work, chapterIndex: c.index, chapter: c.title, start: span[0], end: span[1], snippet: snippetOf(c.text, span, from, to) });
      }
      await breathe();
    }
    if (hits.length > before && !signal.aborted) onHits([...hits]);
  }
}
