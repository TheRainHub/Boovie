// Sounds for reading: the sheet opens with every sound silent; the sounds are made in the worker as it opens; one
// reached for while others are still being made jumps the queue; each comes out a loop of the right length, neither
// silent nor clipped; the slider's level holds.
import { BASE, browser, checks } from './harness.mjs';

const SECONDS = { rain: 24, storm: 40, fire: 24, sea: 36, forest: 36, night: 30, train: 24 };
const RATE = 24000;

const { check, log, done } = checks('ambient');
const b = await browser();
const ctx = await b.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: 'ru-RU' });
// Watch what the page asks of the sounds' worker and what comes back, and when.
await ctx.addInitScript(() => {
  const W = window.Worker;
  window.__asks = [];
  window.__made = [];
  window.Worker = class extends W {
    constructor(...a) {
      super(...a);
      const post = this.postMessage.bind(this);
      this.postMessage = (m, ...r) => {
        window.__asks.push({ ...m, t: performance.now() });
        return post(m, ...r);
      };
      this.addEventListener('message', (e) => {
        const { id, L, R, error } = e.data;
        let peak = 0, sum = 0, bad = 0;
        for (const ch of [L, R]) {
          for (let i = 0; i < (ch?.length ?? 0); i++) {
            const v = ch[i];
            if (!Number.isFinite(v)) bad++;
            peak = Math.max(peak, Math.abs(v));
            sum += v * v;
          }
        }
        window.__made.push({ id, error, n: L?.length ?? 0, peak, rms: Math.sqrt(sum / (2 * (L?.length || 1))), bad, t: performance.now() });
      });
    }
  };
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const dlg = () => page.getByRole('dialog');

await page.goto(BASE + '/store/');
await page.getByRole('tab', { name: 'Электронные', exact: true }).click();
await page.getByLabel('Поиск по каталогу').fill('Пиковая дама');
await page.locator('main button', { hasText: 'Пиковая дама' }).first().click();
await dlg().getByRole('button', { name: 'Скачать в библиотеку' }).click();
await dlg().getByRole('button', { name: 'Читать', exact: true }).click({ timeout: 60000 });
await page.locator('.book-content').first().waitFor({ timeout: 20000 });
await page.waitForTimeout(3000);

const soundsButton = page.getByRole('button', { name: 'Звуки для чтения' });
if (!(await soundsButton.isVisible())) await page.mouse.click(215, 470);
await soundsButton.click();
const sheet = dlg();
await sheet.waitFor();
const sliders = sheet.getByRole('slider');
check((await sliders.count()) === 7, 'seven sounds in the sheet');
const silent = await sliders.evaluateAll((els) => els.every((el) => el.getAttribute('aria-valuenow') === '0'));
check(silent, 'all of them silent to begin with');

// Reach for «Ночь» at once, while the worker is still making the first sounds.
const night = sheet.getByRole('slider', { name: 'Ночь' });
await night.focus();
await page.keyboard.press('End');
check((await night.getAttribute('aria-valuenow')) === '100', '«Ночь» up to 100 %');

await page.waitForFunction(() => window.__made.length >= 7, null, { timeout: 120000 }).catch(() => undefined);
const { asks, made } = await page.evaluate(() => ({ asks: window.__asks, made: window.__made }));
const order = made.map((m) => m.id);
log('asked:', asks.map((a) => `${a.id}${a.first ? '!' : ''}@${a.t.toFixed(0)}`).join(' '));
log('made: ', made.map((m) => `${m.id}@${m.t.toFixed(0)}`).join(' '));
check(asks.some((a) => a.id === 'night' && a.first), 'the page asks the worker to make «Ночь» next');
check(order.indexOf('night') <= 1, `and it comes first or right after the one already under way (No. ${order.indexOf("night") + 1})`);
check(new Set(order).size === 7, 'every sound is made, each once');
let prev = asks[0]?.t ?? 0;
for (const m of made) {
  const want = SECONDS[m.id] * RATE;
  log(`${m.id.padEnd(7)} ${(m.t - prev).toFixed(0).padStart(5)} ms  ${(m.n / RATE).toFixed(0)} s  peak ${m.peak.toFixed(2)}  rms ${m.rms.toFixed(3)}`);
  prev = m.t;
  check(!m.error && m.n === want && m.bad === 0, `${m.id}: a ${SECONDS[m.id]} s loop of real numbers`);
  check(m.peak <= 1 && m.peak > 0.3 && m.rms > 0.08 && m.rms < 0.16, `${m.id}: neither silent nor clipped`);
}

await page.waitForTimeout(500);
check((await night.getAttribute('aria-valuenow')) === '100', 'the level holds');
check(!errors.length, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);

await b.close();
process.exit(done() ? 1 : 0);
