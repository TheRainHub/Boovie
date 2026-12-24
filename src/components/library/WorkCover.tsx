"use client";

import { Headphones } from "lucide-react";
import { BookCover } from "@/components/ui/BookCover";
import { cn } from "@/components/ui/primitives";
import { useFileUrl } from "@/lib/library/hooks";
import type { Work } from "@/lib/library/works";

/**
 * A book's cover, always the shape of a book: an audiobook's square cover stands in the middle over a blurred copy
 * of itself, so rows of the grid line up. The sign in the corner says the book can be listened to.
 */
export function WorkCover({ work, className, badge, lazy = true }: { work: Work; className?: string; badge?: boolean; lazy?: boolean }) {
  const { book } = work;
  const square = !work.text;
  const src = useFileUrl(square ? book.coverFileId : undefined, square ? book.coverUrl : undefined);
  return (
    <div data-cover className={cn("relative isolate aspect-[2/3] shrink-0 overflow-hidden rounded-[6px] bg-surface-2 shadow-[var(--cover-shadow)]", className)}>
      {square && src ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- blob: URLs and static export (no image optimizer) */}
          <img src={src} alt="" aria-hidden loading={lazy ? "lazy" : undefined} draggable={false} className="absolute inset-0 h-full w-full scale-[1.3] object-cover blur-[12px] brightness-[.55]" />
          <div className="absolute inset-x-0 top-1/2 -translate-y-1/2">
            <BookCover fileId={book.coverFileId} url={book.coverUrl} title={book.title} author={book.author} square sizes="sm" shadow={false} />
          </div>
        </>
      ) : (
        <BookCover fileId={book.coverFileId} url={book.coverUrl} title={book.title} author={book.author} sizes="sm" shadow={false} />
      )}
      {badge && work.audio && (
        <span data-audio className="absolute right-[5px] top-[5px] flex h-6 w-6 items-center justify-center rounded-full bg-[#100d0b]/88 text-[#fffaf3]" aria-hidden>
          <Headphones size={13} strokeWidth={2.2} />
        </span>
      )}
    </div>
  );
}

/** Progress as a row of chapters. */
export function ChapterTrack({ parts, className, thin }: { parts: number[]; className?: string; thin?: boolean }) {
  return (
    <div className={cn("flex", thin ? "gap-[3px]" : "gap-1", className)} data-parts={parts.length} aria-hidden>
      {parts.map((v, i) => (
        <span key={i} className={cn("min-w-0 flex-1 overflow-hidden rounded-full bg-t-track", thin ? "h-1" : "h-[5px]")}>
          <span className="block h-full rounded-full bg-t-btn transition-[width] duration-300" style={{ width: `${v * 100}%` }} />
        </span>
      ))}
    </div>
  );
}
