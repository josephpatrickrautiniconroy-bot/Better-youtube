// Settings and viewing history, kept in the browser's own extension storage.
// Nothing here is ever sent anywhere.
(function (root) {
  'use strict';

  const { core } = root.BetterYT;
  const api = root.browser ?? root.chrome;
  const area = api.storage.local;

  const SEEN_GAP = 30 * 60 * 1000; // reloading the page twice doesn't count as seeing a video twice
  const MAX_SEEN = 5000;
  const MAX_WATCHED = 20000;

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
  function update(key, max, change) {
    return navigator.locks.request('better-youtube-history', async () => {
      const map = (await area.get(key))[key] || {};
      change(map);
      await area.set({ [key]: core.pruneHistory(map, max) });
    });
  }

  function addSeen(ids, now) {
    return update('seen', MAX_SEEN, (map) => {
      for (const id of ids) {
        const [count, last] = map[id] || [0, 0];
        if (now - last >= SEEN_GAP) map[id] = [count + 1, now];
      }
    });
  }

  function addWatched(id, percent, now) {
    return update('watched', MAX_WATCHED, (map) => {
      map[id] = [Math.max(percent, map[id]?.[0] || 0), now];
    });
  }

  async function clearHistory() {
    await area.remove(['seen', 'watched']);
  }

  root.BetterYT.storage = {
    api, loadSettings, saveSettings, loadHistory, addSeen, addWatched, clearHistory,
  };
})(globalThis);
