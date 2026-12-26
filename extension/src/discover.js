// Finds videos from channels you don't watch yet, for the home page. It takes words
// from videos you watched recently, searches YouTube for them, and keeps what comes
// from other channels.
(function (root) {
  'use strict';

  const { storage, youtube } = root.BetterYT || {};
  const core = root.BetterYT?.core || require('./core.js');

  const CHECK_EVERY = 6 * 60 * 60 * 1000;
  const RETRY_EVERY = 30 * 60 * 1000; // when it found little
  const RECENT = 40; // how far back in your history to look
  const TOPICS = 24;
  const SEARCHES = 6; // each one is a full page to load
  const PER_SEARCH = 8;
  const POOL = 80;
  const WORDS = 3;

  function shuffle(list) {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  // What to search for: a few notable words from the title of each video.
  function topicsFrom(videos, settings) {
    const searches = videos.slice(0, RECENT).filter((video) => !video.live)
      .map(({ title }) => [...core.topicsOf({ title, channel: '' }, { ...settings, topicGroups: [] }).values()].slice(0, WORDS).join(' '));
    return [...new Set(searches)].filter(Boolean);
  }

  // Takes turns between searches, with one video per channel.
  function pick(results, familiar, settings) {
    const channels = new Set();
    const lists = results.map((videos) => {
      const kept = [];
      for (const video of videos) {
        const key = core.channelKey(video.channel);
        if (kept.length >= PER_SEARCH) break;
        if (!key || video.live || video.isShort || familiar.has(key) || channels.has(key)) continue;
        if (core.isHiddenChannel(video.channel, settings)) continue;
        channels.add(key);
        kept.push(video);
      }
      return kept;
    });
    return Array.from({ length: PER_SEARCH }, (_, i) => lists.map((list) => list[i])).flat().filter(Boolean);
  }

  async function load() {
    const [{ pool, topics }, familiar] = await Promise.all([storage.loadDiscover(), storage.loadFamiliar()]);
    const known = new Set(Object.keys(familiar));
    return { pool: pool.filter((video) => !known.has(core.channelKey(video.channel))), topics, familiar: known };
  }

  // Runs in one tab at a time. Returns true if it found something.
  function check(settings) {
    if (!settings.enabled || document.hidden) return false;
    if (!(settings.onHome && settings.mixNew) && !settings.shortsTab && !settings.liveTab) return false;
    return navigator.locks.request('better-youtube-discover', { ifAvailable: true }, async (lock) => {
      const now = Date.now();
      const before = await storage.loadDiscover();
      const wait = before.pool.length < POOL / 4 ? RETRY_EVERY : CHECK_EVERY;
      if (!lock || now - before.read < wait) return false;
      await storage.saveDiscover({ ...before, read: now }); // first, so a failure isn't retried on every page

      const orNothing = (promise) => promise.catch(() => []);
      const [watched, followed, names] = await Promise.all([
        orNothing(youtube.history()), orNothing(youtube.subscriptions()), orNothing(youtube.subscribedChannels()),
      ]);
      const bells = Object.values((await storage.loadBells()).channels).map((channel) => channel.name);
      await storage.addFamiliar([...watched, ...followed].map((video) => video.channel).concat(names, bells), now);

      const topics = shuffle(topicsFrom(watched, settings)).slice(0, TOPICS);
      const familiar = new Set(Object.keys(await storage.loadFamiliar()));
      const results = [];
      if (settings.onHome && settings.mixNew) {
        for (const topic of topics.slice(0, SEARCHES)) results.push(await orNothing(youtube.search(topic, 'video')));
      }
      const pool = pick(results, familiar, settings);
      const kept = new Set(pool.map((video) => core.channelKey(video.channel)));
      const older = before.pool.filter((video) => {
        const key = core.channelKey(video.channel);
        return !familiar.has(key) && !kept.has(key);
      });
      await storage.saveDiscover({
        read: now,
        pool: [...pool, ...older].slice(0, POOL),
        topics: topics.length ? topics : before.topics,
      });
      return pool.length > 0;
    });
  }

  root.BetterYT.discover = { load, check, topicsFrom, pick };
  if (typeof module !== 'undefined') module.exports = root.BetterYT.discover;
})(globalThis);
