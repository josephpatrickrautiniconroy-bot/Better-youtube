// Reads your history, subscriptions and Watch later from YouTube, using the same
// pages you can open yourself. It only reads: nothing in your account changes.
// Fix this file if videos stop being added automatically.
(function (root) {
  'use strict';

  const queue = root.BetterYT?.queue || require('./queue.js');

  const LENGTH = /^\d+(:\d\d)+$/;
  const CHANNEL_ID = /^UC[\w-]{22}$/;

  // Every value stored under `key`, however deep. YouTube moves things around a
  // lot, so this survives more changes than fixed paths would.
  function findAll(node, key, found = []) {
    if (node && typeof node === 'object') {
      for (const [name, value] of Object.entries(node)) {
        if (name === key) found.push(value);
        findAll(value, key, found);
      }
    }
    return found;
  }

  function pageData(html) {
    const match = /var ytInitialData = (\{.*?\});<\/script>/s.exec(html);
    if (!match) throw new Error('No data on the page');
    return JSON.parse(match[1]);
  }

  function readLockup(lockup) {
    if (lockup.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') return null;
    const about = lockup.metadata?.lockupMetadataViewModel;
    const parts = findAll(about?.metadata, 'metadataParts').flat();
    const texts = parts.map((part) => part?.text?.content || '');
    const named = parts.length && !parts[0].leadingIcon; // channel pages start with the view count instead
    return {
      id: lockup.contentId,
      title: about?.title?.content || '',
      channel: named ? texts[0] : '',
      channelIds: [...new Set(findAll(about, 'browseId'))].filter((id) => CHANNEL_ID.test(id)),
      length: findAll(lockup.contentImage, 'thumbnailBadgeViewModel').map((b) => b.text).find((t) => LENGTH.test(t)) || '',
      progress: findAll(lockup.contentImage, 'startPercent')[0] || 0,
      ageDays: texts.map(queue.parseAge).find((age) => age !== null) ?? null,
    };
  }

  function readPlaylistItem(item) {
    if (item.isPlayable === false) return null; // deleted or private
    return {
      id: item.videoId,
      title: item.title?.runs?.map((r) => r.text).join('') || item.title?.simpleText || '',
      channel: item.shortBylineText?.runs?.[0]?.text || '',
      channelIds: [],
      length: item.lengthText?.simpleText || '',
      progress: findAll(item.thumbnailOverlays, 'percentDurationWatched')[0] || 0,
      ageDays: null,
    };
  }

  function readVideos(data) {
    return [
      ...findAll(data.contents, 'playlistVideoRenderer').map(readPlaylistItem),
      ...findAll(data.contents, 'lockupViewModel').map(readLockup),
    ].filter((video) => video && queue.VIDEO_ID.test(video.id) && video.title);
  }

  class SignedOut extends Error {}

  async function load(path) {
    const response = await fetch(path, { credentials: 'same-origin' });
    if (!response.ok) throw new Error(`YouTube answered ${response.status}`);
    const html = await response.text();
    if (html.includes('"LOGGED_IN":false')) throw new SignedOut();
    return html;
  }

  const videosAt = async (path) => readVideos(pageData(await load(path)));

  const history = () => videosAt('/feed/history');
  const subscriptions = () => videosAt('/feed/subscriptions');
  const watchLater = () => videosAt('/playlist?list=WL');

  // Latest uploads from one channel, and whether its bell is still set to All.
  async function channel(id, name) {
    const html = await load(`/channel/${encodeURIComponent(id)}/videos`);
    const states = new Set(html.match(/SUBSCRIPTION_NOTIFICATION_STATE_[A-Z]+/g));
    return {
      videos: readVideos(pageData(html)).map((v) => ({ ...v, channel: v.channel || name, channelIds: [id] })),
      bellOff: states.size > 0 && !states.has('SUBSCRIPTION_NOTIFICATION_STATE_ALL'),
    };
  }

  root.BetterYT.youtube = { history, subscriptions, watchLater, channel, SignedOut, CHANNEL_ID, pageData, readVideos };
  if (typeof module !== 'undefined') module.exports = root.BetterYT.youtube;
})(globalThis);
