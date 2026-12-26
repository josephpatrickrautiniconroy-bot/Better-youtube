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
      live: findAll(lockup.contentImage, 'badgeStyle').includes('THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE'),
      info: texts.slice(named ? 1 : 0).filter(Boolean).join(' · '),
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

  const runs = (text) => text?.simpleText || text?.runs?.map((r) => r.text).join('') || '';

  // Search results and YouTube's page of live videos.
  function readResult(item) {
    const badges = [...findAll(item.badges, 'style'), ...findAll(item.thumbnailOverlays, 'style')];
    return {
      id: item.videoId,
      title: runs(item.title),
      channel: runs(item.ownerText || item.shortBylineText),
      channelIds: [...new Set(findAll(item.ownerText, 'browseId'))].filter((id) => CHANNEL_ID.test(id)),
      length: runs(item.lengthText),
      progress: 0,
      live: badges.some((style) => style === 'LIVE' || style === 'BADGE_STYLE_TYPE_LIVE_NOW'),
      isShort: findAll(item.navigationEndpoint, 'url').some((url) => String(url).startsWith('/shorts/')),
      info: [runs(item.shortViewCountText), runs(item.publishedTimeText)].filter(Boolean).join(' · '),
    };
  }

  const isVideo = (video) => video && queue.VIDEO_ID.test(video.id) && video.title;

  function readResults(data) {
    return findAll(data.contents, 'videoRenderer').map(readResult).filter(isVideo);
  }

  // Shorts don't say which channel they're from.
  function readShorts(data) {
    return findAll(data.contents, 'shortsLockupViewModel').map((item) => ({
      id: findAll(item.onTap, 'videoId')[0],
      title: item.overlayMetadata?.primaryText?.content || '',
      channel: '',
      info: item.overlayMetadata?.secondaryText?.content ||
        findAll(item.overlayMetadata?.secondRow, 'content').join(' · '),
      image: findAll(item.thumbnailViewModel, 'url')[0] || '',
      isShort: true,
    })).filter(isVideo);
  }

  function readVideos(data) {
    return [
      ...findAll(data.contents, 'playlistVideoRenderer').map(readPlaylistItem),
      ...findAll(data.contents, 'lockupViewModel').map(readLockup),
    ].filter(isVideo);
  }

  class SignedOut extends Error {}

  async function load(path, signedIn = true) {
    const response = await fetch(path, { credentials: signedIn ? 'same-origin' : 'omit' });
    if (!response.ok) throw new Error(`YouTube answered ${response.status}`);
    const html = await response.text();
    if (signedIn && html.includes('"LOGGED_IN":false')) throw new SignedOut();
    return html;
  }

  const videosAt = async (path) => readVideos(pageData(await load(path)));

  const history = () => videosAt('/feed/history');
  const subscriptions = () => videosAt('/feed/subscriptions');
  const watchLater = () => videosAt('/playlist?list=WL');

  const subscribedShorts = async () => readShorts(pageData(await load('/feed/subscriptions/shorts')));

  // The first screen of the channels you follow.
  const subscribedChannels = async () =>
    findAll(pageData(await load('/feed/channels')).contents, 'channelRenderer').map((c) => runs(c.title)).filter(Boolean);

  // Searches are made signed out, so they don't end up in your search history.
  const FILTERS = { video: 'EgIQAQ==', short: 'EgIQCQ==', live: 'EgJAAQ==' };
  async function search(words, kind) {
    const query = new URLSearchParams({ search_query: words, sp: FILTERS[kind] });
    const data = pageData(await load(`/results?${query}`, false));
    return kind === 'short' ? readShorts(data) : readResults(data);
  }

  const LIVE_PAGE = '/channel/UC4R8DWoMoI7CAwX8_LjQHig';
  const liveNow = async () => readResults(pageData(await load(LIVE_PAGE, false))).filter((video) => video.live);

  // Latest uploads from one channel, and whether its bell is still set to All.
  async function channel(id, name) {
    const html = await load(`/channel/${encodeURIComponent(id)}/videos`);
    const states = new Set(html.match(/SUBSCRIPTION_NOTIFICATION_STATE_[A-Z]+/g));
    return {
      videos: readVideos(pageData(html)).map((v) => ({ ...v, channel: v.channel || name, channelIds: [id] })),
      bellOff: states.size > 0 && !states.has('SUBSCRIPTION_NOTIFICATION_STATE_ALL'),
    };
  }

  root.BetterYT.youtube = { history, subscriptions, watchLater, channel, subscribedShorts, subscribedChannels, search, liveNow,
    SignedOut, CHANNEL_ID, pageData, readVideos, readResults, readShorts };
  if (typeof module !== 'undefined') module.exports = root.BetterYT.youtube;
})(globalThis);
