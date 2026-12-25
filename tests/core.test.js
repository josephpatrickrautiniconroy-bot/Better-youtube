'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../extension/src/core.js');

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const none = () => ({ seen: {}, watched: {} });

let nextId = 0;
const video = (over = {}) => {
  nextId++;
  return { id: `v${nextId}`, title: `unique${nextId}x`, channel: `Channel ${nextId}`, progress: 0, isList: false, ...over };
};
const run = (videos, settings = {}, history = none()) =>
  core.planFeed(videos, history, core.normalizeSettings(settings), NOW);
const reasons = (plan) => plan.map((v) => (v.hide ? v.reason : 'ok'));

test('hides watched videos from YouTube\'s red bar or our own record', () => {
  const history = { seen: {}, watched: { own: [90, NOW] } };
  const plan = run([video({ progress: 80 }), video({ progress: 69 }), video({ id: 'own' })], {}, history);
  assert.deepEqual(reasons(plan), ['watched', 'ok', 'watched']);
});

test('hides videos shown too often, until the forget period passes', () => {
  const history = { watched: {}, seen: { a: [3, NOW - DAY], b: [2, NOW - DAY], c: [9, NOW - 31 * DAY] } };
  const plan = run([video({ id: 'a' }), video({ id: 'b' }), video({ id: 'c' })], {}, history);
  assert.deepEqual(reasons(plan), ['seen', 'ok', 'ok']);
});

test('hides the same video appearing twice', () => {
  assert.deepEqual(reasons(run([video({ id: 'x' }), video({ id: 'x' })])), ['ok', 'duplicate']);
});

test('limits a channel within the window, then lets it back in', () => {
  const same = () => video({ channel: 'Big Channel' });
  const plan = run([same(), same(), same(), video(), video(), video(), same()], { channelMax: 2, windowSize: 5 });
  assert.deepEqual(reasons(plan), ['ok', 'ok', 'channel', 'ok', 'ok', 'ok', 'ok']);
});

test('hidden videos do not use up a channel\'s slots', () => {
  const plan = run([
    video({ channel: 'A', progress: 100 }), video({ channel: 'A', progress: 100 }),
    video({ channel: 'A' }), video({ channel: 'A' }), video({ channel: 'A' }),
  ], { channelMax: 2 });
  assert.deepEqual(reasons(plan), ['watched', 'watched', 'ok', 'ok', 'channel']);
});

test('limits a topic across different channels', () => {
  const titles = ['Minecraft castle', 'I tried MINECRAFT hardcore', 'Lego castle', 'Minecraft: redstone'];
  const plan = run(titles.map((title) => video({ title })), { topicMax: 2 });
  assert.deepEqual(reasons(plan), ['ok', 'ok', 'ok', 'topic']);
  assert.equal(core.describe(plan[3]), 'Enough about "minecraft"');
});

test('common words, numbers and ignored words are not topics', () => {
  const settings = core.normalizeSettings({ ignoredWords: ['cabin'] });
  assert.deepEqual([...core.topicsOf({ title: 'The BEST Cabins of 2026 (Official Video)', channel: 'Cabin TV' }, settings).values()], []);
});

test('topic groups share one limit between different words', () => {
  const topicGroups = core.parseTopicGroups('Golf: golf, PGA Tour');
  const plan = run([video({ title: 'Golf swing' }), video({ title: 'PGA Tour recap' }), video({ title: 'mini-golf' })],
    { topicMax: 2, topicGroups });
  assert.deepEqual(reasons(plan), ['ok', 'ok', 'topic']);
  assert.equal(plan[2].detail, 'Golf');
});

test('channel names count towards topics, and reasons use the word as written', () => {
  const plan = run([video({ channel: 'Precision Golf' }), video({ title: 'Golf at Christmas' }), video({ title: 'Christmas ham' }),
    video({ title: 'christmas tree' }), video({ channel: 'Backyard Golf' })], { topicMax: 2 });
  assert.deepEqual(reasons(plan), ['ok', 'ok', 'ok', 'topic', 'topic']);
  assert.equal(core.describe(plan[3]), 'Enough about "christmas"');
});

test('always-shown channels skip limits but watched videos still go', () => {
  const same = (over) => video({ channel: 'Fav', ...over });
  const plan = run([same(), same(), same(), same({ progress: 100 })], { alwaysShowChannels: ['fav'] });
  assert.deepEqual(reasons(plan), ['ok', 'ok', 'ok', 'watched']);
});

test('lets some through after 40 hidden in a row so the page can grow', () => {
  const plan = run(Array.from({ length: 60 }, () => video({ progress: 100 })));
  assert.equal(plan.findIndex((v) => !v.hide), 40);
  assert.equal(plan.filter((v) => !v.hide).length, 12);
});

test('loading more videos never changes the ones above', () => {
  const videos = Array.from({ length: 80 }, (_, i) => video({ channel: `C${i % 7}`, title: `topic${i % 5}x thing` }));
  assert.deepEqual(run(videos).slice(0, 30), run(videos.slice(0, 30)));
});

test('window of a few videos and bad settings are handled', () => {
  const s = core.normalizeSettings({ channelMax: 'abc', topicMax: 0, windowSize: 9999, mode: 'x', topicGroups: [null], ignoredWords: 'no' });
  assert.equal(s.channelMax, core.DEFAULTS.channelMax);
  assert.equal(s.topicMax, 1);
  assert.equal(s.windowSize, 200);
  assert.equal(s.mode, 'hide');
  assert.deepEqual(s.topicGroups, []);
  assert.deepEqual(core.normalizeSettings(undefined), core.DEFAULTS);
  assert.equal(core.normalizeSettings({ channelMax: '' }).channelMax, core.DEFAULTS.channelMax);
});

test('topic groups survive a round trip through the text box', () => {
  const text = 'Golf: golf, pga tour\nCats: cat';
  assert.equal(core.formatTopicGroups(core.parseTopicGroups(text)), text);
});

test('history keeps the newest entries', () => {
  assert.deepEqual(core.pruneHistory({ a: [1, 1], b: [1, 3], c: [1, 2] }, 2), { b: [1, 3], c: [1, 2] });
});
