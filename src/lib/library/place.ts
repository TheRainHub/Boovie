"use client";

import { usePlayer } from "../audio/player";
import { t } from "../i18n";
import { useChapterList, type ChapterMeta } from "./hooks";
import type { Work } from "./works";

/** «II» or «4» alone says little: «Глава II». Other titles are shown as they are. */
export function chapterName(title: string | undefined, index: number): string {
  const s = title?.trim() || String(index + 1);
  return /^(\d{1,4}|[IVXLCDM]{1,8})\.?$/.test(s) ? t("Глава {n}", { n: s.replace(/\.$/, "") }) : s;
}

export interface WorkPlace {
  pct: number;
  /** The chapter reached; none before the book was opened. */
  chapter?: string;
  chapters: number;
  /** How much of each chapter is behind, 0..1; one part for a book of many chapters. */
  parts: number[];
}

/** More than this and the pieces are too small to see. */
const MOST_PARTS = 13;

function within(c: ChapterMeta | undefined, work: Work, position: number, page: number): number {
  if (!c) return 0;
  const part = work.used.format === "audio" ? (position - (c.startTime ?? 0)) / (c.duration || 1)
    : work.used.format === "pdf" ? (page - (c.startPage ?? 1)) / Math.max(1, (c.endPage ?? page) - (c.startPage ?? 1) + 1)
    : page;
  return Math.max(0, Math.min(1, part));
}

/** Where the reader is in a book; goes along with the player while the book plays. */
export function useWorkPlace(work: Work): WorkPlace {
  const audio = work.audio;
  // Every few seconds is enough for a bar.
  const live = usePlayer((s) => (audio && s.bookId === audio.id && s.isPlaying ? Math.floor(s.position / 5) * 5 : null));
  const liveChapter = usePlayer((s) => s.chapterIndex);
  const playing = live !== null && !!audio;
  const at: Work = playing ? { ...work, used: audio } : work;
  const chapters = useChapterList(at.used.id);
  const pct = playing && audio.duration ? Math.min(1, live / audio.duration) : work.pct;
  const index = playing ? liveChapter : work.progress?.currentChapterIndex ?? 0;
  const count = chapters?.length ?? work.used.totalChapters;
  const position = playing ? live : work.progress?.audioTimestamp ?? 0;
  const whole = count > MOST_PARTS || count < 2;
  const parts = whole ? [pct]
    : pct >= 0.995 || !chapters ? Array.from({ length: count }, () => (pct >= 0.995 ? 1 : 0))
    : chapters.map((c, i) => (pct === 0 || i > index ? 0 : i < index ? 1 : within(c, at, position, work.progress?.scrollOffsetOrPage ?? 0)));
  return {
    pct,
    chapter: pct > 0 && pct < 0.995 && chapters ? chapterName(chapters[index]?.title, index) : undefined,
    chapters: count,
    parts,
  };
}
