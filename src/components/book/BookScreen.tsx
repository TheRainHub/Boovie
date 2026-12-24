"use client";

import { AudioLines, BookOpen, ChevronLeft, Download, Headphones, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { VoiceoverSheet } from "@/components/integrations/VoiceoverSheet";
import { PlayerPanel } from "@/components/player/PlayerPanel";
import { PdfReader } from "@/components/reader/PdfReader";
import { TextReader } from "@/components/reader/TextReader";
import { BookCover } from "@/components/ui/BookCover";
import { CoverBackdrop } from "@/components/ui/CoverBackdrop";
import { Button, IconButton, ProgressBar, Segmented, Spinner } from "@/components/ui/primitives";
import { toast } from "@/components/ui/Toaster";
import { storeItem } from "@/data/catalog";
import { openAudioBook, usePlayer } from "@/lib/audio/player";
import { useToned } from "@/lib/covers/tone";
import { formatClock } from "@/lib/format";
import { useCarried, useFoundSpot } from "@/lib/library/handoff";
import { useBook, useChapterList, useProgress, type ChapterMeta } from "@/lib/library/hooks";
import { downloadStoreItem, useImports } from "@/lib/library/importer";
import { chapterName } from "@/lib/library/place";
import { claimRemotePositions, useRemoteJump } from "@/lib/library/cloud";
import { getProgress, journaledPosition, markOpened, updateProgress } from "@/lib/library/repository";
import { PAPERS, useReaderPrefs } from "@/lib/reader/prefs";
import { companionPosition } from "@/lib/reader/sync";
import { loadTiming, timedPosition, useTiming } from "@/lib/reader/timing";
import type { BookRecord } from "@/lib/storage/types";
import { useTheme } from "@/lib/theme";
import { t } from "@/lib/i18n";

type Mode = "read" | "listen";
const LOOKUPS = 4;

export function BookScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const id = params.get("id");
  // A miss right after the book was added is looked up again a few times before «not found».
  const [attempt, setAttempt] = useState(0);
  const book = useBook(id, attempt);
  const companion = useBook(book?.companionId);
  const retrying = book === null && attempt % LOOKUPS !== LOOKUPS - 1;
  useEffect(() => {
    if (!retrying) return;
    const t = setTimeout(() => setAttempt((a) => a + 1), 400);
    return () => clearTimeout(t);
  }, [retrying, attempt]);

  const textBook = book ? (book.format === "audio" ? companion : book) : undefined;
  const audioBook = book ? (book.format === "audio" ? book : companion) : undefined;
  const requested = params.get("mode");
  const mode: Mode = requested === "listen" || requested === "read" ? requested : book?.format === "audio" ? "listen" : "read";

  const textChapters = useChapterList(textBook?.id);
  const audioChapters = useChapterList(audioBook?.id);
  const textProgress = useProgress(textBook?.id);
  const [readerKey, setReaderKey] = useState(0);
  // A place to open the next reader at, before the database query has caught up with it.
  const [forcedAt, setForcedAt] = useState<{ key: number; currentChapterIndex: number; scrollOffsetOrPage: number; offset?: number } | null>(null);

  // Reader chrome follows the paper tint (dark paper → dark chrome); restore the app theme on exit.
  const paperDark = PAPERS[useReaderPrefs((s) => s.paper)].dark;
  useEffect(() => {
    if (mode !== "read") return;
    document.documentElement.setAttribute("data-theme", paperDark ? "dark" : "light");
    return () => useTheme.getState().sync();
  }, [mode, paperDark]);

  const flushReader = useRef<() => Promise<void>>(null);
  const voiceTime = useRef<() => number | null>(null);
  const setMode = useCallback(
    async (next: Mode) => {
      if (next === mode || !book) return;
      const player = usePlayer.getState();
      const speaking = !!audioBook && player.bookId === audioBook.id && player.isPlaying;
      const pageTime = next === "listen" ? voiceTime.current?.() ?? null : null;
      if (next === "listen") await flushReader.current?.();
      const timing = textBook?.format === "pdf" ? null : await loadTiming(audioBook);
      // WhisperSync-style hand-off: whichever edition was used last wins; position maps by chapter + fraction.
      if (textBook && audioBook && textChapters && audioChapters) {
        const [tp, saved] = await Promise.all([getProgress(textBook.id), getProgress(audioBook.id)]);
        // While it plays, the player is ahead of what it has saved.
        const ap = speaking ? { ...saved, audioTimestamp: player.position, updatedAt: Date.now() } : saved;
        if (next === "listen" && tp.updatedAt >= ap.updatedAt && tp.updatedAt > 0) {
          const near = companionPosition(textChapters, audioChapters, tp, textBook.format, true);
          const time = pageTime ?? (timing && timedPosition(timing, tp, textChapters, true)?.audioTimestamp) ?? near.audioTimestamp;
          const ch = audioChapters.findLast((c) => (c.startTime ?? 0) <= time + 0.01) ?? audioChapters[near.currentChapterIndex];
          await openAudioBook(audioBook.id, { time, autoplay: false });
          toast(t("Синхронизировано: {where}", { where: `${ch?.title ?? ""} · ${formatClock(time - (ch?.startTime ?? 0))}` }), "success");
        } else if (next === "listen") {
          await openAudioBook(audioBook.id, { autoplay: false });
        } else if (next === "read" && ap.updatedAt > tp.updatedAt) {
          const { offset, ...exact } = (timing && timedPosition(timing, ap, textChapters, false)) ?? {};
          const position = { ...companionPosition(audioChapters, textChapters, ap, textBook.format, false), ...exact };
          const ti = position.currentChapterIndex;
          await updateProgress(textBook.id, { ...position, pdfOffset: undefined });
          setForcedAt({ key: readerKey + 1, currentChapterIndex: ti, scrollOffsetOrPage: position.scrollOffsetOrPage, offset });
          setReaderKey((k) => k + 1);
          toast(t("Синхронизировано: {where}", { where: textChapters[ti]?.title ?? "" }), "success");
        }
      } else if (next === "listen" && audioBook) {
        await openAudioBook(audioBook.id, { autoplay: false });
      }
      router.replace(`/book/?id=${book.id}&mode=${next}`, { scroll: false });
    },
    [audioBook, audioChapters, book, mode, readerKey, router, textBook, textChapters],
  );

  // While the text is open, a newer place from another device is offered instead of moving the page underneath.
  const readingId = mode === "read" ? textBook?.id : undefined;
  useEffect(() => {
    if (!readingId) return;
    const stop = claimRemotePositions((bookId, progress) => {
      if (bookId !== readingId) return false;
      useRemoteJump.setState({ bookId, progress });
      return true;
    });
    return () => {
      stop();
      useRemoteJump.setState({ bookId: null, progress: null });
    };
  }, [readingId]);
  const jump = useRemoteJump();
  const goToRemote = useCallback(async () => {
    const p = jump.progress;
    if (!textBook || !p || jump.bookId !== textBook.id) return;
    useRemoteJump.setState({ bookId: null, progress: null });
    await updateProgress(textBook.id, { currentChapterIndex: p.currentChapterIndex, scrollOffsetOrPage: p.scrollOffsetOrPage, pdfOffset: undefined, percentage: p.percentage });
    setForcedAt({ key: readerKey + 1, currentChapterIndex: p.currentChapterIndex, scrollOffsetOrPage: p.scrollOffsetOrPage });
    setReaderKey((k) => k + 1);
  }, [jump, readerKey, textBook]);

  // A passage found by the library's search: the reader opens at it, and the place it was at is offered.
  const spot = useFoundSpot((s) => s.spot);
  const carried = useCarried((s) => s.carried);
  const timed = !!useTiming(audioBook);
  const found = spot && spot.bookId === textBook?.id && !forcedAt ? spot : null;
  const goBack = async () => {
    if (!textBook || !found?.back) return;
    const { currentChapterIndex, scrollOffsetOrPage } = found.back;
    await updateProgress(textBook.id, { ...found.back, pdfOffset: undefined });
    setForcedAt({ key: readerKey + 1, currentChapterIndex, scrollOffsetOrPage });
    setReaderKey((k) => k + 1);
    useFoundSpot.setState({ spot: null });
  };

  // Make sure the player holds this audiobook when landing directly in listen mode. If it already does, landing
  // here still opens it: it becomes the book opened last (after an e-book, say), and the mini player is its own.
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (mode !== "listen" || !audioBook || loadedFor.current === audioBook.id) return;
    loadedFor.current = audioBook.id;
    if (usePlayer.getState().bookId !== audioBook.id) void openAudioBook(audioBook.id, { autoplay: false });
    else void markOpened(audioBook.id);
  }, [audioBook, mode]);

  if (book === undefined || retrying) return <Center><Spinner className="text-ink-2" /></Center>;
  if (book === null) {
    return (
      <Center>
        <p className="text-[16px] text-ink-2">{t("Книга не найдена на устройстве.")}</p>
        <div className="mt-4 flex gap-2">
          <Button onClick={() => setAttempt((a) => a + 1)}>{t("Попробовать ещё раз")}</Button>
          <Button variant="secondary" onClick={() => router.push("/library/")}>{t("К книгам")}</Button>
        </div>
      </Center>
    );
  }
  // The other edition is still loading: don't flash «no audio/text edition» meanwhile.
  if (book.companionId && companion === undefined) return <Center><Spinner className="text-ink-2" /></Center>;

  // The reader's bar (not toned) holds four buttons too: on a phone narrower than 420 px the other mode shows as
  // its sign only. The listening screen's bar has room for both words.
  const makeToggle = (toned: boolean) => {
    const label = (m: "read" | "listen", text: string) => <span className={!toned && m !== mode ? "max-[419px]:sr-only" : undefined}>{text}</span>;
    return (
      <Segmented
        layoutKey={toned ? "read-listen-toned" : "read-listen"}
        toned={toned}
        size="sm"
        value={mode}
        onChange={(m) => void setMode(m)}
        options={[
          { value: "read", label: label("read", t("Читать")), icon: <BookOpen size={15} strokeWidth={2.1} /> },
          { value: "listen", label: label("listen", t("Слушать")), icon: <Headphones size={15} strokeWidth={2.1} /> },
        ]}
      />
    );
  };
  const toggle = makeToggle(false);

  if (mode === "read") {
    if (!textBook) return <MissingEdition book={book} want="text" toggle={toggle} />;
    if (!textChapters || textProgress === undefined) return <Center><Spinner /></Center>;
    // A spot saved while the app was being hidden may not have reached the database.
    const journal = journaledPosition(textBook.id, textProgress);
    const at = (forcedAt?.key === readerKey ? forcedAt : null) ?? journal ?? textProgress;
    // Brought here from the audiobook by the library, and not moved since.
    const exact = carried && at && carried.bookId === textBook.id && carried.chapterIndex === at.currentChapterIndex && carried.fraction === at.scrollOffsetOrPage ? carried.offset : undefined;
    const offer = jump.bookId === textBook.id && jump.progress ? (
      <RemoteJump
        raised={timed}
        where={textBook.format === "pdf"
          ? t("страница {n}", { n: Math.round(jump.progress.scrollOffsetOrPage) })
          : [textChapters[jump.progress.currentChapterIndex]?.title, `${Math.round(jump.progress.percentage)}%`].filter(Boolean).join(" · ")}
        onGo={() => void goToRemote()}
        onClose={() => useRemoteJump.setState({ bookId: null, progress: null })}
      />
    ) : found?.back ? (
      <RemoteJump
        raised={timed}
        title={t("Вы остановились здесь")}
        action={t("Вернуться")}
        where={[chapterName(textChapters[found.back.currentChapterIndex]?.title, found.back.currentChapterIndex), `${Math.round(found.back.percentage)}%`].filter(Boolean).join(" · ")}
        onGo={() => void goBack()}
        onClose={() => useFoundSpot.setState({ spot: { ...found, back: undefined } })}
      />
    ) : null;
    if (textBook.format === "pdf") {
      return (
        <>
          <PdfReader initialOffset={at && "pdfOffset" in at ? at.pdfOffset : 0} flushRef={flushReader} key={`${textBook.id}-${readerKey}`} book={textBook} chapters={textChapters} initialPage={Math.round(at?.scrollOffsetOrPage ?? 1) || 1} toggle={toggle} />
          {offer}
        </>
      );
    }
    return (
      <>
        <TextReader
          flushRef={flushReader}
          voiceTimeRef={voiceTime}
          audioBook={audioBook}
          initialOffset={at && "offset" in at ? at.offset : exact}
          key={`${textBook.id}-${readerKey}`}
          book={textBook}
          chapters={textChapters}
          found={found ?? undefined}
          initialChapter={found?.chapterIndex ?? at?.currentChapterIndex ?? 0}
          initialFraction={at?.scrollOffsetOrPage ?? 0}
          toggle={toggle}
        />
        {offer}
      </>
    );
  }

  if (!audioBook) return <MissingEdition book={book} want="audio" toggle={toggle} />;
  return <ListenScreen audioBook={audioBook} toggle={makeToggle(true)} />;
}

/** «Слушать»: the whole screen in the colour of the audiobook's cover (with the cover blurred behind), and the player. */
function ListenScreen({ audioBook, toggle }: { audioBook: BookRecord; toggle: React.ReactNode }) {
  const loaded = usePlayer((s) => s.bookId === audioBook.id && s.chapters.length > 0);
  const { style } = useToned(audioBook.coverFileId, audioBook.coverUrl);
  return (
    <div className="relative isolate min-h-dvh text-t-ink" style={style}>
      <CoverBackdrop fileId={audioBook.coverFileId} url={audioBook.coverUrl} fixed />
      <TopBar toggle={toggle} toned />
      <div className="pt-[calc(var(--sat)+60px)] pb-[calc(var(--sab)+12px)]">
        {loaded ? <PlayerPanel variant="inline" /> : <div className="flex justify-center pt-40"><Spinner size={26} /></div>}
      </div>
    </div>
  );
}

function TopBar({ toggle, toned }: { toggle: React.ReactNode; toned?: boolean }) {
  const router = useRouter();
  return (
    <header className="fixed inset-x-0 top-0 z-30 pt-[var(--sat)]">
      <div className="mx-auto flex h-[56px] max-w-[760px] items-center gap-1 px-2">
        <IconButton label={t("Назад")} variant={toned ? "tonedGhost" : "ghost"} onClick={() => (window.history.length > 1 ? router.back() : router.push("/"))}>
          <ChevronLeft size={26} strokeWidth={2} />
        </IconButton>
        <div className="flex flex-1 justify-center">{toggle}</div>
        <div className="w-10" />
      </div>
    </header>
  );
}

/** Shown when the requested medium isn't in the library: offer the store companion if there is one. */
function MissingEdition({ book, want, toggle }: { book: BookRecord; want: "text" | "audio"; toggle?: React.ReactNode }) {
  const source = storeItem(book.storeId);
  const companion = storeItem(source?.companion);
  const job = useImports((s) => s.jobs.find((j) => j.storeId === companion?.id && j.status === "running"));
  const voicing = useImports((s) => s.jobs.find((j) => j.id === `voice-${book.id}` && j.status === "running"));
  const [voiceSheet, setVoiceSheet] = useState(false);
  const canVoice = want === "audio" && !companion && book.format !== "audio" && book.format !== "pdf";
  const router = useRouter();

  return (
    <div className="min-h-dvh bg-bg">
      {toggle && <TopBar toggle={toggle} />}
      <div className="mx-auto flex max-w-[420px] flex-col items-center px-6 pt-[calc(var(--sat)+110px)] text-center">
        <div className="w-40">
          <BookCover fileId={book.coverFileId} url={companion?.coverUrl ?? book.coverUrl} title={book.title} author={book.author} square={want === "audio"} />
        </div>
        <h2 className="display mt-8 text-[26px]">
          {want === "audio" ? (companion ? t("Аудиоверсия есть в магазине") : t("Аудиоверсия недоступна")) : companion ? t("Электронная версия есть в магазине") : t("Электронная версия недоступна")}
        </h2>
        <p className="mt-2 text-[16px] leading-relaxed text-ink-2">
          {companion
            ? t("Скачайте её — и переключайтесь между чтением и прослушиванием с синхронизацией по главам.")
            : canVoice
              ? t("Её можно сделать: ElevenLabs озвучит книгу глава за главой, и чтение с прослушиванием будут переключаться с той же главы.")
              : want === "audio"
                ? t("Для этой книги нет связанной аудиокниги. Загрузите MP3/M4B на полку, чтобы слушать.")
                : t("Для этой аудиокниги нет связанного текста.")}
        </p>
        {canVoice && (voicing ? (
          <div className="mt-6 w-full">
            <ProgressBar value={voicing.progress} />
            <div className="mt-2 text-[14px] text-ink-2 tabular">{voicing.stage} · {Math.round(voicing.progress * 100)}%</div>
          </div>
        ) : (
          <Button size="lg" className="mt-6" icon={<AudioLines size={18} strokeWidth={2} />} onClick={() => setVoiceSheet(true)}>
            {t("Озвучить через ElevenLabs")}
          </Button>
        ))}
        <VoiceoverSheet book={voiceSheet ? book : null} onClose={() => setVoiceSheet(false)} />
        {companion && (
          job ? (
            <div className="mt-6 w-full">
              <ProgressBar value={job.progress} />
              <div className="mt-2 text-[14px] text-ink-2 tabular">{job.stage} · {Math.round(job.progress * 100)}%</div>
            </div>
          ) : (
            <Button
              size="lg"
              className="mt-6"
              icon={<Download size={18} strokeWidth={2} />}
              onClick={async () => {
                try {
                  await downloadStoreItem(companion);
                  toast(t("Готово — можно переключаться"), "success");
                } catch {
                  toast(t("Не удалось скачать"), "error");
                }
              }}
            >
              {want === "audio" ? t("Скачать аудиоверсию") : t("Скачать текст")}
            </Button>
          )
        )}
        {!toggle && !companion && (
          <Button variant="secondary" className="mt-6" onClick={() => router.push("/library/")}>{t("К книгам")}</Button>
        )}
      </div>
    </div>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-dvh flex-col items-center justify-center bg-bg px-6 text-center">{children}</div>;
}

export type { ChapterMeta };

/** «You were further on another device», «you stopped here»: go there, or stay. */
function RemoteJump({ title, action, where, raised, onGo, onClose }: { /** Above the read-along button. */ raised?: boolean; title?: string; action?: string; where: string; onGo: () => void; onClose: () => void }) {
  return (
    <div className={`pointer-events-none fixed inset-x-0 z-[70] flex justify-center px-4 ${raised ? "bottom-[calc(var(--sab)+164px)]" : "bottom-[calc(var(--sab)+84px)]"}`} role="status">
      <div className="pointer-events-auto flex max-w-[520px] items-center gap-3 rounded-full bg-ink py-2 pl-5 pr-2 text-bg shadow-[0_12px_32px_-12px_rgb(0_0_0/0.5)]">
        <div className="min-w-0 text-[14px] leading-tight">
          <div className="font-semibold">{title ?? t("Место с другого устройства")}</div>
          <div className="truncate opacity-75">{where}</div>
        </div>
        <button type="button" onClick={onGo} className="h-9 shrink-0 rounded-full bg-bg px-4 text-[14px] font-semibold text-ink active:opacity-80">{action ?? t("Перейти")}</button>
        <button type="button" onClick={onClose} aria-label={t("Остаться здесь")} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full active:bg-bg/10">
          <X size={18} />
        </button>
      </div>
    </div>
  );
}
