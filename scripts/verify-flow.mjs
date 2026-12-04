// End-to-end check of the demo in a real browser.
//
//   npm run build && npm run verify
//
// With OPENAI_API_KEY set it also pushes the unseen fixture sketches through
// live interpretation and applies the scripted text edit. Without a key it
// checks the bundled sample, the error paths and the controls, and says so.
//
// Screenshots land in test/artifacts/.

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildPath } from '../shared/course.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(root, 'test/artifacts');
const PORT = Number(process.env.VERIFY_PORT) || 8799;
const BASE = process.env.VERIFY_URL || `http://localhost:${PORT}`;
const hasKey = Boolean(process.env.OPENAI_API_KEY);

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
}

async function launch() {
  try {
    return await chromium.launch();
  } catch {
    try {
      return await chromium.launch({ channel: 'chrome' });
    } catch {
      const cache = path.join(process.env.HOME || '', 'Library/Caches/ms-playwright');
      const entries = await fs.readdir(cache).catch(() => []);
      const dir = entries.filter((e) => /^chromium-\d+$/.test(e)).sort().pop();
      if (!dir) throw new Error('No Chromium found. Run: npx playwright install chromium');
      return chromium.launch({
        executablePath: path.join(cache, dir, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
      });
    }
  }
}

async function startServer() {
  if (process.env.VERIFY_URL) return null;
  const child = spawn(process.execPath, ['server/index.js'], { cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: 'pipe' });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The server did not start.')), 8000);
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('running at')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on('exit', (code) => reject(new Error(`The server exited with code ${code}. Run "npm run build" first.`)));
  });
  return child;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rideToFinish(page, label) {
  await page.waitForSelector('#finish:not([hidden])', { timeout: 75_000 });
  const text = await page.textContent('#finish-time');
  const seconds = Number(/([\d.]+) seconds/.exec(text)?.[1]);
  check(`${label}: ride reaches the finish`, seconds >= 20 && seconds <= 42, `${seconds}s`);
  await page.screenshot({ path: path.join(shots, `${label}-finish.png`) });
  return seconds;
}

async function main() {
  await fs.mkdir(shots, { recursive: true });
  const server = await startServer();
  const browser = await launch();
  const errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(e.message));

    // ---- opening screen -------------------------------------------------
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForSelector('#example-img[src]');
    await page.waitForFunction(() => document.querySelectorAll('.callout').length >= 3);
    check('opening screen shows both actions and the example sketch', (await page.isVisible('#upload-btn')) && (await page.isVisible('#sample-btn')) && (await page.isVisible('#example-img')));
    const cards = await page.$$eval('.map-card', (els) => els.map((e) => ({ slug: e.dataset.slug, title: e.querySelector('.map-card-title').textContent, meta: e.querySelector('.map-card-meta').textContent, img: e.querySelector('img').getAttribute('src') })));
    const thumbsLoaded = await page.$$eval('.map-card img', (els) => els.every((e) => e.complete && e.naturalWidth > 0));
    check('the shelf offers several trails out of the box', cards.length >= 3 && thumbsLoaded, cards.map((c) => c.title).join(', '));
    await page.screenshot({ path: path.join(shots, '01-opening.png') });

    // ---- sample, opening screen to finish -------------------------------
    await page.click('#sample-btn');
    await page.waitForSelector('#ride-btn');
    await sleep(1700);
    await page.screenshot({ path: path.join(shots, '02-sample-map.png') });
    const order = await page.$$eval('#ride-order li', (els) => els.map((e) => e.textContent.replace(/^\d+/, '').trim()));
    check('sample overlay lists landmarks in ride order', order.join('>') === 'rocks>jump>hairpin>creek>bridge>hairpin>drop>trees', order.join(' > '));
    await page.waitForSelector('#app[data-screen="ride"]', { timeout: 15_000 });
    await sleep(2600);
    await page.screenshot({ path: path.join(shots, '03-transform.png') });
    await page.waitForFunction(() => document.querySelector('#hud') && !document.querySelector('#hud').hidden, null, { timeout: 20_000 });
    await sleep(4000);
    await page.screenshot({ path: path.join(shots, '04-ride.png') });
    await rideToFinish(page, '05-sample');

    // ---- controls -------------------------------------------------------
    await page.click('#again-btn');
    await page.waitForFunction(() => Number(document.querySelector('#timer').textContent) < 1.5, null, { timeout: 8000 });
    check('Ride again restarts the run', true);
    await page.keyboard.down('ArrowRight');
    await sleep(700);
    await page.keyboard.up('ArrowRight');
    await page.keyboard.down('ArrowDown');
    await sleep(900);
    const slowed = Number(await page.textContent('#timer'));
    await page.keyboard.up('ArrowDown');
    check('braking keeps the ride going', slowed > 1.5, `timer ${slowed}s`);
    await page.keyboard.press('r');
    await sleep(400);
    const afterRestart = Number(await page.textContent('#timer'));
    check('R restarts quickly', afterRestart < 1.2, `timer ${afterRestart}s`);

    // ---- a bundled trail from the shelf ----------------------------------
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForSelector('.map-card');
    const picked = cards[cards.length - 1];
    await page.click(`.map-card[data-slug="${picked.slug}"]`);
    await page.waitForSelector('#ride-btn');
    await sleep(1700);
    await page.screenshot({ path: path.join(shots, '04b-shelf-map.png') });
    const shelfOrder = await page.$$eval('#ride-order li', (els) => els.map((e) => e.textContent.replace(/^\d+/, '').trim()));
    check(`${picked.slug}: the shelf loads a trail with its landmarks`, shelfOrder.length >= 3, shelfOrder.join(' > '));
    await page.click('#ride-btn');
    await page.waitForFunction(() => document.querySelector('#hud') && !document.querySelector('#hud').hidden, null, { timeout: 25_000 });
    await rideToFinish(page, `04c-${picked.slug}`);

    // ---- a sketch that cannot be ridden ---------------------------------
    if (hasKey) {
      await page.goto(BASE, { waitUntil: 'networkidle' });
      await page.setInputFiles('#file', path.join(root, 'test/fixtures/sketch-d.jpg'));
      await page.waitForSelector('#retry-btn', { timeout: 90_000 });
      const message = await page.textContent('#map-status');
      const problems = await page.$$eval('#map-problems li', (els) => els.map((e) => e.textContent));
      check('an ambiguous sketch is refused with an explanation', problems.length > 0, `${message} | ${problems.join(' / ')}`);
      await page.screenshot({ path: path.join(shots, '06-ambiguous.png') });
      check('the refused sketch offers a way to retry', (await page.isVisible('#retry-btn')) && (await page.isVisible('#sample-btn-2')));

      // ---- an unseen sketch, live ----------------------------------------
      for (const name of ['sketch-c', 'sketch-b']) {
        await page.goto(BASE, { waitUntil: 'networkidle' });
        const truth = JSON.parse(await fs.readFile(path.join(root, `test/fixtures/${name}.json`), 'utf8'));
        await page.setInputFiles('#file', path.join(root, `test/fixtures/${name}.jpg`));
        await page.waitForSelector('#ride-btn', { timeout: 90_000 });
        await sleep(1800);
        await page.screenshot({ path: path.join(shots, `07-${name}-map.png`) });
        // Compare what the app traced with the labelled truth.
        const course = await page.evaluate(() => window.__sketchToTrail.course);
        const truthPath = buildPath(truth);
        const gotPath = buildPath(course);
        let worst = 0;
        let total = 0;
        const p = {};
        for (let i = 0; i <= 100; i++) {
          truthPath.at((truthPath.length * i) / 100, p);
          const d = gotPath.project(p.x, p.y).dist;
          total += d;
          worst = Math.max(worst, d);
        }
        const mean = total / 101;
        const truthTypes = truth.landmarks.map((l) => l.type);
        const gotTypes = course.landmarks.map((l) => l.type);
        const matched = lcs(truthTypes, gotTypes);
        check(`${name}: traced route follows the drawn line`, mean < 0.03, `mean ${mean.toFixed(3)} image heights, worst ${worst.toFixed(3)}`);
        check(`${name}: landmarks agree with the sketch, in order`, matched >= Math.ceil(truthTypes.length * 0.7), `${gotTypes.join('>')} vs ${truthTypes.join('>')}`);
        await page.click('#ride-btn');
        await page.waitForFunction(() => document.querySelector('#hud') && !document.querySelector('#hud').hidden, null, { timeout: 25_000 });
        await rideToFinish(page, `08-${name}`);
      }

      // ---- text edit -----------------------------------------------------
      await page.goto(BASE, { waitUntil: 'networkidle' });
      await page.click('#sample-btn');
      await page.waitForSelector('#app[data-screen="ride"]', { timeout: 15_000 });
      await rideToFinish(page, '09-before-edit');
      await page.click('#edit-btn');
      await page.waitForSelector('#edit-input');
      await page.fill('#edit-input', 'Move the jump past the creek and give the last hairpin more room.');
      await page.click('#edit-apply');
      await page.waitForSelector('#ride-btn', { timeout: 90_000 });
      await sleep(1800);
      await page.screenshot({ path: path.join(shots, '10-edited-map.png') });
      const status = await page.textContent('#map-status');
      const changed = await page.$$eval('#ride-order li.is-changed', (els) => els.map((e) => e.textContent.replace(/^\d+/, '').trim()));
      check('the edit reports what changed', /jump|hairpin/i.test(status) && changed.length >= 1, `${status} | changed: ${changed.join(', ')}`);
      await page.click('#ride-btn');
      await page.waitForFunction(() => document.querySelector('#hud') && !document.querySelector('#hud').hidden, null, { timeout: 25_000 });
      await rideToFinish(page, '11-after-edit');
    } else {
      console.log('No OPENAI_API_KEY: skipping live interpretation and the text edit.');
    }

    // ---- upload errors --------------------------------------------------
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.setInputFiles('#file', path.join(root, 'package.json'));
    await page.waitForSelector('#toast:not([hidden])', { timeout: 8000 });
    check('a file that is not a photo is refused', true, await page.textContent('#toast'));

    await page.route('**/api/interpret', (route) => route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: { code: 'upstream_error', message: 'The interpreter is having trouble right now. Try again in a moment.', retryable: true } }) }));
    await page.setInputFiles('#file', path.join(root, 'test/fixtures/sketch-b.jpg'));
    await page.waitForSelector('#retry-btn', { timeout: 15_000 });
    const errText = await page.textContent('#map-status');
    await page.screenshot({ path: path.join(shots, '12-api-error.png') });
    check('an API failure explains itself and offers a retry', /trouble/i.test(errText) && (await page.isVisible('#retry-btn')), errText);
    await page.unroute('**/api/interpret');

    // ---- phone layout ---------------------------------------------------
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const small = await phone.newPage();
    small.on('pageerror', (e) => errors.push(e.message));
    await small.goto(BASE, { waitUntil: 'networkidle' });
    await small.screenshot({ path: path.join(shots, '13-phone-opening.png') });
    await small.tap('#sample-btn');
    await small.waitForFunction(() => document.querySelector('#hud') && !document.querySelector('#hud').hidden, null, { timeout: 40_000 });
    await sleep(1500);
    await small.screenshot({ path: path.join(shots, '14-phone-ride.png') });
    const touchVisible = await small.isVisible('#touch button[data-action="left"]');
    check('touch controls appear on a phone', touchVisible);
    await phone.close();

    // The refused sketch and the simulated API failure are meant to fail.
    const unexpected = errors.filter((e) => !/Failed to load resource/.test(e));
    check('no unexpected errors in the browser console', unexpected.length === 0, unexpected.slice(0, 4).join(' | '));
  } finally {
    await browser.close();
    if (server) server.kill();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exit(1);
}

function lcs(a, b) {
  const table = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      table[i][j] = a[i - 1] === b[j - 1] ? table[i - 1][j - 1] + 1 : Math.max(table[i - 1][j], table[i][j - 1]);
    }
  }
  return table[a.length][b.length];
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
