// Keeps your list up to date: adds half-finished videos, new uploads and what you
// saved to YouTube's own Watch later, and takes out videos you've finished.
(function (root) {
  'use strict';

  const { core, queue, storage, youtube } = root.BetterYT;

  const CHECK_EVERY = 30 * 60 * 1000;
  const CHANNEL_EVERY = 24 * 60 * 60 * 1000;
  const CHANNELS_PER_CHECK = 5; // each one is a full page to load, so they take turns

  function playingId() {
    return location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null;
  }

  async function newVideos(settings, now) {
    const bells = await storage.loadBells();
    const ids = Object.keys(bells.channels);
    if (!ids.length) return [];
    const found = (await youtube.subscriptions())
      .filter((video) => video.channelIds.some((id) => bells.channels[id]))
      // The newest subscriptions are listed first, so a date we can't read is still recent.
      .map((video) => ({ ...video, ageDays: video.ageDays ?? 0 }));

    // That page only goes back a day or two when you follow a lot of channels, so
    // also look at the channels themselves, a few at a time.
    const due = ids.filter((id) => now - bells.channels[id].checked > CHANNEL_EVERY)
      .sort((a, b) => bells.channels[a].checked - bells.channels[b].checked).slice(0, CHANNELS_PER_CHECK);
    for (const id of due) {
      const result = await youtube.channel(id, bells.channels[id].name).catch(() => null);
      if (result && !result.bellOff) found.push(...result.videos);
      await storage.updateBells((current) => {
        if (!current.channels[id]) return;
        if (result?.bellOff) delete current.channels[id];
        else current.channels[id].checked = now;
      });
    }
    const { watched } = await storage.loadHistory();
    const wanted = found.filter((video) => !core.isHiddenChannel(video.channel, settings));
    return queue.pickNew(wanted, watched, settings).sort((a, b) => a.ageDays - b.ageDays);
  }

  // Runs in one tab at a time. Returns what couldn't be read, or null if it didn't run.
  function check(settings, force = false) {
    return navigator.locks.request('better-youtube-check', { ifAvailable: true }, async (lock) => {
      const now = Date.now();
      if (!lock || (!force && now - (await storage.loadLastCheck()) < CHECK_EVERY)) return null;
      await storage.saveLastCheck(now); // first, so a failure isn't retried on every page
      const problems = [];
      const attempt = async (name, work) => {
        try {
          await work();
        } catch (error) {
          problems.push(error instanceof youtube.SignedOut ? 'signed-out' : name);
        }
      };

      if (settings.addYouTubeSaved) {
        await attempt('your YouTube Watch later', async () => {
          const videos = await youtube.watchLater();
          await storage.updateQueue((list) => queue.addAutomatically(list, videos, 'saved', Infinity, now));
        });
      }
      await attempt('your YouTube history', async () => {
        const videos = await youtube.history();
        const { watched } = await storage.loadHistory();
        await storage.updateQueue((list) => queue.syncHistory(list, videos, watched, playingId(), settings, now));
      });
      if (settings.addNew) {
        await attempt('new videos from your channels', async () => {
          const videos = await newVideos(settings, now);
          await storage.updateQueue((list) =>
            queue.addAutomatically(list, videos.filter((v) => v.id !== playingId()), 'new', settings.newKeep, now));
        });
      }
      return problems;
    });
  }

  // Scrolls YouTube's list of subscriptions to the end, then remembers the
  // channels whose bell is set to All.
  async function readBells(onProgress) {
    const read = () => new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ total: 0, channels: [] }), 3000);
      document.addEventListener('better-youtube-bells', (event) => {
        clearTimeout(timer);
        resolve(JSON.parse(event.detail));
      }, { once: true });
      document.dispatchEvent(new CustomEvent('better-youtube-read-bells'));
    });
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    let result = { total: 0, channels: [] };
    let quiet = 0;
    while (quiet < 8) {
      scrollTo(0, document.documentElement.scrollHeight);
      await wait(700);
      const next = await read();
      const more = document.querySelector('ytd-browse ytd-continuation-item-renderer');
      if (next.total > result.total) quiet = 0;
      else quiet += more || !next.total ? 1 : 4; // nothing left to load: only double-check
      result = next;
      onProgress(result.total);
    }
    if (!result.total) return null;
    const channels = result.channels.filter((c) => youtube.CHANNEL_ID.test(c.id));
    await storage.updateBells((bells) => {
      const before = bells.channels;
      bells.channels = Object.fromEntries(channels.map((c) =>
        [c.id, { name: String(c.name), checked: before[c.id]?.checked || 0 }]));
      bells.read = Date.now();
    });
    return channels.length;
  }

  root.BetterYT.watchLater = { check, readBells, playingId };
})(globalThis);
