// Runs on YouTube: applies the plan to the page and records what you've seen and watched.
(function () {
  'use strict';

  const { core, storage, page, panel } = globalThis.BetterYT;

  const APPLY_DELAY = 100;
  const VISIBLE_FOR = 1000; // on screen this long counts as "shown to you"
  const SAVE_DELAY = 3000;
  const MIN_PLAY_SECONDS = 5; // skips the leftovers of the last video while a new one loads

  let settings = null;
  let history = null; // as of when this page was opened, so nothing vanishes while you scroll
  let peek = false; // "show hidden" from the popup, for this tab only
  let hidden = [];
  let applyTimer = 0;

  // ---- Hiding ----

  function clearMarks(keep) {
    for (const el of document.querySelectorAll('[data-byt]')) {
      if (!keep?.has(el)) {
        el.removeAttribute('data-byt');
        el.removeAttribute('data-byt-why');
      }
    }
  }

  function setAttribute(el, name, value) {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  }

  function apply() {
    applyTimer = 0;
    panel.place();
    if (!settings || !history) return;
    hidden = [];
    const surface = page.currentSurface();
    const active = settings.enabled &&
      ((surface === 'home' && settings.onHome) || (surface === 'sidebar' && settings.onSidebar));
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
    const plan = core.planFeed(items.map((i) => i.video), history, settings, Date.now());

    const marked = new Set();
    items.forEach(({ el, video }, i) => {
      if (plan[i].hide) {
        const why = core.describe(plan[i]);
        hidden.push({ id: video.id, title: video.title, channel: video.channel, reason: plan[i].reason, why });
        marked.add(el);
        setAttribute(el, 'data-byt', peek ? 'dim' : settings.mode);
        setAttribute(el, 'data-byt-why', why);
      }
      visibility.observe(el);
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

  function noteSeen(el) {
    visibleTimers.delete(el);
    if (document.hidden || !el.isConnected || el.hasAttribute('data-byt')) return;
    const video = page.readVideo(el);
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
    if (about?.id === playing.id) playing.about = about;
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
    [settings, history] = await Promise.all([storage.loadSettings(), storage.loadHistory()]);
    apply();
    await panel.refresh(settings);
    panel.scanIfAsked();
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
