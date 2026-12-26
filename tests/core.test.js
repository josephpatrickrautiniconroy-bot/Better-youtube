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
  core.planFeed(videos, history, { ...core.normalizeSettings({ version: 5, ...settings }), ...('tidy' in settings ? { tidy: settings.tidy } : {}) }, NOW);
const reasons = (plan) => plan.map((v) => (v.hide ? v.reason : 'ok'));

test('hides watched videos from YouTube\'s red bar or our own record', () => {
  const history = { seen: {}, watched: { own: [90, NOW] } };
  const plan = run([video({ progress: 80 }), video({ progress: 69 }), video({ id: 'own' })], {}, history);
  assert.deepEqual(reasons(plan), ['watched', 'ok', 'watched']);
});

test('hides videos shown too often, until the forget period passes', () => {
  const history = { watched: {}, seen: { a: [5, NOW - DAY], b: [4, NOW - DAY], c: [9, NOW - 31 * DAY] } };
  const plan = run([video({ id: 'a' }), video({ id: 'b' }), video({ id: 'c' })], {}, history);
  assert.deepEqual(reasons(plan), ['seen', 'ok', 'ok']);
});

test('videos you pointed at stay longer, and ones you opened longest', () => {
  const seen = { a: [9, NOW, core.HOVERED], b: [10, NOW, core.HOVERED], c: [14, NOW, core.CLICKED], d: [15, NOW, core.CLICKED] };
  const plan = run(['a', 'b', 'c', 'd'].map((id) => video({ id })), {}, { seen, watched: {} });
  assert.deepEqual(reasons(plan), ['ok', 'seen', 'ok', 'seen']);
});

test('hidden channels go everywhere, live videos only with the tab on, and never come back in a breather', () => {
  const settings = { hiddenChannels: ['Loud Channel'], tidy: false };
  assert.deepEqual(reasons(run([video({ channel: 'loud channel' }), video({ live: true })], settings)), ['blocked', 'live']);
  assert.deepEqual(reasons(run([video({ live: true })], { liveTab: false })), ['ok']);
  assert.ok(run(Array.from({ length: 60 }, () => video({ channel: 'Loud Channel' })), settings).every((v) => v.hide));
});

const known = (names) => new Set(names.map(core.channelKey));

test('mixes in new channels until they make up 30%', () => {
  const videos = Array.from({ length: 50 }, (_, i) => video({ channel: `known${i}x` }));
  const familiar = known(videos.map((v) => v.channel));
  const pool = Array.from({ length: 30 }, () => video());
  const plan = core.planFeed(videos, none(), core.normalizeSettings({}), NOW, { pool, familiar });
  const swapped = plan.filter((v) => v.swap);
  assert.equal(swapped.length, 15);
  assert.equal(new Set(swapped.map((v) => v.swap.id)).size, 15);
  assert.deepEqual(plan.slice(0, 8).map((v) => Boolean(v.swap)), [false, false, false, true, false, false, true, false]);
  assert.deepEqual(core.planFeed(videos.slice(0, 20), none(), core.normalizeSettings({}), NOW, { pool, familiar }), plan.slice(0, 20));
});

test('adds nothing when YouTube already shows enough new channels, or it can\'t tell', () => {
  const videos = Array.from({ length: 20 }, () => video());
  const swaps = (familiar) => core.planFeed(videos, none(), core.normalizeSettings({}), NOW, { pool: [video()], familiar }).filter((v) => v.swap).length;
  assert.equal(swaps(known(['Someone else'])), 0);
  assert.equal(swaps(new Set()), 0);
});

test('new videos follow the same rules as the rest', () => {
  const videos = Array.from({ length: 20 }, () => video({ channel: 'Known' }));
  const pool = [video({ id: 'gone' }), video({ channel: 'Loud' }), video({ id: 'good' })];
  const plan = core.planFeed(videos, { seen: {}, watched: { gone: [100, NOW] } },
    core.normalizeSettings({ hiddenChannels: ['loud'], limitTopics: false, limitChannels: false }), NOW, { pool, familiar: known(['Known']) });
  assert.deepEqual(plan.filter((v) => v.swap).map((v) => v.swap.id), ['good']);
});

test('saved copies of the old defaults move to the new ones, your own numbers stay', () => {
  const old = core.normalizeSettings({ seenLimit: 3, channelMax: 1, topicMax: 4 });
  assert.deepEqual([old.seenLimit, old.channelMax, old.topicMax], [5, 2, 4]);
  assert.equal(core.normalizeSettings({ ...old, channelMax: 1 }).channelMax, 1);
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
