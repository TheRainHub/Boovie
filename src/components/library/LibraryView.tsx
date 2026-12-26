"use client";

import { PLAY_BUILD } from "@/lib/distribution";

import { BookOpen, Check, FilePlus2, FolderPlus, LayoutGrid, Library, Plus, Search, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { VoiceoverSheet } from "@/components/integrations/VoiceoverSheet";
import { PlayGlyph } from "@/components/player/icons";
import { TopNav } from "@/components/shell/TopNav";
import { Button, cn } from "@/components/ui/primitives";
import { unlockAudio } from "@/lib/audio/player";
import { useToned } from "@/lib/covers/tone";
import { formatDuration } from "@/lib/format";
import { isUnknownAuthor, locale, pl, t } from "@/lib/i18n";
import { useCurrentBook } from "@/lib/library/current";
import { openAtSpot, prepareWork, useFoundSpot } from "@/lib/library/handoff";
import { useAllProgress, useBooks } from "@/lib/library/hooks";
import { useWorkPlace } from "@/lib/library/place";
import type { TextHit } from "@/lib/library/textSearch";
import { keepInUrl, lookPref, NOTHING, sortPref, usePickedInUrl, type Picked } from "@/lib/library/view";
import { groupWorks, hasEdition, sortWorks, wordsOf, type Work, type WorkStatus } from "@/lib/library/works";
import type { BookRecord } from "@/lib/storage/types";
import { BookEditor } from "./BookEditor";
import { BookSheet } from "./BookSheet";
import { Bookshelf } from "./Bookshelf";
import { CloudShelf } from "./CloudShelf";
import { DropTarget, ImportSheet, useImportPicker } from "./ImportPicker";
import { LibrarySearch } from "./LibrarySearch";
import { remember, settle, turnAway, type Pending } from "./motion";
import { SortMenu } from "./SortMenu";
import { ChapterTrack, WorkCover } from "./WorkCover";

const STATUSES: WorkStatus[] = ["going", "new", "done"];

/**
 * «Книги»: search, filters, the book you are on, then every other book once — a text and its audiobook are one.
 * A tap opens the book's sheet (BookSheet) with «Читать», «Слушать» and everything else that can be done with it.
 */
export function LibraryView() {
  const books = useBooks();
  const progress = useAllProgress();
  const current = useCurrentBook();
  const router = useRouter();
  const look = lookPref.use();
  const sort = sortPref.use();
  const [sheetFor, setSheetFor] = useState<string[]>([]);
  const [editFor, setEditFor] = useState<string[]>([]);
  const [voiceFor, setVoiceFor] = useState<BookRecord | null>(null);
  const [adding, setAdding] = useState(false);
  const { inputs, openFiles, openFolder } = useImportPicker();

  // What is searched for and filtered by: from the address at first (coming back from a book), then as changed here.
  const kept = usePickedInUrl();
  const [changed, setChanged] = useState<Picked | null>(null);
  const picked = changed ?? kept;
  const { query, status, audio } = picked;
  useEffect(() => {
    if (!changed) return;
    // Not on every letter: Safari allows only so many address changes in a row.
    const timer = setTimeout(() => keepInUrl(changed), 250);
    return () => clearTimeout(timer);
  }, [changed]);

  // A passage opened from the search has been seen: the book opens at the reader's own place again.
  useEffect(() => useFoundSpot.setState({ spot: null }), []);

  const works = useMemo(() => groupWorks(books ?? [], progress), [books, progress]);
  const shown = useMemo(
    () => sortWorks(works.filter((w) => (!status || w.status === status) && (!audio || w.audio)), sort, locale(), isUnknownAuthor),
    [works, status, audio, sort],
  );
  const find = (ids: string[]) => (ids.length ? works.find((w) => ids.some((id) => hasEdition(w, id))) ?? null : null);
  const ids = (w: Work) => [w.text?.id, w.audio?.id].filter((id): id is string => !!id);

  const loading = books === undefined || progress === undefined || current === undefined;
  const empty = books !== undefined && books.length === 0;
  const searching = wordsOf(query).length > 0;
  const now = look === "grid" && sort === "recent" && !status && !audio && current ? works.find((w) => hasEdition(w, current.book.id)) : undefined;
  const tiles = now ? shown.filter((w) => w !== now) : shown;

  // ── Movement ──────────────────────────────────────────────────────────────────────
  const body = useRef<HTMLDivElement>(null);
  const pending = useRef<Pending | null>(null);
  // The tiles rise into place when the page opens; after that they only move.
  const [arrived, setArrived] = useState(false);
  const play = () => {
    if (pending.current && settle(body.current, pending.current)) pending.current = null;
  };
  useLayoutEffect(play);
  const change = (apply: () => void, kind: Pending["kind"] = "move") => {
    pending.current = remember(body.current, kind);
    setArrived(true);
    apply();
  };
  const filter = (next: Partial<Picked>) => change(() => setChanged({ ...picked, ...next }));
  const turning = useRef(false);
  const turn = async () => {
    if (turning.current) return;
    turning.current = true;
    await turnAway(body.current);
    turning.current = false;
    change(() => lookPref.set(look === "grid" ? "shelf" : "grid"), "turn");
  };

  // ── Opening ───────────────────────────────────────────────────────────────────────
  const leaving = useRef(false);
  const leave = async (prepare: Promise<void>, href: string) => {
    if (leaving.current) return;
    leaving.current = true;
    // The book opens even if its place couldn't be brought along.
    await prepare.catch(() => undefined);
    leaving.current = false;
    router.push(href);
  };
  const open = (w: Work, mode: "read" | "listen") => {
    // From the tap itself: iOS lets the audio start only then.
    if (mode === "listen") unlockAudio();
    void leave(prepareWork(w, mode), `/book/?id=${w.id}&mode=${mode}`);
  };
  const openSpot = (h: TextHit) => {
    keepInUrl(picked);
    void leave(openAtSpot(h.work, { chapterIndex: h.chapterIndex, start: h.start, end: h.end }), `/book/?id=${h.work.id}&mode=read`);
  };
  const showSheet = (w: Work) => setSheetFor(ids(w));

  return (
    <DropTarget>
      <main className="mx-auto max-w-[1280px] pt-[calc(var(--sat)+14px)]">
        <TopNav />

        {empty ? (
          <>
            <EmptyState onFiles={openFiles} onFolder={openFolder} />
            <CloudShelf />
          </>
        ) : (
          <div ref={body}>
            <div className="mt-3.5 flex gap-2 px-5 sm:mt-5 sm:px-8">
              <label className="flex h-11 min-w-0 flex-1 items-center gap-[9px] rounded-full bg-surface-2 px-3.5 text-ink-2 focus-within:ring-2 focus-within:ring-ink sm:max-w-[560px]">
                <Search size={18} strokeWidth={2.1} className="shrink-0" />
                <input
                  value={query}
                  onChange={(e) => setChanged({ ...picked, query: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && query) setChanged({ ...picked, query: "" });
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  placeholder={t("Книга, автор или фраза")}
                  aria-label={t("Поиск по книгам и тексту")}
                  enterKeyHint="search"
                  autoComplete="off"
                  className="h-full min-w-0 flex-1 bg-transparent text-[16px] font-medium text-ink !outline-none placeholder:text-ink-2"
                />
                {query && (
                  <button
                    type="button"
                    aria-label={t("Очистить")}
                    onClick={(e) => {
                      setChanged({ ...picked, query: "" });
                      e.currentTarget.parentElement?.querySelector("input")?.focus({ preventScroll: true });
                    }}
                    className="-mr-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
                  >
                    <X size={18} strokeWidth={2.1} />
                  </button>
                )}
              </label>
              <button
                type="button"
                aria-label={t("Добавить книги")}
                onClick={() => setAdding(true)}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-2 text-ink transition-transform active:scale-95"
              >
                <Plus size={20} strokeWidth={2.1} />
              </button>
            </div>

            {searching ? (
              <div className="px-5 sm:px-8">
                <LibrarySearch query={query} works={shownFirst(works)} onBook={showSheet} onSpot={openSpot} />
              </div>
            ) : (
              <>
                <Filters status={status} audio={audio} onChange={filter} />
                {!loading && now && <NowCard work={now} onDetails={() => showSheet(now)} onOpen={(mode) => open(now, mode)} />}
                {!loading && (
                  <div className="mt-3.5 flex min-h-9 items-center px-5 text-[14px] text-ink-2 sm:px-8">
                    <span className="mr-auto" data-count={shown.length}><b className="tabular font-bold text-ink">{shown.length}</b> {pl(shown.length, "книга|книги|книг")}</span>
                    <SortMenu value={sort} onChange={(s) => change(() => sortPref.set(s))} />
                    <button
                      type="button"
                      aria-label={look === "shelf" ? t("Показать обложками") : t("Показать на полке")}
                      onClick={() => void turn()}
                      className="-mr-2 ml-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink active:bg-ink/5"
                    >
                      {look === "shelf" ? <LayoutGrid size={20} strokeWidth={1.9} /> : <Library size={21} strokeWidth={1.9} />}
                    </button>
                  </div>
                )}
                {!loading && (shown.length === 0 ? (
                  <div className="px-5 pb-4 pt-7 text-[15px] leading-[1.45] text-ink-2 sm:px-8" role="status">
                    <p className="mb-1 text-[19px] font-bold text-ink">{t("Здесь пусто")}</p>
                    {status && audio ? t("Снимите один из фильтров.") : t("Таких книг на полке пока нет.")}
                  </div>
                ) : look === "shelf" ? (
                  <Bookshelf works={shown} onOpen={showSheet} onLaidOut={play} />
                ) : (
                  <div className="grid grid-cols-3 gap-x-3 gap-y-[18px] px-5 pt-2 sm:grid-cols-4 sm:gap-x-4 sm:gap-y-6 sm:px-8 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
                    {tiles.map((w, i) => (
                      <Tile key={w.id} work={w} index={i} rise={!arrived} onOpen={() => showSheet(w)} />
                    ))}
                  </div>
                ))}
                {!status && !audio && <CloudShelf />}
              </>
            )}
          </div>
        )}

        <ImportSheet open={adding} onClose={() => setAdding(false)} onFiles={openFiles} onFolder={openFolder} />
        <BookSheet
          work={find(sheetFor)}
          onClose={() => setSheetFor([])}
          onOpen={open}
          onVoice={setVoiceFor}
          onEdit={(w) => setEditFor(ids(w))}
        />
        <BookEditor work={find(editFor)} onClose={() => setEditFor([])} />
        <VoiceoverSheet book={voiceFor} onClose={() => setVoiceFor(null)} />
        {inputs}
      </main>
    </DropTarget>
  );
}

/** The search looks first in the books used last. */
const shownFirst = (works: Work[]) => [...works].sort((a, b) => b.recentAt - a.recentAt);

/** One status at a time: the chosen one stays with a cross, the others fold away. «Аудио» goes with any of them. */
function Filters({ status, audio, onChange }: { status: WorkStatus | null; audio: boolean; onChange: (next: Partial<Picked>) => void }) {
  const names: Record<WorkStatus, string> = { going: t("Начатые"), new: t("Новые"), done: t("Прочитано") };
  const chip = (on: boolean) => cn(
    "flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-[11px] text-[13px] font-semibold transition-colors duration-150 sm:px-3.5 sm:text-[14px]",
    on ? "bg-ink text-bg" : "bg-surface-2 text-ink",
  );
  return (
    <div role="group" aria-label={t("Фильтр книг")} className="no-scrollbar mt-3 flex gap-[5px] overflow-x-auto px-5 sm:gap-1.5 sm:px-8">
      {STATUSES.filter((s) => !status || s === status).map((s) => (
        <button key={s} type="button" data-flip={`chip-${s}`} aria-pressed={s === status} onClick={() => onChange({ status: s === status ? NOTHING.status : s })} className={chip(s === status)}>
          {names[s]}
          {s === status && <X size={14} strokeWidth={2.4} />}
        </button>
      ))}
      <button type="button" data-flip="chip-audio" aria-pressed={audio} onClick={() => onChange({ audio: !audio })} className={chip(audio)}>
        {audio || status ? t("С аудио") : t("Аудио")}
        {audio && <X size={14} strokeWidth={2.4} />}
      </button>
    </div>
  );
}

/** The book you are on, in its own colour, with how far you are by chapters. */
function NowCard({ work, onDetails, onOpen }: { work: Work; onDetails: () => void; onOpen: (mode: "read" | "listen") => void }) {
  const { book, text, audio } = work;
  const { style } = useToned(book.coverFileId, book.coverUrl, "card");
  const place = useWorkPlace(work);
  const pill = "flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold transition-transform active:scale-[0.97] sm:h-11 sm:px-5 sm:text-[15px]";
  return (
    <section
      aria-label={t("Сейчас")}
      data-now={work.id}
      className="mx-5 mt-3.5 flex gap-3.5 rounded-[22px] p-3.5 text-t-ink sm:mx-8 sm:gap-5 sm:p-5"
      style={{ ...style, background: "var(--t-bg)" } as CSSProperties}
    >
      <button type="button" data-flip={work.id} data-work={work.id} onClick={onDetails} aria-label={t("О книге «{title}»", { title: book.title })} className="w-[78px] shrink-0 self-start sm:w-[112px]">
        <WorkCover work={work} lazy={false} />
      </button>
      <div className="flex min-w-0 flex-1 flex-col">
        <h2 className="line-clamp-2 text-balance text-[19px] font-extrabold leading-[1.12] tracking-[-0.02em] sm:text-[26px]">{book.title}</h2>
        <p className="mt-1 flex text-[13px] font-medium text-t-ink/77 sm:text-[15px]">
          {place.pct > 0 ? (
            <>
              {place.chapter && <span className="min-w-0 truncate">{place.chapter}</span>}
              <span className="tabular shrink-0">{place.chapter && <>&nbsp;· </>}{place.pct >= 0.995 ? t("Прочитана") : `${Math.round(place.pct * 100)}%`}</span>
            </>
          ) : t("Ещё не начата")}
        </p>
        <ChapterTrack thin parts={place.parts} className="mt-[11px]" />
        <div className="mt-auto flex flex-wrap gap-[7px] pt-[9px]">
          {text && (
            <button type="button" onClick={() => onOpen("read")} className={cn(pill, "bg-t-btn text-t-btn-ink")}>
              <BookOpen size={15} strokeWidth={2.2} /> {t("Читать")}
            </button>
          )}
          {audio && (
            <button type="button" onClick={() => onOpen("listen")} className={cn(pill, text ? "bg-t-chip" : "bg-t-btn text-t-btn-ink")}>
              <PlayGlyph size={15} /> {t("Слушать")}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function Tile({ work, index, rise, onOpen }: { work: Work; index: number; rise: boolean; onOpen: () => void }) {
  const { book, audio, pct, status } = work;
  return (
    <button
      type="button"
      data-flip={work.id}
      data-work={work.id}
      data-format={work.text && audio ? "both" : book.format}
      data-status={status}
      onClick={onOpen}
      aria-label={isUnknownAuthor(book.author) ? book.title : `${book.title}, ${book.author}`}
      className={cn("block min-w-0 text-left", rise && "rise")}
      style={{ "--i": index } as CSSProperties}
    >
      <WorkCover work={work} badge />
      <span className="mt-2 block truncate text-[12.5px] font-semibold leading-[1.25] tracking-[-0.01em] sm:text-[14px]">{book.title}</span>
      <span className="tabular mt-0.5 flex h-[17px] items-center gap-1.5 text-[12px] font-medium text-ink-2">
        {status === "done" ? (
          <><Check size={13} strokeWidth={2.4} className="shrink-0" />{t("Прочитана")}</>
        ) : status === "going" ? (
          <>
            <span className="h-[3px] flex-1 overflow-hidden rounded-full bg-track"><span className="block h-full rounded-full bg-accent" style={{ width: `${pct * 100}%` }} /></span>
            {Math.round(pct * 100)}%
          </>
        ) : !work.text && audio?.duration ? formatDuration(audio.duration) : t("Новая")}
      </span>
    </button>
  );
}

function EmptyState({ onFiles, onFolder }: { onFiles: () => void; onFolder: () => void }) {
  return (
    <section className="px-5 pt-10 sm:px-8">
      <p className="display text-[30px]">{t("Книг пока нет")}</p>
      <p className="mt-3 max-w-[420px] text-[16px] leading-[1.5] text-ink-2">
        {PLAY_BUILD ? t("Добавьте книги с устройства. После импорта их можно читать и слушать без интернета.") : t("Добавьте файлы или папку с аудиокнигой — или возьмите классику в магазине. Всё работает без интернета.")}
      </p>
      <div className="mt-7 grid max-w-[420px] gap-2.5">
        <Button size="lg" icon={<FilePlus2 size={19} strokeWidth={2} />} onClick={onFiles}>{t("Добавить файлы")}</Button>
        <Button size="lg" variant="secondary" icon={<FolderPlus size={19} strokeWidth={2} />} onClick={onFolder}>{t("Папку с аудиокнигой")}</Button>
        {!PLAY_BUILD && <Link href="/store/" className="mt-1 py-3 text-center font-semibold">{t("Открыть магазин")}</Link>}
      </div>
    </section>
  );
}
