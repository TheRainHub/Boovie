"use client";

import { create } from "zustand";
import { openAudioBook, persistNow, unloadIfCurrent, usePlayer } from "../audio/player";
import { companionPosition } from "../reader/sync";
import { loadTiming, timedPosition } from "../reader/timing";
import { getDB } from "../storage/db";
import type { BookRecord, ProgressRecord } from "../storage/types";
import { getChapters, getProgress, textPercentage, updateProgress } from "./repository";
import type { Work } from "./works";

/** The character a text was brought to by its audiobook: the saved fraction alone may be a page off. */
export const useCarried = create<{ carried: { bookId: string; chapterIndex: number; fraction: number; offset: number } | null }>(() => ({ carried: null }));

/**
 * Opening a book from the library in the edition that was asked for. The book screen maps the place between the
 * editions when its «Читать / Слушать» switch is used; opened straight in one of them, the place comes along here:
 * to the very phrase when the audiobook was timed to this text, by chapter and fraction otherwise.
 */
async function carryPlace(work: Work, to: "read" | "listen") {
  const { text, audio } = work;
  if (!text || !audio) return undefined;
  if (usePlayer.getState().bookId === audio.id) await persistNow();
  const [tp, ap] = await Promise.all([getProgress(text.id), getProgress(audio.id)]);
  const [source, target] = to === "read" ? [ap, tp] : [tp, ap];
  if (source.updatedAt <= target.updatedAt) return undefined;
  const [from, dest] = await Promise.all([getChapters(source.bookId), getChapters(target.bookId)]);
  if (!from.length || !dest.length) return undefined;
  const toAudio = to === "listen";
  const timing = text.format === "pdf" ? null : await loadTiming(audio);
  const { offset, ...exact } = (timing && timedPosition(timing, source, toAudio ? from : dest, toAudio)) ?? {};
  const place = { ...companionPosition(from, dest, source, text.format, toAudio), ...exact };
  await updateProgress(target.bookId, { ...place, pdfOffset: undefined }, { touch: false });
  useCarried.setState({ carried: offset === undefined ? null : { bookId: target.bookId, chapterIndex: place.currentChapterIndex, fraction: place.scrollOffsetOrPage, offset } });
  return place;
}

/** Call from the tap itself, after `unlockAudio()`: the audiobook starts playing. */
export async function prepareWork(work: Work, mode: "read" | "listen"): Promise<void> {
  if (mode === "read") {
    await carryPlace(work, "read");
    return;
  }
  if (!work.audio) return;
  const player = usePlayer.getState();
  // Already playing: it is ahead of the text by itself.
  if (player.bookId === work.audio.id && player.isPlaying) return;
  const place = await carryPlace(work, "listen");
  await openAudioBook(work.audio.id, { time: place?.audioTimestamp, autoplay: true });
}

/** Before one edition is deleted, the one that stays gets the place reached in it. */
export async function keepPlaceIn(work: Work, stays: "read" | "listen"): Promise<void> {
  await carryPlace(work, stays);
}

/** How far the saved place is, whatever the book was marked as. */
async function percentageAt(book: BookRecord, p: ProgressRecord): Promise<number> {
  if (book.format === "audio") return book.duration ? (p.audioTimestamp / book.duration) * 100 : 0;
  if (book.format === "pdf") return book.pageCount && p.scrollOffsetOrPage > 1 ? (p.scrollOffsetOrPage / book.pageCount) * 100 : 0;
  return textPercentage(await getChapters(book.id), p.currentChapterIndex, p.scrollOffsetOrPage);
}

/**
 * Mark a book as finished, or take the mark back. The place in it stays, so the mark can be undone; a book that was
 * really read to the end starts over. Statistics count it at the next start (stats/activity.ts, backfillFinished),
 * so a mark made by mistake and taken back leaves nothing there.
 */
export async function setFinished(work: Work, finished: boolean): Promise<void> {
  // A paused player would save its own percentage over the mark.
  if (work.audio) unloadIfCurrent(work.audio.id);
  // The edition used last is written last: it stays the one whose place counts.
  const editions = [work.text, work.audio].filter((b): b is BookRecord => !!b).sort((a, b) => Number(a.id === work.used.id) - Number(b.id === work.used.id));
  for (const book of editions) {
    if (finished) {
      await updateProgress(book.id, { percentage: 100 }, { touch: false });
      continue;
    }
    const p = await getProgress(book.id);
    const at = await percentageAt(book, p);
    const start = { currentChapterIndex: 0, scrollOffsetOrPage: book.format === "pdf" ? 1 : 0, pdfOffset: undefined, audioTimestamp: 0, percentage: 0 };
    await updateProgress(book.id, at >= 99 ? start : { percentage: at }, { touch: false });
    // From the start again: a new book, not one begun and left at 0 %.
    if (at >= 99 || at <= 0) await getDB().books.update(book.id, { lastOpenedAt: undefined });
  }
}

/** A passage to open the reader at, found by the library's search. The reader's own place stays until a page is turned. */
export interface FoundSpot {
  bookId: string;
  chapterIndex: number;
  start: number;
  end: number;
  /** The place the reader was at before, to go back to. */
  back?: { currentChapterIndex: number; scrollOffsetOrPage: number; percentage: number };
}

export const useFoundSpot = create<{ spot: FoundSpot | null }>(() => ({ spot: null }));

export async function openAtSpot(work: Work, spot: Omit<FoundSpot, "back" | "bookId">): Promise<void> {
  if (!work.text) return;
  await carryPlace(work, "read");
  const { currentChapterIndex, scrollOffsetOrPage, percentage } = await getProgress(work.text.id);
  useFoundSpot.setState({
    spot: { ...spot, bookId: work.text.id, back: percentage > 0 && percentage < 99.5 ? { currentChapterIndex, scrollOffsetOrPage, percentage } : undefined },
  });
}
