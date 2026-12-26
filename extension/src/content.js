// Runs on YouTube: applies the plan to the page and records what you've seen and watched.
(function () {
  'use strict';

  const { core, storage, page, panel, discover, tabs, cards } = globalThis.BetterYT;

  const APPLY_DELAY = 100;
  const VISIBLE_FOR = 1000; // on screen this long counts as "shown to you"
  const SAVE_DELAY = 3000;
  const HOVER_FOR = 700; // resting on a video this long is interest, passing over it isn't
  const MIN_PLAY_SECONDS = 5; // skips the leftovers of the last video while a new one loads

  let settings = null;
  let history = null; // as of when this page was opened, so nothing vanishes while you scroll
  let found = null; // new channels, also as of when this page was opened
  let peek = false; // "show hidden" from the popup, for this tab only
  let hidden = [];
  let applyTimer = 0;
  let tidy = false;

  // ---- Hiding ----

  function clearMarks(keep) {
    for (const el of document.querySelectorAll('[data-byt]')) {
      if (!keep?.has(el)) {
        el.removeAttribute('data-byt');
        el.removeAttribute('data-byt-why');
        cards.fill(el, null);
      }
    }
  }

  function setAttribute(el, name, value) {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  }

  function apply() {
    applyTimer = 0;
    panel.place();
    tabs.place(settings);
    if (!settings || !history) return;
    hidden = [];
    const surface = page.currentSurface();
    const active = settings.enabled && surface !== null;
    document.documentElement.toggleAttribute('data-byt-active', active);
    if (!active) {
      clearMarks();
      visibility.disconnect();
      return;
    }

    const items = [];
    for (const el of page.findItems(surface)) {
      const video = page.readVideo(el);
      if (video) items.push({ el, video });
    }
    // With tidying off, only channels you hid and live videos still go.
    const home = surface === 'home';
    tidy = home ? settings.onHome : settings.onSidebar;
    const rules = { ...settings, tidy, liveTab: home && settings.liveTab, mixNew: home && settings.mixNew };
    const plan = core.planFeed(items.map((i) => i.video), history, rules, Date.now(), found);
    if (home) tabs.noteLive(items.map((i) => i.video).filter((video) => video.live));

    const marked = new Set();
    items.forEach(({ el, video }, i) => {
      if (plan[i].hide) {
        const why = core.describe(plan[i]);
        const { reason, swap } = plan[i];
        if (reason !== 'live') hidden.push({ id: video.id, title: video.title, channel: video.channel, reason, why });
        marked.add(el);
        const faded = reason !== 'live' && (peek || (settings.mode === 'dim' && !core.ALWAYS_HIDE.has(reason)));
        const how = swap && !peek ? 'swap' : faded ? 'dim' : 'hide';
        setAttribute(el, 'data-byt', how);
        cards.fill(el, how === 'swap' ? swap : null);
        setAttribute(el, 'data-byt-why', why);
      }
      if (tidy) visibility.observe(el);
    });
    clearMarks(marked);
  }

  function scheduleApply() {
    if (!applyTimer) applyTimer = setTimeout(apply, APPLY_DELAY);
  }

  // ---- Counting what you've been shown ----

  const pendingSeen = new Set();
  const visibleTimers = new Map();
  let saveTimer = 0;

  const visibility = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      clearTimeout(visibleTimers.get(target));
      visibleTimers.delete(target);
      if (isIntersecting) visibleTimers.set(target, setTimeout(() => noteSeen(target), VISIBLE_FOR));
    }
  }, { threshold: 0.5 });

  // The video you see in this spot, which may be one of ours.
  function shownIn(el) {
    const how = el.getAttribute('data-byt');
    if (how === 'swap') return cards.videoIn(el);
    return how ? null : page.readVideo(el);
  }

  function noteSeen(el) {
    visibleTimers.delete(el);
    if (document.hidden || !el.isConnected) return;
    const video = shownIn(el);
    if (!video) return;
    pendingSeen.add(video.id);
    if (!saveTimer) saveTimer = setTimeout(saveSeen, SAVE_DELAY);
  }

  function saveSeen() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (!pendingSeen.size) return;
    const ids = [...pendingSeen];
    pendingSeen.clear();
    storage.addSeen(ids, Date.now()).catch(ignoreReload);
  }

  // ---- Noticing interest ----

  const noted = new Set();
  let hoverTimer = 0;
  let hoverOn = null;

  function noteInterest(id, interest) {
    if (noted.has(id + interest)) return;
    noted.add(id + interest);
    storage.addInterest(id, interest, Date.now()).catch(ignoreReload);
  }

  function onPointerOver(event) {
    if (!(event.target instanceof Element)) return;
    // The preview that starts playing lies on top of the video you're pointing at.
    if (event.target.localName === 'better-youtube' && event.target.dataset.part === 'hover') return;
    if (page.isPreview(event.target)) return;
    const el = event.target.closest('ytd-rich-item-renderer') || page.findCard(event.target);
    if (el === hoverOn) return;
    hoverOn = el;
    clearTimeout(hoverTimer);
    if (!el || !settings?.enabled || !page.currentSurface()) return;
    hoverTimer = setTimeout(() => {
      const video = el.isConnected && shownIn(el);
      if (video) noteInterest(video.id, core.HOVERED);
    }, HOVER_FOR);
  }

  // Looking at the video that opened catches every way of opening one.
  function noteOpened() {
    const id = location.pathname === '/watch' && new URLSearchParams(location.search).get('v');
    if (id && settings.enabled) noteInterest(id, core.CLICKED);
  }

  // ---- Recording what you've watched ----

  const playing = { id: null, seconds: 0, lastTime: 0, saved: 0, percent: 0, about: null };

  function onTimeUpdate(event) {
    if (!(event.target instanceof HTMLVideoElement)) return;
    const now = page.readPlayer(event.target);
    if (!now) return;
    if (now.id !== playing.id) {
      leaveVideo();
      Object.assign(playing, { id: now.id, seconds: 0, saved: 0, percent: 0, about: null, lastTime: event.target.currentTime });
      return;
    }
    const step = event.target.currentTime - playing.lastTime;
    playing.lastTime = event.target.currentTime;
    if (step > 0 && step < 2) playing.seconds += step;
    // Very short videos can finish before the usual minimum.
    if (playing.seconds < Math.min(MIN_PLAY_SECONDS, event.target.duration / 2)) return;
    playing.percent = Math.max(playing.percent, now.percent);
    if (playing.percent - playing.saved >= 5) saveWatched();
  }

  function saveWatched() {
    if (!playing.id || playing.percent <= playing.saved) return;
    playing.saved = playing.percent;
    storage.addWatched(playing.id, Math.round(playing.percent), Date.now()).catch(ignoreReload);
    const about = page.readPlaying();
    if (about?.id === playing.id) {
      if (!playing.about && about.channel) storage.addFamiliar([about.channel], Date.now()).catch(ignoreReload);
      playing.about = about;
    }
    panel.noteProgress({ id: playing.id, progress: playing.percent });
  }

  // Moving on from a half-watched video puts it on your list.
  function leaveVideo() {
    saveWatched();
    if (playing.about) panel.noteLeft({ ...playing.about, progress: playing.percent });
    playing.about = null;
  }

  // ---- Wiring ----

  // Updating the extension cuts off scripts in tabs that are already open.
  function ignoreReload(error) {
    if (storage.api.runtime?.id) console.warn('[Better YouTube]', error);
  }

  async function reload() {
    [settings, history, found] = await Promise.all([storage.loadSettings(), storage.loadHistory(), discover.load()]);
    apply();
    noteOpened();
    await panel.refresh(settings);
    panel.scanIfAsked();
    // The first time there's nothing to mix in yet, so use what it finds right away.
    if (await discover.check(settings) && !found.pool.length) {
      found = await discover.load();
      apply();
    }
  }

  function onNavigate() {
    saveSeen();
    leaveIfGone();
    peek = false;
    reload().catch(ignoreReload);
  }

  function leaveIfGone() {
    if (page.readPlaying()?.id === playing.id) saveWatched();
    else leaveVideo();
  }

  function saveAll() {
    saveSeen();
    saveWatched();
  }

  new MutationObserver(scheduleApply).observe(document, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'title', 'page-subtype'],
  });
  document.addEventListener('yt-navigate-finish', onNavigate);
  document.addEventListener('pointerover', onPointerOver, true);
  document.addEventListener('timeupdate', onTimeUpdate, true);
  document.addEventListener('visibilitychange', () => document.hidden && saveAll());
  addEventListener('pagehide', () => { saveSeen(); leaveVideo(); });
  panel.start();

  storage.api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const cleared = (changes.seen && !changes.seen.newValue) || (changes.watched && !changes.watched.newValue);
    if (cleared) reload().catch(ignoreReload);
    else if (changes.settings) {
      settings = core.normalizeSettings(changes.settings.newValue);
      apply();
    }
  });

  storage.api.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message.type === 'peek') {
      peek = Boolean(message.on);
      apply();
    }
    if (message.type === 'open-list' && panel.isOn()) panel.open();
    reply({ surface: page.currentSurface(), hidden, peek, listOn: panel.isOn() });
  });

  reload().then(panel.noteOpened).catch(ignoreReload);
})();
