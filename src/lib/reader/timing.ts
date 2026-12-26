"use client";

/**
 * Read-along: which passage of the text is heard at which moment of its audiobook. Made with the narration
 * (scripts/content/hound), stored with the audiobook's files; editions without it are matched by chapter and
 * fraction (./sync.ts).
 */
import { useEffect, useState } from "react";
import { getFileBlob } from "../storage/blobStore";
import type { BookRecord, ChapterRecord, ProgressRecord } from "../storage/types";

export interface Cue {
  /** Text chapter, and the passage's character offsets in its text. */
  chapter: number;
  start: number;
  end: number;
  /** Seconds on the audiobook's timeline. */
  from: number;
  to: number;
  /** Who speaks (index in `who`). */
  who: number;
}

export interface Timing {
  who: string[];
  /** In the order they are heard. */
  cues: Cue[];
}

/** File format: for each text chapter a list of [start, length, from, to, who]. */
export function parseTiming(raw: unknown): Timing | null {
  const data = raw as { v?: number; who?: string[]; chapters?: number[][][] } | null;
  if (data?.v !== 1 || !Array.isArray(data.chapters)) return null;
  const cues = data.chapters.flatMap((rows, chapter) =>
    rows.map(([start, length, from, to, who]) => ({ chapter, start, end: start + length, from, to, who })));
  return cues.length ? { who: data.who ?? [], cues } : null;
}

/** The passage heard at `time` (in a pause, the one before it); before the first passage, the first. */
export function cueAt(timing: Timing, time: number): number {
  let lo = 0;
  let hi = timing.cues.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (timing.cues[mid].from <= time + 0.02) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The character being read at `time`, taking the passage's pace as even. */
export function charAt(cue: Cue, time: number): number {
  const f = Math.min(1, Math.max(0, (time - cue.from) / Math.max(0.01, cue.to - cue.from)));
  return Math.min(cue.end - 1, cue.start + Math.floor(f * (cue.end - cue.start)));
}

/** The first passage of the chapter at or after `offset` (or else its last one). */
export function cueFrom(timing: Timing, chapter: number, offset: number): Cue | undefined {
  let last: Cue | undefined;
  for (const c of timing.cues) {
    if (c.chapter !== chapter) continue;
    if (c.start >= offset) return c;
    last = c;
  }
  return last;
}

/** Like companionPosition (./sync.ts), but by the passage: where the other edition should open. */
export function timedPosition(timing: Timing, source: ProgressRecord, text: Pick<ChapterRecord, "charCount">[], toAudio: boolean) {
  const chars = (chapter: number) => Math.max(1, text[chapter]?.charCount ?? 1);
  if (toAudio) {
    const cue = cueFrom(timing, source.currentChapterIndex, source.scrollOffsetOrPage * chars(source.currentChapterIndex));
    return cue ? { audioTimestamp: cue.from } : null;
  }
  const cue = timing.cues[cueAt(timing, source.audioTimestamp)];
  return { currentChapterIndex: cue.chapter, scrollOffsetOrPage: Math.min(1, cue.start / chars(cue.chapter)), offset: charAt(cue, source.audioTimestamp) };
}

const cache = new Map<string, Promise<Timing | null>>();

export function loadTiming(audioBook: Pick<BookRecord, "timingFileId"> | null | undefined): Promise<Timing | null> {
  const id = audioBook?.timingFileId;
  if (!id) return Promise.resolve(null);
  let p = cache.get(id);
  if (!p) {
    p = getFileBlob(id).then(async (b) => (b ? parseTiming(JSON.parse(await b.text())) : null)).catch(() => null);
    cache.set(id, p);
  }
  return p;
}

export function useTiming(audioBook: BookRecord | null | undefined): Timing | null {
  const id = audioBook?.timingFileId;
  const [loaded, setLoaded] = useState<{ id: string; timing: Timing | null } | null>(null);
  useEffect(() => {
    if (!id) return;
    let alive = true;
    void loadTiming({ timingFileId: id }).then((timing) => alive && setLoaded({ id, timing }));
    return () => {
      alive = false;
    };
  }, [id]);
  return loaded && loaded.id === id ? loaded.timing : null;
}
