"use client";

import { Check, ChevronDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import type { WorkSort } from "@/lib/library/works";
import { EASE, still } from "./motion";

const ORDER: WorkSort[] = ["recent", "added", "title", "author"];
const nameOf = (s: WorkSort) => ({ recent: t("Недавние"), added: t("Добавленные"), title: t("По названию"), author: t("По автору") })[s];

/** The order of the books: a menu that opens out of its button. */
export function SortMenu({ value, onChange }: { value: WorkSort; onChange: (s: WorkSort) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const close = (focus = true) => {
    setOpen(false);
    if (focus) button.current?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    const m = menu.current;
    if (!open || !m) return;
    m.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    if (still()) return;
    m.animate([{ transform: "scale(0.35)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 260, easing: EASE });
    Array.from(m.children).forEach((c, i) =>
      c.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: 220, delay: 40 + i * 28, easing: EASE, fill: "backwards" }));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>("button") ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[e.key];
    if (e.key === "Escape") close();
    else if (e.key === "Tab") return setOpen(false);
    else if (to !== undefined) items[(to + items.length) % items.length]?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div ref={box} className="relative">
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("Порядок: {name}", { name: nameOf(value) })}
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 items-center gap-1.5 rounded-full px-2 text-[14px] font-semibold text-ink active:bg-ink/5"
      >
        {nameOf(value)}
        <ChevronDown size={16} strokeWidth={2.2} className={open ? "rotate-180 transition-transform duration-200" : "transition-transform duration-200"} />
      </button>
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label={t("Порядок книг")}
          onKeyDown={onKey}
          className="absolute right-0 top-full z-30 mt-1 w-[196px] origin-[80%_0] rounded-[18px] bg-ink p-1.5 text-bg shadow-[0_18px_40px_-14px_rgb(0_0_0/0.66)]"
        >
          {ORDER.map((s) => (
            <button
              key={s}
              type="button"
              role="menuitemradio"
              aria-checked={s === value}
              tabIndex={-1}
              onClick={() => {
                close();
                if (s !== value) onChange(s);
              }}
              className="flex h-[42px] w-full items-center justify-between rounded-[12px] px-3 text-left text-[14px] font-semibold hover:bg-bg/12 focus-visible:outline-bg focus-visible:-outline-offset-2"
            >
              {nameOf(s)}
              {s === value && <Check size={16} strokeWidth={2.6} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
