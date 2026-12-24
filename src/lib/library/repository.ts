import { deleteFiles, fileRange, newId, putFile, revokeFileUrls } from "../storage/blobStore";
import { companionPosition } from "../reader/sync";
import { loadTiming, timedPosition } from "../reader/timing";
import { getDB } from "../storage/db";
import type { BookRecord, Bookmark, ChapterRecord, LibrarrSource, ProgressRecord } from "../storage/types";
import type { ParsedBook } from "../parsers/types";
import { renameBookActivity } from "../stats/activity";
import { adoptCloudState, contentKey, notifyBookAdded } from "./cloud";

export interface SaveOptions {
  isStoreBook?: boolean;
  storeId?: string;
  coverUrl?: string;
  /** Overrides from the store catalog (cleaner metadata than file tags). */
  title?: string;
  author?: string;
  annotation?: string;
  narrator?: string;
  language?: string;
  coverSource?: BookRecord["coverSource"];
  /** The book's key in the account (see library/cloud.ts); by default from the store id or the file. */
  syncKey?: string;
  source?: LibrarrSource;
  /** Read-along timing of a store audiobook (lib/reader/timing.ts). */
  timing?: Blob;
}

// A sync key uses only a short prefix. Verify every source byte before skipping a local import.
async function sameSources(ids: string[], parsed: ParsedBook) {
  if (ids.length !== parsed.sources.length) return false;
  const files = await getDB().files.bulkGet(ids);
  const chunk = 2 * 1024 * 1024;
  for (const [i, { blob }] of parsed.sources.entries()) {
    if (files[i]?.size !== blob.size) return false;
    for (let start = 0; start < blob.size; start += chunk) {
      const end = Math.min(blob.size, start + chunk);
      const old = await fileRange(ids[i], start, end);
      if (!old || old.size !== end - start) return false;
      const a = new Uint8Array(await old.arrayBuffer());
      const b = new Uint8Array(await blob.slice(start, end).arrayBuffer());
      for (let j = 0; j < a.length; j++) if (a[j] !== b[j]) return false;
    }
  }
  return true;
}

export async function saveLocalBook(parsed: ParsedBook, opts: Pick<SaveOptions, "coverSource"> = {}) {
  const syncKey = parsed.sources[0] && await contentKey(parsed.format, sizeOf(parsed), parsed.sources[0].blob).catch(() => undefined);
  const save = async () => {
    if (syncKey) {
      const candidates = await getDB().books.where("syncKey").equals(syncKey).toArray();
      for (const book of candidates) {
        if (await sameSources(book.sourceFileIds, parsed).catch(() => false)) return null;
      }
    }
    return saveParsedBook(parsed, { ...opts, syncKey });
  };
  return syncKey && navigator.locks ? navigator.locks.request("boowie-import-" + syncKey, save) : save();
}

/** Persist a parsed book: blobs first (OPFS/IndexedDB), then records in one transaction. */
export async function saveParsedBook(parsed: ParsedBook, opts: SaveOptions = {}): Promise<string> {
  const db = getDB();
  const bookId = newId("b");
  const fileIds: string[] = [];
  try {
    const sourceIds: string[] = [];
    for (const src of parsed.sources) {
      const rec = await putFile(src.blob, { bookId, name: src.name, role: "source", mime: src.mime });
      sourceIds.push(rec.id);
      fileIds.push(rec.id);
    }
    const assetIds = new Map<string, string>();
    for (const a of parsed.assets) {
      const rec = await putFile(a.blob, { bookId, name: a.name, role: "asset" });
      assetIds.set(a.key, rec.id);
      fileIds.push(rec.id);
    }
    let coverFileId: string | undefined;
    if (parsed.cover && parsed.cover.size > 0) {
      const rec = await putFile(parsed.cover, { bookId, name: "cover", role: "cover" });
      coverFileId = rec.id;
      fileIds.push(rec.id);
    }

    let timingFileId: string | undefined;
    if (opts.timing) {
      timingFileId = (await putFile(opts.timing, { bookId, name: "timing.json", role: "asset", mime: "application/json" })).id;
      fileIds.push(timingFileId);
    }

    const chapters: ChapterRecord[] = parsed.chapters.map((c, index) => {
      let content = "";
      if (parsed.format === "audio") content = sourceIds[c.sourceIndex ?? 0];
      else if (c.html) {
        content = c.html.replace(/data-asset="([^"]+)"/g, (m, key: string) => {
          const id = assetIds.get(key);
          return id ? `data-asset="${id}"` : m;
        });
      }
      return {
        id: `${bookId}:${index}`,
        bookId,
        index,
        title: c.title,
        group: c.group,
        contentOrBlobRef: content,
        startTime: c.startTime,
        duration: c.duration,
        fileStart: c.fileStart,
        startPage: c.startPage,
        endPage: c.endPage,
        charCount: c.charCount,
      };
    });

    const book: BookRecord = {
      id: bookId,
      title: opts.title ?? parsed.title,
      author: opts.author ?? parsed.author,
      coverUrl: opts.coverUrl,
      coverFileId,
      coverSource: coverFileId ? opts.coverSource ?? (opts.isStoreBook ? "store" : "embedded") : undefined,
      format: parsed.format,
      totalChapters: chapters.length,
      addedAt: Date.now(),
      fileSize: parsed.sources.reduce((s, f) => s + f.blob.size, 0),
      isStoreBook: !!opts.isStoreBook,
      storeId: opts.storeId,
      annotation: opts.annotation ?? parsed.annotation,
      language: opts.language ?? parsed.language,
      narrator: opts.narrator ?? parsed.narrator,
      duration: parsed.duration,
      pageCount: parsed.pageCount,
      totalChars: chapters.reduce((s, c) => s + (c.charCount ?? 0), 0) || undefined,
      sourceFileIds: sourceIds,
      timingFileId,
      source: opts.source,
      syncKey: opts.syncKey
        ?? (opts.storeId ? `store:${opts.storeId}` : parsed.sources[0] ? await contentKey(parsed.format, sizeOf(parsed), parsed.sources[0].blob).catch(() => undefined) : undefined),
    };

    await db.transaction("rw", db.books, db.chapters, db.progress, async () => {
      await db.books.add(book);
      await db.chapters.bulkAdd(chapters);
      await db.progress.put(emptyProgress(bookId));
    });
    // The account may know this book already (another device has it): take its names and place.
    await adoptCloudState(bookId).catch(() => undefined);
    notifyBookAdded();
    return bookId;
  } catch (e) {
    await deleteFiles(fileIds).catch(() => undefined);
    throw e;
  }
}

function sizeOf(parsed: ParsedBook): number {
  return parsed.sources.reduce((s, f) => s + f.blob.size, 0);
}

export function emptyProgress(bookId: string): ProgressRecord {
  return { bookId, currentChapterIndex: 0, scrollOffsetOrPage: 0, audioTimestamp: 0, percentage: 0, updatedAt: 0, bookmarks: [], completedChapters: [] };
}

export async function deleteBook(bookId: string): Promise<void> {
  const db = getDB();
  const files = await db.files.where("bookId").equals(bookId).primaryKeys();
  revokeFileUrls(files);
  await deleteFiles(files);
  await db.transaction("rw", db.books, db.chapters, db.progress, async () => {
    const book = await db.books.get(bookId);
    if (book?.companionId) await db.books.update(book.companionId, { companionId: undefined });
    await db.chapters.where("bookId").equals(bookId).delete();
    await db.progress.delete(bookId);
    await db.books.delete(bookId);
  });
}

/** Replace a book's cover with a stored image (or a remote URL that couldn't be downloaded because of CORS). */
export async function setBookCover(
  bookId: string,
  cover: { blob: Blob } | { url: string },
  source: NonNullable<BookRecord["coverSource"]>,
): Promise<void> {
  const db = getDB();
  const book = await db.books.get(bookId);
  if (!book) return;
  const old = book.coverFileId;
  if ("blob" in cover) {
    const rec = await putFile(cover.blob, { bookId, name: "cover", role: "cover" });
    await db.books.update(bookId, { coverFileId: rec.id, coverSource: source });
  } else {
    await db.books.update(bookId, { coverFileId: undefined, coverUrl: cover.url, coverSource: source });
  }
  if (old) {
    revokeFileUrls([old]);
    await deleteFiles([old]);
  }
}

export interface BookInfo {
  title: string;
  author: string;
  narrator?: string;
}

/** Rename a book and (by index) its chapters; its statistics follow the new name. */
export async function updateBookInfo(bookId: string, info: BookInfo, chapterTitles: Map<number, string> = new Map()): Promise<void> {
  const db = getDB();
  const before = await db.books.get(bookId);
  if (!before) return;
  const after: BookRecord = { ...before, title: info.title, author: info.author, narrator: info.narrator || undefined };
  const editedChapters = { ...before.editedChapters, ...Object.fromEntries(chapterTitles) };
  await db.transaction("rw", db.books, db.chapters, async () => {
    // The account gets the new names with the next upload (`infoUpdatedAt` is newer than what it has).
    await db.books.update(bookId, {
      title: after.title,
      author: after.author,
      narrator: after.narrator,
      editedChapters: Object.keys(editedChapters).length ? editedChapters : undefined,
      infoUpdatedAt: Date.now(),
    });
    for (const [index, title] of chapterTitles) await db.chapters.update(`${bookId}:${index}`, { title });
  });
  if (before.title !== after.title || before.author !== after.author) await renameBookActivity(before, after);
}

export async function linkCompanions(aId: string, bId: string): Promise<void> {
  const db = getDB();
  // Read before the transaction: files outside the database would end it.
  const timing = (await Promise.all((await db.books.bulkGet([aId, bId])).map((b) => loadTiming(b)))).find(Boolean);
  await db.transaction("rw", db.books, db.chapters, db.progress, async () => {
    const [a, b] = await db.books.bulkGet([aId, bId]);
    if (!a || !b || (a.format === "audio") === (b.format === "audio")) return;
    const [ap, bp] = await Promise.all([getProgress(aId), getProgress(bId)]);
    const [source, target] = ap.updatedAt > bp.updatedAt ? [ap, bp] : [bp, ap];
    // Publish the link and the initial position together. Keep any progress restored from the account.
    if (source.updatedAt && !target.updatedAt) {
      const [from, to] = await Promise.all([getChapters(source.bookId), getChapters(target.bookId)]);
      if (from.length && to.length) {
        const text = a.format === "audio" ? b : a;
        const pos = companionPosition(from, to, source, text.format, source.bookId === text.id);
        const toAudio = source.bookId === text.id;
        const exact = timing && timedPosition(timing, source, toAudio ? from : to, toAudio);
        if (exact?.audioTimestamp !== undefined) pos.audioTimestamp = exact.audioTimestamp;
        else if (exact?.scrollOffsetOrPage !== undefined) Object.assign(pos, { currentChapterIndex: exact.currentChapterIndex, scrollOffsetOrPage: exact.scrollOffsetOrPage });
        await db.progress.put({ ...target, ...pos, updatedAt: source.updatedAt });
      }
    }
    await db.books.update(aId, { companionId: bId });
    await db.books.update(bId, { companionId: aId });
  });
}

export async function getProgress(bookId: string): Promise<ProgressRecord> {
  return (await getDB().progress.get(bookId)) ?? emptyProgress(bookId);
}

/** The book was opened just now: it becomes the one opened last (the home screen's book, the mini player's). */
export async function markOpened(bookId: string): Promise<void> {
  await getDB().books.update(bookId, { lastOpenedAt: Date.now() });
}

/**
 * Merge a partial progress update. Writes are cheap (single small record) and safe to call on every page turn.
 * `touch` marks the book as the one in use (home screen); background saves of a paused player pass `false`.
 */
export async function updateProgress(bookId: string, patch: Partial<Omit<ProgressRecord, "bookId">>, opts: { touch?: boolean } = {}): Promise<void> {
  const db = getDB();
  await db.transaction("rw", db.progress, db.books, async () => {
    const cur = (await db.progress.get(bookId)) ?? emptyProgress(bookId);
    // The same place saved again (the app hidden, a pause) is not news: its time stays, so it isn't uploaded again
    // and doesn't look newer than a place from another device.
    const changed = (Object.keys(patch) as (keyof typeof patch)[]).some((k) => JSON.stringify(patch[k]) !== JSON.stringify(cur[k]));
    if (changed || !cur.updatedAt) {
      const completed = patch.completedChapters ?? cur.completedChapters ?? [];
      await db.progress.put({ ...cur, ...patch, completedChapters: completed, bookId, updatedAt: Date.now() });
    }
    if (opts.touch !== false) await db.books.update(bookId, { lastOpenedAt: Date.now() });
  });
}

/**
 * The reading spot, written synchronously to localStorage when the app is hidden: an IndexedDB write started
 * then may be cut off (the app suspended or closed). It is merged back when the book opens and at startup.
 */
const JOURNAL_KEY = "boowie-reading-journal";
export type JournalEntry = Partial<Pick<ProgressRecord, "currentChapterIndex" | "scrollOffsetOrPage" | "pdfOffset" | "audioTimestamp" | "percentage">> & { at: number };

function readJournal(): Record<string, JournalEntry> {
  try {
    return JSON.parse(localStorage.getItem(JOURNAL_KEY) ?? "{}") as Record<string, JournalEntry>;
  } catch {
    return {};
  }
}

export function journalPosition(bookId: string, pos: Omit<JournalEntry, "at">): void {
  try {
    localStorage.setItem(JOURNAL_KEY, JSON.stringify({ ...readJournal(), [bookId]: { ...pos, at: Date.now() } }));
  } catch {
    /* storage full or blocked */
  }
}

/** The journaled spot for a book if it is newer than the stored progress. */
export function journaledPosition(bookId: string, progress: Pick<ProgressRecord, "updatedAt"> | null | undefined): JournalEntry | undefined {
  const e = readJournal()[bookId];
  return e && e.at > (progress?.updatedAt ?? 0) ? e : undefined;
}

/** Write journaled spots that never reached IndexedDB into the progress table (call at startup). */
export async function flushJournal(): Promise<void> {
  const journal = readJournal();
  for (const [bookId, e] of Object.entries(journal)) {
    const cur = await getDB().progress.get(bookId);
    if (cur && cur.updatedAt < e.at) {
      const patch: Partial<JournalEntry> = { ...e };
      delete patch.at;
      await updateProgress(bookId, patch, { touch: false });
    }
  }
  try {
    const now = readJournal();
    for (const [bookId, e] of Object.entries(journal)) if (now[bookId]?.at === e.at) delete now[bookId];
    localStorage.setItem(JOURNAL_KEY, JSON.stringify(now));
  } catch {
    /* ignore */
  }
}

export async function markChaptersComplete(bookId: string, indices: number[]): Promise<void> {
  const cur = await getProgress(bookId);
  const set = new Set(cur.completedChapters ?? []);
  let changed = false;
  for (const i of indices) if (!set.has(i)) { set.add(i); changed = true; }
  if (changed) await updateProgress(bookId, { completedChapters: [...set].sort((a, b) => a - b) });
}

export async function addBookmark(bookId: string, bm: Omit<Bookmark, "id" | "createdAt">): Promise<Bookmark> {
  const cur = await getProgress(bookId);
  const bookmark: Bookmark = { ...bm, id: newId("bm"), createdAt: Date.now() };
  await updateProgress(bookId, { bookmarks: [...cur.bookmarks, bookmark] });
  return bookmark;
}

export async function updateBookmark(bookId: string, id: string, patch: Partial<Bookmark>): Promise<void> {
  const cur = await getProgress(bookId);
  await updateProgress(bookId, { bookmarks: cur.bookmarks.map((b) => (b.id === id ? { ...b, ...patch } : b)) });
}

export async function removeBookmark(bookId: string, id: string): Promise<void> {
  const cur = await getProgress(bookId);
  // Remembered as deleted, so the copy on another device doesn't bring it back.
  await updateProgress(bookId, { bookmarks: cur.bookmarks.filter((b) => b.id !== id), removedBookmarks: [...new Set([...(cur.removedBookmarks ?? []), id])] });
}

export async function getChapter(bookId: string, index: number): Promise<ChapterRecord | undefined> {
  return getDB().chapters.get(`${bookId}:${index}`);
}

export async function getChapters(bookId: string): Promise<ChapterRecord[]> {
  return getDB().chapters.where("[bookId+index]").between([bookId, 0], [bookId, Infinity]).toArray();
}

/** Whole-book percentage for text formats, weighted by chapter length. */
export function textPercentage(chapters: Pick<ChapterRecord, "charCount">[], chapterIndex: number, fraction: number): number {
  const total = chapters.reduce((s, c) => s + (c.charCount ?? 0), 0);
  if (!total) return chapters.length ? ((chapterIndex + fraction) / chapters.length) * 100 : 0;
  const before = chapters.slice(0, chapterIndex).reduce((s, c) => s + (c.charCount ?? 0), 0);
  return ((before + fraction * (chapters[chapterIndex]?.charCount ?? 0)) / total) * 100;
}
