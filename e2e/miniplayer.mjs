// The mini player shows for the audiobook opened last, or while something plays — not for a paused audiobook from
// before once an e-book has been opened since.
import { BASE, browser, checks } from './harness.mjs';

const { check, log, done } = checks('mini player');
const b = await browser();
const ctx = await b.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: 'ru-RU' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const dlg = () => page.getByRole('dialog');
const mini = () => page.getByRole('button', { name: 'Открыть плеер' });
const miniShown = async () => {
  await page.waitForTimeout(900);
  return mini().isVisible();
};

/** A minute of a quiet tone as a WAV file: an audiobook of one chapter (long enough not to end meanwhile). */
function wav(seconds = 60, rate = 8000) {
  const n = seconds * rate;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 220) * 600), 44 + i * 2);
  return buf;
}

// An e-book from the store.
await page.goto(BASE + '/store/');
await page.getByRole('tab', { name: 'Электронные', exact: true }).click();
await page.getByLabel('Поиск по каталогу').fill('Пиковая дама');
await page.locator('main button', { hasText: 'Пиковая дама' }).first().click();
await dlg().getByRole('button', { name: 'Скачать в библиотеку' }).click();
await dlg().getByRole('button', { name: 'Читать', exact: true }).waitFor({ timeout: 60000 });
await page.keyboard.press('Escape');

// An audiobook of the user's own.
await page.goto(BASE + '/library/');
await page.locator('input[type=file]:not([webkitdirectory])').first().setInputFiles({ name: 'Тихая глава.wav', mimeType: 'audio/wav', buffer: wav() });
// A book opens from its sheet: tap the cover, then «Читать» or «Слушать».
const card = (title) => page.locator(`button[data-work][aria-label*="${title}"]`).first();
const openBook = async (title, action) => {
  await card(title).click();
  await dlg().getByRole('button', { name: action }).click();
};
await card('Тихая глава').waitFor({ timeout: 20000 });
check(!(await miniShown()), 'nothing in the player yet: no mini player');

// Open the audiobook, come back: it is the last opened, so the mini player shows (paused).
await openBook('Тихая глава', /^Слушать/);
await page.waitForURL(/\/book\//);
await page.waitForTimeout(1500);
await page.goto(BASE + '/library/');
check(await miniShown(), 'the audiobook was opened last: the mini player shows');

// Open the e-book, come back with the audiobook paused: the mini player keeps out of the way.
await openBook('Пиковая дама', /^Читать/);
await page.locator('.book-content').first().waitFor({ timeout: 20000 });
await page.waitForTimeout(1200);
await page.goto(BASE + '/library/');
check(!(await miniShown()), 'an e-book was opened since, the audiobook paused: no mini player');
// The page's room for the mini player goes with it.
const room = () => page.evaluate(() => {
  // The shell's wrapper round the page: the element whose bottom padding is the room.
  const el = [...document.querySelectorAll('body div')].find((d) => d.contains(document.querySelector('main')) && /(^| )pb-\[calc\(/.test(d.className));
  return el ? parseFloat(getComputedStyle(el).paddingBottom) : -1;
});
const roomHidden = await room();
check(roomHidden >= 0 && roomHidden < 40, `and the page keeps no room for it (${roomHidden}px under the page)`);

// Back to the audiobook: it shows again; set it playing, then read the e-book and come back: still there while it plays.
await openBook('Тихая глава', /^Слушать/);
await page.waitForURL(/\/book\//);
await page.waitForTimeout(1200);
await page.goto(BASE + '/library/');
check(await miniShown(), 'the audiobook opened again: the mini player is back');
check((await room()) > roomHidden + 40, 'with room under the page again');
await mini().getByRole('button', { name: 'Воспроизвести' }).click();
await page.waitForTimeout(600);
const playing = await mini().getByRole('button', { name: 'Пауза' }).isVisible().catch(() => false);
log('playing:', playing);
if (playing) {
  await openBook('Пиковая дама', /^Читать/);
  await page.locator('.book-content').first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(800);
  await page.goBack();
  check(await miniShown(), 'while it plays, the mini player stays even after an e-book');
}
check(!errors.length, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);

await b.close();
process.exit(done() ? 1 : 0);
