"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { MotionConfig } from "framer-motion";
import { AudioLines, BookOpen, Check, Headphones, PencilLine, RotateCcw, Trash2 } from "lucide-react";
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { PlayGlyph } from "@/components/player/icons";
import { cn } from "@/components/ui/primitives";
import { Sheet } from "@/components/ui/Sheet";
import { toast } from "@/components/ui/Toaster";
import { useIdentity } from "@/lib/account/identity";
import { unloadIfCurrent } from "@/lib/audio/player";
import { useToned } from "@/lib/covers/tone";
import { formatBytes, formatDuration, formatLabel } from "@/lib/format";
import { isUnknownAuthor, pl, t } from "@/lib/i18n";
import { isPartialVoiceover, unfinishedVoiceover } from "@/lib/integrations/voiceover";
import { removeFromAccount } from "@/lib/library/cloud";
import { keepPlaceIn, setFinished } from "@/lib/library/handoff";
import { useWorkPlace } from "@/lib/library/place";
import { deleteBook } from "@/lib/library/repository";
import type { Work } from "@/lib/library/works";
import { getDB } from "@/lib/storage/db";
import type { BookRecord } from "@/lib/storage/types";
import { coverIn, coverOut } from "./motion";
import { ChapterTrack, WorkCover } from "./WorkCover";

interface Actions {
  onOpen: (work: Work, mode: "read" | "listen") => void;
  onVoice: (text: BookRecord) => void;
  onEdit: (work: Work) => void;
}

/** A book from the shelf: how far you are, «Читать» and «Слушать», its files, and what can be done with it. */
export function BookSheet({ work, onClose, ...actions }: { work: Work | null; onClose: () => void } & Actions) {
  const { style } = useToned(work?.book.coverFileId, work?.book.coverUrl, "card");
  const cover = useRef<HTMLDivElement>(null);
  const id = work?.id;
  // The cover comes from its tile when the sheet opens, not when the book in it changes (an edition deleted).
  const landed = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!id) {
      landed.current = null;
      return;
    }
    if (landed.current) return;
    landed.current = id;
    return coverIn(id, cover.current?.querySelector<HTMLElement>("[data-cover]") ?? null);
  }, [id]);
  const close = () => {
    if (id) coverOut(id, cover.current?.querySelector<HTMLElement>("[data-cover]") ?? null);
    onClose();
  };
  return (
    <MotionConfig reducedMotion="user">
      <Sheet open={!!work} onClose={close} labelledBy="book-sheet-title" className="text-t-ink" style={{ ...style, background: "var(--t-bg)" } as CSSProperties} handleClassName="bg-t-ink/35">
        {work && <Contents work={work} coverRef={cover} onClose={close} {...actions} />}
      </Sheet>
    </MotionConfig>
  );
}

function Contents({ work, coverRef, onClose, onOpen, onVoice, onEdit }: { work: Work; coverRef: React.RefObject<HTMLDivElement | null>; onClose: () => void } & Actions) {
  const { book, text, audio } = work;
  const place = useWorkPlace(work);
  const done = place.pct >= 0.995;
  // Voicing goes on from the text when the audiobook was put together from its voiced part.
  const canVoice = !!text && text.format !== "pdf" && (!audio || isPartialVoiceover(text.id, audio.id));
  const left = audio?.duration ? (place.pct > 0 && !done ? t("ещё {time}", { time: formatDuration(audio.duration * (1 - place.pct)) }) : formatDuration(audio.duration)) : undefined;
  const facts = [
    !isUnknownAuthor(book.author) && book.author,
    audio?.narrator && t("читает {name}", { name: audio.narrator }),
  ].filter(Boolean).join(" · ");
  const mark = async () => {
    await setFinished(work, !done);
    toast(done ? t("Книга снова в непрочитанных") : t("Книга отмечена прочитанной"));
  };
  return (
    <div className="mx-auto max-w-[560px] px-5 pb-1 pt-1.5">
      <div className="flex items-end gap-4">
        <div ref={coverRef} className="w-[122px] shrink-0">
          <WorkCover work={work} lazy={false} className="rounded-[8px] shadow-[0_24px_40px_-16px_rgb(0_0_0/0.8)]" />
        </div>
        <div className="min-w-0 flex-1 pb-1">
          <h2 id="book-sheet-title" className="line-clamp-5 text-[25px] font-extrabold leading-[1.05] tracking-[-0.022em] [overflow-wrap:anywhere]">{book.title}</h2>
          {facts && <p className="mt-[7px] text-[15px] leading-snug text-t-ink/80">{facts}</p>}
        </div>
      </div>

      <ChapterTrack parts={place.parts} className="mt-[22px]" />
      <div className="mt-2 flex justify-between gap-3 text-[13px] font-medium text-t-ink/80">
        <span className="min-w-0 truncate">{done ? t("Прочитана") : place.chapter ?? t("Ещё не начата")}</span>
        <span className="tabular shrink-0">{place.pct > 0 && !done ? `${Math.round(place.pct * 100)}%` : `${place.chapters} ${pl(place.chapters, "глава|главы|глав")}`}</span>
      </div>

      <div className="mt-[18px] flex gap-2">
        {text && <Big primary icon={<BookOpen size={20} strokeWidth={2} />} label={t("Читать")} note={audio ? place.chapter : undefined} onClick={() => onOpen(work, "read")} />}
        {audio && <Big primary={!text} icon={<PlayGlyph size={20} />} label={t("Слушать")} note={left} onClick={() => onOpen(work, "listen")} />}
        {!audio && canVoice && (
          <Big icon={<AudioLines size={20} strokeWidth={2} />} label={unfinishedVoiceover(text.id) ? t("Продолжить озвучку") : t("Озвучить")} onClick={() => onVoice(text)} />
        )}
      </div>

      <div className="mt-[18px] divide-y divide-t-ink/13 border-t [border-top-color:rgb(255_250_243/0.13)]">
        {text && <FileRow key={text.id} work={work} edition={text} onGone={onClose} />}
        {audio && <FileRow key={audio.id} work={work} edition={audio} onGone={onClose} />}
        {audio && canVoice && <Row icon={<AudioLines size={18} strokeWidth={2} />} onClick={() => onVoice(text)}>{t("Продолжить озвучку")}</Row>}
        <Row icon={done ? <RotateCcw size={18} strokeWidth={2} /> : <Check size={18} strokeWidth={2.2} />} onClick={() => void mark()}>
          {done ? t("Вернуть в непрочитанные") : t("Отметить прочитанной")}
        </Row>
        <Row icon={<PencilLine size={18} strokeWidth={2} />} onClick={() => onEdit(work)}>{t("Название и обложка")}</Row>
      </div>
    </div>
  );
}

function Big({ icon, label, note, primary, onClick }: { icon: ReactNode; label: string; note?: string; primary?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("flex h-[60px] min-w-0 flex-1 items-center gap-[11px] rounded-full px-[18px] text-left text-[15px] font-bold leading-[1.2] transition-transform active:scale-[0.98]", primary ? "bg-t-btn text-t-btn-ink" : "bg-t-chip text-t-ink")}
    >
      <span className="shrink-0">{icon}</span>
      <span className="min-w-0">
        <span className={cn("block", note ? "truncate" : "line-clamp-2")}>{label}</span>
        {note && <span className="block truncate text-[12px] font-medium opacity-80">{note}</span>}
      </span>
    </button>
  );
}

const row = "flex min-h-12 w-full items-center gap-3 py-1 text-left text-[15px] font-medium";

function Row({ icon, onClick, children }: { icon: ReactNode; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={cn(row, "active:opacity-70")}>
      <span className="shrink-0">{icon}</span>
      {children}
    </button>
  );
}

/** «MP3 × 4»: what an audiobook's files are. */
function useAudioFormat(book: BookRecord): string | undefined {
  return useLiveQuery(async () => {
    if (book.format !== "audio") return undefined;
    const names = (await getDB().files.bulkGet(book.sourceFileIds)).flatMap((f) => (f ? [f.name] : []));
    const kinds = [...new Set(names.map((n) => /\.([a-z0-9]{2,4})$/i.exec(n)?.[1].toUpperCase()).filter(Boolean))];
    return kinds.length === 1 ? `${kinds[0]}${names.length > 1 ? ` × ${names.length}` : ""}` : undefined;
  }, [book.id]);
}

/** One edition on the device; it can be deleted without the other. */
function FileRow({ work, edition, onGone }: { work: Work; edition: BookRecord; onGone: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const audio = edition.format === "audio";
  const pair = !!work.text && !!work.audio;
  const kind = useAudioFormat(edition);
  // With an account the book can leave this device only (it stays in the account) or the account too.
  const inAccount = useIdentity((s) => s.status === "signedIn") && !!edition.syncKey;
  const remove = async (everywhere: boolean) => {
    if (pair) await keepPlaceIn(work, audio ? "read" : "listen");
    unloadIfCurrent(edition.id);
    if (everywhere && edition.syncKey) await removeFromAccount({ key: edition.syncKey, format: edition.format, title: edition.title, author: edition.author });
    if (!pair) onGone();
    await deleteBook(edition.id);
    toast(
      inAccount ? (everywhere ? t("Книга удалена отовсюду") : t("Книга удалена с устройства и осталась в аккаунте"))
        : pair ? (audio ? t("Аудио удалено, текст остался") : t("Текст удалён, аудио осталось"))
        : t("Книга удалена"),
    );
  };
  const danger = "h-10 rounded-full px-4 text-[14px] font-semibold active:opacity-80";
  return (
    <div>
      <div className={row}>
        <span className="shrink-0">{audio ? <Headphones size={18} strokeWidth={2} /> : <BookOpen size={18} strokeWidth={2} />}</span>
        <span className="min-w-0 flex-1">
          {audio ? t("Аудио") : t("Текст")}
          <span className="tabular block text-[12.5px] font-normal text-t-ink/72">
            {[audio ? kind : formatLabel(edition.format), formatBytes(edition.fileSize), audio && edition.duration ? formatDuration(edition.duration) : null].filter(Boolean).join(" · ")}
          </span>
        </span>
        <button
          type="button"
          aria-label={audio ? t("Удалить аудио") : t("Удалить текст")}
          aria-expanded={confirm}
          onClick={() => setConfirm((v) => !v)}
          className="-mr-2.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-t-ink/72 active:bg-t-chip"
        >
          <Trash2 size={18} strokeWidth={2} />
        </button>
      </div>
      {confirm && (
        <div className="flex flex-wrap gap-2 pb-3 pl-[30px]">
          {inAccount ? (
            <>
              <button type="button" className={cn(danger, "bg-t-btn text-t-btn-ink")} onClick={() => void remove(false)}>{t("Только с этого устройства")}</button>
              <button type="button" className={cn(danger, "bg-[#8c1d18] text-white")} onClick={() => void remove(true)}>{t("Отовсюду, и из аккаунта")}</button>
            </>
          ) : (
            <button type="button" className={cn(danger, "bg-[#8c1d18] text-white")} onClick={() => void remove(false)}>{t("Точно удалить")}</button>
          )}
          <button type="button" className={cn(danger, "bg-t-chip")} onClick={() => setConfirm(false)}>{t("Оставить")}</button>
        </div>
      )}
    </div>
  );
}
