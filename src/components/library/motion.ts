/** Movement in the library: tiles that go to their new places, a grid turning into a shelf, a cover that flies. */

export const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

/** The system asks for less movement. */
export const still = () => typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** What moves carries `data-flip` with a key of its own. */
const movers = (box: HTMLElement) => Array.from(box.querySelectorAll<HTMLElement>("[data-flip]"));

/** Only what is near the screen is worth moving. */
const near = (r: DOMRect) => r.bottom > -200 && r.top < window.innerHeight + 200;

export interface Pending {
  kind: "move" | "turn";
  from: Map<string, DOMRect>;
}

/** Remember where everything is, before the change. */
export function remember(box: HTMLElement | null, kind: Pending["kind"] = "move"): Pending | null {
  if (!box || still()) return null;
  return { kind, from: new Map(movers(box).map((e) => [e.dataset.flip!, e.getBoundingClientRect()])) };
}

/** After the change: what was there glides to its new place, what is new comes in. False while nothing is drawn yet. */
export function settle(box: HTMLElement | null, pending: Pending): boolean {
  const all = box ? movers(box).map((e) => ({ e, r: e.getBoundingClientRect() })) : [];
  const books = all.filter(({ e }) => !e.dataset.flip!.startsWith("chip-"));
  if (pending.kind === "turn" && !books.length) return false;
  let i = 0;
  for (const { e, r } of all) {
    const key = e.dataset.flip!;
    const chip = key.startsWith("chip-");
    const was = pending.from.get(key);
    if (pending.kind === "turn" && !chip) {
      if (!near(r)) continue;
      e.animate([{ transform: "perspective(900px) rotateY(82deg)", opacity: 0 }, { transform: "perspective(900px) rotateY(0)", opacity: 1 }], { duration: 360, delay: Math.min(i++ * 22, 300), easing: EASE, fill: "backwards" });
    } else if (was) {
      const x = was.left - r.left;
      const y = was.top - r.top;
      if (Math.abs(x) + Math.abs(y) < 1 || (!near(r) && !near(was))) continue;
      e.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], { duration: 480, delay: Math.min(i++ * 14, 120), easing: EASE, fill: "backwards" });
    } else if (near(r)) {
      e.animate([{ opacity: 0, transform: "scale(0.92)" }, { opacity: 1, transform: "none" }], { duration: 260, delay: chip ? 60 : 110, easing: EASE, fill: "backwards" });
    }
  }
  return true;
}

/** The books turn edge-on, before the other view takes their place. */
export async function turnAway(box: HTMLElement | null): Promise<void> {
  if (!box || still()) return;
  const seen = movers(box).filter((e) => !e.dataset.flip!.startsWith("chip-") && near(e.getBoundingClientRect())).slice(0, 14);
  await Promise.all(seen.map((e, i) =>
    e.animate([{ transform: "perspective(900px) rotateY(0)", opacity: 1 }, { transform: "perspective(900px) rotateY(-82deg)", opacity: 0.2 }], { duration: 190, delay: i * 12, easing: "ease-in", fill: "forwards" }).finished.catch(() => undefined)));
}

/** Where an element inside a sheet will be once the sheet has slid in (it rests on the bottom of the screen). */
function atRest(el: HTMLElement): DOMRect {
  const r = el.getBoundingClientRect();
  const panel = el.closest<HTMLElement>("[data-sheet-panel]")?.getBoundingClientRect();
  return panel ? new DOMRect(r.left, r.top - (panel.bottom - window.innerHeight), r.width, r.height) : r;
}

/** A copy of `look` flies from one place to the other while `hide` is out of sight. */
function fly(look: HTMLElement, from: DOMRect, to: DOMRect, duration: number, hide?: HTMLElement): () => void {
  const ghost = look.cloneNode(true) as HTMLElement;
  // Drawn at the larger size, so it stays sharp.
  const big = from.width > to.width ? from : to;
  Object.assign(ghost.style, {
    position: "fixed", zIndex: "65", margin: "0", left: `${big.left}px`, top: `${big.top}px`, width: `${big.width}px`, height: `${big.height}px`,
    transformOrigin: "0 0", pointerEvents: "none", visibility: "visible",
  });
  ghost.setAttribute("aria-hidden", "true");
  document.body.append(ghost);
  if (hide) hide.style.visibility = "hidden";
  const at = (r: DOMRect) => `translate(${r.left - big.left}px, ${r.top - big.top}px) scale(${r.width / big.width}, ${r.height / big.height})`;
  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    ghost.remove();
    if (hide) hide.style.visibility = "";
  };
  ghost.animate([{ transform: at(from) }, { transform: at(to) }], { duration, easing: EASE, fill: "both" }).finished.then(end, end);
  return end;
}

const tileCover = (id: string) => document.querySelector<HTMLElement>(`[data-work="${CSS.escape(id)}"] [data-cover]`);

/** The tapped cover grows into the sheet. */
export function coverIn(workId: string, target: HTMLElement | null): (() => void) | undefined {
  const tile = tileCover(workId);
  if (!tile || !target || still()) return undefined;
  const from = tile.getBoundingClientRect();
  return near(from) ? fly(tile, from, atRest(target), 460, target) : undefined;
}

/** And goes back to its place when the sheet closes. */
export function coverOut(workId: string, source: HTMLElement | null): void {
  const tile = tileCover(workId);
  if (!tile || !source || still()) return;
  const to = tile.getBoundingClientRect();
  if (near(to)) fly(source, source.getBoundingClientRect(), to, 340, tile);
}
