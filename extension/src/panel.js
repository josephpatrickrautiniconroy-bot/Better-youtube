// Your list on the page: the buttons in YouTube's top bar, the panel they open,
// and the add button that appears on a video when you point at it.
(function (root) {
  'use strict';

  const { core, queue, storage, page, watchLater } = root.BetterYT;

  const SCAN_HASH = '#better-youtube-bells';
  const OPEN_KEY = 'better-youtube-list-open'; // keeps the panel open as you switch videos in this tab
  const OPENED_KEY = 'better-youtube-opened'; // the video this tab was opened for
  const UNDO_FOR = 8000;

  const LABELS = { all: 'All', saved: 'Saved', opened: 'Opened', unfinished: 'Unfinished', new: 'New' };
  const ICONS = {
    add: 'M12 5v14M5 12h14',
    added: 'M5 12.5l4.5 4.5L19 7.5',
    list: 'M4 6h16M4 12h10M4 18h7M17 13v6l4.5-3z',
    next: 'M6 5v14l9-7zM18 5v14',
    previous: 'M18 5v14l-9-7zM6 5v14',
    close: 'M6 6l12 12M18 6L6 18',
    top: 'M5 4h14M12 20V9M7 13.5L12 8.5l5 5',
    hide: 'M4 4l16 16M9.9 5.2A10 10 0 0 1 12 5c5 0 8.5 4 10 7a15 15 0 0 1-3 4M6.5 6.8A15 15 0 0 0 2 12c1.5 3 5 7 10 7a10 10 0 0 0 4.5-1.1M9.9 10a3 3 0 0 0 4.2 4.2',
    drag: 'M8 7h8M8 12h8M8 17h8',
  };

  let settings = null;
  let list = queue.normalize(null);
  let bells = { read: 0, channels: {} };
  let filter = 'all';
  let removed = null; // { item, index } while it can still be undone
  let undoTimer = 0;
  let status = '';
  let checking = false;
  let dragging = null;

  // ---- Building elements ----

  function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
      else if (value === true) el.setAttribute(key, '');
      else if (value !== false && value !== null && value !== undefined) el.setAttribute(key, value);
    }
    el.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
    return el;
  }

  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
  }

  function iconButton(name, label, onclick, props = {}) {
    return h('button', { type: 'button', 'aria-label': label, title: label, onclick, ...props }, icon(name));
  }

  // Each piece sits in a shadow root, so YouTube's styles and ours can't clash.
  function makeHost(name) {
    const host = document.createElement('better-youtube');
    host.dataset.part = name;
    const shadow = host.attachShadow({ mode: 'open' });
    const sheet = h('link', { rel: 'stylesheet', href: storage.api.runtime.getURL('src/panel.css') });
    const body = h('div', { class: name });
    body.hidden = true; // until the styles are in
    sheet.addEventListener('load', () => { body.hidden = false; });
    shadow.append(sheet, body);
    // Otherwise typing or pressing arrows in here also controls the YouTube player.
    for (const type of ['keydown', 'keyup', 'keypress']) host.addEventListener(type, (e) => e.stopPropagation());
    return { host, shadow, body };
  }

  const bar = makeHost('bar');
  const drawer = makeHost('drawer');
  const hover = makeHost('hover');
  const toast = makeHost('toast');

  // ---- Changing the list ----

  function ignoreReload(error) {
    if (storage.api.runtime?.id) console.warn('[Better YouTube]', error);
  }

  async function change(edit) {
    try {
      list = await storage.updateQueue(edit);
      render();
    } catch (error) {
      ignoreReload(error);
    }
  }

  const add = (video) => change((current) => queue.save(current, video, Date.now()));

  function remove(id) {
    const index = list.items.findIndex((i) => i.id === id);
    if (index < 0) return;
    removed = { item: list.items[index], index };
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => { removed = null; render(); }, UNDO_FOR);
    return change((current) => queue.remove(current, id, Date.now()));
  }

  function undo() {
    if (!removed) return;
    const { item, index } = removed;
    removed = null;
    change((current) => queue.restore(current, item, index));
  }

  // ---- Hiding a channel ----

  let toastTimer = 0;

  function say(...content) {
    clearTimeout(toastTimer);
    toast.body.replaceChildren(h('div', { role: 'status' }, ...content));
    toastTimer = setTimeout(() => toast.body.replaceChildren(), UNDO_FOR);
  }

  async function hideChannel(name) {
    const without = (channels) => channels.filter((c) => core.channelKey(c) !== core.channelKey(name));
    try {
      await storage.changeSettings((s) => ({ hiddenChannels: [...without(s.hiddenChannels), name] }));
      hovered = null;
      renderHover();
      say(h('span', {}, `Videos from ${name} are hidden now.`), h('button', {
        type: 'button', class: 'button',
        onclick: () => {
          storage.changeSettings((s) => ({ hiddenChannels: without(s.hiddenChannels) })).catch(ignoreReload);
          toast.body.replaceChildren();
        },
      }, 'Undo'));
    } catch (error) {
      ignoreReload(error);
    }
  }

  function toggle(video) {
    if (queue.has(list, video.id)) remove(video.id);
    else add(video);
  }

  function visibleItems() {
    return filter === 'all' ? list.items : list.items.filter((i) => i.source === filter);
  }

  // Moves within what's on screen, so it also makes sense while a filter is on.
  function step(id, by) {
    const items = visibleItems();
    const at = items.findIndex((i) => i.id === id);
    const target = items[at + by];
    if (at < 0 || !target) return;
    const before = by < 0 ? target.id : list.items[list.items.findIndex((i) => i.id === target.id) + 1]?.id ?? null;
    change((current) => queue.move(current, id, before))
      .then(() => drawer.body.querySelector(`[data-id="${id}"] .drag`)?.focus());
  }

  // ---- Switching videos ----

  const watchUrl = (id) => `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;

  function go(item) {
    if (item) location.assign(watchUrl(item.id));
  }

  async function onEnded() {
    if (!settings?.enabled || !settings.watchLater || !settings.playNext) return;
    const id = watchLater.playingId();
    // A tab you opened for one video stops there. You may have the next one in another tab.
    if (sessionStorage.getItem(OPENED_KEY) === id) return;
    // Inside a YouTube playlist, that playlist decides what comes next.
    if (!queue.has(list, id) || new URLSearchParams(location.search).has('list')) return;
    const { next } = queue.neighbours(list, id);
    if (!next) return;
    // Save this before leaving, or the page can close too soon to record it.
    await storage.updateQueue((current) => queue.noteProgress(current, id, 100, settings)).catch(ignoreReload);
    go(next);
  }

  // ---- Drawing ----

  const isOn = () => Boolean(settings?.enabled && settings.watchLater);
  const isOpen = () => sessionStorage.getItem(OPEN_KEY) === '1';

  function setOpen(open) {
    if (open) sessionStorage.setItem(OPEN_KEY, '1');
    else sessionStorage.removeItem(OPEN_KEY);
    render();
    if (open) drawer.body.querySelector('.close')?.focus();
    else bar.body.querySelector('.open')?.focus();
  }

  function renderBar() {
    const playing = watchLater.playingId();
    const { previous, next } = queue.neighbours(list, playing);
    const listed = queue.has(list, playing);
    const count = list.items.length;
    bar.body.replaceChildren(
      playing && iconButton(listed ? 'added' : 'add', listed ? 'Remove this video from your list' : 'Add this video to your list',
        () => toggle(page.readPlaying() || { id: playing, title: document.title.replace(/ - YouTube$/, '') }),
        { class: listed ? 'on' : null }) || '',
      playing && previous ? iconButton('previous', `Previous in your list: ${previous.title}`, () => go(previous)) : '',
      h('button', {
        type: 'button', class: 'open', 'aria-expanded': String(isOpen()), title: 'Your list',
        'aria-label': `Your list, ${count} ${count === 1 ? 'video' : 'videos'}`, onclick: () => setOpen(!isOpen()),
      }, icon('list'), String(count)),
      playing && next ? iconButton('next', `Next in your list: ${next.title}`, () => go(next)) : '',
    );
  }

  function renderItem(item, playing) {
    const why = { saved: '', opened: 'Opened in a tab', unfinished: 'Unfinished', new: 'New' }[item.source];
    const current = item.id === playing;
    const row = h('li', { 'data-id': item.id, class: current ? 'current' : null },
      iconButton('drag', `Move ${item.title}. Drag it, or press the up and down arrow keys.`, null, {
        class: 'drag',
        draggable: 'true',
        onkeydown: (e) => {
          const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
          if (by) { e.preventDefault(); step(item.id, by); }
        },
        ondragstart: (e) => {
          dragging = item.id;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', watchUrl(item.id));
          e.dataTransfer.setDragImage(row, 10, 30);
          row.classList.add('dragging');
        },
        ondragend: () => { dragging = null; render(); },
      }),
      h('a', { href: watchUrl(item.id), 'aria-current': current ? 'true' : null, draggable: 'false' },
        h('span', { class: 'thumb' },
          h('img', { src: `https://i.ytimg.com/vi/${item.id}/mqdefault.jpg`, alt: '', loading: 'lazy', draggable: 'false' }),
          item.length ? h('span', { class: 'length' }, item.length) : '',
          item.progress ? h('span', { class: 'progress', style: `width:${Math.min(100, item.progress)}%` }) : ''),
        h('span', { class: 'text' },
          h('span', { class: 'title', title: item.title }, item.title),
          h('span', { class: 'by' }, [item.channel, current ? 'Playing now' : why].filter(Boolean).join(' · ')))),
      h('span', { class: 'actions' },
        iconButton('close', `Remove ${item.title}`, () => remove(item.id), { class: 'remove' }),
        iconButton('top', `Move ${item.title} to the top`, () =>
          change((current) => queue.move(current, item.id, current.items[0]?.id)))));

    row.addEventListener('dragover', (e) => {
      if (!dragging || dragging === item.id) return;
      e.preventDefault();
      const box = row.getBoundingClientRect();
      const below = e.clientY > box.top + box.height / 2;
      row.classList.toggle('drop-below', below);
      row.classList.toggle('drop-above', !below);
    });
    row.addEventListener('dragleave', () => row.classList.remove('drop-below', 'drop-above'));
    row.addEventListener('drop', (e) => {
      if (!dragging) return;
      e.preventDefault();
      const id = dragging;
      const below = row.classList.contains('drop-below');
      const at = list.items.findIndex((i) => i.id === item.id);
      const before = below ? list.items[at + 1]?.id ?? null : item.id;
      dragging = null;
      if (before === id) render();
      else change((current) => queue.move(current, id, before));
    });
    return row;
  }

  function emptyText() {
    if (filter === 'unfinished') return settings.addUnfinished ? 'No half-finished videos right now.' : 'Adding half-finished videos is turned off in the settings.';
    if (filter === 'new') return settings.addNew ? 'No new videos right now.' : 'Adding new videos is turned off in the settings.';
    if (filter === 'opened') return settings.addOpened ? 'Videos you open in a new tab show up here.' : 'Adding videos you open in a new tab is turned off in the settings.';
    return 'Nothing here yet. Point at any video and press the plus button to add it.';
  }

  // The bells can only be read from YouTube's own page, which has to be opened once.
  function renderBells() {
    if (!settings.addNew || (filter !== 'new' && (filter !== 'all' || bells.read))) return '';
    const count = Object.keys(bells.channels).length;
    return h('div', { class: 'note' },
      h('p', {}, !bells.read
        ? 'To add new videos, this needs to know which channels have the bell set to All. It opens your subscriptions in a new tab and scrolls through them.'
        : `Adding new videos from ${count} ${count === 1 ? 'channel' : 'channels'} with the bell set to All. If you turn the bell on for another channel, look again.`),
      h('a', { class: 'button', href: `https://www.youtube.com/feed/channels${SCAN_HASH}`, target: '_blank' },
        bells.read ? 'Look again' : 'Find my channels'));
  }

  function renderDrawer() {
    const open = isOpen();
    drawer.body.toggleAttribute('data-open', open);
    if (!open) {
      drawer.body.replaceChildren();
      return;
    }
    const scrolled = drawer.body.querySelector('ol')?.scrollTop || 0;
    const playing = watchLater.playingId();
    const items = visibleItems();
    const count = (name) => (name === 'all' ? list.items : list.items.filter((i) => i.source === name)).length;

    drawer.body.replaceChildren(
      h('header', {},
        h('h2', {}, 'Your list'),
        h('button', { type: 'button', class: 'button', disabled: checking, onclick: () => check(true) }, checking ? 'Checking…' : 'Check now'),
        iconButton('close', 'Close', () => setOpen(false), { class: 'close' })),
      h('div', { class: 'filters', role: 'group', 'aria-label': 'Show' },
        ...Object.entries(LABELS).map(([name, label]) => h('button', {
          type: 'button', 'aria-pressed': String(filter === name), 'data-filter': name,
          onclick: () => {
            filter = name;
            render();
            drawer.body.querySelector(`[data-filter="${name}"]`)?.focus();
          },
        }, `${label} ${count(name)}`))),
      h('p', { class: 'status', role: 'status' }, status),
      renderBells(),
      items.length
        ? h('ol', {}, ...items.map((item) => renderItem(item, playing)))
        : h('p', { class: 'empty' }, emptyText()),
      removed ? h('div', { class: 'undo', role: 'status' }, h('span', {}, `Removed “${removed.item.title}”`),
        h('button', { type: 'button', class: 'button', onclick: undo }, 'Undo')) : '');
    const ol = drawer.body.querySelector('ol');
    if (ol) ol.scrollTop = scrolled;
  }

  function render() {
    const on = isOn();
    for (const part of [bar, drawer, hover, toast]) part.host.toggleAttribute('data-dark', document.documentElement.hasAttribute('dark'));
    if (!on) {
      bar.host.remove();
      drawer.host.remove();
      place();
      renderHover();
      return;
    }
    if (dragging) return; // redrawing now would drop what you're holding
    place();
    renderBar();
    renderDrawer();
    renderHover();
  }

  // YouTube builds its top bar late and sometimes rebuilds it.
  function place() {
    if (!settings || !document.body) return;
    const wanted = isOn() || canHide();
    for (const part of [hover, toast]) {
      if (!wanted) part.host.remove();
      else if (!part.host.isConnected) document.body.append(part.host);
    }
    if (!isOn()) return;
    if (!drawer.host.isConnected) document.body.append(drawer.host);
    const spot = page.findTopBar();
    if (spot && bar.host.parentElement !== spot) spot.prepend(bar.host);
  }

  // ---- The add button on videos ----

  let hovered = null; // { card, video }

  const canHide = () => Boolean(settings?.enabled && settings.hideChannelButton);

  function renderHover() {
    const box = hovered?.card.isConnected && page.findThumbnail(hovered.card)?.getBoundingClientRect();
    if (!box || !box.width || box.bottom < 56) {
      hovered = null;
      hover.body.replaceChildren();
      return;
    }
    const listed = queue.has(list, hovered.video.id);
    const video = hovered.video;
    hover.body.style.left = `${box.left + 8}px`;
    hover.body.style.top = `${Math.max(56, box.top + 8)}px`;
    hover.body.replaceChildren(
      isOn() ? iconButton(listed ? 'added' : 'add',
        listed ? 'Remove from your list' : 'Add to your list', () => toggle(video), { class: listed ? 'on' : null }) : '',
      canHide() && video.channel && page.currentSurface()
        ? iconButton('hide', `Hide videos from ${video.channel}`, () => hideChannel(video.channel)) : '');
  }

  function onPointerOver(event) {
    if (!(isOn() || canHide()) || event.target === hover.host || page.isPreview(event.target)) return;
    const card = event.target instanceof Element ? page.findCard(event.target) : null;
    const video = card && page.readCard(card);
    if (!video && !hovered) return;
    if (video && hovered?.card === card && hovered.video.id === video.id) return;
    hovered = video ? { card, video } : null;
    renderHover();
  }

  // ---- Checking YouTube ----

  async function check(force = false) {
    if (!isOn() || checking || document.hidden || location.hash === SCAN_HASH) return;
    if (force) {
      checking = true;
      status = '';
      render();
    }
    try {
      const problems = await watchLater.check(settings, force);
      if (problems?.includes('signed-out')) status = 'Sign in to YouTube to add videos automatically.';
      else if (problems?.length) status = `Couldn't read ${problems.join(' or ')}. It will try again later.`;
      else if (force) status = problems ? 'Up to date.' : 'Already checking in another tab.';
      else if (problems) status = '';
    } catch (error) {
      ignoreReload(error);
    }
    checking = false;
    list = await storage.loadQueue();
    bells = await storage.loadBells();
    render();
  }

  async function scanBells() {
    sessionStorage.setItem(OPEN_KEY, '1');
    filter = 'new';
    status = 'Reading your channels. Keep this tab in front…';
    render();
    const found = await watchLater.readBells((total) => {
      status = `Reading your channels: ${total} so far. Keep this tab in front…`;
      render();
    });
    window.history.replaceState(window.history.state, '', location.pathname);
    bells = await storage.loadBells();
    if (found === null) {
      status = "Couldn't read your channels. Reload this page to try again, and make sure you're signed in.";
      render();
      return;
    }
    if (found) await check(true);
    status = found
      ? `Found ${found} ${found === 1 ? 'channel' : 'channels'}. You can close this tab.`
      : 'No channel has its bell set to All yet. Press the bell on a channel and choose All, then look again.';
    render();
  }

  // ---- Called by content.js ----

  async function refresh(newSettings) {
    settings = newSettings;
    list = await storage.updateQueue((current) => queue.clearFinished(current, watchLater.playingId(), Date.now()));
    bells = await storage.loadBells();
    hovered = null;
    render();
    check();
  }

  // `video` is { id, title, channel, length, progress }.
  function noteProgress(video) {
    if (!isOn() || !queue.has(list, video.id)) return;
    storage.updateQueue((current) => queue.noteProgress(current, video.id, video.progress, settings)).catch(ignoreReload);
  }

  function noteLeft(video) {
    if (!isOn() || !settings.addUnfinished || !video.title || !queue.isUnfinished(video, settings)) return;
    storage.updateQueue((current) =>
      queue.addAutomatically(current, [video], 'unfinished', settings.unfinishedKeep, Date.now())).catch(ignoreReload);
  }

  function start() {
    document.addEventListener('pointerover', onPointerOver, true);
    addEventListener('scroll', () => hovered && renderHover(), { capture: true, passive: true });
    document.addEventListener('ended', (event) => page.readPlayer(event.target) && onEnded(), true);
    document.addEventListener('visibilitychange', () => check());
    drawer.host.addEventListener('keydown', (event) => event.key === 'Escape' && setOpen(false));
    storage.api.storage.onChanged.addListener(async (changes, area) => {
      if (area !== 'local' || !settings) return;
      if (changes.settings) settings = core.normalizeSettings(changes.settings.newValue);
      if (changes.queue) list = queue.normalize(changes.queue.newValue);
      if (changes.bells) bells = await storage.loadBells();
      if (changes.settings || changes.queue || changes.bells) render();
    });
  }

  // A tab with nothing to go back to was opened for this page. Remembering the video
  // for this tab keeps a reload, or the browser restoring it, from adding it again.
  async function noteOpened() {
    const id = watchLater.playingId();
    if (window.name === 'better-youtube-popup') return; // the pop-up player, see player.js
    if (!id || history.length > 1 || sessionStorage.getItem(OPENED_KEY) === id) return;
    if (document.readyState === 'loading') {
      await new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
    }
    const video = page.readLoadedPage();
    if (video?.id !== id) return;
    sessionStorage.setItem(OPENED_KEY, id);
    if (!isOn() || !settings.addOpened) return;
    await change((current) => queue.addOpened(current, video, settings.openedKeep, Date.now()));
  }

  let scanned = false;
  function scanIfAsked() {
    if (scanned || !isOn() || location.hash !== SCAN_HASH) return;
    scanned = true;
    scanBells().catch(ignoreReload);
  }

  root.BetterYT.panel = { start, refresh, place, noteProgress, noteLeft, noteOpened, scanIfAsked, open: () => setOpen(true), isOn };
})(globalThis);
