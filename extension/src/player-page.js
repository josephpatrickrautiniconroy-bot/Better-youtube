// Runs inside YouTube's own page, where its player can be controlled directly.
// player.js sends requests here as events.
(function () {
  'use strict';

  const FORMATS_KEY = 'better-youtube-formats'; // written by player.js, read before YouTube starts
  const QUALITIES = ['highres', 'hd2880', 'hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'];

  // The wanted quality, or the best one below it, or else the lowest there is.
  function pickQuality(available, wanted) {
    const levels = QUALITIES.filter((q) => available.includes(q));
    return levels.find((q) => QUALITIES.indexOf(q) >= QUALITIES.indexOf(wanted)) || levels.at(-1) || null;
  }

  function isBlocked(type, formats) {
    const text = String(type || '').toLowerCase();
    if (formats.onlyH264 && /vp0?8|vp0?9|av01|av1/.test(text)) return true;
    const rate = /framerate=(\d+)/.exec(text);
    return Boolean(formats.no60fps && rate && Number(rate[1]) > 30);
  }

  if (typeof module !== 'undefined') {
    module.exports = { pickQuality, isBlocked };
    return;
  }

  // YouTube asks the browser which video formats it can play. Answering "no" to
  // some of them makes it send the others.
  function limitFormats(formats) {
    for (const source of [window.MediaSource, window.ManagedMediaSource]) {
      if (!source) continue;
      const original = source.isTypeSupported.bind(source);
      source.isTypeSupported = (type) => !isBlocked(type, formats) && original(type);
    }
    const canPlay = HTMLMediaElement.prototype.canPlayType;
    HTMLMediaElement.prototype.canPlayType = function (type) {
      return isBlocked(type, formats) ? '' : canPlay.call(this, type);
    };
    const capabilities = navigator.mediaCapabilities;
    if (!capabilities) return;
    const decodingInfo = capabilities.decodingInfo.bind(capabilities);
    capabilities.decodingInfo = async (config) => {
      const info = await decodingInfo(config);
      const blocked = isBlocked(config?.video?.contentType, formats) || (formats.no60fps && config?.video?.framerate > 30);
      return blocked ? { ...info, supported: false, smooth: false, powerEfficient: false } : info;
    };
  }

  try {
    const formats = JSON.parse(localStorage.getItem(FORMATS_KEY));
    if (formats?.no60fps || formats?.onlyH264) limitFormats(formats);
  } catch { /* nothing usable stored */ }

  const requests = {
    volume(player, { value }) {
      if (value > 0) player.unMute?.();
      player.setVolume?.(value);
    },
    speed(player, { value }) {
      // Keeps YouTube's own speed menu in step, for the speeds it knows.
      if (value >= 0.25 && value <= 2) player.setPlaybackRate?.(value);
    },
    quality(player, { value }) {
      const quality = pickQuality(player.getAvailableQualityLevels?.() || [], value);
      if (quality) player.setPlaybackQualityRange?.(quality, quality);
    },
  };

  document.addEventListener('better-youtube-player', (event) => {
    const player = document.getElementById('movie_player');
    if (!player) return;
    try {
      const request = JSON.parse(event.detail);
      if (Object.hasOwn(requests, request.do)) requests[request.do](player, request);
    } catch (error) {
      console.warn('[Better YouTube]', error);
    }
  });
})();
