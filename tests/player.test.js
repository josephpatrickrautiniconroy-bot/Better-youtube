'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../extension/src/core.js');
const themes = require('../extension/src/themes.js');
const { pickQuality, isBlocked } = require('../extension/src/player-page.js');

test('quality falls back to the next one down, then to the lowest', () => {
  const available = ['hd1080', 'hd720', 'large', 'tiny', 'auto'];
  assert.equal(pickQuality(available, 'hd1440'), 'hd1080');
  assert.equal(pickQuality(available, 'highres'), 'hd1080');
  assert.equal(pickQuality(available, 'medium'), 'tiny');
  assert.equal(pickQuality(['hd720'], 'tiny'), 'hd720');
  assert.equal(pickQuality([], 'hd720'), null);
});

test('blocks only the video formats asked for', () => {
  const av1 = 'video/mp4; codecs="av01.0.08M.08"; framerate=60';
  const h264 = 'video/mp4; codecs="avc1.64002a"';
  assert.equal(isBlocked(av1, {}), false);
  assert.equal(isBlocked(av1, { onlyH264: true }), true);
  assert.equal(isBlocked('video/webm; codecs="vp9"', { onlyH264: true }), true);
  assert.equal(isBlocked('audio/webm; codecs="opus"', { onlyH264: true }), false);
  assert.equal(isBlocked(h264, { onlyH264: true, no60fps: true }), false);
  assert.equal(isBlocked(`${h264}; framerate=60`, { no60fps: true }), true);
  assert.equal(isBlocked(`${h264}; framerate=30`, { no60fps: true }), false);
});

test('settings reject values that make no sense', () => {
  const s = core.normalizeSettings({
    defaultSpeed: '1.756', speedStep: 99, theme: 'nope', themeAccent: 'red; }', quality: 'hd720', customCss: 5,
    shortcuts: { loop: '', cinema: 7, made: 'Q' },
  });
  assert.deepEqual([s.defaultSpeed, s.speedStep, s.theme, s.themeAccent, s.quality, s.customCss], [1.76, 1, 'off', '#4fd0be', 'hd720', '']);
  assert.deepEqual([s.shortcuts.loop, s.shortcuts.cinema, s.shortcuts.made], ['', 'X', undefined]);
});

test('writes key presses the way shortcuts are stored', () => {
  const name = (key, held = {}) => core.keyName({ key, ...held });
  assert.equal(name('s'), 'S');
  assert.equal(name('S', { shiftKey: true }), 'Shift+S');
  assert.equal(name('?', { shiftKey: true }), '?');
  assert.equal(name('ArrowUp', { altKey: true }), 'Alt+ArrowUp');
  assert.equal(name('Shift', { shiftKey: true }), '');
});

test('every theme has readable text and highlights', () => {
  const light = (hex) => {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  for (const [name, [background, text, accent]] of Object.entries(themes.THEMES)) {
    assert.ok(contrast(background, text) >= 7, `${name} text`);
    assert.ok(contrast(background, accent) >= 4.5, `${name} highlights`);
    assert.equal(core.normalizeSettings({ theme: name }).theme, name);
  }
  assert.equal(themes.css(core.normalizeSettings({})), '');
});
