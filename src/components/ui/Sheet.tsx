"use client";

import { AnimatePresence, motion, useDragControls, type PanInfo } from "framer-motion";
import { useEffect, useEffectEvent, useRef, useId, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "./primitives";

const dialogs: HTMLElement[] = [];
let previousOverflow = "";

/**
 * Bottom sheet with drag-to-dismiss (grab the handle), backdrop and safe-area padding.
 * `full` makes it a full-height sheet (player, book details); `style` can tint it (see lib/covers/tone).
 */
export function Sheet({
  open, onClose, children, title, full, fill, widthClass = "max-w-[640px] md:max-w-[720px]", className, labelledBy, style, handleClassName, backdrop,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  title?: ReactNode;
  full?: boolean;
  /** Span the whole width on tablets too (the player); other sheets stay a centred column. */
  fill?: boolean;
  /** Max-width utilities when not `fill`. */
  widthClass?: string;
  className?: string;
  labelledBy?: string;
  style?: CSSProperties;
  handleClassName?: string;
  /** Decorative layer behind the content (e.g. a blurred cover). */
  backdrop?: ReactNode;
}) {
  const drag = useDragControls();

  const dialog = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const node = dialog.current;
    if (!open || !node) return;
    const trigger = document.activeElement;
    if (!dialogs.length) previousOverflow = document.body.style.overflow;
    dialogs.push(node);
    document.body.style.overflow = "hidden";
    if (!node.contains(trigger)) node.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (dialogs.at(-1) !== node || e.defaultPrevented) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
        return;
      }
      if (e.key !== "Tab") return;
      const targets = Array.from(node.querySelectorAll<HTMLElement>(
        'button, a[href], input, select, textarea, [tabindex], [contenteditable="true"]',
      )).filter((el) => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length);
      const current = targets.indexOf(document.activeElement as HTMLElement);
      if (current === -1 || (e.shiftKey ? current === 0 : current === targets.length - 1)) {
        e.preventDefault();
        (targets[e.shiftKey ? targets.length - 1 : 0] ?? node).focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      const top = dialogs.at(-1) === node;
      dialogs.splice(dialogs.indexOf(node), 1);
      if (!dialogs.length) document.body.style.overflow = previousOverflow;
      if (top && trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [open]);

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > 120 || info.velocity.y > 600) onClose();
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <div ref={dialog} tabIndex={-1} className="fixed inset-0 z-[60] outline-none" role="dialog" aria-modal="true" aria-labelledby={labelledBy ?? (title ? titleId : undefined)}>
          <motion.div
            className="absolute inset-0 bg-black/40 dark:bg-black/60"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
          />
          <motion.div
            data-sheet-panel
            drag="y"
            dragControls={drag}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={onDragEnd}
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", stiffness: 380, damping: 40, mass: 0.9 }}
            className={cn(
              "absolute inset-x-0 bottom-0 isolate mx-auto flex flex-col overflow-hidden rounded-t-[22px] bg-surface shadow-[0_-8px_40px_rgb(0_0_0/0.18)]",
              !fill && widthClass,
              full ? "top-[calc(var(--sat)+10px)]" : "max-h-[86dvh]",
              className,
            )}
            style={style}
          >
            {backdrop}
            <div
              className="flex shrink-0 cursor-grab touch-none flex-col items-center pt-2.5 pb-1 active:cursor-grabbing"
              onPointerDown={(e) => drag.start(e)}
            >
              <div className={cn("h-[5px] w-10 rounded-full bg-ink/20", handleClassName)} />
              {title && <div id={titleId} className={cn("mt-3 w-full px-5 pb-2", typeof title === "string" && "display text-[24px]")}>{title}</div>}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[calc(var(--sab)+16px)]">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
