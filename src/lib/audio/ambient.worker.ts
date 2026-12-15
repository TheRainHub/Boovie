/// <reference lib="webworker" />
/**
 * Makes the sounds for reading off the page's thread (see ambientSynth.ts), so sliders and page turns stay smooth
 * while a sound is being made. One at a time, in order: { id } joins the end of the queue, { id, first: true } moves
 * a sound someone is reaching for to the front. Out comes { id, L, R } (the samples are transferred).
 */
import { renderAmbient, type AmbientId } from "./ambientSynth";

declare const self: DedicatedWorkerGlobalScope;

const queue: AmbientId[] = [];
let current: AmbientId | null = null;
let running = false;

async function run() {
  if (running) return;
  running = true;
  while (queue.length) {
    // Between sounds, read the messages that came meanwhile: one may be asking for another sound first.
    await new Promise((r) => setTimeout(r, 0));
    const id = (current = queue.shift()!);
    try {
      const [L, R] = await renderAmbient(id, { pause: false });
      self.postMessage({ id, L, R }, [L.buffer, R.buffer]);
    } catch (err) {
      self.postMessage({ id, error: String(err) });
    }
    current = null;
  }
  running = false;
}

self.onmessage = (e: MessageEvent<{ id: AmbientId; first?: boolean }>) => {
  const { id, first } = e.data;
  if (id === current) return;
  const at = queue.indexOf(id);
  if (at >= 0) {
    if (!first) return;
    queue.splice(at, 1);
  }
  if (first) queue.unshift(id);
  else queue.push(id);
  void run();
};
