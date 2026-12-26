'use strict';
// Loads the real extension into Chromium and opens a stand-in YouTube page.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { homePage, watchPage, item, historyPage, uploadsPage, savedPage, channelsPage, resultsPage, shortsPage, followedPage } = require('./fixture.js');

const EXTENSION = path.join(__dirname, '..', 'extension');
const HOME = 'https://www.youtube.com/';
const LIVE_PAGE = '/channel/UC4R8DWoMoI7CAwX8_LjQHig';

let context;
let extensionId;
let settingsPage; // stays open so tests can reach extension storage
let html = '';
let pages = {}; // what the extension gets when it reads YouTube in the background

function answer(url) {
  const page = pages[url.pathname] ?? html;
  return typeof page === 'function' ? page(url) : page;
}

before(async () => {
  context = await chromium.launchPersistentContext('', {
    // Set CHROMIUM to use a browser you already have instead of Playwright's own.
    ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM, headless: false } : { channel: 'chromium' }),
    args: [...(process.env.CHROMIUM ? ['--headless=new'] : []), `--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`,
      '--host-resolver-rules=MAP www.youtube.com ~NOTFOUND', '--no-proxy-server'], // never the real site
  });
  await context.route('https://www.youtube.com/**', (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: answer(new URL(route.request().url())) }));
  await context.route('https://i.ytimg.com/**', (route) => route.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#567"/></svg>',
  }));
  const page = await context.newPage();
  await page.goto('chrome://extensions');
  extensionId = await page.evaluate(async () =>
    (await chrome.developerPrivate.getExtensionsInfo()).find((e) => e.name === 'Better YouTube').id);
  await page.goto(`chrome-extension://${extensionId}/pages/options.html`);
  settingsPage = page;
});

after(() => context?.close());

beforeEach(async () => {
  pages = { '/feed/history': historyPage([]), '/feed/subscriptions': uploadsPage([]), '/playlist': savedPage([]),
    '/feed/channels': followedPage([]), '/feed/subscriptions/shorts': shortsPage([]), '/results': resultsPage([]), [LIVE_PAGE]: resultsPage([]) };
  await settingsPage.evaluate(() => chrome.storage.local.clear());
  await store({ settings: { channelMax: 2 } });
});

const vid = (n) => String(n).padEnd(11, '_');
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
  await store({ settings: { version: 5, channelMax: 1 } });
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
  await store({ seen: { a1: [5, earlier] } });
  await page.reload();
  await waitHidden(page, ['a1', 'a2']);
  await page.close();
});

test('remembers a video you watched, then hides it on the home page', async () => {
  const page = await open(watchPage([]), `${HOME}watch?v=a5`);
  await play(page, 24, 19);
  await page.waitForTimeout(500);
  html = homePage(FEED);
  await page.goto(HOME);
  await waitHidden(page, ['a2', 'a4', 'a5']);
  await page.close();
});

// Plays a silent video of `length` seconds at 4x speed and stops at `until`.
function play(page, length, until) {
  return page.evaluate(async ([length, until]) => {
    const rate = 8000;
    const samples = new Uint8Array(rate * length).fill(128);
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
    await new Promise((done) => video.addEventListener('timeupdate', () => video.currentTime > until && done()));
    video.pause();
  }, [length, until]);
}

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

// ---- New channels, hidden channels and tabs ----

const known = (n) => ({ id: vid(`k${n}`), title: `Unique${n}x thing`, channel: `Known${n}x` });

// Answers each kind of search with its own videos.
function searches(url) {
  const kind = { 'EgIQCQ==': 'short', 'EgJAAQ==': 'live' }[url.searchParams.get('sp')] || 'video';
  if (kind === 'short') return shortsPage([{ id: vid('short2'), title: 'Found Short' }]);
  if (kind === 'live') return resultsPage([{ id: vid('live2'), title: 'Found stream', channel: 'Streamer', live: true }]);
  return resultsPage([1, 2, 3, 4].map((n) => ({ id: vid(`new${n}`), title: `Fresh${n}y idea`, channel: `New${n}x`, length: '9:00' })));
}

test('mixes in videos from new channels, found from what you watched', async () => {
  const videos = Array.from({ length: 12 }, (_, i) => known(i));
  pages['/feed/history'] = historyPage([{ id: vid('h'), title: 'Sharpening chisels', channel: 'Known0x', length: '10:00' }]);
  pages['/feed/channels'] = followedPage(videos.map((v) => v.channel));
  pages['/results'] = searches;
  const page = await open(homePage(videos));
  await page.waitForFunction(() => document.querySelectorAll('[data-byt="swap"] > better-youtube').length === 3);
  const card = page.locator('[data-byt="swap"]').first();
  assert.equal(await card.getAttribute('id'), `card-${vid('k3')}`);
  assert.ok(await card.locator('yt-lockup-view-model').isHidden());
  assert.equal(await card.getByRole('link', { name: /Fresh\dy idea/ }).getAttribute('href'), `https://www.youtube.com/watch?v=${vid('new1')}`);
  await card.locator('.thumb').hover();
  await page.getByRole('button', { name: 'Hide videos from New1x' }).waitFor();
  await page.waitForTimeout(4500);
  assert.deepEqual((await stored('seen'))[vid('new1')].filter((_, i) => i !== 1), [1, 1], 'shown once and pointed at');
  if (process.env.SCREENSHOTS) await page.screenshot({ path: path.join(process.env.SCREENSHOTS, 'mix.png') });
  await store({ settings: { version: 5, mixNew: false } });
  await page.waitForFunction(() => !document.querySelector('better-youtube[data-part="card"]'));
  await page.close();
});

test('hides a channel from its button, and undoes it', async () => {
  const page = await open(homePage(FEED));
  await waitHidden(page, ['a2', 'a4']);
  await page.hover('#card-a1 yt-thumbnail-view-model');
  await page.getByRole('button', { name: 'Hide videos from Woods' }).click();
  await waitHidden(page, ['a1', 'a2', 'a3', 'a4']);
  assert.deepEqual((await stored('settings')).hiddenChannels, ['Woods']);
  await page.getByText('Videos from Woods are hidden now.').waitFor();
  if (process.env.SCREENSHOTS) await page.screenshot({ path: path.join(process.env.SCREENSHOTS, 'toast.png') });
  await page.getByRole('button', { name: 'Undo' }).click();
  await waitHidden(page, ['a2', 'a4']);
  await store({ settings: { version: 5, hiddenChannels: ['Woods'], watchLater: false } });
  html = watchPage(FEED);
  await page.goto(`${HOME}watch?v=zz`);
  await page.waitForFunction(() => document.querySelectorAll('[data-byt="hide"]').length === 3);
  await page.hover('#secondary yt-lockup-view-model >> nth=4');
  await page.getByRole('button', { name: 'Hide videos from Keys' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Add to your list' }).count(), 0);
  await page.close();
});

test('Shorts and live videos get their own tabs', async () => {
  const body = homePage([...FEED, { id: vid('live1'), title: 'On air', channel: 'Radio', live: true }]).replace('<div id="contents">',
    `<div id="contents"><ytd-rich-section-renderer id="shelf"><ytm-shorts-lockup-view-model><a href="/shorts/${vid('short1')}" title="Home Short">Home Short</a></ytm-shorts-lockup-view-model></ytd-rich-section-renderer>`);
  pages['/feed/history'] = historyPage([{ id: vid('h'), title: 'Sharpening chisels', channel: 'Woods', length: '10:00' }]);
  pages['/results'] = searches;
  await store({ settings: { version: 5, mixNew: false, hideSections: false } });
  const page = await open(body);
  await waitHidden(page, ['a2', 'a4', vid('live1')]);
  assert.ok(await page.locator('#shelf').isHidden());
  await settingsPage.waitForFunction(async () => (await chrome.storage.local.get('discover')).discover?.topics.length);
  await page.getByRole('tab', { name: 'Shorts' }).click();
  await page.getByRole('link', { name: 'Found Short' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Home Short' }).getAttribute('href'), `https://www.youtube.com/shorts/${vid('short1')}`);
  assert.ok(await page.locator('#card-a1').isHidden());
  await page.getByRole('tab', { name: 'Shorts' }).press('ArrowRight');
  await page.getByRole('link', { name: 'Found stream' }).waitFor();
  await page.getByRole('link', { name: 'On air' }).waitFor();
  if (process.env.SCREENSHOTS) await page.screenshot({ path: path.join(process.env.SCREENSHOTS, 'live.png') });
  await page.getByRole('tab', { name: 'Videos' }).click();
  await page.locator('#card-a1').waitFor();
  assert.equal(await page.locator('better-youtube[data-part="card"]').count(), 0);
  await store({ settings: { version: 5, mixNew: false, liveTab: false, shortsTab: false, hideSections: false } });
  await page.locator('#shelf').waitFor();
  assert.equal(await page.getByRole('tab').count(), 0);
  await page.close();
});

test('opening a video counts as interest, and quick switches save', async () => {
  const page = await open(watchPage([]), `${HOME}watch?v=${vid('o')}`);
  await settingsPage.waitForFunction(async (id) => (await chrome.storage.local.get('seen')).seen?.[id]?.[2] === 2, vid('o'));
  await page.close();
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/pages/popup.html`);
  await popup.getByText('Quick switches').click();
  if (process.env.SCREENSHOTS) {
    await popup.setViewportSize({ width: 340, height: 640 });
    await popup.screenshot({ path: path.join(process.env.SCREENSHOTS, 'switches.png') });
  }
  await popup.getByLabel('Corner player when I scroll').check();
  await popup.getByLabel('Theme').selectOption('ocean');
  await settingsPage.waitForFunction(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    return settings.miniOnScroll && settings.theme === 'ocean' && settings.channelMax === 2;
  });
  await popup.close();
});

// ---- Your list ----

const listed = (n, over = {}) => ({ id: vid(n), title: `Video ${n}`, channel: 'Someone', length: '10:00', progress: 0, source: 'saved', added: 1, ...over });
const listIds = async () => ((await stored('queue'))?.items || []).map((i) => i.id.replace(/_+$/, ''));
async function waitList(want) {
  for (let i = 0; i < 50 && JSON.stringify(await listIds()) !== JSON.stringify(want); i++) await settingsPage.waitForTimeout(100);
  assert.deepEqual(await listIds(), want);
}
const quiet = () => store({ lastCheck: Date.now() }); // no automatic check during the test

test('adds a video by pointing at it, then removes and restores it in the panel', async () => {
  await quiet();
  const page = await open(homePage([{ id: vid('p1'), title: 'Fishing', channel: 'Lakes' }, { id: vid('p2'), title: 'Chess', channel: 'Board' }]));
  await page.hover(`#card-${vid('p1')} yt-thumbnail-view-model`);
  await page.getByRole('button', { name: 'Add to your list' }).click();
  await waitList(['p1']);
  await page.hover(`#card-${vid('p2')} yt-thumbnail-view-model`);
  await page.getByRole('button', { name: 'Add to your list' }).click();
  await waitList(['p2', 'p1']);
  await page.getByRole('button', { name: 'Your list, 2 videos' }).click();
  await page.getByRole('button', { name: 'Remove Fishing' }).click();
  await waitList(['p2']);
  await page.getByRole('button', { name: 'Undo' }).click();
  await waitList(['p2', 'p1']);
  await page.getByRole('button', { name: /^Move Fishing\./ }).press('ArrowUp');
  await waitList(['p1', 'p2']);
  await page.getByRole('button', { name: /^Move Fishing\./ }).dragTo(page.locator('li', { hasText: 'Chess' }), { targetPosition: { x: 100, y: 70 } });
  await waitList(['p2', 'p1']);
  await page.close();
});

test('fills itself from YouTube and drops what you finished', async () => {
  const channelId = `UC${'x'.repeat(22)}`;
  const other = `UC${'y'.repeat(22)}`;
  await store({
    bells: { read: 1, channels: { [channelId]: { name: 'Someone', checked: 0 } } },
    queue: { items: [listed('done', { source: 'new' })], dismissed: { [vid('gone')]: [1, Date.now()] } },
  });
  pages['/feed/history'] = historyPage([listed('half', { progress: 50 }), listed('gone', { progress: 50 }), listed('done', { progress: 100 })]);
  pages['/feed/subscriptions'] = uploadsPage([listed('new', { channelId, age: '2h ago' }), listed('nobell', { channelId: other, age: '1h ago' })]);
  pages[`/channel/${channelId}/videos`] = uploadsPage([listed('new', { channelId, age: '2h ago' }), listed('new2', { channelId, age: '3d ago' }), listed('old', { channelId, age: '2mo ago' })]);
  pages['/playlist'] = savedPage([listed('phone')]);
  const page = await open(homePage(FEED));
  await waitList(['new', 'new2', 'half', 'phone']);
  await page.getByRole('button', { name: 'Your list, 4 videos' }).click();
  await page.getByRole('button', { name: 'Unfinished 1' }).click();
  assert.equal(await page.locator('li').count(), 1);
  if (process.env.SCREENSHOTS) {
    await page.getByRole('button', { name: 'All 4' }).click();
    await page.evaluate(() => document.documentElement.setAttribute('dark', ''));
    await page.getByRole('button', { name: 'Check now' }).click();
    await page.getByText('Up to date.').waitFor();
    await page.locator('li').nth(1).hover();
    await page.screenshot({ path: path.join(process.env.SCREENSHOTS, 'list.png') });
  }
  await page.close();
});

test('says so when YouTube can\'t be read, and keeps the list', async () => {
  await store({ queue: { items: [listed('a')], dismissed: {} } });
  pages['/feed/history'] = '<html>changed</html>';
  const page = await open(homePage(FEED));
  await page.getByRole('button', { name: 'Your list, 1 video' }).click();
  await page.getByText("Couldn't read your YouTube history. It will try again later.").waitFor();
  assert.deepEqual(await listIds(), ['a']);
  await page.close();
});

test('leaving a video half way puts it on the list', async () => {
  await quiet();
  const page = await open(homePage(FEED));
  html = watchPage([]);
  await page.goto(`${HOME}watch?v=${vid('mid')}`);
  await play(page, 100, 40);
  await page.waitForTimeout(500);
  await page.evaluate((url) => {
    history.pushState(null, '', url);
    document.dispatchEvent(new CustomEvent('yt-navigate-finish'));
  }, HOME);
  await waitList(['mid']);
  const [item] = (await stored('queue')).items;
  assert.deepEqual([item.title, item.channel, item.length, item.source], ['Half watched', 'Someone', '1:40', 'unfinished']);
  assert.ok(item.progress >= 38 && item.progress <= 45, `${item.progress}`);
  await page.close();
});

test('opening a video in a background tab adds it once, and that tab stops at its end', async () => {
  await quiet();
  await store({ queue: { items: [listed('other')], dismissed: {} } });
  const page = await open(homePage([{ id: vid('bg'), title: 'Half watched', channel: 'Someone' }]));
  html = watchPage([]);
  const [tab] = await Promise.all([context.waitForEvent('page'), page.locator(`#card-${vid('bg')} h3 a`).click({ button: 'middle' })]);
  // Playwright can't stand in for the first load of a tab opened this way, so load it again.
  await tab.waitForLoadState().catch(() => {});
  await tab.reload();
  assert.deepEqual(await tab.evaluate(() => [location.pathname, history.length]), ['/watch', 1]);
  await waitList(['bg', 'other']);
  const [item] = (await stored('queue')).items;
  assert.deepEqual([item.title, item.channel, item.length, item.source], ['Half watched', 'Someone', '1:40', 'opened']);
  await page.bringToFront();
  await page.getByRole('button', { name: 'Your list, 2 videos' }).click();
  await page.getByRole('button', { name: 'Remove Half watched' }).click();
  await waitList(['other']);
  await tab.reload();
  await tab.waitForTimeout(800);
  await waitList(['other']);
  // Its video is on the list with another after it, but this tab was only for this one.
  await store({ queue: { items: [listed('bg'), listed('other')], dismissed: {} } });
  await play(tab, 8, 5);
  await tab.evaluate(() => document.querySelector('video').play());
  await tab.waitForTimeout(2000);
  assert.ok(tab.url().includes(vid('bg')) && await tab.evaluate(() => document.querySelector('video').ended));
  await store({ queue: { items: [listed('other')], dismissed: {} } });
  // Following a link in the same tab isn't opening a new one.
  await page.goto(`${HOME}watch?v=${vid('same')}`);
  await page.waitForTimeout(800);
  await waitList(['other']);
  await tab.close();
  await page.close();
});

test('switches between listed videos, plays the next at the end and drops the finished one', async () => {
  await quiet();
  await store({ queue: { items: [listed('one'), listed('two'), listed('three')], dismissed: {} } });
  const page = await open(watchPage([]), `${HOME}watch?v=${vid('one')}`);
  await page.getByRole('button', { name: 'Next in your list: Video two' }).click();
  await page.waitForURL(`**/watch?v=${vid('two')}`);
  await page.getByRole('button', { name: 'Previous in your list: Video one' }).waitFor();
  await play(page, 24, 5);
  await page.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 23.5; v.play(); });
  await page.waitForURL(`**/watch?v=${vid('three')}`);
  await waitList(['one', 'three']);
  await page.close();
});

test('finds the channels whose bell is set to All', async () => {
  await quiet();
  const id = (c) => `UC${c.repeat(22)}`;
  pages['/feed/channels'] = channelsPage([{ id: id('a'), name: 'A', bell: 3 }, { id: id('b'), name: 'B', bell: 2 },
    { id: id('c'), name: 'C', bell: 0 }, { id: id('d'), name: 'D', bell: 3 }, { id: id('e'), name: 'E', bell: 2 }]);
  pages[`/channel/${id('b')}/videos`] = uploadsPage([]);
  pages[`/channel/${id('e')}/videos`] = uploadsPage([]);
  const page = await open(homePage(FEED));
  await page.getByRole('button', { name: /^Your list/ }).click();
  const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'Find my channels' }).click()]);
  await tab.getByText('Found 2 channels. You can close this tab.').waitFor({ timeout: 25000 });
  assert.deepEqual(Object.values((await stored('bells')).channels).map((c) => c.name), ['B', 'E']);
  await tab.close();
  await page.close();
});

test('turning the list off takes it off the page', async () => {
  await quiet();
  const page = await open(homePage(FEED));
  await page.getByRole('button', { name: /^Your list/ }).waitFor();
  await store({ settings: { watchLater: false } });
  await page.waitForFunction(() => !document.querySelector('better-youtube:is([data-part="bar"], [data-part="drawer"])'));
  await store({ settings: { enabled: false } });
  await page.waitForFunction(() => !document.querySelector('better-youtube'));
  await page.close();
});
