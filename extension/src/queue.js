// The rules for your list: what goes in, what comes out, and in which order.
// No browser or page access in here, so it can be tested with plain Node
// (see tests/queue.test.js).
//
// A list is { items, dismissed }.
//   items:     [{ id, title, channel, length, progress, source, added, done }], in the order shown
//   dismissed: { id: [1, time] }, videos that must not be added automatically again
(function (root) {
  'use strict';

  const core = root.BetterYT?.core || require('./core.js');

  const DAY = 24 * 60 * 60 * 1000;
  const SOURCES = ['saved', 'opened', 'unfinished', 'new'];
  const MAX_DISMISSED = 5000;
  const MIN_UNFINISHED_SECONDS = 60; // half of a 40-second clip isn't worth coming back to

  const VIDEO_ID = /^[\w-]{11}$/;

  function normalize(raw) {
    return {
      items: Array.isArray(raw?.items) ? raw.items.filter((i) => i && i.id && SOURCES.includes(i.source)) : [],
      dismissed: raw?.dismissed && typeof raw.dismissed === 'object' ? raw.dismissed : {},
    };
  }

  function has(list, id) {
    return list.items.some((item) => item.id === id);
  }

  function dismiss(list, ids, now) {
    const dismissed = { ...list.dismissed };
    for (const id of ids) dismissed[id] = [1, now];
    return core.pruneHistory(dismissed, MAX_DISMISSED);
  }

  // Puts videos at the top, keeping the order they were given in.
  function insert(list, videos, source, now) {
    const fresh = videos.map((video, i) => ({
      id: video.id,
      title: video.title,
      channel: video.channel || '',
      length: video.length || '',
      progress: Math.round(video.progress || 0),
      source,
      added: now - i, // so the first one counts as the newest
    }));
    return { ...list, items: [...fresh, ...list.items] };
  }

  // You pressed "add". This wins over having removed the video before.
  function save(list, video, now) {
    const { [video.id]: _, ...dismissed } = list.dismissed;
    if (has(list, video.id)) {
      return { items: list.items.map((i) => (i.id === video.id ? { ...i, source: 'saved', done: false } : i)), dismissed };
    }
    return insert({ items: list.items, dismissed }, [video], 'saved', now);
  }

  // Added without you asking: skips anything already here or removed before,
  // and lets the oldest go once there are more than `keep` from this source.
  function addAutomatically(list, videos, source, keep, now) {
    const taken = new Set(list.items.map((i) => i.id));
    const wanted = [];
    for (const video of videos) {
      if (taken.has(video.id) || list.dismissed[video.id] || !video.title) continue;
      taken.add(video.id);
      wanted.push(video);
    }
    if (!wanted.length) return list;
    const added = insert(list, wanted, source, now);
    const extra = added.items.filter((i) => i.source === source).sort((a, b) => b.added - a.added).slice(keep);
    if (!extra.length) return added;
    const drop = new Set(extra.map((i) => i.id));
    return { items: added.items.filter((i) => !drop.has(i.id)), dismissed: dismiss(added, drop, now) };
  }

  // You opened it in a new tab. That's a choice too, so it can come back after
  // being removed, but unlike saved ones there's a limit on how many are kept.
  function addOpened(list, video, keep, now) {
    if (has(list, video.id)) return list;
    const { [video.id]: _, ...dismissed } = list.dismissed;
    return addAutomatically({ ...list, dismissed }, [video], 'opened', keep, now);
  }

  function remove(list, id, now) {
    return { items: list.items.filter((i) => i.id !== id), dismissed: dismiss(list, [id], now) };
  }

  // Undo of remove.
  function restore(list, item, index) {
    if (has(list, item.id)) return list;
    const { [item.id]: _, ...dismissed } = list.dismissed;
    return { items: list.items.toSpliced(index, 0, item), dismissed };
  }

  // Moves a video to just before another one, or to the end when `beforeId` is null.
  function move(list, id, beforeId) {
    const item = list.items.find((i) => i.id === id);
    if (!item || id === beforeId) return list;
    const items = list.items.filter((i) => i.id !== id);
    const at = beforeId ? items.findIndex((i) => i.id === beforeId) : items.length;
    items.splice(at < 0 ? items.length : at, 0, item);
    return { ...list, items };
  }

  function neighbours(list, id) {
    const at = list.items.findIndex((i) => i.id === id);
    return {
      previous: at > 0 ? list.items[at - 1] : null,
      next: at >= 0 ? list.items[at + 1] || null : list.items[0] || null,
    };
  }

  function seconds(length) {
    return String(length || '').split(':').reduce((total, part) => total * 60 + (Number(part) || 0), 0);
  }

  function formatLength(total) {
    const s = Math.round(total);
    if (!Number.isFinite(s) || s <= 0) return '';
    const pad = (n) => String(n).padStart(2, '0');
    const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)];
    return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
  }

  // "PT1H2M5S" to seconds.
  function parseDuration(text) {
    const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(text || '');
    return match ? (match[1] || 0) * 3600 + (match[2] || 0) * 60 + Number(match[3] || 0) : 0;
  }

  function isUnfinished(video, settings) {
    return video.progress >= settings.unfinishedMin && video.progress < settings.finishedPercent &&
      seconds(video.length) >= MIN_UNFINISHED_SECONDS;
  }

  // How far you've got in a video that is playing now. Finished ones are only
  // marked here, so the list doesn't change under you while the video still runs.
  function noteProgress(list, id, percent, settings) {
    if (!has(list, id)) return list;
    const done = settings.removeFinished && percent >= settings.finishedPercent;
    return { ...list, items: list.items.map((i) => (i.id === id ? { ...i, progress: Math.round(percent), done } : i)) };
  }

  function clearFinished(list, playingId, now) {
    const gone = list.items.filter((i) => i.done && i.id !== playingId).map((i) => i.id);
    if (!gone.length) return list;
    return { items: list.items.filter((i) => !gone.includes(i.id)), dismissed: dismiss(list, gone, now) };
  }

  /**
   * Bring the list up to date with your YouTube history, newest first.
   * watched is the extension's own record, which is ahead of YouTube's right after
   * a video ends. playingId is left alone: you're still watching it.
   */
  function syncHistory(list, history, watched, playingId, settings, now) {
    const seen = new Map();
    for (const video of history) if (!seen.has(video.id)) seen.set(video.id, video);

    const items = list.items.map((item) => {
      const video = seen.get(item.id);
      if (!video || item.id === playingId) return item;
      // A video you saved or opened after finishing it is one you want to see again, so it stays.
      const rewatch = (item.source === 'saved' || item.source === 'opened') && (!item.progress || item.progress >= settings.finishedPercent);
      const done = item.done || (settings.removeFinished && !rewatch && video.progress >= settings.finishedPercent);
      return { ...item, progress: video.progress, length: item.length || video.length, done };
    });
    const updated = clearFinished({ ...list, items }, playingId, now);
    if (!settings.addUnfinished) return updated;

    const unfinished = [...seen.values()].filter((video) =>
      video.id !== playingId && isUnfinished(video, settings) &&
      !((watched[video.id]?.[0] || 0) >= settings.finishedPercent));
    return addAutomatically(updated, unfinished, 'unfinished', settings.unfinishedKeep, now);
  }

  // Which of these uploads are new enough, finished processing, and not watched yet?
  // Livestreams and premieres have no length until they're over, so they wait.
  function pickNew(videos, watched, settings) {
    return videos.filter((video) => VIDEO_ID.test(video.id) && video.length && video.ageDays !== null &&
      video.ageDays <= settings.newDays && !(video.progress >= settings.finishedPercent) &&
      !((watched[video.id]?.[0] || 0) >= settings.finishedPercent));
  }

  // "2d ago", "5mo ago", "Streamed 3 weeks ago" to days. YouTube gives no exact
  // date, and only the English wording is understood; anything else is null.
  function parseAge(text) {
    const match = /(\d+)\s*(seconds?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|wks?|w|months?|mo|years?|yrs?|y)\s+ago/i.exec(text || '');
    if (!match) return null;
    const unit = match[2].toLowerCase();
    const days = /^mo/.test(unit) ? 30 : unit[0] === 'y' ? 365 : unit[0] === 'w' ? 7 : unit[0] === 'd' ? 1
      : unit[0] === 'h' ? 1 / 24 : 1 / 1440;
    return Number(match[1]) * days;
  }

  const api = {
    DAY, VIDEO_ID, normalize, has, save, addAutomatically, addOpened, remove, restore, move, neighbours, formatLength, parseDuration,
    isUnfinished, noteProgress, clearFinished, syncHistory, pickNew, parseAge,
  };
  root.BetterYT = Object.assign(root.BetterYT || {}, { queue: api });
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
