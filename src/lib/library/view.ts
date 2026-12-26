"use client";

import { useSyncExternalStore } from "react";
import type { WorkSort, WorkStatus } from "./works";

/** How the library is shown: the view and the order are kept on the device; the search and the filters in the
    address, so coming back from a book finds them as they were. */

export type LibraryLook = "grid" | "shelf";

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  window.addEventListener("popstate", fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("popstate", fn);
  };
};

function preference<T extends string>(key: string, values: readonly T[]) {
  const read = (): T => {
    try {
      const v = localStorage.getItem(key) as T | null;
      return v && values.includes(v) ? v : values[0];
    } catch {
      return values[0];
    }
  };
  return {
    // The static export is prerendered without storage.
    use: () => useSyncExternalStore(subscribe, read, () => values[0]),
    set: (v: T) => {
      try {
        localStorage.setItem(key, v);
      } catch {
        /* private mode */
      }
      listeners.forEach((fn) => fn());
    },
  };
}

export const lookPref = preference<LibraryLook>("boowie-library-view", ["grid", "shelf"]);
export const sortPref = preference<WorkSort>("boowie-library-sort", ["recent", "added", "title", "author"]);

export interface Picked {
  query: string;
  status: WorkStatus | null;
  audio: boolean;
}

export const NOTHING: Picked = { query: "", status: null, audio: false };

const noSearch = () => "";
const search = () => window.location.search;

/** The search and the filters in the address. */
export function usePickedInUrl(): Picked {
  const params = new URLSearchParams(useSyncExternalStore(subscribe, search, noSearch));
  const status = params.get("show");
  return {
    query: params.get("q") ?? "",
    status: status === "new" || status === "going" || status === "done" ? status : null,
    audio: params.get("audio") === "1",
  };
}

export function keepInUrl({ query, status, audio }: Picked): void {
  const url = new URL(window.location.href);
  const put = (k: string, v: string | null) => (v ? url.searchParams.set(k, v) : url.searchParams.delete(k));
  put("q", query.trim() || null);
  put("show", status);
  put("audio", audio ? "1" : null);
  if (url.href !== window.location.href) window.history.replaceState(null, "", url);
}
