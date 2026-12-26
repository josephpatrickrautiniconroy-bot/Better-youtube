// Controls for YouTube's player and layout: the button row under the video,
// mouse wheel, keyboard shortcuts, sound, filters, player sizes and page look.
(function (root) {
  'use strict';

  const { core, storage, themes, ui } = root.BetterYT;
  const { h, icon, makeHost } = ui;

  const POPUP_NAME = 'better-youtube-popup'; // the window's name survives moving to another video
  const FORMATS_KEY = 'better-youtube-formats'; // read by player-page.js before YouTube starts
  const SOUND_KEY = 'better-youtube-sound'; // boost and bass, for this tab
  const REVERSE_KEY = 'better-youtube-reversed'; // the playlist being played backwards in this tab
  const HIDE = ['hideSections', 'hideComments', 'hideRelated', 'hideChat', 'hideEndScreens', 'hideCards', 'hideShorts'];
  const GESTURE = 1500;
  const END_GAP = 0.4; // seconds before the end at which a reversed playlist moves on

  const ICONS = {
    sound: 'M4 9.5v5h3.5L12 18.5V5.5L7.5 9.5zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11',
    loop: 'M7 7h10a3 3 0 0 1 3 3v1M17 4l3 3-3 3M17 17H7a3 3 0 0 1-3-3v-1M7 20l-3-3 3-3',
    filters: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
    cinema: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z',
    wide: 'M3 6h18v12H3zM9.5 9.5L7 12l2.5 2.5M14.5 9.5L17 12l-2.5 2.5',
    popup: 'M4 7h9v9H4zM10 4h10v10M20 4l-6 6',
    screenshot: 'M4 8h4l1.5-2.5h5L16 8h4v11H4zM12 16.5a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4',
    reverse: 'M7 20V5M3.5 8.5L7 5l3.5 3.5M14 7h7M14 12h5M14 17h3',
    close: 'M6 6l12 12M18 6L6 18',
  };

  // [setting, label, unit]
  const FILTERS = [
    ['filterBrightness', 'Brightness', '%'], ['filterContrast', 'Contrast', '%'], ['filterSaturation', 'Color', '%'],
    ['filterHue', 'Hue', '°'], ['filterSepia', 'Sepia', '%'], ['filterGrayscale', 'Grayscale', '%'],
    ['filterInvert', 'Invert', '%'], ['filterBlur', 'Blur', 'px'],
  ];

  let settings = null;
  let videoId = null;
  let speed = null; // null leaves YouTube's own speed alone
  let loop = false;
  let loopFrom = null;
  let loopTo = null;
  let cinema = false;
  let wide = false;
  let madeTheater = false;
  let mini = false;
  let miniClosed = false; // closed by hand, until you scroll back up
  let held = true; // this video hasn't been started by the user yet
  let applied = {}; // what's been done once for this video
  let sound = { boost: 100, bass: 0 };
  let openPop = ''; // which panel under the buttons is open
  let lastGesture = 0;
  let adBefore = false;

  const isPopup = window.name === POPUP_NAME;
  const isOn = () => Boolean(settings?.enabled);
  const onWatch = () => location.pathname === '/watch';
  const findPlayer = () => (onWatch() ? document.getElementById('movie_player') : null);
  const findVideo = () => findPlayer()?.querySelector('video') || null;
  const inAd = () => Boolean(findPlayer()?.classList.contains('ad-showing'));
  const listId = () => new URLSearchParams(location.search).get('list');
  const isReversed = () => Boolean(isOn() && onWatch() && listId() && sessionStorage.getItem(REVERSE_KEY) === listId());
  const ask = (request) => document.dispatchEvent(new CustomEvent('better-youtube-player', { detail: JSON.stringify(request) }));

  function ignoreReload(error) {
    if (storage.api.runtime?.id) console.warn('[Better YouTube]', error);
  }

  // ---- Messages on the video ----

  const toast = makeHost('toast-host', 'src/player.css');
  const toastText = h('div', { class: 'toast', role: 'status' });
  toastText.hidden = true;
  toast.body.append(toastText);
  let toastTimer = 0;

  function say(text) {
    const player = findPlayer();
    if (!player) return;
    if (toast.host.parentElement !== player) player.append(toast.host);
    toastText.textContent = text;
    toastText.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastText.hidden = true; }, 1200);
  }

  // ---- Speed ----

  const round = (n) => Math.round(n * 100) / 100;

  function applySpeed() {
    const video = findVideo();
    if (speed === null || !video || inAd() || video.duration === Infinity || video.playbackRate === speed) return;
    ask({ do: 'speed', value: speed });
    video.playbackRate = speed;
  }

  function setSpeed(value) {
    const [min, max] = core.RANGES.defaultSpeed;
    speed = round(Math.min(max, Math.max(min, value)));
    applySpeed();
    say(`${speed}x`);
    renderTools();
  }

  const stepSpeed = (by) => setSpeed((speed ?? findVideo()?.playbackRate ?? 1) + by * settings.speedStep);

  // ---- Volume, boost and bass ----

  function stepVolume(by) {
    const video = findVideo();
    if (!video) return;
    const now = video.muted ? 0 : video.volume * 100;
    const value = Math.round(Math.min(100, Math.max(0, now + by * settings.volumeStep)));
    ask({ do: 'volume', value });
    say(`Volume ${value}%`);
  }

  const chains = new WeakMap(); // each video element can only be connected once
  let connecting = false;

  // Sound only goes through the booster once the browser lets it run. Connecting
  // it earlier would silence the video.
  async function applySound() {
    const video = findVideo();
    if (!video) return;
    const chain = chains.get(video);
    const wanted = isOn() ? sound : { boost: 100, bass: 0 };
    if (chain) {
      chain.gain.gain.value = wanted.boost / 100;
      chain.bass.gain.value = wanted.bass;
      if (chain.context.state === 'suspended') chain.context.resume().catch(() => {});
      return;
    }
    if (connecting || (wanted.boost === 100 && !wanted.bass)) return;
    connecting = true;
    let context;
    try {
      context = new AudioContext();
      await Promise.race([context.resume(), new Promise((resolve) => setTimeout(resolve, 500))]);
      if (context.state !== 'running') throw new Error('waiting for a click');
      const source = context.createMediaElementSource(video);
      const bass = context.createBiquadFilter();
      bass.type = 'lowshelf';
      bass.frequency.value = 150;
      const gain = context.createGain();
      source.connect(bass).connect(gain).connect(context.destination);
      chains.set(video, { context, bass, gain });
    } catch {
      context?.close().catch(() => {}); // tried again on the next click or key press
    }
    connecting = false;
    if (chains.has(video)) applySound();
  }

  function setSound(change) {
    sound = { ...sound, ...change };
    sessionStorage.setItem(SOUND_KEY, JSON.stringify(sound));
    applySound();
  }

  function loadSound() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(SOUND_KEY)) || {};
      const between = (value, min, max) => (Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min);
      sound = { boost: between(saved.boost, 100, 1000), bass: between(saved.bass, 0, 20) };
    } catch { /* keep the normal sound */ }
  }

  function stepBoost(by) {
    setSound({ boost: Math.min(1000, Math.max(100, sound.boost + by * 25)) });
    say(`Boost ${sound.boost}%`);
    renderTools();
  }

  // ---- Repeat ----

  function applyLoop() {
    const video = findVideo();
    if (!video) return;
    const whole = isOn() && loop && loopFrom === null && loopTo === null && !inAd();
    if (whole) {
      video.loop = true;
      video.dataset.bytLoop = '';
    } else if ('bytLoop' in video.dataset) {
      video.loop = false;
      delete video.dataset.bytLoop;
    }
  }

  function setLoop(on) {
    loop = on;
    if (!on) loopFrom = loopTo = null;
    applyLoop();
    say(on ? 'Repeat on' : 'Repeat off');
    renderTools();
  }

  function markLoop(which) {
    const video = findVideo();
    if (!video || inAd()) return;
    if (which === 'start') loopFrom = video.currentTime;
    else loopTo = video.currentTime;
    if (loopFrom !== null && loopTo !== null && loopTo - loopFrom < 0.5) {
      if (which === 'start') loopTo = null;
      else loopFrom = null;
    }
    loop = true;
    applyLoop();
    say(which === 'start' ? `Repeat from ${clock(loopFrom)}` : `Repeat until ${clock(loopTo)}`);
    renderTools();
  }

  function clock(seconds) {
    const s = Math.floor(seconds);
    const pad = (n) => String(n).padStart(2, '0');
    const hours = Math.floor(s / 3600);
    const minutes = Math.floor(s / 60) % 60;
    return hours ? `${hours}:${pad(minutes)}:${pad(s % 60)}` : `${minutes}:${pad(s % 60)}`;
  }

  // Jumps back at the end of the chosen part. Returns true if it did.
  function repeatPart(video) {
    if (!isOn() || !loop || (loopFrom === null && loopTo === null) || inAd()) return false;
    const end = loopTo ?? video.duration - 0.3;
    if (video.currentTime < end) return false;
    video.currentTime = loopFrom ?? 0;
    if (video.paused) video.play().catch(() => {});
    return true;
  }

  // ---- Playlists backwards ----

  const PLAYLIST_ITEM = 'ytd-watch-flexy ytd-playlist-panel-video-renderer';

  function stepPlaylist(by) {
    const items = [...document.querySelectorAll(PLAYLIST_ITEM)];
    const at = items.findIndex((item) => item.hasAttribute('selected'));
    const link = at >= 0 && items[at + by]?.querySelector('a[href*="/watch?"]');
    if (!link) return false;
    link.click();
    return true;
  }

  function toggleReverse() {
    if (!listId()) return;
    if (isReversed()) sessionStorage.removeItem(REVERSE_KEY);
    else sessionStorage.setItem(REVERSE_KEY, listId());
    say(isReversed() ? 'Playing the playlist backwards' : 'Playing the playlist in order');
    applyLook();
    renderTools();
  }

  // Moves just before the end, because at the end YouTube itself goes forward.
  function stepBackAtEnd(video) {
    if (applied.moved || loop || !isReversed() || inAd() || !(video.duration - video.currentTime < END_GAP)) return;
    applied.moved = true;
    if (!stepPlaylist(-1)) video.pause(); // that was the first video
  }

  function onPlaylistButton(event) {
    const button = event.target instanceof Element && event.target.closest('.ytp-next-button, .ytp-prev-button');
    if (!button || !isReversed()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    stepPlaylist(button.matches('.ytp-next-button') ? -1 : 1);
  }

  // ---- Screenshot ----

  function filterCss() {
    if (!settings.filtersOn) return 'none';
    const parts = [];
    const add = (name, key, unit, normal) => settings[key] !== normal && parts.push(`${name}(${settings[key]}${unit})`);
    add('brightness', 'filterBrightness', '%', 100);
    add('contrast', 'filterContrast', '%', 100);
    add('saturate', 'filterSaturation', '%', 100);
    add('hue-rotate', 'filterHue', 'deg', 0);
    add('sepia', 'filterSepia', '%', 0);
    add('grayscale', 'filterGrayscale', '%', 0);
    add('invert', 'filterInvert', '%', 0);
    add('blur', 'filterBlur', 'px', 0);
    return parts.join(' ') || 'none';
  }

  async function screenshot() {
    const video = findVideo();
    if (!video?.videoWidth) return;
    try {
      const canvas = h('canvas', { width: video.videoWidth, height: video.videoHeight });
      const context = canvas.getContext('2d');
      context.filter = filterCss();
      context.drawImage(video, 0, 0);
      const picture = new Promise((resolve, reject) =>
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('no picture'))), 'image/png'));
      if (settings.screenshotTo === 'clipboard') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture })]);
        say('Screenshot copied');
        return;
      }
      const url = URL.createObjectURL(await picture);
      const title = document.title.replace(/^\(\d+\) /, '').replace(/ - YouTube$/, '').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 100);
      h('a', { href: url, download: `${title || 'YouTube'} ${clock(video.currentTime).replaceAll(':', '-')}.png` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      say('Screenshot saved');
    } catch (error) {
      ignoreReload(error);
      say("Couldn't take a screenshot of this video");
    }
  }

  // ---- Player sizes ----

  // YouTube places its controls again when the window changes size.
  const resized = () => requestAnimationFrame(() => dispatchEvent(new Event('resize')));

  const findWatch = () => document.querySelector('ytd-watch-flexy');

  function setTheater(on) {
    const watch = findWatch();
    if (!watch || watch.hasAttribute('theater') === on) return;
    findPlayer()?.querySelector('.ytp-size-button')?.click();
  }

  function setWide(on) {
    if (on && !findWatch()?.hasAttribute('theater')) {
      setTheater(true);
      madeTheater = true;
    } else if (!on && madeTheater) {
      setTheater(false);
      madeTheater = false;
    }
    wide = on;
    applyLook();
    resized();
    renderTools();
  }

  function setCinema(on) {
    cinema = on;
    applyLook();
    renderTools();
  }

  function openPopup() {
    const video = findVideo();
    if (!video || isPopup || !videoId) return;
    const url = new URL('https://www.youtube.com/watch');
    url.searchParams.set('v', videoId);
    if (listId()) url.searchParams.set('list', listId());
    if (Number.isFinite(video.duration) && video.currentTime > 5) url.searchParams.set('t', `${Math.floor(video.currentTime)}s`);
    const width = settings.popupWidth;
    const opened = window.open(url.href, POPUP_NAME, `popup,width=${width},height=${Math.round(width * 9 / 16)}`);
    if (opened) video.pause();
    else say('Your browser blocked the pop-up window');
  }

  const miniClose = makeHost('mini-close', 'src/player.css');
  miniClose.body.append(h('button', {
    type: 'button', title: 'Close the mini player', 'aria-label': 'Close the mini player',
    onclick: (event) => {
      event.stopPropagation();
      miniClosed = true;
      updateMini();
    },
  }, icon(ICONS.close)));

  function updateMini() {
    const player = findPlayer();
    // The space the player normally fills stays on the page while it's in the corner.
    const place = player?.closest('ytd-player')?.getBoundingClientRect();
    const away = Boolean(place?.height && place.bottom < 80);
    if (!away) miniClosed = false;
    const next = Boolean(isOn() && settings.miniOnScroll && away && !miniClosed && !isPopup && !document.fullscreenElement);
    if (next === mini) return;
    mini = next;
    if (mini) player.append(miniClose.host);
    else miniClose.host.remove();
    applyLook();
    resized();
  }

  // ---- Look of the page ----

  const style = h('style', { 'data-byt-style': true });
  const customStyle = h('style', { 'data-byt-style': true }); // apart, so a mistake in it can't break ours

  function setText(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }

  function applyLook() {
    const html = document.documentElement;
    if (!html) return;
    if (!isOn()) {
      html.removeAttribute('data-byt-look');
      style.remove();
      customStyle.remove();
      applyDark(html);
      return;
    }
    const look = [...HIDE, 'setPerRow'].filter((key) => settings[key]);
    if (onWatch()) {
      if (cinema) look.push('cinema');
      if (wide) look.push('wide');
      if (mini) look.push('mini');
      if (isPopup) look.push('popup');
      if (isReversed()) look.push('reversed');
    }
    html.setAttribute('data-byt-look', look.join(' '));
    html.setAttribute('data-byt-corner', settings.miniCorner);
    html.style.setProperty('--byt-per-row', settings.perRow);
    html.style.setProperty('--byt-mini-width', `${settings.miniWidth}px`);
    const filter = filterCss();
    setText(style, themes.css(settings) + (filter === 'none' ? '' : `\n#movie_player video { filter: ${filter} !important; }`));
    setText(customStyle, settings.customCss);
    if (!style.isConnected || !customStyle.isConnected) html.append(style, customStyle);
    applyDark(html);
  }

  // A dark theme on a light YouTube (or the other way) needs YouTube's own switch
  // too, or its icons stay the wrong colour. Put back when the theme is turned off.
  let before = null; // which of the two marks YouTube itself had put on the page
  function applyDark(html) {
    const colours = isOn() && themes.colours(settings);
    if (!colours && !before) return;
    before ??= { dark: html.hasAttribute('dark'), light: html.hasAttribute('light') };
    const dark = colours && themes.isDark(colours[0]);
    const wanted = colours ? { dark, light: !dark } : before;
    for (const [name, on] of Object.entries(wanted)) {
      if (html.hasAttribute(name) !== on) html.toggleAttribute(name, on);
    }
    if (!colours) before = null;
    // Our own buttons follow along, including the ones panel.js drew earlier.
    for (const host of document.querySelectorAll('better-youtube')) host.toggleAttribute('data-dark', html.hasAttribute('dark'));
  }

  function goToShortsAsVideo() {
    const match = isOn() && settings.shortsAsVideos && /^\/shorts\/([\w-]{11})/.exec(location.pathname);
    if (match) location.replace(`https://www.youtube.com/watch?v=${match[1]}`);
  }

  // Things YouTube only builds some time after the page opens.
  function applyLate() {
    if (!onWatch()) return;
    if (!applied.size && settings.playerSize !== 'normal' && !isPopup && findPlayer()?.querySelector('.ytp-size-button')) {
      applied.size = true;
      if (settings.playerSize === 'wide') setWide(true);
      else setTheater(true);
    }
    if (settings.expandDescription && !applied.description) {
      const more = document.querySelector('ytd-watch-metadata #description #expand');
      if (more) {
        applied.description = true;
        more.click();
      }
    }
    if (settings.newestComments && !applied.comments) {
      const newest = document.querySelector('ytd-comments-header-renderer #sort-menu tp-yt-paper-listbox > a:nth-of-type(2)');
      if (newest) {
        applied.comments = true;
        newest.click();
      }
    }
  }

  // ---- Buttons under the video ----

  const tools = makeHost('tools', 'src/player.css');
  // Otherwise arrows and typing in here also control the YouTube player.
  for (const type of ['keydown', 'keyup', 'keypress']) tools.host.addEventListener(type, (e) => e.stopPropagation());
  tools.host.addEventListener('keydown', (event) => event.key === 'Escape' && openPop && togglePop(openPop));

  function withKey(label, action) {
    const key = settings.shortcutsOn && settings.shortcuts[action];
    return key ? `${label} (${key})` : label;
  }

  function button(name, label, onclick, props = {}) {
    return h('button', { type: 'button', title: label, 'aria-label': label, 'data-tool': name, onclick, ...props }, ICONS[name] ? icon(ICONS[name]) : '');
  }

  function togglePop(name) {
    openPop = openPop === name ? '' : name;
    renderTools();
  }

  function slider(label, unit, value, min, max, step, oninput, onchange = () => {}) {
    const output = h('output', {}, `${value}${unit}`);
    return h('label', { class: 'slider' }, label, h('input', {
      type: 'range', min, max, step, value,
      oninput: (e) => { output.textContent = `${e.target.value}${unit}`; oninput(Number(e.target.value)); },
      onchange: (e) => onchange(Number(e.target.value)),
    }), output);
  }

  const act = (name, label, onclick, pressed) => h('button', {
    type: 'button', 'data-tool': name, onclick, 'aria-pressed': pressed === undefined ? null : String(pressed),
  }, label);

  async function save(change) {
    Object.assign(settings, change);
    applyLook();
    await storage.saveSettings({ ...(await storage.loadSettings()), ...change }).catch(ignoreReload);
  }

  const POPS = {
    sound: () => [
      h('h3', {}, 'Sound'),
      slider('Boost', '%', sound.boost, 100, 1000, 10, (boost) => setSound({ boost })),
      slider('Bass', ' dB', sound.bass, 0, 20, 1, (bass) => setSound({ bass })),
      h('p', {}, 'Lasts until you close this tab. High boost can distort, so turn it up slowly.'),
      h('div', { class: 'actions' }, act('sound-reset', 'Back to normal', () => { setSound({ boost: 100, bass: 0 }); renderTools(); })),
    ],
    loop: () => [
      h('h3', {}, 'Repeat'),
      h('p', {}, loopFrom === null && loopTo === null
        ? 'Repeat the whole video, or mark a part of it while it plays.'
        : `Repeats from ${clock(loopFrom ?? 0)} to ${loopTo === null ? 'the end' : clock(loopTo)}.`),
      h('div', { class: 'actions' },
        act('loop-whole', 'Repeat', () => setLoop(!loop), loop),
        act('loop-start', 'Start here', () => markLoop('start')),
        act('loop-end', 'End here', () => markLoop('end'))),
    ],
    filters: () => [
      h('h3', {}, 'Picture'),
      ...FILTERS.map(([key, label, unit]) => slider(label, unit, settings[key], ...core.RANGES[key], 1,
        (value) => { settings[key] = value; settings.filtersOn = true; applyLook(); },
        (value) => save({ [key]: value, filtersOn: true }))),
      h('div', { class: 'actions' },
        act('filters-on', 'Use these', async () => { await save({ filtersOn: !settings.filtersOn }); renderTools(); }, settings.filtersOn),
        act('filters-reset', 'Back to normal', async () => {
          await save(Object.fromEntries(FILTERS.map(([key]) => [key, core.DEFAULTS[key]])));
          renderTools();
        })),
    ],
  };

  function renderTools() {
    const before = isOn() && settings.controlBar && onWatch() && !isPopup &&
      document.querySelector('ytd-watch-flexy ytd-watch-metadata');
    if (!before) {
      tools.host.remove();
      return;
    }
    if (tools.host.nextElementSibling !== before) before.before(tools.host);
    tools.host.toggleAttribute('data-dark', document.documentElement.hasAttribute('dark'));
    const focused = tools.host.shadowRoot.activeElement?.dataset.tool;
    const rate = speed ?? findVideo()?.playbackRate ?? 1;
    const pop = (name, label, on) => button(name, label, () => togglePop(name), { 'aria-expanded': String(openPop === name), class: on ? 'on' : null });
    const row = [
      settings.btnSpeed && h('span', { class: 'speed' },
        h('button', { type: 'button', 'data-tool': 'slower', title: withKey('Slower', 'speedDown'), 'aria-label': 'Slower', onclick: () => stepSpeed(-1) }, '−'),
        h('button', { type: 'button', class: 'value', 'data-tool': 'speed', title: withKey('Back to normal speed', 'speedReset'), 'aria-label': `Speed ${round(rate)}x. Back to normal speed.`, onclick: () => setSpeed(1) }, `${round(rate)}x`),
        h('button', { type: 'button', 'data-tool': 'faster', title: withKey('Faster', 'speedUp'), 'aria-label': 'Faster', onclick: () => stepSpeed(1) }, '+')),
      settings.btnSound && pop('sound', 'Boost volume and bass', sound.boost > 100 || sound.bass > 0),
      settings.btnLoop && pop('loop', withKey('Repeat', 'loop'), loop),
      settings.btnFilters && pop('filters', withKey('Picture filters', 'filters'), filterCss() !== 'none'),
      settings.btnCinema && button('cinema', withKey('Cinema mode', 'cinema'), () => setCinema(!cinema), { 'aria-pressed': String(cinema) }),
      settings.btnWide && button('wide', withKey('Wide player', 'wide'), () => setWide(!wide), { 'aria-pressed': String(wide) }),
      settings.btnPopup && button('popup', withKey('Pop-up player', 'popup'), openPopup),
      settings.btnScreenshot && button('screenshot', withKey('Screenshot', 'screenshot'), screenshot),
      listId() && button('reverse', withKey('Play this playlist backwards', 'reverse'), toggleReverse, { 'aria-pressed': String(isReversed()) }),
    ].filter(Boolean);
    tools.body.replaceChildren(h('div', { class: 'buttons', role: 'group', 'aria-label': 'Better YouTube player controls' }, ...row),
      openPop ? h('div', { class: 'pop' }, ...POPS[openPop]()) : '');
    if (focused) tools.body.querySelector(`[data-tool="${focused}"]`)?.focus();
  }

  // ---- Mouse wheel and keyboard ----

  function wheelMatches(setting, event) {
    if (setting === 'off') return false;
    const held = ['shift', 'ctrl', 'alt'].filter((name) => event[`${name}Key`]);
    return setting === 'plain' ? !held.length : held.length === 1 && held[0] === setting;
  }

  let wheelRest = 0;
  function onWheel(event) {
    if (!isOn() || !(event.target instanceof Element) || !event.target.closest('#movie_player') || !findVideo()) return;
    // YouTube's menus inside the player scroll by themselves.
    if (event.target.closest('.ytp-popup, .ytp-fullscreen-grid')) return;
    const action = wheelMatches(settings.wheelVolume, event) ? stepVolume : wheelMatches(settings.wheelSpeed, event) ? stepSpeed : null;
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    // Browsers scroll sideways while Shift is held. Touchpads send many tiny steps.
    const amount = (event.deltaY || event.deltaX) * (event.deltaMode ? 40 : 1);
    if (Math.sign(amount) !== Math.sign(wheelRest)) wheelRest = 0;
    wheelRest += amount;
    if (Math.abs(wheelRest) < 40) return;
    action(wheelRest < 0 ? 1 : -1);
    wheelRest = 0;
  }

  const ACTIONS = {
    speedDown: () => stepSpeed(-1),
    speedReset: () => setSpeed(1),
    speedUp: () => stepSpeed(1),
    loop: () => setLoop(!loop),
    loopStart: () => markLoop('start'),
    loopEnd: () => markLoop('end'),
    cinema: () => setCinema(!cinema),
    wide: () => setWide(!wide),
    popup: openPopup,
    screenshot,
    filters: async () => {
      await save({ filtersOn: !settings.filtersOn });
      say(settings.filtersOn ? 'Picture filters on' : 'Picture filters off');
      renderTools();
    },
    boostDown: () => stepBoost(-1),
    boostUp: () => stepBoost(1),
    reverse: toggleReverse,
  };

  function onKeyDown(event) {
    if (!isOn() || !settings.shortcutsOn || !findVideo() || event.isComposing) return;
    const target = event.composedPath()[0];
    if (target instanceof Element && (target.isContentEditable || target.matches('input, textarea, select'))) return;
    const key = core.keyName(event);
    const action = key && Object.keys(ACTIONS).find((name) => settings.shortcuts[name] === key);
    if (!action) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    ACTIONS[action]();
  }

  // ---- Starting and stopping ----

  const channel = new BroadcastChannel('better-youtube-playing');
  channel.onmessage = () => isOn() && settings.pauseOthers && findVideo()?.pause();

  function onGesture(event) {
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    const inPlayer = event.type === 'pointerdown' && event.target.closest('#movie_player, better-youtube[data-part="tools"]');
    const playKey = event.type === 'keydown' && [' ', 'k', 'K', 'MediaPlayPause'].includes(event.key);
    if (inPlayer || playKey) held = false;
    if (inPlayer || event.type === 'keydown') lastGesture = Date.now();
    if (openPop && event.type === 'pointerdown' && event.target !== tools.host) togglePop(openPop);
    applySound();
  }

  function holdVideo(video) {
    if (!isOn() || !held || isPopup || settings.autoplay === 'normal') return;
    if (settings.autoplay === 'background' && !document.hidden) {
      held = false;
      return;
    }
    video.pause();
  }

  // ---- Following the player ----

  function noteVideo() {
    const id = onWatch() ? new URLSearchParams(location.search).get('v') : null;
    if (id === videoId) return;
    videoId = id;
    applied = {};
    held = true;
    loop = false;
    loopFrom = loopTo = null;
    adBefore = false;
    if (id && settings.setSpeed) speed = settings.defaultSpeed;
  }

  // Once per video, as soon as the video itself (not an ad) is there.
  function applyOnce() {
    if (!videoId || inAd()) return;
    if (settings.setVolume && !applied.volume) {
      applied.volume = true;
      ask({ do: 'volume', value: settings.defaultVolume });
    }
    // YouTube's own switch in the player. Turning it back on lasts until the next video.
    const upNext = settings.stopUpNext && !applied.upNext && document.querySelector('#movie_player .ytp-autonav-toggle-button');
    if (upNext) {
      applied.upNext = true;
      if (upNext.getAttribute('aria-checked') === 'true') upNext.click();
    }
    const quality = document.fullscreenElement && settings.qualityFull !== 'same' ? settings.qualityFull : settings.quality;
    if (quality !== 'auto' && applied.quality !== quality) {
      applied.quality = quality;
      ask({ do: 'quality', value: quality });
    }
  }

  function onMedia(event) {
    if (!isOn() || !(event.target instanceof HTMLVideoElement) || !event.target.closest('#movie_player')) return;
    const video = event.target;
    if (!onWatch()) return;
    noteVideo();
    if (event.type === 'play' || event.type === 'playing') {
      holdVideo(video);
      if (!video.paused && !video.muted && settings.pauseOthers) channel.postMessage('playing');
    }
    if (event.type === 'timeupdate') {
      if (repeatPart(video)) return;
      stepBackAtEnd(video);
      const ad = inAd();
      if (ad === adBefore) return;
      adBefore = ad; // an ad just started or ended
    }
    if (event.type === 'ratechange') {
      // Picked in YouTube's own menu, rather than reset by YouTube for a new video.
      if (Date.now() - lastGesture < GESTURE && !inAd()) speed = round(video.playbackRate);
      renderTools();
      return;
    }
    applySpeed();
    applyLoop();
    applySound();
    if (event.type !== 'loadedmetadata') applyOnce();
  }

  // Repeating a part that runs to the end, and stops the list moving on.
  function onEnded(event) {
    if (event.target instanceof HTMLVideoElement && event.target === findVideo() && repeatPart(event.target)) {
      event.stopImmediatePropagation();
    }
  }

  // ---- Wiring ----

  function applyAll() {
    noteVideo();
    if (isOn()) {
      goToShortsAsVideo();
      applyLate();
      const video = findVideo();
      if (video && !video.paused && video.currentTime < 3) holdVideo(video);
      if (video?.readyState >= 1) applySpeed();
      if (video?.readyState >= 3) applyOnce();
    }
    applySound();
    applyLoop();
    updateMini();
    applyLook();
    renderTools();
  }

  let settling = 0;
  function onMutation() {
    if (settling || !settings) return;
    settling = setTimeout(() => {
      settling = 0;
      if (isOn()) applyLate();
      const wanted = isOn() && settings.controlBar && onWatch() && !isPopup;
      if (wanted ? tools.host.nextElementSibling?.localName !== 'ytd-watch-metadata' : tools.host.isConnected) renderTools();
      if (isOn() && (!style.isConnected || before)) applyLook();
    }, 200);
  }

  function useSettings(next) {
    const before = settings;
    settings = next;
    try {
      const formats = settings.enabled ? { no60fps: settings.no60fps, onlyH264: settings.onlyH264 } : {};
      localStorage.setItem(FORMATS_KEY, JSON.stringify(formats));
    } catch { /* storage full or blocked: YouTube's own formats stay */ }
    if (!before) cinema = settings.autoCinema;
    if (before && !isOn() && wide) setWide(false);
    if (before && settings.setSpeed && (!before.setSpeed || before.defaultSpeed !== settings.defaultSpeed)) speed = settings.defaultSpeed;
    applyAll();
  }

  loadSound();
  for (const type of ['play', 'playing', 'loadedmetadata', 'timeupdate', 'ratechange']) document.addEventListener(type, onMedia, true);
  addEventListener('ended', onEnded, true); // on the window, so it comes before the list and YouTube
  addEventListener('keydown', onGesture, true);
  addEventListener('keydown', onKeyDown, true);
  addEventListener('pointerdown', onGesture, true);
  addEventListener('click', onPlaylistButton, true);
  addEventListener('wheel', onWheel, { capture: true, passive: false });
  addEventListener('scroll', updateMini, { passive: true });
  document.addEventListener('fullscreenchange', () => {
    updateMini();
    if (isOn()) applyOnce();
  });
  document.addEventListener('yt-navigate-finish', () => {
    if (!settings) return;
    miniClosed = false;
    applyAll();
  });
  new MutationObserver(onMutation).observe(document, { childList: true, subtree: true });

  storage.api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) useSettings(core.normalizeSettings(changes.settings.newValue));
  });
  storage.loadSettings().then(useSettings).catch(ignoreReload);
})(globalThis);
