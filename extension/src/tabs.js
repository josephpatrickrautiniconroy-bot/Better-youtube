// The Videos, Shorts and Live tabs at the top of the home page.
(function (root) {
  'use strict';

  const { core, storage, youtube, page, cards } = root.BetterYT;
  const { h, makeHost } = root.BetterYT.ui;

  const TAB_KEY = 'better-youtube-tab'; // so that going back from a video brings you back to the same tab
  const LABELS = { videos: 'Videos', shorts: 'Shorts', live: 'Live' };
  const SEARCHES = 3; // at a time
  const ENOUGH = 8;

  let settings = null;
  let drawn = ''; // what the tab buttons show now
  const lists = {
    shorts: { videos: new Map(), searched: 0, started: false },
    live: { videos: new Map(), searched: 0, started: false },
  };
  let loading = null; // the tab being filled
  let failed = false;

  const bar = makeHost('tabs', 'src/cards.css');
  const more = makeHost('tab-more', 'src/cards.css');
  const grid = document.createElement('better-youtube');
  grid.dataset.part = 'tab-videos';
  for (const type of ['keydown', 'keyup', 'keypress']) bar.host.addEventListener(type, (event) => event.stopPropagation());

  function available() {
    if (!settings?.enabled || page.currentSurface() !== 'home') return [];
    const names = [settings.shortsTab && !settings.hideShorts && 'shorts', settings.liveTab && 'live'].filter(Boolean);
    return names.length ? ['videos', ...names] : [];
  }

  function current(names = available()) {
    const chosen = sessionStorage.getItem(TAB_KEY);
    return names.includes(chosen) ? chosen : 'videos';
  }

  function open(name) {
    sessionStorage.setItem(TAB_KEY, name);
    place(settings);
    scrollTo(0, 0);
    bar.body.querySelector('[aria-selected="true"]')?.focus();
  }

  function add(name, videos) {
    for (const video of videos) if (video?.id && !lists[name].videos.has(video.id)) lists[name].videos.set(video.id, video);
  }

  // Live videos that YouTube put among the others.
  function noteLive(videos) {
    const before = lists.live.videos.size;
    add('live', videos.map((video) => ({ ...video, info: '' })));
    if (lists.live.videos.size !== before && current() === 'live') drawGrid();
  }

  // First what you follow, then more about what you've been watching.
  async function fill(name) {
    if (loading) return;
    loading = name;
    failed = false;
    drawGrid();
    const list = lists[name];
    const attempts = [];
    const attempt = (promise) => attempts.push(promise.then((videos) => { add(name, videos); drawGrid(); }));
    try {
      const { topics } = await storage.loadDiscover();
      if (!list.started) {
        list.started = true;
        if (name === 'shorts') {
          add(name, page.readHomeShorts());
          attempt(youtube.subscribedShorts());
        } else {
          attempt(youtube.subscriptions().then((videos) => videos.filter((video) => video.live)));
        }
      }
      const kind = name === 'shorts' ? 'short' : 'live';
      for (const topic of topics.slice(list.searched, list.searched + SEARCHES)) attempt(youtube.search(topic, kind));
      list.searched += SEARCHES;
      const results = await Promise.allSettled(attempts);
      failed = results.length > 0 && results.every((result) => result.status === 'rejected');
      // Few people stream about some things, so fill up with what's popular.
      if (name === 'live' && list.videos.size < ENOUGH) await youtube.liveNow().then((videos) => { add(name, videos); failed = false; }, () => {});
      list.left = list.searched < topics.length;
    } finally {
      loading = null;
      drawGrid();
    }
  }

  function retry(name) {
    if (failed) Object.assign(lists[name], { started: false, searched: 0 });
    fill(name);
  }

  function drawGrid() {
    const name = current();
    grid.hidden = name === 'videos';
    if (grid.hidden) {
      if (grid.childElementCount) grid.replaceChildren();
      return;
    }
    const videos = [...lists[name].videos.values()].filter((video) => !core.isHiddenChannel(video.channel, settings));
    // Keep what's there, or every picture would load again.
    const there = new Map([...grid.children].filter((el) => el.bytVideo).map((el) => [el.bytVideo.id, el]));
    const wanted = videos.map((video) => there.get(video.id) || cards.make(video));
    const dark = document.documentElement.hasAttribute('dark');
    for (const host of [...wanted, more.host]) host.toggleAttribute('data-dark', dark);
    for (const el of [...grid.children]) if (el !== more.host && !wanted.includes(el)) el.remove();
    wanted.forEach((el, i) => { if (grid.children[i] !== el) grid.insertBefore(el, grid.children[i] || null); });
    if (grid.lastElementChild !== more.host) grid.append(more.host);

    const word = name === 'shorts' ? 'Shorts' : 'live videos';
    const text = loading ? `Looking for ${word}…`
      : failed ? `Couldn't load ${word} from YouTube.`
        : videos.length ? '' : `No ${word} found right now.`;
    more.body.replaceChildren(
      h('p', { role: 'status' }, text),
      !loading && (failed || lists[name].left) ? h('button', { type: 'button', onclick: () => retry(name) }, failed ? 'Try again' : 'Show more') : '');
  }

  function onKey(event) {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!by) return;
    const names = available();
    open(names[(names.indexOf(current(names)) + by + names.length) % names.length]);
  }

  // Runs on every change to the page, so it only touches what's different.
  function place(newSettings) {
    settings = newSettings;
    const html = document.documentElement;
    const names = available();
    const name = current(names);
    html.toggleAttribute('data-byt-shorts', names.includes('shorts'));
    if (html.getAttribute('data-byt-tab') !== name) html.setAttribute('data-byt-tab', name);

    const videos = names.length ? page.findHomeVideos() : null;
    if (!videos) {
      bar.host.remove();
      grid.remove();
      return;
    }
    if (videos.previousElementSibling !== grid || grid.previousElementSibling !== bar.host) videos.before(bar.host, grid);
    const dark = html.hasAttribute('dark');
    const state = JSON.stringify([names, name, dark, settings.hiddenChannels]);
    if (state === drawn) return;
    drawn = state;
    bar.host.toggleAttribute('data-dark', dark);
    bar.body.replaceChildren(h('div', { role: 'tablist', 'aria-label': 'Home page', onkeydown: onKey },
      ...names.map((tab) => h('button', {
        type: 'button', role: 'tab', 'aria-selected': String(tab === name), tabindex: tab === name ? '0' : '-1', onclick: () => open(tab),
      }, LABELS[tab]))));
    drawGrid();
    if (name !== 'videos' && !lists[name].started) {
      fill(name).catch((error) => storage.api.runtime?.id && console.warn('[Better YouTube]', error));
    }
  }

  root.BetterYT.tabs = { place, noteLive };
})(globalThis);
