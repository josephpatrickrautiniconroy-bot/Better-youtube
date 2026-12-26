// Everything that depends on how YouTube builds its pages. When YouTube changes
// its layout and videos stop being recognised, this is the file to fix.
(function (root) {
  'use strict';

  const SURFACES = {
    home: {
      matches: () => location.pathname === '/',
      items: 'ytd-browse[page-subtype="home"] ytd-rich-item-renderer',
    },
    sidebar: {
      matches: () => location.pathname === '/watch',
      items: 'ytd-watch-flexy #secondary :is(yt-lockup-view-model, ytd-compact-video-renderer)',
    },
  };

  // Ads, and shelves such as Shorts or Breaking News, are left alone.
  const SKIP_INSIDE = 'ytd-rich-section-renderer, ytd-rich-shelf-renderer, ytd-ad-slot-renderer';
  const SKIP_CONTAINING = 'ytd-ad-slot-renderer';

  const WATCH_LINK = 'a[href^="/watch?"], a[href^="https://www.youtube.com/watch?"]';
  const TITLE = 'h3[title], #video-title';
  const PROGRESS = '[class*="WatchedProgressBarSegment"], ytd-thumbnail-overlay-resume-playback-renderer #progress';
  const OLD_CHANNEL = 'ytd-channel-name #text';
  const CHANNEL_LINK = 'yt-content-metadata-view-model :is(a[href^="/@"], a[href^="/channel/"])';
  // View counts and dates carry an aria-label ("148 thousand views"); names don't.
  const CHANNEL_TEXT = 'yt-content-metadata-view-model [role="text"]:not([aria-label])';

  const LIVE = '.ytBadgeShapeThumbnailLive, ytd-thumbnail-overlay-time-status-renderer[overlay-style="LIVE"]';
  const SHORT = 'ytd-browse[page-subtype="home"] ytm-shorts-lockup-view-model';

  function currentSurface() {
    return Object.keys(SURFACES).find((name) => SURFACES[name].matches()) || null;
  }

  function findItems(surface) {
    return [...document.querySelectorAll(SURFACES[surface].items)]
      .filter((el) => !el.closest(SKIP_INSIDE) && !el.querySelector(SKIP_CONTAINING));
  }

  // Home page cards link the channel name, sidebar cards show it as plain text.
  // For collaborations this is the first channel named.
  function readChannel(el) {
    const name = el.querySelector(OLD_CHANNEL) || el.querySelector(CHANNEL_LINK) || el.querySelector(CHANNEL_TEXT);
    return name?.textContent.trim() || '';
  }

  // Returns null for anything that isn't a video, or hasn't finished loading.
  function readVideo(el) {
    const link = el.querySelector(WATCH_LINK);
    if (!link) return null;
    const params = new URL(link.getAttribute('href'), 'https://www.youtube.com').searchParams;
    const list = params.get('list');
    const id = list ? `list:${list}` : params.get('v');
    const heading = el.querySelector(TITLE);
    const title = (heading?.getAttribute('title') || heading?.textContent || '').trim();
    if (!id || !title) return null;
    return {
      id,
      title,
      isList: Boolean(list),
      channel: readChannel(el),
      progress: parseFloat(el.querySelector(PROGRESS)?.style.width) || 0,
      live: Boolean(el.querySelector(LIVE)),
    };
  }

  // The Shorts YouTube put on the home page.
  function readHomeShorts() {
    return [...document.querySelectorAll(SHORT)].map((el) => {
      const link = el.querySelector('a[title][href^="/shorts/"]');
      return link && {
        id: link.getAttribute('href').split(/[/?]/)[2],
        title: link.title,
        channel: '',
        info: el.querySelector('[class*="MetadataSubhead"]')?.textContent.trim() || '',
        isShort: true,
      };
    }).filter((video) => video?.id);
  }

  // Where the tabs go: just above the videos on the home page.
  function findHomeVideos() {
    return document.querySelector('ytd-browse[page-subtype="home"] ytd-rich-grid-renderer > #contents');
  }

  // The video being watched right now, or null during ads and livestreams.
  function readPlayer(video) {
    if (location.pathname !== '/watch' || !video.closest('#movie_player')) return null;
    if (video.closest('.ad-showing') || !Number.isFinite(video.duration) || !video.duration) return null;
    const id = new URLSearchParams(location.search).get('v');
    return id && { id, percent: (video.currentTime / video.duration) * 100 };
  }

  // ---- For your list ----

  // Any video on any page: home, search, channels, playlists, beside a video.
  const CARD = 'yt-lockup-view-model, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, ' +
    'ytd-playlist-video-renderer, ytd-playlist-panel-video-renderer, ' +
    'better-youtube[data-part="card"]'; // our own, see cards.js
  const THUMBNAIL = 'yt-thumbnail-view-model, ytd-thumbnail';
  const LENGTH = /^\d+(:\d\d)+$/;

  function findCard(el) {
    return el.closest(CARD);
  }

  function findThumbnail(card) {
    return card.shadowRoot?.querySelector('.thumb') || card.querySelector(THUMBNAIL);
  }

  // The clip that plays when you rest the pointer on a video lies on top of its card.
  function isPreview(el) {
    return el instanceof Element && Boolean(el.closest('ytd-video-preview'));
  }

  // Like readVideo, but a video inside a playlist counts as itself.
  function readCard(card) {
    if (card.bytVideo) return card.bytVideo;
    const video = readVideo(card);
    if (!video) return null;
    if (video.isList) {
      if (!card.matches('ytd-playlist-video-renderer, ytd-playlist-panel-video-renderer')) return null;
      video.id = new URL(card.querySelector(WATCH_LINK).getAttribute('href'), 'https://www.youtube.com').searchParams.get('v');
    }
    const length = [...card.querySelectorAll('badge-shape, ytd-thumbnail-overlay-time-status-renderer #text')]
      .map((el) => el.textContent.trim()).find((text) => LENGTH.test(text)) || '';
    return { id: video.id, title: video.title, channel: video.channel, progress: video.progress, length };
  }

  // The video on the watch page. Its title lags behind the address for a moment
  // after switching videos, so ask again rather than keep an early answer.
  function readPlaying() {
    const id = new URLSearchParams(location.search).get('v');
    const title = document.querySelector('ytd-watch-metadata h1')?.textContent.trim();
    if (location.pathname !== '/watch' || !id || !title) return null;
    const channel = document.querySelector('ytd-watch-metadata ytd-channel-name #text')?.textContent.trim() || '';
    const video = document.querySelector('#movie_player video');
    const now = video && readPlayer(video);
    return { id, title, channel, progress: now?.percent || 0, length: now ? root.BetterYT.queue.formatLength(video.duration) : '' };
  }

  // The video this page was loaded with. This is in the page from the start, even
  // in a background tab where YouTube hasn't drawn anything yet.
  function readLoadedPage() {
    const id = new URLSearchParams(location.search).get('v');
    const title = document.querySelector('meta[name="title"]')?.content;
    if (location.pathname !== '/watch' || !id || !title) return null;
    const { formatLength, parseDuration } = root.BetterYT.queue;
    return {
      id,
      title,
      channel: document.querySelector('link[itemprop="name"]')?.getAttribute('content') || '',
      length: formatLength(parseDuration(document.querySelector('meta[itemprop="duration"]')?.content)),
    };
  }

  function findTopBar() {
    return document.querySelector('ytd-masthead #end');
  }

  root.BetterYT.page = {
    currentSurface, findItems, readVideo, readPlayer, readHomeShorts, findHomeVideos,
    findCard, findThumbnail, isPreview, readCard, readPlaying, readLoadedPage, findTopBar,
  };
})(globalThis);
