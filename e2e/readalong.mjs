// Read-along: a book narrated for Boowie (its catalogue entry has a `timing`) is read with the voice — the phrase
// being heard is marked, the pages follow, and a page or a phrase can be listened to from its place.
import { readFileSync } from 'node:fs';
import { BASE, browser, checks } from './harness.mjs';

const { check, log, done } = checks('read-along');
const catalog = JSON.parse(readFileSync('src/data/catalog.generated.json', 'utf8'));
const audioItem = catalog.items.find((i) => i.timing);
if (!audioItem) {
  log('skipped: no book in the catalogue is timed to its text yet');
  process.exit(0);
}
const timing = JSON.parse(readFileSync('public' + audioItem.timing.url, 'utf8'));
const cues = timing.chapters.flatMap((rows, chapter) => rows.map(([start, len, from, to, who]) => ({ chapter, start, len, from, to, who: timing.who[who] })));

const b = await browser();
const ctx = await b.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ru-RU' });
const page = await ctx.newPage();
// The player's media element is never in the page: caught as it starts, to be run fast later.
await page.addInitScript(() => {
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { window.__media = this; return play.call(this); };
});
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const dlg = () => page.getByRole('dialog');
const shots = process.env.SHOTS;

await page.goto(BASE + '/store/');
for (const tab of ['Электронные', 'Аудиокниги']) {
  await page.getByRole('tab', { name: tab, exact: true }).click();
  await page.getByLabel('Поиск по каталогу').fill(audioItem.title);
  await page.locator('main button', { hasText: audioItem.title }).first().click();
  await dlg().getByRole('button', { name: 'Скачать в библиотеку' }).click();
  await dlg().getByRole('button', { name: tab === 'Электронные' ? 'Читать' : 'Слушать', exact: true }).waitFor({ timeout: 60000 });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
}

/** The marked phrase, its place in the chapter and whether it is on the screen. */
const marked = () => page.evaluate(() => {
  const r = [...(CSS.highlights.get('voice') ?? [])][0];
  if (!r) return null;
  const seen = [...r.getClientRects()].some((q) => q.width > 0 && q.left >= 0 && q.right <= innerWidth + 1 && q.top >= 0 && q.bottom <= innerHeight);
  return { text: r.toString().trim(), seen };
});
const name = () => page.locator('[data-voice-name]').innerText();
const pageNo = () => page.evaluate(() => document.body.innerText.match(/(\d+) \/ (\d+)/)?.slice(1).map(Number));
/** The player's place, by the cue whose text is marked. */
const cueNow = async () => {
  const m = await marked();
  const text = await page.evaluate(() => document.querySelector('.book-content').textContent);
  return { ...m, cue: m && cues.find((c) => text.slice(c.start, c.start + c.len).trim() === m.text) };
};

await page.goto(BASE + '/library/');
check((await page.locator('[data-count]').getAttribute('data-count')) === '1', 'the text and its audiobook are one book');
await page.locator(`[data-work][aria-label*="${audioItem.title}"]`).first().click();
await dlg().getByRole('button', { name: /^Читать/ }).click();
await page.waitForURL(/\/book\//);
await page.locator('.book-content').first().waitFor({ timeout: 20000 });
await page.waitForTimeout(1200);

const listen = page.getByRole('button', { name: 'Слушать с этой страницы' });
check(await listen.isVisible(), 'the page offers to be listened to');
check(!(await marked()), 'nothing is marked before the voice starts');
await listen.click();
await page.waitForTimeout(2500);
let now = await cueNow();
check(!!now.cue && now.seen, `the phrase heard is marked on the page (${now.text?.slice(0, 40)})`);
check((await name()) === now.cue?.who, `and its speaker named (${await name()})`);
if (shots) await page.screenshot({ path: `${shots}/readalong-1.png` });

// Run it fast, and watch the marks and the pages go with it.
const first = await pageNo();
await page.evaluate(() => { window.__media.playbackRate = 6; window.__marks = []; const seen = () => { const r = [...(CSS.highlights.get('voice') ?? [])][0]; const s = r && r.toString(); if (s && window.__marks.at(-1) !== s) window.__marks.push(s); }; window.__t = setInterval(seen, 40); });
const names = new Set();
let away = 0;
const until = Date.now() + 45000;
while (Date.now() < until) {
  await page.waitForTimeout(500);
  names.add(await name());
  const m = await marked();
  away = m && !m.seen ? away + 1 : 0;
  if (away > 4) break;
  const p = await pageNo();
  if (p && first && p[0] >= first[0] + 2) break;
}
await page.evaluate(() => { window.__media.playbackRate = 1; });
const later = await pageNo();
log('pages', first, '→', later, 'voices', [...names].join(', '));
check(later && later[0] > first[0], 'the pages turn with the voice');
check(away <= 4, 'the phrase heard stays on the screen');
const marks = await page.evaluate(() => window.__marks);
check(marks.length > 2, `phrase after phrase is marked (${marks.length})`);

// The reader turns back: the voice goes on, the page stays, and a button returns to it.
await page.keyboard.press('ArrowLeft');
await page.waitForTimeout(700);
await page.keyboard.press('ArrowLeft');
await page.waitForTimeout(2500);
const back = await pageNo();
const toVoice = page.getByRole('button', { name: 'К голосу' });
check(back[0] < later[0], `a page turned back stays (${back[0]})`);
check(await toVoice.isVisible(), '«К голосу» is offered');
if (shots) await page.screenshot({ path: `${shots}/readalong-2.png` });
await toVoice.click();
await page.waitForTimeout(1500);
now = await cueNow();
check(now.seen && !(await toVoice.isVisible()), 'and brings the voice back onto the screen');

// Pause here, go on from this very phrase in the player and come back.
await page.getByRole('button', { name: 'Пауза' }).first().click();
await page.waitForTimeout(600);
const paused = await cueNow();
check(!!paused.cue, 'paused, the phrase stays marked');
await page.waitForTimeout(1500);
check((await marked())?.text === paused.text, 'and does not move');
check(!errors.length, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);

await b.close();
process.exit(done() ? 1 : 0);
