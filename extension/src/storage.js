// Settings and viewing history, kept in the browser's own extension storage.
// Nothing here is ever sent anywhere.
(function (root) {
  'use strict';

  const { core, queue } = root.BetterYT;
  const api = root.browser ?? root.chrome;
  const area = api.storage.local;

  const SEEN_GAP = 30 * 60 * 1000; // reloading the page twice doesn't count as seeing a video twice
  const MAX_SEEN = 5000;
  const MAX_WATCHED = 20000;
  const MAX_FAMILIAR = 5000;

  async function loadSettings() {
    return core.normalizeSettings((await area.get('settings')).settings);
  }

  async function saveSettings(settings) {
    await area.set({ settings: core.normalizeSettings(settings) });
  }

  async function loadHistory() {
    const { seen = {}, watched = {} } = await area.get(['seen', 'watched']);
    return { seen, watched };
  }

  // Several YouTube tabs may save at once; the lock stops them overwriting each other.
  function locked(work) {
    return navigator.locks.request('better-youtube-history', work);
  }

  function update(key, max, change) {
    return locked(async () => {
      const map = (await area.get(key))[key] || {};
      change(map);
      await area.set({ [key]: core.pruneHistory(map, max) });
    });
  }

  function addSeen(ids, now) {
    return update('seen', MAX_SEEN, (map) => {
      for (const id of ids) {
        const [count, last, interest = 0] = map[id] || [0, 0];
        if (!count || now - last >= SEEN_GAP) map[id] = [count + 1, now, interest];
      }
    });
  }

  // Remembers the most you did with a video: core.HOVERED or core.CLICKED.
  function addInterest(id, interest, now) {
    return update('seen', MAX_SEEN, (map) => {
      const [count, last, before = 0] = map[id] || [0, now];
      map[id] = [count, last, Math.max(before, interest)];
    });
  }

  function addWatched(id, percent, now) {
    return update('watched', MAX_WATCHED, (map) => {
      map[id] = [Math.max(percent, map[id]?.[0] || 0), now];
    });
  }

  async function clearHistory() {
    await area.remove(['seen', 'watched', 'familiar', 'discover']);
  }

  // Saves one or two settings without touching the rest.
  function changeSettings(change) {
    return locked(async () => {
      const settings = await loadSettings();
      await saveSettings({ ...settings, ...change(settings) });
    });
  }

  // ---- New channels ----

  // Channels you watch or follow: { key: [1, lastTime] }
  async function loadFamiliar() {
    return (await area.get('familiar')).familiar || {};
  }

  function addFamiliar(names, now) {
    return update('familiar', MAX_FAMILIAR, (map) => {
      for (const name of names) if (core.channelKey(name)) map[core.channelKey(name)] = [1, now];
    });
  }

  // { read: time, pool: videos from new channels, topics: words from what you watched }
  async function loadDiscover() {
    const { discover } = await area.get('discover');
    return { read: discover?.read || 0, pool: discover?.pool || [], topics: discover?.topics || [] };
  }

  async function saveDiscover(discover) {
    await area.set({ discover });
  }

  // ---- Your list ----

  async function loadQueue() {
    return queue.normalize((await area.get('queue')).queue);
  }

  // `change` gets the list and returns the new one, or the same one to leave it.
  function updateQueue(change) {
    return locked(async () => {
      const before = await loadQueue();
      const after = change(before);
      if (after !== before) await area.set({ queue: after });
      return after;
    });
  }

  async function clearQueue() {
    await locked(() => area.remove(['queue', 'lastCheck']));
  }

  // Channels whose bell is set to All: { read: time, channels: { id: { name, checked } } }
  async function loadBells() {
    const { bells } = await area.get('bells');
    return { read: bells?.read || 0, channels: bells?.channels || {} };
  }

  function updateBells(change) {
    return locked(async () => {
      const bells = await loadBells();
      change(bells);
      await area.set({ bells });
    });
  }

  async function loadLastCheck() {
    return (await area.get('lastCheck')).lastCheck || 0;
  }

  async function saveLastCheck(time) {
    await area.set({ lastCheck: time });
  }

  root.BetterYT.storage = {
    api, loadSettings, saveSettings, loadHistory, addSeen, addInterest, addWatched, clearHistory,
    changeSettings, loadFamiliar, addFamiliar, loadDiscover, saveDiscover,
    loadQueue, updateQueue, clearQueue, loadBells, updateBells, loadLastCheck, saveLastCheck,
  };
})(globalThis);
