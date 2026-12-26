import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BASE, browser } from './harness.mjs';

const b = await browser();
const page = await b.newPage({ viewport: { width: 412, height: 915 }, locale: 'ru-RU', serviceWorkers: 'block' });
page.setDefaultTimeout(15000);
const catalog = JSON.parse(readFileSync('src/data/catalog.generated.json', 'utf8')).items;
const errors = [];
const lookups = [];
page.on('pageerror', e => errors.push(e.message));
page.on('response', r => {
  const url = new URL(r.url());
  if (url.pathname.endsWith('.txt') && url.searchParams.has('_rsc') && !r.ok()) errors.push(url.pathname + ' ' + r.status());
});
await page.route('**/*', route => {
  const url = new URL(route.request().url());
  if (/itunes\.apple|googleapis|openlibrary/.test(url.hostname)) lookups.push(url.hostname);
  return url.origin === BASE || url.protocol !== 'https:' ? route.continue() : route.abort();
});
const button = name => page.getByRole('button', { name, exact: true });
const tab = name => page.getByRole('tab', { name, exact: true });
const sheet = page.getByRole('dialog');
const pause = ms => page.waitForTimeout(ms);
const pick = files => page.locator('input[type=file]:not([webkitdirectory])').first().setInputFiles(files);
const go = async route => {
  await page.goto(BASE + route);
  await page.waitForLoadState('networkidle');
};
async function records() {
  return page.evaluate(async () => {
    const read = request => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const db = await read(indexedDB.open('titan-library'));
    try {
      const [books, progress] = await Promise.all(['books', 'progress'].map(name => read(db.transaction(name).objectStore(name).getAll())));
      return books.map(book => ({ storeId: book.storeId, title: book.title, ...progress.find(p => p.bookId === book.id) }));
    } finally { db.close(); }
  });
}
async function fromStore(id) {
  await go('/store/?item=' + id);
  await sheet.getByRole('button', { name: 'Скачать в библиотеку' }).click();
  await sheet.getByRole('button', { name: 'Читать', exact: true }).waitFor({ timeout: 60000 });
  await sheet.getByRole('button', { name: 'Читать', exact: true }).click();
  await button('Оглавление').waitFor();
}
async function chapter(pattern) {
  await button('Оглавление').click();
  await sheet.locator('ol button').filter({ hasText: pattern }).first().click();
  await sheet.waitFor({ state: 'hidden' });
  await pause(650);
}

try {
  const play = process.env.BOOWIE_TEST_PLAY === '1';
  await go('/library/');
  for (const width of [320, 360, 390, 412]) {
    await page.setViewportSize({ width, height: 915 });
    await pause(140);
    assert(await page.locator('nav').first().evaluate(n => n.scrollWidth <= n.clientWidth + 1), 'Navigation overflows at ' + width);
  }
  assert.equal(await page.locator('nav [data-nav="/store/"]').count(), play ? 0 : 1);
  const fb2 = { name: 'first.fb2', mimeType: 'application/octet-stream', buffer: Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><book-title>OrbitSample6231</book-title><lang>ru</lang></title-info></description><body><section><title><p>I</p></title><p>First line.</p></section></body></FictionBook>') };
  await pick([fb2, { ...fb2, name: 'duplicate.fb2' }, { ...fb2, name: 'unsupported.md' }, { name: 'empty.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0) }]);
  await page.getByText('PDF пуст. Выберите другой файл.').waitFor();
  await page.getByText('Уже в библиотеке').waitFor();
  await page.getByText(/Неподдерживаемый формат: unsupported/).waitFor();
  assert.equal((await records()).length, 1);
  assert.deepEqual(lookups, []);
  await page.setViewportSize({ width: 320, height: 740 });
  await button('Новые').click();
  await pause(700);
  const chosen = page.locator('[aria-pressed="true"]');
  assert.equal(await chosen.innerText(), 'Новые');
  assert(await chosen.evaluate(el => {
    const rect = el.getBoundingClientRect();
    const row = el.parentElement.getBoundingClientRect();
    return rect.left >= row.left - 1 && rect.right <= row.right + 1;
  }), 'Selected filter is clipped');
  await go('/settings/');
  assert(await page.locator('[role="tablist"]').evaluateAll(rows => rows.every(el => el.scrollWidth <= el.clientWidth + 1)), 'Settings tabs overflow');
  if (play) assert.equal(await page.getByText('Обложки из интернета').count(), 0);
  await page.setViewportSize({ width: 412, height: 915 });
  console.log('ok   narrow navigation, private import, duplicate, unsupported file, empty PDF');

  await go('/profile/');
  assert.equal(await page.locator('[data-day][tabindex="0"]').count(), 1);
  const opener = button('Создать аккаунт').first();
  await opener.click();
  await sheet.waitFor();
  for (let n = 0; n < 12; n++) {
    await page.keyboard.press(n === 1 ? 'Shift+Tab' : 'Tab');
    assert(await sheet.evaluate(el => el.contains(document.activeElement)), 'Focus escaped');
  }
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  assert(await opener.evaluate(el => el === document.activeElement));
  await page.getByRole('link', { name: 'Политика конфиденциальности' }).first().click();
  await page.getByRole('link', { name: 'Удалить аккаунт' }).click();
  await page.locator('a[href^="mailto:theraintv94@gmail.com?subject="]').waitFor();
  console.log('ok   account dialog, keyboard, privacy policy and deletion request');

  if (!play) {
    await go('/store/');
    const audiobooks = catalog.filter(i => i.kind === 'audiobook');
    assert.equal(await tab('Аудиокниги').count(), audiobooks.length ? 1 : 0);
    assert.equal(await page.getByText('Аудиокниги', { exact: true }).count(), audiobooks.length ? 2 : 0);
    assert.equal(await button('Читать и слушать').count() + await page.getByText('Читать и слушать', { exact: true }).count(), audiobooks.some(i => i.companion) ? 1 : 0);
    console.log('ok   the store shows audiobook sections only when it has audiobooks (' + audiobooks.length + ')');
    await tab('Топ').click();
    await page.getByLabel('Поиск по каталогу').fill('Пиковая дама');
    await page.locator('main button', { hasText: 'Пиковая дама' }).first().click();
    await sheet.waitFor();
    await page.goBack();
    await sheet.waitFor({ state: 'hidden' });
    assert.equal(await page.getByLabel('Поиск по каталогу').inputValue(), 'Пиковая дама');
    assert.equal(await tab('Топ').getAttribute('aria-selected'), 'true');
    console.log('ok   back closes item and preserves search');

    for (const [id, title, index] of [['dama-s-sobachkoy', 'III', 2], ['pikovaya-dama', 'II', 1]]) {
      await fromStore(id);
      await chapter(new RegExp('(^|[^IVX])' + title + '$'));
      if (id === 'dama-s-sobachkoy') {
        await button('Оформление').click();
        await sheet.waitFor();
        for (const width of [320, 360, 390, 412]) {
          await page.setViewportSize({ width, height: 915 });
          await pause(250);
          assert(await sheet.locator('[role="tablist"]').evaluateAll(rows => rows.length >= 4 &&
            rows.every(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth)), 'Typography overflow at ' + width);
        }
        await page.keyboard.press('Escape');
        await sheet.waitFor({ state: 'hidden' });
      }
      const before = (await records()).find(r => r.storeId === id);
      await tab('Слушать').click();
      if (!catalog.some(i => i.id === id + '-audio')) {
        // No recording in the store: the reader offers to voice the text instead.
        await page.getByText('Аудиоверсия недоступна').waitFor();
        assert.equal(await button('Скачать аудиоверсию').count(), 0);
        await tab('Читать').click();
        await button('Оглавление').waitFor();
        await pause(650);
        const back = (await records()).find(r => r.storeId === id);
        assert.equal(before.currentChapterIndex, back.currentChapterIndex);
        assert.equal(before.scrollOffsetOrPage, back.scrollOffsetOrPage);
        console.log('ok   ' + id + ' → ' + title + ' → no recording is offered → same reading position');
        continue;
      }
      await button('Скачать аудиоверсию').click();
      await tab('Читать').waitFor({ timeout: 60000 });
      // The button turns into a progress label while the file downloads, so wait for the saved edition itself.
      let audio;
      for (const until = Date.now() + 60000; !audio && Date.now() < until; await pause(250)) {
        audio = (await records()).find(r => r.storeId === id + '-audio');
      }
      await button('Скачать аудиоверсию').waitFor({ state: 'hidden' });
      await page.getByText(/^Загрузка · \d+%$/).first().waitFor({ state: 'hidden' });
      await pause(1200);
      audio = (await records()).find(r => r.storeId === id + '-audio');
      assert.equal(audio?.currentChapterIndex, index, JSON.stringify(audio));
      assert(audio.audioTimestamp > 0);
      await tab('Читать').click();
      await button('Оглавление').waitFor();
      await pause(650);
      const after = (await records()).find(r => r.storeId === id);
      assert.equal(before.currentChapterIndex, after.currentChapterIndex);
      assert.equal(before.scrollOffsetOrPage, after.scrollOffsetOrPage);
      console.log('ok   ' + id + ' → ' + title + ' → first audio download → same reading position');
    }

    await fromStore('dyadya-vanya');
    await chapter(/третье/i);
    const spot = () => page.locator('[data-page="31"]').evaluate(node => node.getBoundingClientRect().top);
    const top = await spot();
    assert(top >= 0 && top < 140, 'Unexpected target page at ' + top);
    for (let i = 0; i < 5; i++) {
      await page.reload();
      await page.locator('[data-page="31"] canvas').waitFor();
      await pause(700);
      assert(Math.abs((await spot()) - top) < 2);
      assert.equal((await records()).find(r => r.storeId === 'dyadya-vanya').scrollOffsetOrPage, 31);
    }
    await page.locator('[data-page="31"]').evaluate(node => { node.parentElement.parentElement.scrollTop += 133; });
    await pause(750);
    const middle = await spot();
    assert(Math.abs(middle - top + 133) < 2);
    await page.reload();
    await page.locator('[data-page="31"] canvas').waitFor();
    await pause(750);
    assert(Math.abs((await spot()) - middle) < 2, 'PDF offset was lost');
    await page.setViewportSize({ width: 915, height: 412 });
    await pause(600);
    await page.setViewportSize({ width: 412, height: 915 });
    await pause(600);
    assert(Math.abs((await spot()) - middle) < 2, 'PDF offset shifted after rotation');
    console.log('ok   PDF page 31 after 5 reloads, in-page offset and rotation');
  }
  assert.deepEqual(errors, []);
} catch (error) {
  console.error(page.url(), (await page.locator('body').innerText()).slice(0, 420), errors);
  throw error;
} finally {
  await b.close();
}
