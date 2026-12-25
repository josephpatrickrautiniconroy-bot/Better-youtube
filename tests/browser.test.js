'use strict';
// Loads the real extension into Chromium and opens a stand-in YouTube page.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { homePage, watchPage, item } = require('./fixture.js');

const EXTENSION = path.join(__dirname, '..', 'extension');
const HOME = 'https://www.youtube.com/';

let context;
let extensionId;
let settingsPage; // stays open so tests can reach extension storage
let html = '';

before(async () => {
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
  });
  await context.route('https://www.youtube.com/**', (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
  const page = await context.newPage();
  await page.goto('chrome://extensions');
  extensionId = await page.evaluate(async () =>
    (await chrome.developerPrivate.getExtensionsInfo()).find((e) => e.name === 'Better YouTube').id);
  await page.goto(`chrome-extension://${extensionId}/pages/options.html`);
  settingsPage = page;
});

after(() => context?.close());

beforeEach(async () => {
  await settingsPage.evaluate(() => chrome.storage.local.clear());
  await store({ settings: { channelMax: 2 } });
});

const store = (data) => settingsPage.evaluate((d) => chrome.storage.local.set(d), data);
const stored = (key) => settingsPage.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);

async function open(body, url = HOME) {
  html = body;
  const page = await context.newPage();
  await page.goto(url);
  return page;
}

const hiddenIds = (page) => page.evaluate(() =>
  [...document.querySelectorAll('ytd-rich-item-renderer')]
    .filter((e) => getComputedStyle(e).display === 'none').map((e) => e.id.replace('card-', '')));

async function waitHidden(page, ids) {
  await page.waitForFunction((want) => JSON.stringify([...document.querySelectorAll('ytd-rich-item-renderer')]
    .filter((e) => getComputedStyle(e).display === 'none').map((e) => e.id.replace('card-', ''))) === JSON.stringify(want),
  ids, { timeout: 5000 }).catch(async () => assert.deepEqual(await hiddenIds(page), ids));
}

const FEED = [
  { id: 'a1', title: 'Building a cabin', channel: 'Woods' },
  { id: 'a2', title: 'Finished already', channel: 'Other', progress: 100 },
  { id: 'a3', title: 'Cooking pasta', channel: 'Woods' },
  { id: 'a4', title: 'Sharpening axes', channel: 'Woods', collab: 'Tools' },
  { id: 'a5', title: 'Jazz piano <basics> & more', channel: 'Keys' },
];

test('hides watched videos and extra ones from a channel, leaves ads alone', async () => {
  const page = await open(homePage(FEED));
  await waitHidden(page, ['a2', 'a4']);
  assert.equal(await page.getAttribute('#card-a4', 'data-byt-why'), 'Enough from Woods');
  await page.close();
});

test('handles videos loaded while scrolling and cards reused for another video', async () => {
  const page = await open(homePage(FEED));
  await waitHidden(page, ['a2', 'a4']);
  await page.evaluate((h) => document.querySelector('#contents').insertAdjacentHTML('beforeend', h),
    item({ id: 'b1', title: 'Fishing', channel: 'Woods' }) + item({ id: 'b2', title: 'Chess', channel: 'Board' }));
  await waitHidden(page, ['a2', 'a4', 'b1']);
  await page.evaluate((h) => { document.querySelector('#card-a4').innerHTML = new DOMParser().parseFromString(h, 'text/html').querySelector('yt-lockup-view-model').outerHTML; },
    item({ id: 'c1', title: 'Astronomy', channel: 'Sky' }));
  await waitHidden(page, ['a2', 'b1']);
  await page.close();
});

test('settings changes apply to an open page', async () => {
  const page = await open(homePage(FEED));
  await waitHidden(page, ['a2', 'a4']);
  await store({ settings: { channelMax: 1 } });
  await waitHidden(page, ['a2', 'a3', 'a4']);
  await store({ settings: { mode: 'dim', channelMax: 2 } });
  await waitHidden(page, []);
  assert.equal(await page.getAttribute('#card-a4', 'data-byt'), 'dim');
  await store({ settings: { enabled: false } });
  await page.waitForFunction(() => !document.querySelector('[data-byt]'));
  await page.close();
});

test('counts videos on screen, and hides them once shown too often', async () => {
  const page = await open(homePage(FEED));
  await page.waitForTimeout(5000);
  const seen = await stored('seen');
  assert.deepEqual(Object.keys(seen).sort(), ['a1', 'a3', 'a5']);
  assert.equal(seen.a1[0], 1);
  await page.reload();
  await page.waitForTimeout(5000);
  assert.equal((await stored('seen')).a1[0], 1, 'a quick reload is not a second time');
  const earlier = Date.now() - 3600_000;
  await store({ seen: { a1: [3, earlier] } });
  await page.reload();
  await waitHidden(page, ['a1', 'a2']);
  await page.close();
});

test('remembers a video you watched, then hides it on the home page', async () => {
  const page = await open(watchPage([]), `${HOME}watch?v=a5`);
  // 24 silent seconds played at 4x speed, stopping most of the way through.
  await page.evaluate(async () => {
    const rate = 8000;
    const samples = new Uint8Array(rate * 24).fill(128);
    const header = new DataView(new ArrayBuffer(44));
    const text = (at, s) => [...s].forEach((c, i) => header.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); header.setUint32(4, 36 + samples.length, true); text(8, 'WAVEfmt ');
    header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, 1, true);
    header.setUint32(24, rate, true); header.setUint32(28, rate, true);
    header.setUint16(32, 1, true); header.setUint16(34, 8, true);
    text(36, 'data'); header.setUint32(40, samples.length, true);
    const video = document.querySelector('video');
    video.src = URL.createObjectURL(new Blob([header, samples], { type: 'audio/wav' }));
    video.muted = true;
    video.playbackRate = 4;
    await video.play();
    await new Promise((done) => video.addEventListener('timeupdate', () => video.currentTime > 19 && done()));
    video.pause();
  });
  await page.waitForTimeout(500);
  html = homePage(FEED);
  await page.goto(HOME);
  await waitHidden(page, ['a2', 'a4', 'a5']);
  await page.close();
});

test('tidies suggestions beside a video only when asked', async () => {
  const page = await open(watchPage(FEED), `${HOME}watch?v=zz`);
  await page.waitForTimeout(500);
  assert.equal(await page.locator('[data-byt]').count(), 0);
  await store({ settings: { onSidebar: true, channelMax: 2 } });
  await page.waitForFunction(() => document.querySelectorAll('[data-byt="hide"]').length === 2);
  await page.close();
});

test('settings page saves, corrects out-of-range values, and survives a reload', async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/pages/options.html`);
  await page.fill('[data-setting="channelMax"]', '999');
  await page.fill('[data-setting="topicGroups"]', 'Golf: golf, pga tour\nCats');
  await page.locator('[data-setting="topicGroups"]').blur();
  await page.getByText('Saved').waitFor();
  await page.reload();
  await page.waitForFunction(() => document.querySelector('[data-setting="channelMax"]').value === '50');
  assert.equal(await page.inputValue('[data-setting="topicGroups"]'), 'Golf: golf, pga tour\nCats: Cats');
  await page.close();
});

test('popup lists what was hidden and can show it faded', async () => {
  const page = await open(homePage(FEED));
  await waitHidden(page, ['a2', 'a4']);
  const popup = await context.newPage();
  // The popup normally looks at the active tab; here it runs as a tab itself, so point it at YouTube.
  await popup.addInitScript(() => {
    const query = chrome.tabs?.query;
    if (query) chrome.tabs.query = async () => (await query.call(chrome.tabs, {})).filter((t) => t.index === globalThis.testTab);
  });
  const index = context.pages().indexOf(page);
  await popup.addInitScript((i) => { globalThis.testTab = i; }, index);
  await popup.goto(`chrome-extension://${extensionId}/pages/popup.html`);
  await popup.getByText('2 videos hidden on this page').waitFor({ timeout: 5000 });
  await popup.getByRole('button', { name: 'Show them faded' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-byt="dim"]').length === 2);
  if (process.env.SCREENSHOTS) {
    await popup.setViewportSize({ width: 340, height: 330 });
    await popup.screenshot({ path: path.join(process.env.SCREENSHOTS, 'popup.png') });
    await page.screenshot({ path: path.join(process.env.SCREENSHOTS, 'dim.png') });
    await settingsPage.setViewportSize({ width: 760, height: 1000 });
    await settingsPage.reload();
    await settingsPage.waitForTimeout(300);
    await settingsPage.screenshot({ path: path.join(process.env.SCREENSHOTS, 'settings.png'), fullPage: true });
  }
  await popup.close();
  await page.close();
});
