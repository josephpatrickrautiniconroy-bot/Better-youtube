'use strict';
// The player and layout features, on a stand-in watch page with a real playing video.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { playerPage, homePage, historyPage, savedPage } = require('./fixture.js');

const EXTENSION = path.join(__dirname, '..', 'extension');
const WATCH = 'https://www.youtube.com/watch?v=abcdefghijk';

let context;
let settingsPage;
let clip; // a short WebM recorded in the browser, as an array of bytes

before(async () => {
  context = await chromium.launchPersistentContext('', {
    ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM, headless: false } : { channel: 'chromium' }),
    viewport: { width: 1200, height: 800 },
    args: [...(process.env.CHROMIUM ? ['--headless=new'] : []), `--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`,
      '--autoplay-policy=no-user-gesture-required',
      '--host-resolver-rules=MAP www.youtube.com ~NOTFOUND', '--no-proxy-server'], // never the real site
  });
  await context.route('https://i.ytimg.com/**', (route) => route.abort());
  await context.route('https://www.youtube.com/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/clip.webm') return route.fulfill({ contentType: 'video/webm', body: Buffer.from(clip) });
    const pages = { '/': homePage([]), '/feed/history': historyPage([]), '/playlist': savedPage([]) };
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: pages[url.pathname] ?? playerPage() });
  });
  const page = await context.newPage();
  await page.goto('chrome://extensions');
  const id = await page.evaluate(async () =>
    (await chrome.developerPrivate.getExtensionsInfo()).find((e) => e.name === 'Better YouTube').id);
  await page.goto(`chrome-extension://${id}/pages/options.html`);
  settingsPage = page;
  clip = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
    const drawing = canvas.getContext('2d');
    const paint = setInterval(() => { drawing.fillStyle = '#3a7'; drawing.fillRect(0, 0, 320, 180); drawing.fillStyle = '#fff'; drawing.fillRect(Math.random() * 300, 80, 20, 20); }, 40);
    const recorder = new MediaRecorder(canvas.captureStream(25), { mimeType: 'video/webm' });
    const parts = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    recorder.start();
    await new Promise((resolve) => setTimeout(resolve, 4000));
    await new Promise((resolve) => { recorder.onstop = resolve; recorder.stop(); });
    clearInterval(paint);
    return [...new Uint8Array(await new Blob(parts).arrayBuffer())];
  });
});

after(() => context?.close());

const store = (settings) => settingsPage.evaluate((s) => chrome.storage.local.set({ settings: s, lastCheck: Date.now() }), settings);
const settingsNow = () => settingsPage.evaluate(async () => (await chrome.storage.local.get('settings')).settings);

beforeEach(async () => {
  await settingsPage.evaluate(() => chrome.storage.local.clear());
  await store({});
});

async function watch(settings = {}, url = WATCH) {
  await store(settings);
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-byt-look'));
  return page;
}

const video = (page, read) => page.evaluate(`(() => { const v = document.querySelector('video'); return ${read}; })()`);
const look = (page) => page.getAttribute('html', 'data-byt-look');
const calls = (page) => page.evaluate(() => window.calls);
const until = (page, expression) => page.waitForFunction(expression, null, { timeout: 6000 });

test('speed: buttons, keys, wheel, and a starting speed', async () => {
  const page = await watch({ setSpeed: true, defaultSpeed: 1.5 });
  await until(page, 'document.querySelector("video").playbackRate === 1.5');
  await page.getByRole('button', { name: 'Faster' }).click();
  await until(page, 'document.querySelector("video").playbackRate === 1.6');
  await page.keyboard.press('a');
  await page.keyboard.press('a');
  await until(page, 'document.querySelector("video").playbackRate === 1.4');
  await page.hover('#movie_player');
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await until(page, 'document.querySelector("video").playbackRate === 1.5');
  await page.getByRole('button', { name: /Back to normal speed/ }).click();
  await until(page, 'document.querySelector("video").playbackRate === 1');
  await page.focus('#search');
  await page.keyboard.type('dad');
  assert.equal(await video(page, 'v.playbackRate'), 1, 'typing in a text box is not a shortcut');
  await page.close();
});

test('turns off YouTube\'s own autoplay only when asked', async () => {
  const state = '.ytp-autonav-toggle-button';
  let page = await watch({});
  await page.waitForTimeout(700);
  assert.equal(await page.getAttribute(state, 'aria-checked'), 'true');
  await page.close();
  page = await watch({ stopUpNext: true });
  await page.waitForSelector(`${state}[aria-checked="false"]`);
  await page.waitForTimeout(700);
  assert.equal(await page.getAttribute(state, 'aria-checked'), 'false');
  await page.close();
});

test('leaves ads alone, then applies the speed when the video starts', async () => {
  const page = await watch({ setSpeed: true, defaultSpeed: 2 }, `${WATCH}&ad=1`);
  await page.waitForTimeout(700);
  assert.equal(await video(page, 'v.playbackRate'), 1);
  await page.evaluate(() => document.querySelector('#movie_player').classList.remove('ad-showing'));
  await until(page, 'document.querySelector("video").playbackRate === 2');
  await page.close();
});

test('volume by wheel, and starting volume and quality go to YouTube\'s player', async () => {
  const page = await watch({ setVolume: true, defaultVolume: 30, quality: 'hd1440' });
  await until(page, 'window.calls.length >= 2');
  assert.deepEqual((await calls(page)).sort(), [['quality', 'hd1080'], ['volume', 30]]);
  await page.hover('#movie_player');
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 100);
  await page.keyboard.up('Shift');
  await until(page, 'window.calls.length === 3');
  assert.deepEqual((await calls(page)).at(-1), ['volume', 25]);
  const scrolled = () => page.evaluate(() => scrollY);
  assert.equal(await scrolled(), 0);
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(300);
  assert.ok(await scrolled() > 0, 'the wheel alone still scrolls the page');
  await page.close();
});

test('boost keeps the video playing with sound connected', async () => {
  const page = await watch();
  await page.getByRole('button', { name: 'Boost volume and bass' }).click();
  await page.getByRole('slider', { name: 'Boost' }).fill('300');
  await page.waitForTimeout(900);
  const connected = await page.evaluate(() => {
    try { new AudioContext().createMediaElementSource(document.querySelector('video')); return false; } catch { return true; }
  });
  assert.ok(connected);
  const time = await video(page, 'v.currentTime');
  await until(page, `document.querySelector("video").currentTime !== ${time}`);
  await page.close();
});

test('repeats the whole video, or only a marked part', async () => {
  const page = await watch();
  await page.keyboard.press('r');
  await until(page, 'document.querySelector("video").loop');
  await page.evaluate(() => { document.querySelector('video').currentTime = 1; });
  await until(page, 'document.querySelector("video").currentTime > 1.1');
  await page.keyboard.press('[');
  await until(page, 'document.querySelector("video").currentTime > 1.9');
  await page.keyboard.press(']');
  assert.equal(await video(page, 'v.loop'), false);
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(150);
    const now = await video(page, 'v.currentTime');
    assert.ok(now > 0.9 && now < 2.7, `stayed in the part, at ${now}`);
  }
  await page.keyboard.press('r');
  await until(page, 'document.querySelector("video").currentTime > 2.8');
  await page.close();
});

test('waits for you to press play', async () => {
  const page = await watch({ autoplay: 'never' });
  await until(page, 'document.querySelector("video").paused');
  await page.waitForTimeout(500);
  assert.ok(await video(page, 'v.paused && v.currentTime < 1'));
  await page.click('#play');
  await until(page, '!document.querySelector("video").paused && document.querySelector("video").currentTime > 0.5');
  await page.close();
});

test('pauses other tabs', async () => {
  const first = await watch({ pauseOthers: true });
  const second = await watch({ pauseOthers: true });
  await until(first, 'document.querySelector("video").paused');
  assert.equal(await video(second, 'v.paused'), false);
  await first.close();
  await second.close();
});

test('cinema mode, filters, wide player and hidden parts', async () => {
  const page = await watch({ hideComments: true, hideRelated: true, theme: 'ocean', customCss: '#title { letter-spacing: 3px }' });
  const css = (selector, property) => page.evaluate(([s, p]) => getComputedStyle(document.querySelector(s))[p], [selector, property]);
  assert.equal(await css('#comments', 'display'), 'none');
  assert.equal(await css('#related', 'display'), 'none');
  assert.equal(await css('body', 'backgroundColor'), 'rgb(11, 29, 46)');
  assert.equal(await css('#title', 'letterSpacing'), '3px');
  const marks = () => page.evaluate(() => ['dark', 'light'].map((name) => document.documentElement.hasAttribute(name)));
  assert.deepEqual(await marks(), [true, false]);
  await page.getByRole('button', { name: /Cinema mode/ }).click();
  await page.mouse.move(5, 300);
  await until(page, 'getComputedStyle(document.querySelector("#below")).opacity < 0.2');
  await page.keyboard.press('x');
  await page.getByRole('button', { name: /Picture filters/ }).click();
  await page.getByRole('slider', { name: 'Brightness' }).fill('150');
  assert.equal(await css('video', 'filter'), 'brightness(1.5)');
  if (process.env.SCREENSHOTS) await page.screenshot({ path: path.join(process.env.SCREENSHOTS, 'player.png') });
  await settingsPage.waitForTimeout(200);
  assert.equal((await settingsNow()).filterBrightness, 150);
  assert.equal((await settingsNow()).theme, 'ocean', 'saving a filter keeps other settings');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Wide player/ }).click();
  assert.match(await look(page), /wide/);
  assert.ok(await page.evaluate(() => document.querySelector('ytd-watch-flexy').hasAttribute('theater')));
  await store({ enabled: false });
  await until(page, '!document.documentElement.hasAttribute("data-byt-look")');
  assert.equal(await css('#comments', 'display'), 'block');
  assert.equal(await css('video', 'filter'), 'none');
  assert.deepEqual(await marks(), [false, true]);
  assert.equal(await page.locator('better-youtube[data-part="tools"]').count(), 0);
  await page.close();
});

test('hides the rows between videos on the home page, so the grid runs on', async () => {
  const cards = [1, 2, 3, 4].map((n) => ({ id: `video${n}`, title: `Subject${n}`, channel: `Channel ${n}` }));
  const body = homePage(cards).replace('<ytd-rich-item-renderer id="card-video2">',
    '<ytd-rich-section-renderer style="display:block;width:100%;height:300px"><ytd-rich-shelf-renderer>Breaking news</ytd-rich-shelf-renderer></ytd-rich-section-renderer>$&');
  const page = await context.newPage();
  await page.route('https://www.youtube.com/', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body }));
  await page.goto('https://www.youtube.com/');
  const shown = () => page.evaluate(() => {
    const top = (n) => document.querySelector(`#card-video${n}`).getBoundingClientRect().top;
    return [getComputedStyle(document.querySelector('ytd-rich-section-renderer')).display, top(1) === top(2)];
  });
  await until(page, 'document.documentElement.dataset.bytLook?.includes("hideSections")');
  assert.deepEqual(await shown(), ['none', true]);
  await store({ hideSections: false });
  await until(page, '!document.documentElement.dataset.bytLook.includes("hideSections")');
  assert.deepEqual(await shown(), ['block', false]);
  await page.close();
});

test('mini player when scrolling down, and back', async () => {
  const page = await watch({ miniOnScroll: true, miniWidth: 400 });
  await page.evaluate(() => scrollTo(0, 1200));
  await until(page, 'document.documentElement.dataset.bytLook.includes("mini")');
  const box = await page.evaluate(() => { const b = document.querySelector('video').getBoundingClientRect(); return [b.width, b.height, innerHeight - b.bottom]; });
  assert.deepEqual(box, [400, 225, 20]);
  await page.getByRole('button', { name: 'Close the mini player' }).click();
  await until(page, '!document.documentElement.dataset.bytLook.includes("mini")');
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(200);
  await page.evaluate(() => scrollTo(0, 1200));
  await until(page, 'document.documentElement.dataset.bytLook.includes("mini")');
  await page.close();
});

test('pop-up player fills its window, pauses the first tab and stays off the list', async () => {
  const page = await watch();
  const [popup] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: /Pop-up player/ }).click()]);
  await popup.waitForLoadState().catch(() => {});
  await popup.goto(WATCH); // Playwright can't stand in for the first load of a new window
  await until(popup, 'document.documentElement.dataset.bytLook?.includes("popup")');
  assert.ok(await popup.evaluate(() => {
    const b = document.querySelector('video').getBoundingClientRect();
    return b.width === innerWidth && b.height === innerHeight;
  }));
  assert.equal(await video(page, 'v.paused'), true);
  await popup.waitForTimeout(400);
  const list = await settingsPage.evaluate(async () => (await chrome.storage.local.get('queue')).queue?.items || []);
  assert.deepEqual(list, []);
  await popup.close();
  await page.close();
});

test('screenshot saves a picture of the frame', async () => {
  const page = await watch();
  await until(page, 'document.querySelector("video").currentTime > 0.2');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Screenshot/ }).click()]);
  assert.match(download.suggestedFilename(), /^Half watched 0-0\d\.png$/);
  await page.close();
});

test('plays a playlist backwards', async () => {
  const page = await watch({}, `${WATCH}&list=PL1`);
  await page.getByRole('button', { name: 'Play this playlist backwards' }).click();
  await page.click('.ytp-next-button');
  assert.deepEqual(await page.evaluate(() => window.clicked), ['one']);
  await page.evaluate(() => { window.clicked.length = 0; const v = document.querySelector('video'); v.currentTime = Math.max(0, v.duration - 0.7); v.play(); });
  await until(page, 'window.clicked[0] === "one"');
  await page.close();
});

test('opens Shorts in the normal player', async () => {
  await store({ shortsAsVideos: true });
  const page = await context.newPage();
  await page.goto('https://www.youtube.com/shorts/abcdefghijk').catch(() => {});
  await page.waitForURL(WATCH);
  await page.close();
});

test('limits video formats after a reload', async () => {
  const page = await watch({ onlyH264: true });
  await page.reload();
  assert.deepEqual(await page.evaluate(() => [
    MediaSource.isTypeSupported('video/webm; codecs="vp9"'), MediaSource.isTypeSupported('audio/webm; codecs="opus"'),
  ]), [false, true]);
  await store({});
  await page.waitForTimeout(200);
  await page.reload();
  assert.equal(await page.evaluate(() => MediaSource.isTypeSupported('video/webm; codecs="vp9"')), true);
  await page.close();
});

test('settings page records shortcuts and keeps settings it does not show', async () => {
  await store({ filterContrast: 140 });
  await settingsPage.reload();
  await settingsPage.focus('[data-shortcut="screenshot"]');
  await settingsPage.keyboard.press('Shift+KeyX');
  await settingsPage.focus('[data-shortcut="wide"]');
  await settingsPage.keyboard.press('r');
  await settingsPage.waitForTimeout(200);
  await settingsPage.selectOption('[data-setting="theme"]', 'custom');
  await settingsPage.locator('#own-colours').waitFor({ state: 'visible' });
  await settingsPage.fill('[data-setting="defaultSpeed"]', '1.75');
  await settingsPage.locator('[data-setting="defaultSpeed"]').blur();
  await settingsPage.waitForTimeout(200);
  const s = await settingsNow();
  assert.deepEqual([s.shortcuts.screenshot, s.shortcuts.wide, s.shortcuts.loop, s.filterContrast, s.theme, s.defaultSpeed],
    ['Shift+X', 'R', '', 140, 'custom', 1.75]);
  if (process.env.SCREENSHOTS) await settingsPage.screenshot({ path: path.join(process.env.SCREENSHOTS, 'settings.png'), fullPage: true });
});
