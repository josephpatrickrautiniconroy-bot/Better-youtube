'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../extension/src/core.js');
require('../extension/src/queue.js');
const youtube = require('../extension/src/youtube.js');
const discover = require('../extension/src/discover.js');
const { resultsPage, shortsPage } = require('./fixture.js');

const settings = (over) => core.normalizeSettings(over);
const vid = (n) => String(n).padEnd(11, '_');

test('searches for the notable words of what you watched', () => {
  assert.deepEqual(discover.topicsFrom([
    { title: 'How to Sharpen Japanese Chisels like a pro' }, { title: 'The best of 2026' }, { title: 'Radio', live: true },
  ], settings()), ['Sharpen Japanese Chisels'].map((t) => t.toLowerCase()));
});

test('reads search results and Shorts', () => {
  const [video, live, short] = youtube.readResults(youtube.pageData(resultsPage([
    { id: vid('a'), title: 'Joinery', channel: 'Wood', length: '10:00' },
    { id: vid('b'), title: 'Radio', channel: 'Music', live: true },
    { id: vid('c'), title: 'Quick', channel: 'Fast', length: '0:30', short: true },
  ])));
  assert.deepEqual([video.id, video.title, video.channel, video.length, video.info, video.live, video.isShort],
    [vid('a'), 'Joinery', 'Wood', '10:00', '41K · 5mo ago', false, false]);
  assert.equal(live.live, true);
  assert.equal(short.isShort, true);
  const [s] = youtube.readShorts(youtube.pageData(shortsPage([{ id: vid('s'), title: 'Trick' }])));
  assert.deepEqual([s.id, s.title, s.info, s.image], [vid('s'), 'Trick', '13K views', 'https://i.ytimg.com/vi/x/oar2.jpg']);
});

test('keeps one video per new channel and takes turns between searches', () => {
  const v = (id, channel, over) => ({ id, channel, title: id, ...over });
  const picked = discover.pick([
    [v('a1', 'A'), v('a2', 'a'), v('k', 'Known'), v('b', 'B')],
    [v('live', 'L', { live: true }), v('h', 'Hidden'), v('c', 'C')],
  ], new Set(['known']), settings({ hiddenChannels: ['hidden'] }));
  assert.deepEqual(picked.map((p) => p.id), ['a1', 'c', 'b']);
});
