/** The library's entries: a text and its audiobook as one book, the order, and the search (src/lib/library/works.ts). */
import assert from "node:assert/strict";
import { findPhrase, fold, groupWorks, matches, snippetOf, sortWorks, spansIn, wordsOf } from "../src/lib/library/works";
import type { BookRecord, ProgressRecord } from "../src/lib/storage/types";

const book = (id: string, title: string, author: string, more: Partial<BookRecord> = {}): BookRecord => ({
  id, title, author, format: "epub", totalChapters: 4, addedAt: 1, fileSize: 1, isStoreBook: false, sourceFileIds: [], ...more,
});
const place = (bookId: string, percentage: number, updatedAt: number): ProgressRecord => ({
  bookId, percentage, updatedAt, currentChapterIndex: 0, scrollOffsetOrPage: 0, audioTimestamp: 0, bookmarks: [], completedChapters: [],
});

const books = [
  book("lady-a", "Дама с собачкой", "Антон Чехов", { format: "audio", companionId: "lady", addedAt: 9 }),
  book("lady", "Дама с собачкой", "Антон Чехов", { companionId: "lady-a", addedAt: 3, lastOpenedAt: 20 }),
  book("viy", "Вий", "Николай Гоголь", { format: "audio", addedAt: 8 }),
  book("mine", "«Ёлка»", "Неизвестный автор", { addedAt: 7 }),
  // The link is one-sided (the other copy was replaced): not a pair.
  book("queen", "Пиковая дама", "Александр Пушкин", { companionId: "viy", addedAt: 30 }),
];
const works = groupWorks(books, new Map([["lady", place("lady", 43, 5)], ["lady-a", place("lady-a", 60, 9)], ["queen", place("queen", 99.7, 1)]]));
assert.deepEqual(works.map((w) => w.id), ["lady", "viy", "mine", "queen"]);
const lady = works[0];
assert.equal(lady.text?.id, "lady");
assert.equal(lady.audio?.id, "lady-a");
assert.equal(lady.book.id, "lady");
// The audiobook was used later: its place is the book's.
assert.equal(lady.used.id, "lady-a");
assert.equal(lady.pct, 0.6);
assert.equal(lady.addedAt, 9);
assert.equal(lady.recentAt, 20);
assert.deepEqual(works.map((w) => w.status), ["going", "new", "new", "done"]);
assert.equal(works[1].text, undefined);

const order = (sort: Parameters<typeof sortWorks>[1]) => sortWorks(works, sort, "ru", (a) => a === "Неизвестный автор").map((w) => w.id);
assert.deepEqual(order("recent"), ["queen", "lady", "viy", "mine"]);
assert.deepEqual(order("added"), ["queen", "lady", "viy", "mine"]);
assert.deepEqual(order("title"), ["viy", "lady", "mine", "queen"]);
assert.deepEqual(order("author"), ["viy", "queen", "lady", "mine"]);
console.log("Text and audiobook are one entry; four orders");

assert.deepEqual(wordsOf("  Ёлка, 2-я! "), ["елка", "2", "я"]);
assert.deepEqual(wordsOf(" …«» "), []);
assert.equal(fold("İстина Ё").length, "İстина Ё".length);
const text = "Говорили, что на набережной появилось новое лицо: дама, с собачкой. Адама не звали. Дамасская сталь.";
const found = findPhrase(fold(text), wordsOf("ДАМА С СОБАЧКОЙ"));
assert.deepEqual(found.map(([a, b]) => text.slice(a, b)), ["дама, с собачкой"]);
// From the start of a word, the last one may be unfinished.
assert.deepEqual(findPhrase(fold(text), wordsOf("дама")).map(([a]) => text.slice(a, a + 6)), ["дама, ", "Дамасс"]);
assert.equal(findPhrase(fold(text), wordsOf("дама"), 1).length, 1);
assert(matches("The Adventures of Sherlock Holmes Arthur Conan Doyle", wordsOf("doyle holmes")));
assert(!matches("Дама с собачкой", wordsOf("дама пик")));
assert.deepEqual(spansIn("О. Генри", wordsOf("о генри")), [[0, 8]]);
assert.deepEqual(spansIn("Антон Чехов", wordsOf("дама чехов")), [[6, 11]]);
const [span] = found;
const s = snippetOf(text, span);
assert.equal(s.match, "дама, с собачкой");
assert(s.before.startsWith("…") && !s.before.startsWith("… ") && s.before.endsWith("лицо: "));
// Inside its own paragraph only.
const own = snippetOf(text, span, text.indexOf("дама"), text.indexOf(" Адама"));
assert.deepEqual(own, { before: "", match: "дама, с собачкой", after: "." });
console.log("Search: case, ё, punctuation, word starts, marks and snippets");
