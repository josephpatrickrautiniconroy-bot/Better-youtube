// Decides which videos to hide. No browser or page access in here, so it can be
// tested with plain Node (see tests/core.test.js).
(function (root) {
  'use strict';

  const DAY = 24 * 60 * 60 * 1000;

  // Goes up when defaults change, so that saved copies of the old ones move along.
  const VERSION = 5;
  const OLD_DEFAULTS = { seenLimit: 3, channelMax: 1, topicMax: 2 };

  // Every setting, its default, and the range it accepts.
  const DEFAULTS = {
    enabled: true,
    mode: 'hide', // 'hide' removes a video, 'dim' greys it out and says why
    onHome: true,
    onSidebar: false,

    hideWatched: true,
    watchedPercent: 70,

    hideSeen: true,
    seenLimit: 5, // for videos you ignored
    seenLimitHovered: 10,
    seenLimitClicked: 15,
    seenForgetDays: 30,

    limitChannels: true,
    channelMax: 2,

    limitTopics: true,
    topicMax: 5,

    windowSize: 60, // channel and topic limits apply to each run of this many shown videos

    mixNew: true,
    newPercent: 30, // how much of the home page comes from channels you don't watch yet

    shortsTab: true,
    liveTab: true,

    hideChannelButton: true,
    hiddenChannels: [],
    alwaysShowChannels: [],
    ignoredWords: [],
    topicGroups: [], // [{ name: 'Golf', words: ['golf', 'pga tour'] }]

    watchLater: true,
    addUnfinished: true,
    unfinishedMin: 15, // YouTube reports anything you barely started as 10%
    unfinishedKeep: 15,
    addOpened: true,
    openedKeep: 30,
    addNew: true,
    newDays: 7,
    newKeep: 20,
    addYouTubeSaved: true,
    removeFinished: true,
    finishedPercent: 90,
    playNext: true,

    // Player
    controlBar: true,
    btnSpeed: true,
    btnSound: true,
    btnLoop: true,
    btnFilters: true,
    btnCinema: true,
    btnWide: true,
    btnPopup: true,
    btnScreenshot: true,
    wheelVolume: 'shift',
    wheelSpeed: 'ctrl',
    volumeStep: 5,
    speedStep: 0.1,
    setSpeed: false,
    defaultSpeed: 1,
    setVolume: false,
    defaultVolume: 50,
    quality: 'auto',
    qualityFull: 'same',
    no60fps: false,
    onlyH264: false,
    autoplay: 'normal',
    stopUpNext: false,
    pauseOthers: false,
    playerSize: 'normal',
    autoCinema: false,
    miniOnScroll: false,
    miniCorner: 'bottom-right',
    miniWidth: 420,
    popupWidth: 800,
    screenshotTo: 'file',
    filtersOn: true,
    filterBrightness: 100,
    filterContrast: 100,
    filterSaturation: 100,
    filterHue: 0,
    filterSepia: 0,
    filterGrayscale: 0,
    filterInvert: 0,
    filterBlur: 0,
    shortcutsOn: true,

    // How YouTube looks
    hideSections: true,
    hideComments: false,
    hideRelated: false,
    hideChat: false,
    hideEndScreens: false,
    hideCards: false,
    hideShorts: false,
    shortsAsVideos: false,
    setPerRow: false,
    perRow: 4,
    expandDescription: false,
    newestComments: false,
    theme: 'off',
    themeBackground: '#101820',
    themeText: '#f2f2f2',
    themeAccent: '#4fd0be',
    customCss: '',
  };

  const WHEEL = ['off', 'plain', 'shift', 'ctrl', 'alt'];
  const QUALITIES = ['highres', 'hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'];

  // Settings that must be one of a few words.
  const CHOICES = {
    mode: ['hide', 'dim'],
    wheelVolume: WHEEL,
    wheelSpeed: WHEEL,
    quality: ['auto', ...QUALITIES],
    qualityFull: ['same', ...QUALITIES],
    autoplay: ['normal', 'background', 'never'],
    playerSize: ['normal', 'theater', 'wide'],
    miniCorner: ['bottom-right', 'bottom-left', 'top-right', 'top-left'],
    screenshotTo: ['file', 'clipboard'],
    theme: ['off', 'black', 'slate', 'ocean', 'forest', 'plum', 'coffee', 'rose', 'sunset', 'mint', 'nord', 'custom'],
  };

  // Keys that YouTube doesn't use itself. An empty string means no key.
  const SHORTCUTS = {
    speedDown: 'A', speedReset: 'S', speedUp: 'D',
    loop: 'R', loopStart: '[', loopEnd: ']',
    cinema: 'X', wide: 'Y', popup: 'U', screenshot: 'G',
    filters: '', boostDown: '', boostUp: '', reverse: '',
  };
  DEFAULTS.shortcuts = SHORTCUTS;

  DEFAULTS.version = VERSION;

  const RANGES = {
    version: [1, 1000],
    watchedPercent: [5, 100],
    seenLimit: [1, 100],
    seenLimitHovered: [1, 100],
    seenLimitClicked: [1, 100],
    newPercent: [5, 90],
    perRow: [1, 10],
    seenForgetDays: [1, 365],
    channelMax: [1, 50],
    topicMax: [1, 50],
    windowSize: [5, 200],
    unfinishedMin: [1, 95],
    unfinishedKeep: [1, 200],
    openedKeep: [1, 200],
    newDays: [1, 60],
    newKeep: [1, 200],
    finishedPercent: [50, 100],
    volumeStep: [1, 25],
    speedStep: [0.01, 1],
    defaultSpeed: [0.07, 16],
    defaultVolume: [0, 100],
    miniWidth: [240, 1000],
    popupWidth: [320, 2000],
    filterBrightness: [0, 300],
    filterContrast: [0, 300],
    filterSaturation: [0, 300],
    filterHue: [0, 360],
    filterSepia: [0, 100],
    filterGrayscale: [0, 100],
    filterInvert: [0, 100],
    filterBlur: [0, 20],
  };
  const DECIMALS = new Set(['speedStep', 'defaultSpeed']);

  // After this many hidden in a row, let some through. Otherwise YouTube keeps
  // loading more videos forever to fill a page that never gets any longer.
  const BREATHER_AFTER = 40;
  const BREATHER_LENGTH = 12;
  const ALWAYS_HIDE = new Set(['blocked', 'live']); // never let through by a breather, or faded instead of hidden

  // Words too common in titles and channel names to count as a topic.
  const COMMON_WORDS = new Set((
    'a about after again against all almost also always am an and another any anyone anything are around as at away ' +
    'back be became because become been before behind being best better between big bigger biggest both but by ' +
    'came can cannot cant come coming could couldnt crazy day days did didnt different do does doesnt doing done dont down during ' +
    'each easy edition end ending entire episode ep etc even ever every everyone everything ' +
    'explained extended far fast favorite favourite feat few final finally find first five for found four free from ft full ' +
    'gave get gets getting give go goes going gone gonna good got great guide had happen happened happens hard has have having he hed her here heres him his hour hours how huge ' +
    'i if ill im in inside insane instead into is isnt it its ive just keep know last latest least left less let lets life like little live ll long look looking lot ' +
    'made make makes making man many may me mean men might mine minute minutes month months more most much must my myself ' +
    'need needs never new next no nobody not nothing now of off official ok old on once one only or other our out over own ' +
    'part people perfect person place put ranked ranking re really real reaction reason reasons right ' +
    'said same saw say says second seconds see seen seriously she should shouldnt show side since six so some someone something still stop such super ' +
    'take taken takes talk tell ten than thank that thats the their them then there these they theyre thing things think this those though thought three through time times tips to today together told too took top total trailer tried tries truth try trying turn two ' +
    'ultimate under until up upload update us use used using ve versus very video videos vlog vs ' +
    'want wanted wants was wasnt watch way ways we week weeks well went were weve what whats when where which while who whole whos why will with without women wont work working works world worst worth would wouldnt wow wrong ' +
    'year years yes yet you youll your youre yours youve ' +
    'game games gaming gamer react reacts reacted reacting problem problems secret secretly secrets ' +
    'channel clip clips compilation highlights podcast podcasts tv media studio studios productions news daily ' +
    'hd 4k 8k 60fps audio lyrics lyric subtitles eng sub shorts'
  ).split(' '));

  function normalizeText(text) {
    return String(text || '').normalize('NFKC').toLowerCase().replace(/['’`]/g, '').replace(/\s+/g, ' ').trim();
  }

  // "Cats" and "cat" count as the same topic.
  function singular(word) {
    return word.length > 4 && /[^su]s$/.test(word) && !word.endsWith('is') ? word.slice(0, -1) : word;
  }

  function words(text) {
    return normalizeText(text).match(/[\p{L}\p{N}]+/gu) || [];
  }

  function phrase(text) {
    return ' ' + words(text).map(singular).join(' ') + ' ';
  }

  // Topics of a video: your own topic groups first, then each notable word. The
  // channel name counts too, since "Precision Golf" may never say golf in a title.
  function topicsOf(video, settings) {
    const topics = new Map();
    const source = `${video.title} | ${video.channel}`;
    const text = phrase(source);
    const claimed = new Set();
    for (const group of settings.topicGroups) {
      const hits = group.words.map(phrase).filter((p) => p.trim() && text.includes(p));
      if (!hits.length) continue;
      topics.set('group:' + normalizeText(group.name), group.name);
      for (const hit of hits) for (const word of hit.trim().split(' ')) claimed.add(word);
    }
    const ignored = new Set(settings.ignoredWords.flatMap(words).map(singular));
    for (const word of words(source)) {
      const key = singular(word);
      if (word.length < 3 || /^\p{N}+$/u.test(word)) continue;
      if (COMMON_WORDS.has(word) || COMMON_WORDS.has(key) || ignored.has(key) || claimed.has(key)) continue;
      if (!topics.has('word:' + key)) topics.set('word:' + key, word);
    }
    return topics;
  }

  function clampInt(value, [min, max], fallback) {
    const n = Math.round(Number(value));
    return value === '' || value === null || !Number.isFinite(n) ? fallback : Math.min(max, Math.max(min, n));
  }

  function textList(value) {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((v) => typeof v === 'string').map((v) => v.trim()).filter(Boolean))];
  }

  function clampDecimal(value, [min, max], fallback) {
    const number = value === null || value === '' ? NaN : Number(value);
    return Number.isFinite(number) ? Math.round(Math.min(max, Math.max(min, number)) * 100) / 100 : fallback;
  }

  // How a key press is written in the shortcut settings, such as "Shift+S". Empty
  // for keys that only change others.
  function keyName(event) {
    if (['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'Dead', 'Unidentified', 'Process'].includes(event.key) || !event.key) return '';
    const key = event.key === ' ' ? 'Space' : event.key.length === 1 ? event.key.toUpperCase() : event.key;
    // Symbols such as "[" can need Alt or Shift to type, so only letters and named keys mention Shift.
    const shift = event.shiftKey && (key.length > 1 || key !== key.toLowerCase());
    return [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.metaKey && 'Meta', shift && 'Shift', key].filter(Boolean).join('+');
  }

  // Turns whatever is in storage into a complete, valid settings object.
  function normalizeSettings(raw) {
    const input = raw && typeof raw === 'object' ? { ...raw } : {};
    if (!(input.version >= VERSION)) {
      for (const [key, old] of Object.entries(OLD_DEFAULTS)) if (input[key] === old) delete input[key];
    }
    const out = {};
    for (const [key, fallback] of Object.entries(DEFAULTS)) {
      if (typeof fallback === 'boolean') out[key] = typeof input[key] === 'boolean' ? input[key] : fallback;
      else if (DECIMALS.has(key)) out[key] = clampDecimal(input[key] ?? null, RANGES[key], fallback);
      else if (typeof fallback === 'number') out[key] = clampInt(input[key] ?? null, RANGES[key], fallback);
    }
    for (const [key, allowed] of Object.entries(CHOICES)) out[key] = allowed.includes(input[key]) ? input[key] : DEFAULTS[key];
    for (const key of ['themeBackground', 'themeText', 'themeAccent']) {
      out[key] = /^#[0-9a-f]{6}$/i.test(input[key]) ? input[key].toLowerCase() : DEFAULTS[key];
    }
    out.customCss = typeof input.customCss === 'string' ? input.customCss.slice(0, 50000) : '';
    out.shortcuts = Object.fromEntries(Object.entries(SHORTCUTS).map(([action, key]) => {
      const chosen = input.shortcuts?.[action];
      return [action, typeof chosen === 'string' ? chosen.slice(0, 40) : key];
    }));
    out.version = VERSION;
    out.hiddenChannels = textList(input.hiddenChannels);
    out.alwaysShowChannels = textList(input.alwaysShowChannels);
    out.ignoredWords = textList(input.ignoredWords);
    out.topicGroups = (Array.isArray(input.topicGroups) ? input.topicGroups : [])
      .map((g) => ({ name: String(g?.name || '').trim(), words: textList(g?.words) }))
      .filter((g) => g.name && g.words.length);
    return out;
  }

  // The settings page edits topic groups as lines of "Name: word, word".
  function parseTopicGroups(text) {
    return String(text).split('\n').map((line) => {
      const colon = line.indexOf(':');
      const name = (colon < 0 ? line : line.slice(0, colon)).trim();
      const list = colon < 0 ? [name] : line.slice(colon + 1).split(',');
      return { name, words: textList(list) };
    }).filter((g) => g.name && g.words.length);
  }

  function formatTopicGroups(groups) {
    return groups.map((g) => `${g.name}: ${g.words.join(', ')}`).join('\n');
  }

  function channelKey(name) {
    return normalizeText(name).replace(/^@/, '');
  }

  function isHiddenChannel(name, settings) {
    const key = channelKey(name);
    return Boolean(key) && settings.hiddenChannels.some((hidden) => channelKey(hidden) === key);
  }

  // How often a video may be shown, going by the most you ever did with it.
  const IGNORED = 0;
  const HOVERED = 1;
  const CLICKED = 2;

  function seenLimitFor(interest, settings) {
    if (interest >= CLICKED) return settings.seenLimitClicked;
    return interest >= HOVERED ? settings.seenLimitHovered : settings.seenLimit;
  }

  // Is any of `keys` already used `max` times in the most recent shown videos?
  function overLimit(recent, field, keys, max) {
    for (const key of keys) {
      let count = 0;
      for (const video of recent) if (video[field].has(key)) count++;
      if (count >= max) return key;
    }
    return null;
  }

  /**
   * Decide what to do with each video, in page order. The answer for one video
   * depends only on the ones above it, so nothing changes as more load below.
   *
   * videos:   [{ id, title, channel, progress, isList, live }]
   * history:  { seen: { id: [count, lastTime, interest] }, watched: { id: [percent, lastTime] } }
   * discover: { pool: videos from new channels, familiar: Set of channel keys you know }
   * Returns one { hide, reason, detail } per video. With `swap`, that video from the
   * pool takes the place of the hidden one.
   */
  function planFeed(videos, history, settings, now, discover = null) {
    const hiddenChannels = new Set(settings.hiddenChannels.map(channelKey));
    const alwaysShow = new Set(settings.alwaysShowChannels.map(channelKey));
    const onPage = new Set();
    const shown = [];
    let hiddenInARow = 0;
    let breather = 0;

    // Without knowing which channels you watch, every video would look new.
    const mixing = settings.mixNew && settings.tidy !== false && discover?.familiar.size > 0;
    const spare = mixing ? discover.pool.map((video) => ({ video, ...details(video) })) : [];
    let total = 0;
    let fresh = 0;

    return videos.map((video) => {
      const { channel, topics, entry } = details(video);
      let verdict = judge(video, entry, topics, channel);
      onPage.add(video.id);

      if (mixing) {
        const isNew = !verdict.hide && channel && !discover.familiar.has(channel);
        const wanted = !isNew && fresh + 1 <= (settings.newPercent / 100) * (total + 1);
        const at = wanted ? spare.findIndex((s) => !judge(s.video, s.entry, s.topics, s.channel).hide) : -1;
        if (at >= 0) {
          const [pick] = spare.splice(at, 1);
          onPage.add(pick.video.id);
          shown.push(pick.entry);
          hiddenInARow = 0;
          total++;
          fresh++;
          return { ...(verdict.hide ? verdict : { reason: 'mix', detail: '' }), hide: true, swap: pick.video };
        }
        if (isNew) fresh++;
      }

      if (verdict.hide && !ALWAYS_HIDE.has(verdict.reason) && breather > 0) {
        breather--;
        verdict = { hide: false, reason: 'breather', detail: '' };
      }
      if (verdict.hide) {
        if (++hiddenInARow >= BREATHER_AFTER) {
          breather = BREATHER_LENGTH;
          hiddenInARow = 0;
        }
      } else {
        hiddenInARow = 0;
        total++;
        shown.push(entry);
      }
      return verdict;
    });

    function details(video) {
      const channel = channelKey(video.channel);
      const topics = video.isList ? new Map() : topicsOf(video, settings);
      return { channel, topics, entry: { channels: new Set(channel ? [channel] : []), topics: new Set(topics.keys()) } };
    }

    function judge(video, entry, topics, channel) {
      const hide = (reason, detail) => ({ hide: true, reason, detail });

      if (hiddenChannels.has(channel)) return hide('blocked', video.channel);
      if (settings.liveTab && video.live) return hide('live', '');
      if (settings.tidy === false) return { hide: false, reason: '', detail: '' };
      if (settings.hideWatched && !video.isList) {
        const percent = Math.max(video.progress || 0, history.watched[video.id]?.[0] || 0);
        if (percent >= settings.watchedPercent) return hide('watched', `${Math.round(percent)}%`);
      }
      if (onPage.has(video.id)) return hide('duplicate', '');
      if (alwaysShow.has(channel)) return { hide: false, reason: '', detail: '' };

      if (settings.hideSeen) {
        const [count, last, interest = IGNORED] = history.seen[video.id] || [0, 0];
        if (count >= seenLimitFor(interest, settings) && now - last < settings.seenForgetDays * DAY) return hide('seen', `${count}`);
      }
      const recent = shown.slice(Math.max(0, shown.length - (settings.windowSize - 1)));
      if (settings.limitChannels && overLimit(recent, 'channels', entry.channels, settings.channelMax)) {
        return hide('channel', video.channel);
      }
      if (settings.limitTopics) {
        const topic = overLimit(recent, 'topics', entry.topics, settings.topicMax);
        if (topic) return hide('topic', topics.get(topic));
      }
      return { hide: false, reason: '', detail: '' };
    }
  }

  function describe(verdict) {
    switch (verdict.reason) {
      case 'watched': return `Watched ${verdict.detail}`;
      case 'blocked': return `You hid ${verdict.detail}`;
      case 'live': return 'In the Live tab';
      case 'mix': return 'Swapped for a channel that is new to you';
      case 'duplicate': return 'Already on this page';
      case 'seen': return `Shown to you ${verdict.detail} times`;
      case 'channel': return `Enough from ${verdict.detail}`;
      case 'topic': return `Enough about "${verdict.detail}"`;
      default: return '';
    }
  }

  // Keep only the most recently updated entries so storage can't grow forever.
  function pruneHistory(map, max) {
    const entries = Object.entries(map);
    if (entries.length <= max) return map;
    entries.sort((a, b) => b[1][1] - a[1][1]);
    return Object.fromEntries(entries.slice(0, max));
  }

  const api = {
    DEFAULTS, RANGES, DECIMALS, SHORTCUTS, keyName, normalizeSettings, parseTopicGroups, formatTopicGroups,
    topicsOf, planFeed, describe, pruneHistory, channelKey, isHiddenChannel, HOVERED, CLICKED, ALWAYS_HIDE,
  };
  root.BetterYT = Object.assign(root.BetterYT || {}, { core: api });
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
