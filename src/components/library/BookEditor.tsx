"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { FileText, ImageIcon } from "lucide-react";
import { useState } from "react";
import { BookCover } from "@/components/ui/BookCover";
import { Button, cn, Segmented } from "@/components/ui/primitives";
import { Sheet } from "@/components/ui/Sheet";
import { toast } from "@/components/ui/Toaster";
import { refreshPlayerInfo } from "@/lib/audio/player";
import { refreshGeneratedCover } from "@/lib/covers/auto";
import { splitAuthorTitle, tidyName } from "@/lib/covers/names";
import { useChapterList } from "@/lib/library/hooks";
import { updateBookInfo } from "@/lib/library/repository";
import type { Work } from "@/lib/library/works";
import { getDB } from "@/lib/storage/db";
import type { BookRecord } from "@/lib/storage/types";
import { isUnknownAuthor, t } from "@/lib/i18n";
import { CoverPicker } from "./CoverPicker";

const field = "h-12 w-full rounded-[14px] bg-surface-2 px-4 text-[16px] font-medium outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-ink/15";

/**
 * Title, author, narrator, covers and chapter names, for books whose tags or file names got them wrong. A text and
 * its audiobook share the title and the author; each has a cover and chapters of its own.
 */
export function BookEditor({ work, onClose }: { work: Work | null; onClose: () => void }) {
  const [coverFor, setCoverFor] = useState<string | null>(null);
  const editions = [work?.text, work?.audio];
  return (
    <>
      <Sheet open={!!work} onClose={onClose} labelledBy="book-editor-title">
        {work && <EditorForm key={work.id} work={work} onClose={onClose} onCover={setCoverFor} />}
      </Sheet>
      <CoverPicker book={editions.find((b) => b && b.id === coverFor) ?? null} onClose={() => setCoverFor(null)} />
    </>
  );
}

function EditorForm({ work, onClose, onCover }: { work: Work; onClose: () => void; onCover: (bookId: string) => void }) {
  const { book, text, audio: audioBook } = work;
  const editions = [text, audioBook].filter((b): b is BookRecord => !!b);
  const audio = !!audioBook;
  const [title, setTitle] = useState(book.title);
  const [author, setAuthor] = useState(isUnknownAuthor(book.author) ? "" : book.author);
  const [narrator, setNarrator] = useState(audioBook?.narrator ?? "");
  // Chapter titles changed so far, by edition and index.
  const [edits, setEdits] = useState<Map<string, string>>(new Map());
  const [saving, setSaving] = useState(false);
  const [listed, setListed] = useState<"text" | "audio">(text ? "text" : "audio");
  const textChapters = useChapterList(text?.id);
  const audioChapters = useChapterList(audioBook?.id);
  const chapters = listed === "text" ? textChapters : audioChapters;
  const keyOf = (index: number, of = listed) => `${of}:${index}`;
  const fileNames = useLiveQuery(async () => (await getDB().files.bulkGet(book.sourceFileIds)).flatMap((f) => (f ? [f.name] : [])), [book.id]);

  // A single source file may name the book better than its tags: offer its name, with and without the author part.
  const fromFile = fileNames?.length === 1 ? fileNames[0] : undefined;
  const split = fromFile ? splitAuthorTitle(fromFile, true) : null;
  const suggestions = [...new Set([fromFile && tidyName(fromFile), split?.title].filter((s): s is string => !!s && s !== title.trim()))];

  const save = async () => {
    const name = title.trim();
    if (!name || saving) return;
    setSaving(true);
    try {
      const by = author.trim() || (isUnknownAuthor(book.author) ? book.author : t("Неизвестный автор"));
      for (const edition of editions) {
        const kind = edition.format === "audio" ? "audio" : "text";
        const renamed = new Map((kind === "audio" ? audioChapters : textChapters)?.flatMap((c) => {
          const v = edits.get(keyOf(c.index, kind))?.trim();
          return v && v !== c.title ? [[c.index, v] as const] : [];
        }));
        const reader = kind === "audio" ? narrator.trim() : edition.narrator ?? "";
        // An edition nothing was changed in isn't uploaded to the account again.
        if (edition.title === name && edition.author === by && (edition.narrator ?? "") === reader && !renamed.size) continue;
        await updateBookInfo(edition.id, { title: name, author: by, narrator: reader }, renamed);
        await refreshPlayerInfo(edition.id);
        void refreshGeneratedCover(edition.id, () => void refreshPlayerInfo(edition.id)).catch(() => undefined);
      }
      toast(t("Сохранено"), "success");
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : t("Не удалось сохранить"));
      setSaving(false);
    }
  };

  return (
    <form
      className="px-5 pb-4 pt-2"
      onSubmit={(e) => {
        // The keyboard's return key only closes the keyboard: several chapters can be renamed before saving.
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur();
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="book-editor-title" className="display text-[24px]">{t("Название и обложка")}</h2>
        <Button size="sm" disabled={!title.trim() || saving} onClick={() => void save()}>{t("Готово")}</Button>
      </div>

      <div className="mt-4 flex items-end gap-5">
        {editions.map((b) => {
          const square = b.format === "audio";
          return (
            <button key={b.id} type="button" onClick={() => onCover(b.id)} aria-label={editions.length < 2 ? t("Сменить обложку") : square ? t("Сменить обложку аудио") : t("Сменить обложку текста")} className={cn("group text-left", square ? "w-[108px]" : "w-[72px]")}>
              <BookCover fileId={b.coverFileId} url={b.coverUrl} title={b.title} author={b.author} square={square} sizes="sm" />
              <span className="mt-1.5 flex items-center gap-1 text-[12.5px] font-semibold text-ink-2 group-active:opacity-70"><ImageIcon size={14} strokeWidth={2} className="shrink-0" /> {t("Сменить")}</span>
            </button>
          );
        })}
      </div>

      <label className="mt-5 block">
        <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">{t("Название")}</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label={t("Название")} className={field} enterKeyHint="done" />
      </label>
      {suggestions.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setTitle(s);
                if (split && s === split.title && !author.trim()) setAuthor(split.author);
              }}
              className="flex max-w-full items-center gap-1.5 rounded-full bg-surface-2 px-3 py-1.5 text-left text-[13.5px] font-medium text-ink-2 active:opacity-80"
            >
              <FileText size={14} strokeWidth={2} className="shrink-0" />
              <span className="truncate">{t("Из имени файла:")} <span className="text-ink">{s}</span></span>
            </button>
          ))}
        </div>
      )}

      <label className="mt-4 block">
        <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">{t("Автор")}</span>
        <input value={author} onChange={(e) => setAuthor(e.target.value)} aria-label={t("Автор")} placeholder={t("Неизвестный автор")} className={field} enterKeyHint="done" />
      </label>
      {audio && (
        <label className="mt-4 block">
          <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">{t("Читает")}</span>
          <input value={narrator} onChange={(e) => setNarrator(e.target.value)} aria-label={t("Читает")} placeholder={t("Чтец")} className={field} enterKeyHint="done" />
        </label>
      )}

      {!!chapters?.length && (
        <section className="mt-7">
          <h3 className="text-[13px] font-semibold text-ink-2">{listed === "audio" ? t("Главы и части") : t("Главы")} · {chapters.length}</h3>
          {editions.length > 1 && (
            <Segmented className="mt-2 flex w-full" size="sm" value={listed} onChange={setListed} options={[{ value: "text", label: t("Текст") }, { value: "audio", label: t("Аудио") }]} />
          )}
          <ol className="mt-2 grid gap-1.5">
            {chapters.map((c) => (
              <li key={c.index} className="flex items-center gap-2.5">
                <span className="tabular w-7 shrink-0 text-right text-[13px] text-ink-3">{c.index + 1}</span>
                <input
                  value={edits.get(keyOf(c.index)) ?? c.title}
                  onChange={(e) => {
                    const v = e.target.value;
                    setEdits((m) => new Map(m).set(keyOf(c.index), v));
                  }}
                  aria-label={t("Глава {n}", { n: c.index + 1 })}
                  className="h-10 min-w-0 flex-1 rounded-[12px] bg-surface-2 px-3 text-[15px] font-medium outline-none focus:ring-2 focus:ring-ink/15"
                  enterKeyHint="done"
                />
              </li>
            ))}
          </ol>
        </section>
      )}

      <Button size="lg" className="mt-6 w-full" disabled={!title.trim() || saving} onClick={() => void save()}>{t("Сохранить")}</Button>
    </form>
  );
}
