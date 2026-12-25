// Colour themes: turns three colours into the ones YouTube's pages are built from.
(function (root) {
  'use strict';

  // [background, text, accent]
  const THEMES = {
    black: ['#000000', '#f1f1f1', '#8ab4f8'],
    slate: ['#1b1f27', '#e8ebf0', '#8fb3ff'],
    ocean: ['#0b1d2e', '#e3f0fa', '#5cc8ff'],
    forest: ['#101f17', '#e6f2ea', '#74d99f'],
    plum: ['#21142b', '#f3e8f8', '#d79bff'],
    coffee: ['#231a15', '#f4ebe3', '#e3ab78'],
    rose: ['#fff3f4', '#3a1a22', '#b3264f'],
    sunset: ['#2a1520', '#ffece4', '#ff9d6c'],
    mint: ['#effaf5', '#12302a', '#0b6e5b'],
    nord: ['#2e3440', '#eceff4', '#88c0d0'],
  };

  function colours(settings) {
    if (settings.theme === 'custom') return [settings.themeBackground, settings.themeText, settings.themeAccent];
    return THEMES[settings.theme] || null;
  }

  function isDark(hex) {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
    return r * 0.299 + g * 0.587 + b * 0.114 < 128;
  }

  function css(settings) {
    const chosen = colours(settings);
    if (!chosen) return '';
    const [background, text, accent] = chosen;
    const mix = (percent) => `color-mix(in srgb, ${text} ${percent}%, ${background})`;
    // The same colour goes by an older and a newer name on different parts of the page.
    const names = {
      'base-background': background,
      'raised-background': mix(6),
      'menu-background': mix(9),
      'additive-background': mix(11),
      'text-primary': text,
      'text-secondary': mix(70),
      'text-disabled': mix(45),
      'inverted-background': text,
      'inverted-background-hover': mix(85),
      'text-primary-inverse': background,
      'call-to-action': accent,
      outline: mix(20),
    };
    const old = {
      'general-background-a': background,
      'general-background-b': background,
      'general-background-c': background,
      'brand-background-solid': background,
      'brand-background-primary': background,
      'brand-background-secondary': mix(4),
      'badge-chip-background': mix(11),
      '10-percent-layer': mix(12),
      'icon-inactive': text,
      'icon-active-other': text,
      'brand-icon-active': accent,
      'brand-button-background': accent,
      'static-brand-red': accent,
      'themed-blue': accent,
    };
    const rules = [
      ...Object.entries({ ...names, ...old }).map(([name, value]) => `--yt-spec-${name}: ${value} !important;`),
      ...Object.entries(names).map(([name, value]) => `--yt-sys-color-baseline--${name}: ${value} !important;`),
      `--yt-frosted-glass-desktop: ${background} !important;`,
      `--ytd-searchbox-background: ${background} !important;`,
      `--ytd-searchbox-text-color: ${text} !important;`,
      `--yt-endpoint-hover-color: ${accent} !important;`,
    ];
    return `html, html[dark], [dark], ytd-app, ytd-masthead { ${rules.join(' ')} }
html, body, ytd-app { background: ${background} !important; }
#background.ytd-masthead, #frosted-glass.ytd-app { background: ${background} !important; }
.ytSpecButtonShapeNextMono.ytSpecButtonShapeNextFilled { background: ${text} !important; color: ${background} !important; }
.ytChipShapeActive { background: ${text} !important; }
.ytChipShapeActive, .ytChipShapeActive * { color: ${background} !important; }
.ytSearchboxComponentInputBox { background: ${background} !important; border-color: ${mix(25)} !important; color: ${text} !important; }
.ytSearchboxComponentInputBox input { color: ${text} !important; }
.ytSearchboxComponentSearchButton { background: ${mix(11)} !important; border-color: ${mix(25)} !important; color: ${text} !important; }
.ytAttributedStringLinkInheritColor { color: inherit !important; }`;
  }

  const api = { THEMES, colours, isDark, css };
  root.BetterYT = Object.assign(root.BetterYT || {}, { themes: api });
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
