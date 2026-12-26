import type { BookFormat, ChapterRecord, ProgressRecord } from "../storage/types";

/** Chapter mapping between the text and audio editions of the same work (Read ↔ Listen). */

const normalize = (s: string) => s.toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim(); // i18n-ignore

export function mapChapterIndex(
  from: { title: string; group?: string }[],
  to: { title: string; group?: string }[],
  index: number,
): number {
  if (!to.length) return 0;
  const src = from[index];
  if (src) {
    const key = normalize(`${src.group ?? ""} ${src.title}`);
    const exact = to.findIndex((t) => normalize(`${t.group ?? ""} ${t.title}`) === key);
    if (exact >= 0) return exact;
    const byTitle = to.findIndex((t) => normalize(t.title) === normalize(src.title));
    if (byTitle >= 0) return byTitle;
  }
  if (from.length === to.length) return Math.min(index, to.length - 1);
  return Math.round((index / Math.max(1, from.length - 1)) * (to.length - 1));
}

type Chapter = Pick<ChapterRecord, "title" | "group" | "startTime" | "duration" | "startPage">;

/** Used both when linking a new download and when switching between two installed editions. */
export function companionPosition(
  from: Chapter[], to: Chapter[], source: ProgressRecord, textFormat: BookFormat, toAudio: boolean,
) {
  const index = Math.max(0, Math.min(from.length - 1, source.currentChapterIndex));
  const currentChapterIndex = mapChapterIndex(from, to, index);
  const target = to[currentChapterIndex];
  const origin = from[index];
  const clamp = (n: number) => Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
  const fraction = textFormat === "pdf" ? 0
    : toAudio ? clamp(source.scrollOffsetOrPage)
    : origin?.duration ? clamp((source.audioTimestamp - (origin.startTime ?? 0)) / origin.duration) : 0;
  // A chapter's exact end belongs to the *next* chapter in the audio player.
  const duration = target?.duration ?? 0;
  return {
    currentChapterIndex,
    percentage: source.percentage,
    audioTimestamp: toAudio ? (target?.startTime ?? 0) + Math.min(fraction * duration, Math.max(0, duration - 0.05)) : 0,
    scrollOffsetOrPage: toAudio ? 0 : textFormat === "pdf" ? target?.startPage ?? 1 : fraction,
  };
}
