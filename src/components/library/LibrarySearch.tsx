"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Spinner } from "@/components/ui/primitives";
import { BookCover } from "@/components/ui/BookCover";
import { authorOf, searchText, STORE_ITEMS, storeItem, type StoreItem } from "@/data/catalog";
import { PLAY_BUILD } from "@/lib/distribution";
import { isUnknownAuthor, t } from "@/lib/i18n";
import { chapterName } from "@/lib/library/place";
import { forgetTexts, searchTexts, type TextHit } from "@/lib/library/textSearch";
import { matches, spansIn, wordsOf, type Work } from "@/lib/library/works";
import { WorkCover } from "./WorkCover";

/** Shorter than this and nearly every page of every book has it. */
const TEXT_MIN = 3;
const STORE_MOST = 6;

function Marked({ text, words }: { text: string; words: string[] }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const [a, b] of spansIn(text, words)) {
    parts.push(text.slice(at, a), <mark key={a} className="found-mark">{text.slice(a, b)}</mark>);
    at = b;
  }
  return <>{parts}{text.slice(at)}</>;
}

/** The phrase in the texts: read a moment after the typing stops, shown as the books are gone through. */
function useTextHits(works: Work[], query: string): { hits: TextHit[]; busy: boolean } {
  const words = useMemo(() => wordsOf(query), [query]);
  const wanted = words.join(" ").length >= TEXT_MIN && works.some((w) => w.text && w.text.format !== "pdf");
  const key = words.join(" ");
  const [state, setState] = useState<{ key: string; hits: TextHit[]; done: boolean }>({ key: "", hits: [], done: false });
  // Progress changes while a book plays; the books to look in change only when one comes or goes.
  const shelf = works.map((w) => w.text?.id ?? "").join();
  useEffect(() => {
    if (!wanted) return;
    const stop = new AbortController();
    const timer = setTimeout(() => {
      void searchTexts(works, key.split(" "), stop.signal, (hits) => !stop.signal.aborted && setState({ key, hits, done: false }))
        .catch(() => undefined)
        .then(() => !stop.signal.aborted && setState((s) => ({ key, hits: s.key === key ? s.hits : [], done: true })));
    }, 220);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `shelf` stands for `works`
  }, [key, wanted, shelf]);
  useEffect(() => forgetTexts, []);
  if (!wanted) return { hits: [], busy: false };
  return state.key === key ? { hits: state.hits, busy: !state.done } : { hits: [], busy: true };
}

const rowClass = "flex w-full items-center gap-3 border-b border-line py-[9px] text-left active:opacity-70";
const heading = "mb-1 mt-[22px] text-[15px] font-bold";

/** What the search field finds: books of the shelf, places in their texts, books of the store. */
export function LibrarySearch({ query, works, onBook, onSpot }: { query: string; works: Work[]; onBook: (w: Work) => void; onSpot: (hit: TextHit) => void }) {
  const words = wordsOf(query);
  const { hits, busy } = useTextHits(works, query);
  const books = works.filter((w) => {
    const item = storeItem(w.book.storeId);
    return matches([w.book.title, w.book.author, w.audio?.title, w.audio?.author, w.audio?.narrator, item && searchText(item)].filter(Boolean).join(" "), words);
  });
  const owned = new Set(works.flatMap((w) => [w.text?.storeId, w.audio?.storeId]));
  // A text and its audiobook are one book here too: the text stands for both.
  const offered: StoreItem[] = PLAY_BUILD ? [] : STORE_ITEMS.filter((i) => !owned.has(i.id) && !(i.companion && owned.has(i.companion)) && matches(searchText(i), words));
  const store = offered.filter((i) => i.kind !== "audiobook" || !offered.some((o) => o.id === i.companion)).slice(0, STORE_MOST);
  const nothing = !books.length && !hits.length;

  return (
    <div className="mx-auto max-w-[760px] pb-6 sm:mx-0" data-search-results>
      {books.length > 0 && (
        <section aria-labelledby="found-books">
          <h2 id="found-books" className={heading}>{t("Книги")}</h2>
          {books.map((w) => (
            <button key={w.id} type="button" data-found-book={w.id} onClick={() => onBook(w)} className={rowClass}>
              <span className="w-[38px] shrink-0" data-work={w.id}><WorkCover work={w} className="rounded-[4px]" /></span>
              <span className="min-w-0 flex-1 text-[15px] font-semibold leading-tight">
                <Marked text={w.book.title} words={words} />
                <span className="mt-0.5 block text-[13px] font-normal text-ink-2">
                  {!isUnknownAuthor(w.book.author) && <Marked text={w.book.author} words={words} />}
                  {w.audio && <>{isUnknownAuthor(w.book.author) ? "" : " · "}{w.text ? t("текст и аудио") : t("аудио")}</>}
                </span>
              </span>
            </button>
          ))}
        </section>
      )}

      {hits.length > 0 && (
        <section aria-labelledby="found-text">
          <h2 id="found-text" className={heading}>{t("В тексте")}</h2>
          {hits.map((h) => (
            <button key={`${h.work.id}:${h.chapterIndex}:${h.start}`} type="button" data-found-text={h.work.id} onClick={() => onSpot(h)} className={rowClass}>
              <span className="min-w-0 flex-1">
                <span className="block font-serif text-[16px] leading-[1.45] [overflow-wrap:anywhere]">
                  {h.snippet.before}<mark className="found-mark">{h.snippet.match}</mark>{h.snippet.after}
                </span>
                <span className="mt-0.5 block truncate text-[13px] text-ink-2">{h.work.book.title} · {chapterName(h.chapter, h.chapterIndex)}</span>
              </span>
            </button>
          ))}
        </section>
      )}

      {busy ? (
        <p className="flex items-center gap-2.5 pt-6 text-[14px] text-ink-2" role="status"><Spinner size={16} /> {t("Ищем в тексте книг…")}</p>
      ) : nothing && (
        <div className="pb-2 pt-[34px] text-[15px] leading-[1.45] text-ink-2" role="status">
          <p className="mb-1 text-[19px] font-bold text-ink">{t("На полке такой нет")}</p>
          {store.length ? t("Зато есть в магазине.") : t("Проверьте написание или добавьте файл.")}
        </div>
      )}

      {store.length > 0 && (
        <section aria-labelledby="found-store">
          <h2 id="found-store" className={heading}>{t("В магазине")}</h2>
          {store.map((i) => (
            <Link key={i.id} prefetch={false} href={`/store/?item=${i.id}`} data-found-store={i.id} className={rowClass}>
              <span className="w-[38px] shrink-0"><BookCover url={i.coverUrl} title={i.title} author={authorOf(i)} square={i.kind === "audiobook"} sizes="sm" /></span>
              <span className="min-w-0 flex-1 text-[15px] font-semibold leading-tight">
                <Marked text={i.title} words={words} />
                <span className="mt-0.5 block text-[13px] font-normal text-ink-2"><Marked text={authorOf(i)} words={words} />{i.kind === "audiobook" && ` · ${t("аудио")}`}</span>
              </span>
            </Link>
          ))}
        </section>
      )}
    </div>
  );
}
