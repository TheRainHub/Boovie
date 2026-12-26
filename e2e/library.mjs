// The library: a text and its audiobook are one book with one place; search, also inside the texts; filters, order
// and shelf; the book's sheet and what is done from it. SHOTS=<folder> keeps pictures of the screens.
import { BASE, browser, checks } from './harness.mjs';

const { check, done } = checks('library');
const b = await browser();
const shots = process.env.SHOTS;

const makePage = async (opts = {}) => {
  const ctx = await b.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ru-RU', serviceWorkers: 'block', ...opts });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // The covers' online search isn't part of this.
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === BASE || !/^https/.test(r.request().url()) ? r.continue() : r.abort()));
  return { ctx, page, errors };
};
const { ctx, page, errors } = await makePage();
const pause = (ms) => page.waitForTimeout(ms);
const shot = async (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
const sheet = page.getByRole('dialog');
const btn = (name, exact = true) => page.getByRole('button', { name, exact });
const tiles = () => page.locator('button[data-status][data-work]').evaluateAll((l) => l.map((e) => e.getAttribute('aria-label')));
const tile = (title) => page.locator(`button[data-work][aria-label^="${title}"], section [data-work][aria-label*="${title}"]`).first();
const closed = () => sheet.waitFor({ state: 'hidden' });
const count = () => page.locator('[data-count]').getAttribute('data-count').then(Number);
const search = page.getByLabel('Поиск по книгам и тексту');

/** Books put straight into the database: the real import is checked elsewhere, and this takes no time. */
const fill = (p, books) => p.evaluate(async (list) => {
  const db = await new Promise((r) => { const q = indexedDB.open('titan-library'); q.onsuccess = () => r(q.result); });
  const tx = db.transaction(['books', 'chapters', 'progress'], 'readwrite');
  for (const { chapters, progress, ...book } of list) {
    tx.objectStore('books').put({ totalChapters: chapters.length, fileSize: 168_000, isStoreBook: false, sourceFileIds: [], ...book });
    chapters.forEach((c, index) => tx.objectStore('chapters').put({ id: `${book.id}:${index}`, bookId: book.id, index, contentOrBlobRef: '', ...c }));
    if (progress) tx.objectStore('progress').put({ bookId: book.id, currentChapterIndex: 0, scrollOffsetOrPage: 0, audioTimestamp: 0, bookmarks: [], completedChapters: [], ...progress });
  }
  await new Promise((r, x) => { tx.oncomplete = r; tx.onerror = () => x(tx.error); });
  db.close();
}, books);
const row = (store, id) => page.evaluate(async ([s, k]) => {
  const db = await new Promise((r) => { const q = indexedDB.open('titan-library'); q.onsuccess = () => r(q.result); });
  const v = await new Promise((r) => { const q = db.transaction(s).objectStore(s).get(k); q.onsuccess = () => r(q.result ?? null); });
  db.close();
  return v;
}, [store, id]);

const T = Date.now();
const filler = (n, word) => Array.from({ length: n }, (_, i) => `<p>${word} ${i}: шёл дождь, и в городе говорили о погоде, о ценах и о том, что лето кончилось раньше срока.</p>`).join('');
const text = (titles, body = (i) => filler(30, `Абзац ${i + 1}.`)) => titles.map((title, i) => { const html = body(i); return { title, contentOrBlobRef: html, charCount: html.replace(/<[^>]+>/g, '').length }; });
const tracks = (titles, each = 300) => titles.map((title, i) => ({ title, startTime: i * each, duration: each, fileStart: 0, contentOrBlobRef: 'none' }));
const cover = (id) => ({ coverUrl: `/store/covers/${id}.jpg` });
const R = ['I', 'II', 'III', 'IV'];
const lady = (i) => (i === 2 ? `${filler(40, 'Утро')}<p>На набережной появилось новое лицо: <i>дама</i>, с собачкой. Никто не знал, кто она.</p>${filler(40, 'Вечер')}` : filler(30, `Глава ${i + 1}.`));
const day = 86_400_000;
const LIBRARY = [
  { id: 'lady', title: 'Дама с собачкой', author: 'Антон Чехов', format: 'fb2', companionId: 'lady-a', addedAt: T - 9 * day, lastOpenedAt: T - 1000, ...cover('dama-s-sobachkoy'), chapters: text(R, lady), progress: { currentChapterIndex: 1, scrollOffsetOrPage: 0.5, percentage: 30, updatedAt: T - 1000 } },
  { id: 'lady-a', title: 'Дама с собачкой', author: 'Антон Чехов', narrator: 'Иван Чтец', format: 'audio', companionId: 'lady', addedAt: T - 9 * day, duration: 1200, ...cover('dama-s-sobachkoy-audio'), chapters: tracks(R), progress: { audioTimestamp: 60, percentage: 5, updatedAt: T - day } },
  { id: 'viy', title: 'Вий', author: 'Николай Гоголь', format: 'audio', addedAt: T - 3 * day, duration: 1380, ...cover('viy-audio'), chapters: tracks(['Часть 1', 'Часть 2']) },
  { id: 'queen', title: 'Пиковая дама', author: 'Александр Пушкин', format: 'epub', addedAt: T - 2 * day, ...cover('pikovaya-dama'), chapters: text(R) },
  { id: 'fathers', title: 'Отцы и дети', author: 'Иван Тургенев', format: 'fb2', addedAt: T - 8 * day, lastOpenedAt: T - 5 * day, ...cover('otcy-i-deti'), chapters: text(R), progress: { currentChapterIndex: 3, scrollOffsetOrPage: 1, percentage: 100, updatedAt: T - 5 * day } },
  { id: 'crime', title: 'Преступление и наказание', author: 'Фёдор Достоевский', format: 'epub', addedAt: T - 4 * day, lastOpenedAt: T - day, ...cover('prestuplenie-i-nakazanie'), chapters: text(Array.from({ length: 20 }, (_, i) => `Глава ${i + 1}`), () => filler(4, 'Он')), progress: { currentChapterIndex: 2, scrollOffsetOrPage: 0.2, percentage: 11, updatedAt: T - 2 * day } },
  { id: 'own', title: 'Ёлка и свадьба', author: 'Неизвестный автор', format: 'epub', addedAt: T - 6 * day, chapters: text(['Начало']) },
];

await page.goto(BASE + '/library/');
await page.getByText('Книг пока нет').waitFor();
await fill(page, LIBRARY);
await page.reload();
await page.locator('[data-count]').waitFor();
await pause(900);

// ── One entry per book ──
check((await page.locator('nav [data-nav="/"]').innerText()) === 'Сейчас', 'the first word of the navigation is «Сейчас»');
check((await count()) === 6, `seven files are six books (${await count()})`);
const now = page.locator('[data-now]');
check((await now.getAttribute('data-now')) === 'lady' && /Глава II · 30%/.test((await now.innerText()).replace(/\s+/g, ' ')), 'the book you are on is on top, with its chapter and percentage');
check((await now.locator('[data-parts]').getAttribute('data-parts')) === '4', 'its progress is drawn by chapters');
let list = await tiles();
check(list.length === 5 && !list.some((l) => l.startsWith('Дама')), 'and isn\'t repeated below');
check(list[0].startsWith('Преступление') && list[1].startsWith('Пиковая'), `then by when they were used or added (${list.map((l) => l.split(',')[0]).join(' · ')})`);
check(await page.evaluate(() => { const c = [...document.querySelectorAll('button[data-status] [data-cover]')].map((e) => e.getBoundingClientRect()); return c.every((r) => Math.abs(r.width / r.height - 2 / 3) < 0.01 && Math.abs(r.width - c[0].width) < 0.6); }), 'every cover has the same shape, an audiobook\'s too');
await shot('01-grid');

// ── Nothing sticks out on narrow phones ──
for (const width of [320, 360, 390, 412, 600, 820, 1280]) {
  await page.setViewportSize({ width, height: 780 });
  await pause(120);
  const m = await page.evaluate(() => {
    const chips = document.querySelector('[role="group"]');
    const nav = document.querySelector('nav');
    return { page: document.documentElement.scrollWidth - innerWidth, chips: chips.scrollWidth - chips.clientWidth, nav: nav.scrollWidth - nav.clientWidth };
  });
  check(m.page <= 0 && m.nav <= 1 && (width < 360 || m.chips <= 0), `${width}px: page, navigation and filters fit (${JSON.stringify(m)})`);
  if (width === 820 || width === 1280) await shot(`02-width-${width}`);
}
await page.setViewportSize({ width: 360, height: 780 });

// ── Filters ──
await btn('Начатые').click();
await pause(650);
check((await count()) === 2 && (await btn('Новые').count()) === 0 && (await now.count()) === 0, 'a status folds the others away and shows only its books');
await btn('С аудио').click();
await pause(650);
check((await count()) === 1 && (await tiles())[0].startsWith('Дама'), 'with audio on top of it');
await shot('03-filters');
await btn('Начатые').click();
await btn('С аудио').click();
await pause(650);
check((await count()) === 6 && (await now.count()) === 1, 'and both off again');

// ── Order ──
const order = page.getByRole('button', { name: /^Порядок/ });
await order.click();
await page.getByRole('menu').waitFor();
await pause(300);
await shot('04-order');
await page.keyboard.press('ArrowDown');
await page.keyboard.press('ArrowDown');
check(await page.getByRole('menuitemradio', { name: 'По названию' }).evaluate((e) => e === document.activeElement), 'arrows walk through the menu');
await page.keyboard.press('Enter');
await pause(650);
list = (await tiles()).map((l) => l.split(',')[0]);
check(list.length === 6 && list[0] === 'Вий' && list[1] === 'Дама с собачкой' && list[2] === 'Ёлка и свадьба', `by title: ${list.join(' · ')}`);
check(await order.evaluate((e) => e === document.activeElement), 'the focus is back on the button');
await page.reload();
await page.locator('[data-count]').waitFor();
check((await order.innerText()) === 'По названию', 'the order is remembered');
await order.click();
await page.keyboard.press('Escape');
check((await page.getByRole('menu').count()) === 0, 'Escape closes the menu');
await order.click();
await page.getByRole('menuitemradio', { name: 'Недавние' }).click();
await pause(650);

// ── The book's sheet ──
await tile('Преступление').click();
await pause(150);
await shot('05-sheet-opening');
await pause(700);
check(/Глава 3/.test(await sheet.innerText()) && /11%/.test(await sheet.innerText()), 'the sheet says where you are');
check((await sheet.locator('[data-parts]').getAttribute('data-parts')) === '1', 'many chapters are one bar');
check((await page.locator('body > [aria-hidden="true"][style*="fixed"]').count()) === 0, 'the flying cover is gone');
check((await sheet.locator('[data-cover]').evaluate((e) => getComputedStyle(e).visibility)) === 'visible', 'and the sheet\'s own is there');
check((await sheet.getByRole('button', { name: 'Озвучить' }).count()) === 1 && (await sheet.getByRole('button', { name: /^Слушать/ }).count()) === 0, 'a text alone can be read or voiced');
await page.keyboard.press('Escape');
await closed();
await pause(400);
check(await tile('Преступление').evaluate((e) => e === document.activeElement), 'closed, the focus is back on the book');
check((await tile('Преступление').locator('[data-cover]').evaluate((e) => getComputedStyle(e).visibility)) === 'visible', 'and its cover in place');

await now.locator('[data-work]').click();
await pause(800);
await shot('06-sheet-pair');
check(/FB2 · 164 КБ/.test(await sheet.innerText()) && /читает Иван Чтец/.test(await sheet.innerText()), 'the pair\'s sheet lists its files');
check(/Слушать\s+ещё 14 мин/.test(await sheet.innerText()), 'and how much is left to listen to');
// Mark as finished and back: the place stays.
await sheet.getByRole('button', { name: 'Отметить прочитанной' }).click();
await sheet.getByRole('button', { name: 'Вернуть в непрочитанные' }).waitFor();
check((await row('progress', 'lady')).percentage === 100 && (await row('progress', 'lady-a')).percentage === 100, 'marked as finished, both editions');
await sheet.getByRole('button', { name: 'Вернуть в непрочитанные' }).click();
await sheet.getByRole('button', { name: 'Отметить прочитанной' }).waitFor();
let p = await row('progress', 'lady');
check(p.currentChapterIndex === 1 && p.scrollOffsetOrPage === 0.5 && p.percentage > 20 && p.percentage < 50, `taken back, the place is as it was (${Math.round(p.percentage)}%)`);
// Title and cover of both editions at once.
await sheet.getByRole('button', { name: 'Название и обложка' }).click();
const editor = page.getByRole('dialog').last();
await editor.getByLabel('Название', { exact: true }).fill('Дама с собачкой и лорнеткой');
await editor.getByRole('tab', { name: 'Аудио' }).click();
await editor.getByLabel('Глава 2').fill('Ялта');
await pause(300);
await shot('07-editor');
await editor.getByRole('button', { name: 'Сохранить' }).click();
await pause(900);
check((await row('books', 'lady')).title === 'Дама с собачкой и лорнеткой' && (await row('books', 'lady-a')).title === 'Дама с собачкой и лорнеткой', 'a new title goes to the text and the audiobook');
check((await row('chapters', 'lady-a:1')).title === 'Ялта' && (await row('chapters', 'lady:1')).title === 'II', 'a chapter\'s name to its own edition');
check((await page.getByRole('dialog').count()) === 1 && /лорнеткой/.test(await sheet.innerText()), 'and the book\'s sheet is still open, with the new title');
// Drag the sheet down.
const grip = await sheet.locator('[data-sheet-panel]').boundingBox();
await page.mouse.move(180, grip.y + 10);
await page.mouse.down();
await page.mouse.move(180, grip.y + 90, { steps: 4 });
await page.mouse.move(180, grip.y + 260, { steps: 6 });
await page.mouse.up();
await closed();
check(true, 'dragging the handle down closes it');

// ── One place in both editions ──
await now.getByRole('button', { name: 'Слушать' }).click();
await page.waitForURL(/mode=listen/);
await pause(900);
p = await row('progress', 'lady-a');
check(p.currentChapterIndex === 1 && Math.abs(p.audioTimestamp - 450) < 8, `«Слушать» goes on from where the text was left (chapter ${p.currentChapterIndex + 1}, ${Math.round(p.audioTimestamp)} s)`);
// Away from the app meanwhile: its paused player saves its own place when a page is left.
await page.goto(BASE + '/manifest.webmanifest');
await fill(page, [{ ...LIBRARY[1], title: 'Дама с собачкой', progress: { currentChapterIndex: 3, audioTimestamp: 1050, percentage: 87.5, updatedAt: Date.now() + 500 } }]);
await page.evaluate(() => localStorage.removeItem('boowie-reading-journal'));
await page.goto(BASE + '/library/');
await now.waitFor();
await pause(900);
check(/88%/.test(await now.innerText()), 'the audiobook, used later, tells the progress');
await now.getByRole('button', { name: 'Читать' }).click();
await page.locator('.book-content').first().waitFor();
await pause(900);
p = await row('progress', 'lady');
check(p.currentChapterIndex === 3 && Math.abs(p.scrollOffsetOrPage - 0.5) < 0.12, `«Читать» goes on from where the listening stopped (chapter ${p.currentChapterIndex + 1}, ${p.scrollOffsetOrPage.toFixed(2)})`);

// ── Search ──
await page.goBack();
await page.locator('[data-count]').waitFor();
await search.fill('дама с соб');
await page.locator('[data-found-text]').first().waitFor();
await pause(500);
await shot('08-search');
check((await page.locator('[data-found-book]').count()) === 1, 'found on the shelf by title');
check((await page.locator('[data-found-text]').count()) === 1 && (await page.locator('[data-found-text] mark').innerText()) === 'дама, с соб', 'and in the text, over the comma and the tags');
check(!/Утро/.test(await page.locator('[data-found-text]').innerText()), 'the line stays in its paragraph');
const before = await row('progress', 'lady');
await page.locator('[data-found-text]').click();
await page.locator('.book-content').first().waitFor();
await pause(1300);
await shot('09-found');
const seen = await page.evaluate(() => {
  const range = [...(CSS.highlights?.get('found') ?? [])][0];
  const r = range?.getBoundingClientRect();
  return { text: range?.toString(), visible: !!r && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight };
});
check(seen.text === 'дама, с соб' && seen.visible, `the reader opens at the phrase, marked (${JSON.stringify(seen)})`);
let after = await row('progress', 'lady');
check(after.currentChapterIndex === before.currentChapterIndex && after.scrollOffsetOrPage === before.scrollOffsetOrPage, 'only looking leaves the reader\'s place alone');
await page.keyboard.press('ArrowRight');
// Saved a moment later; on a busy computer that takes longer.
for (const until = Date.now() + 8000; Date.now() < until; ) {
  await pause(400);
  after = await row('progress', 'lady');
  if (after.currentChapterIndex === 2) break;
}
check(after.currentChapterIndex === 2 && after.scrollOffsetOrPage > 0, `turning a page takes the place there (chapter ${after.currentChapterIndex + 1}, ${after.scrollOffsetOrPage.toFixed(2)})`);
await btn('Вернуться').click();
await pause(1300);
after = await row('progress', 'lady');
check(after.currentChapterIndex === before.currentChapterIndex && Math.abs(after.scrollOffsetOrPage - before.scrollOffsetOrPage) < 0.05 && (await btn('Вернуться').count()) === 0, '«Вернуться» brings the old place back');
await page.goBack();
await page.locator('[data-found-text]').first().waitFor();
check((await search.inputValue()) === 'дама с соб', 'back in the library the search is as it was');
await search.fill('ЕЛКА');
await pause(700);
check((await page.locator('[data-found-book]').count()) === 1 && (await page.locator('[data-found-book] mark').innerText()) === 'Ёлка', '«ЕЛКА» finds «Ёлка»');
await search.fill('дубровский');
await page.getByText('На полке такой нет').waitFor();
check((await page.locator('[data-found-store]').count()) >= 1, 'a book not on the shelf is offered from the store');
await shot('10-store');
await page.locator('[data-found-store]').first().click();
await page.waitForURL(/\/store\/\?item=/);
await sheet.waitFor();
check(/Дубровский/.test(await sheet.innerText()), 'and opens there');
await page.goto(BASE + '/library/');
await page.locator('[data-count]').waitFor();
await search.fill('ъъъ');
await page.getByText('Проверьте написание или добавьте файл.').waitFor();
await btn('Очистить').click();
check((await count()) === 6 && (await search.evaluate((e) => e === document.activeElement)), 'cleared, the shelf is back and the field ready');

// ── Shelf ──
await btn('Показать на полке').click();
await page.locator('[data-spine]').first().waitFor();
await pause(900);
await shot('11-shelf');
check((await page.locator('[data-spine]').count()) === 6, 'six spines');
check(await page.locator('[data-spine-title]').evaluateAll((l) => l.every((e) => { const t = e.getBoundingClientRect(), s = e.closest('[data-spine]').getBoundingClientRect(); return e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1 && t.left >= s.left - 1 && t.right <= s.right + 1; })), 'every title fits its spine');
await page.locator('[data-spine="crime"]').click();
await sheet.waitFor();
// Delete the only edition: the book goes.
await sheet.getByRole('button', { name: 'Удалить текст' }).click();
await sheet.getByRole('button', { name: 'Точно удалить' }).click();
await closed();
await pause(500);
check((await count()) === 5 && (await row('books', 'crime')) === null, 'a deleted book leaves the shelf');
await btn('Показать обложками').click();
await pause(900);
// Delete the text of a pair: the audiobook stays, at the same place.
await now.locator('[data-work]').click();
await pause(600);
await sheet.getByRole('button', { name: 'Удалить текст' }).click();
await pause(200);
await shot('12-delete');
await sheet.getByRole('button', { name: 'Точно удалить' }).click();
await page.getByText('Текст удалён, аудио осталось').waitFor();
p = await row('progress', 'lady-a');
check((await count()) === 5 && (await row('books', 'lady')) === null && p.currentChapterIndex === 3 && p.audioTimestamp > 960, `the text deleted, its audiobook stays where the book was (${Math.round(p.audioTimestamp)} s)`);
check((await sheet.count()) === 1 && (await sheet.getByRole('button', { name: /^Читать/ }).count()) === 0, 'the sheet stays, with listening only');
await page.keyboard.press('Escape');
await closed();
check(!errors.length, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
await ctx.close();

// ── An audiobook timed to its text: the place comes along by the phrase, not by the share of the chapter ──
{
  const q = await makePage();
  await q.page.goto(BASE + '/library/');
  await q.page.getByText('Книг пока нет').waitFor();
  const said = Array.from({ length: 30 }, (_, i) => `Фраза ${i} кончилась тем, что шёл дождь, и в городе говорили о погоде и о том, что лето прошло. `);
  const html = said.map((x) => `<p>${x}</p>`).join('');
  const starts = said.map((_, i) => said.slice(0, i).join('').length);
  // In the second chapter the first twenty phrases are said in as many seconds, the last ten in 280.
  const rows = (c) => said.map((x, i) => { const at = (k) => c * 300 + (k < 20 ? k : 20 + (k - 20) * 28); return [starts[i], x.length, at(i), at(i + 1), 0]; });
  const pair = (textAt, audioAt) => [
    { id: 'timed', title: 'Точная книга', author: 'Автор', format: 'fb2', companionId: 'timed-a', addedAt: T, lastOpenedAt: T, chapters: ['I', 'II'].map((title) => ({ title, contentOrBlobRef: html, charCount: said.join('').length })), progress: textAt },
    { id: 'timed-a', title: 'Точная книга', author: 'Автор', format: 'audio', companionId: 'timed', timingFileId: 'timing', addedAt: T, duration: 600, chapters: tracks(['I', 'II']), progress: audioAt },
  ];
  await fill(q.page, pair({ updatedAt: T - day }, { currentChapterIndex: 1, audioTimestamp: 350, percentage: 58, updatedAt: T }));
  await q.page.evaluate(async (json) => {
    const db = await new Promise((r) => { const o = indexedDB.open('titan-library'); o.onsuccess = () => r(o.result); });
    const tx = db.transaction('files', 'readwrite');
    tx.objectStore('files').put({ id: 'timing', bookId: 'timed-a', name: 'timing.json', mime: 'application/json', size: json.length, role: 'asset', createdAt: Date.now(), storage: 'idb', blob: new Blob([json], { type: 'application/json' }) });
    await new Promise((r) => { tx.oncomplete = r; });
    db.close();
  }, JSON.stringify({ v: 1, who: ['Чтец'], chapters: [rows(0), rows(1)] }));
  await q.page.reload();
  const top = q.page.locator('[data-now]');
  await top.getByRole('button', { name: 'Читать' }).click();
  await q.page.locator('.book-content').first().waitFor();
  await q.page.waitForTimeout(1200);
  /** Is the start of phrase `i` on the open page? */
  const onPage = (i) => q.page.evaluate((n) => {
    const e = document.querySelector('.book-content').querySelectorAll('p')[n].getClientRects();
    return [...e].some((r) => r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight);
  }, i);
  check(await onPage(21), 'the text opens at the phrase that was heard');
  await q.page.getByRole('button', { name: 'Слушать с этой страницы' }).waitFor();
  if (shots) await q.page.screenshot({ path: `${shots}/16-timed.png` });

  // And the other way round.
  await q.page.goto(BASE + '/manifest.webmanifest');
  await fill(q.page, pair({ currentChapterIndex: 1, scrollOffsetOrPage: starts[25] / said.join('').length, percentage: 90, updatedAt: Date.now() + 500 }, { currentChapterIndex: 0, audioTimestamp: 10, percentage: 2, updatedAt: T }));
  await q.page.evaluate(() => localStorage.removeItem('boowie-reading-journal'));
  await q.page.goto(BASE + '/library/');
  await top.getByRole('button', { name: 'Слушать' }).click();
  await q.page.waitForURL(/mode=listen/);
  await q.page.waitForTimeout(900);
  const heardAt = () => q.page.evaluate(async () => {
    const db = await new Promise((r) => { const o = indexedDB.open('titan-library'); o.onsuccess = () => r(o.result); });
    const v = await new Promise((r) => { const o = db.transaction('progress').objectStore('progress').get('timed-a'); o.onsuccess = () => r(o.result); });
    db.close();
    return v.audioTimestamp;
  });
  let heard = await heardAt();
  check(Math.abs(heard - 460) < 8, `and the audiobook starts at the phrase that was read (${Math.round(heard)} s)`);

  // A phrase found by the search: both offers fit on the screen, and only looking doesn't move the audiobook.
  await q.page.goto(BASE + '/library/');
  await q.page.getByLabel('Поиск по книгам и тексту').fill('фраза 5 кончилась');
  await q.page.locator('[data-found-text]').first().click();
  await q.page.getByRole('button', { name: 'Вернуться' }).waitFor();
  const voice = await q.page.getByRole('button', { name: 'Слушать с этой страницы' }).boundingBox();
  const back = await q.page.getByRole('status').filter({ hasText: 'Вернуться' }).locator('> div').boundingBox();
  if (shots) await q.page.screenshot({ path: `${shots}/17-timed-found.png` });
  check(back.y + back.height <= voice.y, `«Вернуться» doesn't cover the voice's button (${Math.round(back.y + back.height)} ≤ ${Math.round(voice.y)})`);
  await q.page.getByRole('tab', { name: 'Слушать' }).click();
  await q.page.waitForURL(/mode=listen/);
  await q.page.waitForTimeout(900);
  heard = await heardAt();
  check(Math.abs(heard - 460) < 8, `the audiobook goes on from the saved place, not the found one (${Math.round(heard)} s)`);
  check(!q.errors.length, `no page errors${q.errors.length ? ': ' + q.errors.join(' | ') : ''}`);
  await q.ctx.close();
}

// ── Light theme, and less movement when the system asks for it ──
{
  const q = await makePage({ reducedMotion: 'reduce', colorScheme: 'light' });
  await q.page.goto(BASE + '/library/');
  await q.page.getByText('Книг пока нет').waitFor();
  await fill(q.page, LIBRARY);
  await q.page.reload();
  await q.page.locator('[data-count]').waitFor();
  await q.page.waitForTimeout(500);
  if (shots) await q.page.screenshot({ path: `${shots}/13-light.png` });
  await q.page.getByRole('button', { name: 'Начатые', exact: true }).click();
  const moving = () => q.page.evaluate(() => document.getAnimations().filter((a) => a.effect?.getTiming().duration > 50 && a.effect.getKeyframes().some((k) => k.transform || k.translate)).length);
  check((await moving()) === 0, 'reduced motion: filters don\'t move the books');
  await q.page.locator('button[data-status]').first().click();
  await q.page.locator('[data-sheet-panel]').waitFor();
  await q.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const off = await q.page.locator('[data-sheet-panel]').evaluate((e) => Math.round(e.getBoundingClientRect().bottom - innerHeight));
  check((await moving()) === 0 && Math.abs(off) < 2, `and the sheet is there at once (${off}px off)`);
  check(!q.errors.length, `no page errors${q.errors.length ? ': ' + q.errors.join(' | ') : ''}`);
  await q.ctx.close();
}

// ── In English, dark, on the narrowest phone ──
{
  const q = await makePage({ locale: 'en-US', colorScheme: 'dark', viewport: { width: 320, height: 700 } });
  await q.page.goto(BASE + '/en/library/');
  await q.page.getByText('No books yet').waitFor();
  await fill(q.page, LIBRARY);
  await q.page.reload();
  await q.page.locator('[data-count]').waitFor();
  await q.page.waitForTimeout(700);
  if (shots) await q.page.screenshot({ path: `${shots}/14-english-dark.png` });
  const words = await q.page.locator('nav, [role="group"], [data-count], section[data-now] button').allInnerTexts();
  check(!/[А-Яа-яЁё]/.test(words.join(' ')) && /Now Books Store/.test(words.join(' ').replace(/\s+/g, ' ')), `in English: ${words.slice(0, 3).join(' | ').replace(/\s+/g, ' ')}`);
  check(await q.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'and nothing sticks out at 320px');
  await q.page.locator('[data-now] [data-work]').click();
  await q.page.waitForTimeout(800);
  if (shots) await q.page.screenshot({ path: `${shots}/15-english-sheet.png` });
  check(await q.page.getByRole('dialog').evaluate((e) => [...e.querySelectorAll('button')].every((x) => x.scrollWidth <= x.clientWidth + 1)), 'the sheet\'s buttons fit');
  check(!q.errors.length, `no page errors${q.errors.length ? ': ' + q.errors.join(' | ') : ''}`);
  await q.ctx.close();
}

await b.close();
process.exit(done() ? 1 : 0);
