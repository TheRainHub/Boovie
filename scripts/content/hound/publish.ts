/**
 * Put the narrated chapters into the store: the FB2 of the translation, an MP3 per chapter, the read-along timing
 * and both catalogue entries. The timing's character offsets are taken from the text exactly as the app parses it.
 *
 *   npx tsx scripts/content/hound/publish.ts <work-dir> <ffmpeg> 01 [02 …]
 */
import { execFileSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DOMParser } from "linkedom";

(globalThis as unknown as { DOMParser: unknown }).DOMParser = DOMParser;

const [work, ffmpeg, ...numbers] = process.argv.slice(2);
const pub = "public/store";
const ID = "sobaka-baskerviley";
const TOTAL = 15;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
type Cues = { title: string; duration: number; cues: { p: number; who: string; text: string; from: number; to: number }[] };

async function main() {
  const { parseFb2 } = await import("../../../src/lib/parsers/fb2Parser");
  const cast = JSON.parse(readFileSync(join(__dirname, "cast.json"), "utf8"));
  const items = JSON.parse(readFileSync(join(__dirname, "items.json"), "utf8"));
  const chapters: Cues[] = numbers.map((n) => JSON.parse(readFileSync(join(work, `${n}.cues.json`), "utf8")));
  const partial = numbers.length < TOTAL;

  // The text.
  const section = (c: Cues) => {
    const paras: string[] = [];
    for (const q of c.cues) if (q.p >= 0) paras[q.p] = (paras[q.p] ?? "") + q.text;
    return `<section><title><p>${esc(c.title)}</p></title>${paras.map((p) => `<p>${esc(p.trim())}</p>`).join("\n")}</section>`;
  };
  const cover = readFileSync(join(pub, `covers/${ID}.jpg`)).toString("base64");
  const fb2 = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><genre>det_classic</genre><author><first-name>Артур Конан</first-name><last-name>Дойл</last-name></author>
<book-title>Собака Баскервилей</book-title><annotation><p>${esc(items.ebook.synopsis)}</p></annotation><date>1902</date>
<coverpage><image l:href="#cover.jpg"/></coverpage><lang>ru</lang><src-lang>en</src-lang></title-info>
<document-info><author><nickname>Boowie</nickname></author><date value="2026-12-24">2026-12-24</date><id>boowie-${ID}</id><version>1.0</version></document-info></description>
<body><title><p>Артур Конан Дойл</p><p>Собака Баскервилей</p></title>
${chapters.map(section).join("\n")}
</body><binary id="cover.jpg" content-type="image/jpeg">${cover}</binary></FictionBook>`;
  const fb2Path = join(pub, `books/${ID}.fb2`);
  writeFileSync(fb2Path, fb2);

  // The sound.
  const audio = numbers.map((n, i) => {
    const name = `${ID}-audio-${n}.mp3`;
    execFileSync(ffmpeg, ["-y", "-loglevel", "error", "-i", join(work, `${n}.wav`), "-i", join(pub, `covers/${ID}-audio.jpg`), "-map", "0:a", "-map", "1:v",
      "-af", "loudnorm=I=-18:TP=-1.5:LRA=11", "-ar", "24000", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "64k", "-c:v", "mjpeg", "-id3v2_version", "3",
      "-metadata:s:v", "comment=Cover (front)", "-metadata", `title=${chapters[i].title}`, "-metadata", "album=Собака Баскервилей",
      "-metadata", "artist=Артур Конан Дойл", "-metadata", `track=${i + 1}/${numbers.length}`, "-metadata", "genre=Audiobook",
      "-metadata", "comment=AI narration: Qwen3-TTS (Apache-2.0), voices designed for Boowie. Public-domain original, translation by Boowie.", join(pub, "audio", name)]);
    return { url: `/store/audio/${name}`, name, size: statSync(join(pub, "audio", name)).size };
  });

  // The timing, on the text as the app shows it.
  const parsed = await parseFb2(new Blob([fb2]), "book.fb2");
  if (parsed.chapters.length !== chapters.length) throw new Error(`${parsed.chapters.length} chapters parsed`);
  const who: string[] = [];
  let start = 0;
  const timing = chapters.map((c, ci) => {
    const text = new DOMParser().parseFromString(`<html><body>${parsed.chapters[ci].html}</body></html>`, "text/html").body.textContent ?? "";
    let at = 0;
    const rows = c.cues.map((q) => {
      const want = q.text.trim();
      const pos = text.indexOf(want, at);
      if (pos < 0) throw new Error(`Not in the text: ${want}`);
      at = pos + want.length;
      const name = cast[q.who].who;
      if (!who.includes(name)) who.push(name);
      return [pos, want.length, +(start + q.from).toFixed(2), +(start + q.to).toFixed(2), who.indexOf(name)];
    });
    start += c.duration;
    return rows;
  });
  const timingPath = join(pub, `audio/${ID}-audio.timing.json`);
  writeFileSync(timingPath, JSON.stringify({ v: 1, who, chapters: timing }));

  // The catalogue.
  const path = "src/data/catalog.generated.json";
  const catalog = JSON.parse(readFileSync(path, "utf8"));
  const note = partial ? ` Готово глав: ${numbers.length} из ${TOTAL}.` : "";
  const noteEn = partial ? ` Chapters ready: ${numbers.length} of ${TOTAL}.` : "";
  const add = (base: Record<string, unknown>, extra: Record<string, unknown>) => {
    const item = { ...base, synopsis: base.synopsis + note, synopsisEn: base.synopsisEn + noteEn, coverUrl: `/store/covers/${base.id}.jpg`, ...extra };
    const i = catalog.items.findIndex((x: { id: string }) => x.id === base.id);
    if (i < 0) catalog.items.push(item);
    else catalog.items[i] = item;
  };
  const chars = chapters.reduce((s, c) => s + c.cues.reduce((n, q) => n + q.text.length, 0), 0);
  const size = statSync(fb2Path).size;
  add(items.ebook, { formatLabel: "FB2", files: [{ url: `/store/books/${ID}.fb2`, name: `${ID}.fb2`, size }], chapterCount: chapters.length, pages: Math.max(1, Math.round(chars / 1800)), fileSize: size });
  add(items.audiobook, {
    formatLabel: "MP3", files: audio, timing: { url: `/store/audio/${ID}-audio.timing.json`, name: "timing.json", size: statSync(timingPath).size },
    duration: +start.toFixed(2), chapterCount: chapters.length, fileSize: audio.reduce((s, f) => s + f.size, 0),
  });
  writeFileSync(path, JSON.stringify(catalog, null, 1) + "\n");
  console.log(`${chapters.length} chapters, ${(start / 60).toFixed(1)} min, ${(audio.reduce((s, f) => s + f.size, 0) / 1e6).toFixed(1)} MB, ${timing.flat().length} phrases timed, ${who.join(", ")}`);
}

void main();
