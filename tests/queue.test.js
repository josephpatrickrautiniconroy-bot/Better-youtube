'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../extension/src/core.js');
const queue = require('../extension/src/queue.js');
const youtube = require('../extension/src/youtube.js');
const { historyPage, uploadsPage, savedPage } = require('./fixture.js');

const NOW = 1_800_000_000_000;
const settings = (over = {}) => core.normalizeSettings(over);
const vid = (n) => String(n).padEnd(11, '_');
const video = (n, over = {}) => ({ id: vid(n), title: `Video ${n}`, channel: 'Someone', length: '10:00', progress: 0, ...over });
const ids = (list) => list.items.map((i) => i.id.replace(/_+$/, ''));
const empty = () => queue.normalize(null);
const saved = (...names) => names.reduceRight((list, n) => queue.save(list, video(n), NOW), empty());

test('adds to the top, and removing sticks until you add it yourself', () => {
  let list = saved('a', 'b');
  assert.deepEqual(ids(list), ['a', 'b']);
  list = queue.remove(list, vid('a'), NOW);
  list = queue.addAutomatically(list, [video('a'), video('c')], 'new', 9, NOW);
  assert.deepEqual(ids(list), ['c', 'b']);
  assert.deepEqual(ids(queue.save(list, video('a'), NOW)), ['a', 'c', 'b']);
});

test('opening in a tab adds a video again, but only up to the limit', () => {
  let list = queue.remove(saved('a', 'b'), vid('a'), NOW);
  list = queue.addOpened(list, video('a'), 2, NOW);
  assert.deepEqual(ids(list), ['a', 'b']);
  assert.equal(queue.addOpened(list, video('b'), 2, NOW), list);
  list = queue.addOpened(queue.addOpened(list, video('c'), 2, NOW + 1), video('d'), 2, NOW + 2);
  assert.deepEqual(ids(list), ['d', 'c', 'b']);
  assert.deepEqual(['PT11M15S', 'PT675S', 'PT1H2M5S', ''].map(queue.parseDuration), [675, 675, 3725, 0]);
});

test('undo puts a video back where it was', () => {
  const list = saved('a', 'b', 'c');
  const after = queue.restore(queue.remove(list, vid('b'), NOW), list.items[1], 1);
  assert.deepEqual(after, list);
});

test('moves videos and finds the ones before and after', () => {
  const list = saved('a', 'b', 'c');
  assert.deepEqual(ids(queue.move(list, vid('c'), vid('a'))), ['c', 'a', 'b']);
  assert.deepEqual(ids(queue.move(list, vid('a'), null)), ['b', 'c', 'a']);
  assert.equal(queue.neighbours(list, vid('b')).previous.id, vid('a'));
  assert.equal(queue.neighbours(list, vid('b')).next.id, vid('c'));
  assert.equal(queue.neighbours(list, vid('c')).next, null);
  assert.equal(queue.neighbours(list, vid('elsewhere')).next.id, vid('a'));
});

test('keeps only the newest from each source and never drops saved ones', () => {
  let list = queue.addAutomatically(saved('s'), [video(1), video(2), video(3)], 'new', 2, NOW);
  assert.deepEqual(ids(list), ['1', '2', 's']);
  list = queue.addAutomatically(list, [video(4)], 'new', 2, NOW + 1000);
  assert.deepEqual(ids(list), ['4', '1', 's']);
  assert.deepEqual(ids(queue.addAutomatically(list, [video(2), video(3)], 'new', 2, NOW + 2000)), ['4', '1', 's'], 'pushed out ones stay out');
});

test('history adds half-finished videos only', () => {
  const history = [video('half', { progress: 50 }), video('barely', { progress: 10 }), video('done', { progress: 100 }),
    video('clip', { progress: 50, length: '0:40' }), video('playing', { progress: 40 }), video('justended', { progress: 60 })];
  const watched = { [vid('justended')]: [98, NOW] };
  const list = queue.syncHistory(empty(), history, watched, vid('playing'), settings(), NOW);
  assert.deepEqual(ids(list), ['half']);
  assert.deepEqual(ids(queue.syncHistory(empty(), history, watched, null, settings({ addUnfinished: false }), NOW)), []);
});

test('history takes out finished videos, except ones saved after watching', () => {
  let list = queue.addAutomatically(saved('again', 'started'), [video('new')], 'new', 9, NOW);
  list = queue.syncHistory(list, [video('started', { progress: 30 })], {}, null, settings(), NOW);
  const done = ['again', 'started', 'new'].map((n) => video(n, { progress: 100 }));
  assert.deepEqual(ids(queue.syncHistory(list, done, {}, null, settings(), NOW)), ['again']);
  assert.deepEqual(ids(queue.syncHistory(list, done, {}, null, settings({ removeFinished: false }), NOW)), ['new', 'again', 'started']);
});

test('a finished video stays until you leave it', () => {
  const list = queue.noteProgress(saved('a', 'b'), vid('a'), 95, settings());
  assert.deepEqual(ids(queue.clearFinished(list, vid('a'), NOW)), ['a', 'b']);
  assert.deepEqual(ids(queue.clearFinished(list, vid('b'), NOW)), ['b']);
});

test('reads ages and lengths', () => {
  assert.deepEqual(['2d ago', '5mo ago', '1y ago', 'Streamed 3 weeks ago', '30m ago', '30 minutes ago', 'vor 2 Tagen']
    .map((t) => queue.parseAge(t)?.toFixed(3)), ['2.000', '150.000', '365.000', '21.000', '0.021', '0.021', undefined]);
  assert.ok(Math.abs(queue.parseAge('12h ago') - 0.5) < 1e-9);
  assert.deepEqual([61, 3725, 0, Infinity].map(queue.formatLength), ['1:01', '1:02:05', '', '']);
});

test('reads YouTube pages and picks the new uploads', () => {
  const channelId = `UC${'x'.repeat(22)}`;
  const uploads = youtube.readVideos(youtube.pageData(uploadsPage([
    { ...video('fresh'), channelId, age: '6h ago' }, { ...video('old'), channelId, age: '3w ago' },
    { ...video('live', { length: '' }), channelId, age: '1h ago' }, { ...video('seen', { progress: 100 }), channelId, age: '1d ago' },
  ])));
  assert.deepEqual(uploads[0].channelIds, [channelId]);
  assert.equal(uploads[0].channel, 'Someone');
  assert.deepEqual(queue.pickNew(uploads, {}, settings()).map((v) => v.id), [vid('fresh')]);
  const [item] = youtube.readVideos(youtube.pageData(historyPage([video('h', { progress: 50 })])));
  assert.deepEqual([item.id, item.progress, item.length], [vid('h'), 50, '10:00']);
  const [wl] = youtube.readVideos(youtube.pageData(savedPage([video('w')])));
  assert.deepEqual([wl.id, wl.title, wl.channel, wl.length], [vid('w'), 'Video w', 'Someone', '10:00']);
});
