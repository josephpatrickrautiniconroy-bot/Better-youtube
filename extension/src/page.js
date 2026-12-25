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
  const DETAILS = 'yt-content-metadata-view-model';
  const DETAILS_ROW = '[class*="etadataRow"], [class*="metadata-row"]';
  const DETAILS_TEXT = '[role="text"]';

  function currentSurface() {
    return Object.keys(SURFACES).find((name) => SURFACES[name].matches()) || null;
  }

  function findItems(surface) {
    return [...document.querySelectorAll(SURFACES[surface].items)]
      .filter((el) => !el.closest(SKIP_INSIDE) && !el.querySelector(SKIP_CONTAINING));
  }

  function readChannel(el) {
    const old = el.querySelector(OLD_CHANNEL)?.textContent.trim();
    if (old) return old;
    // New cards: first row is the channel, second is views and date. With only
    // one row there is no channel name. For collaborations, use the first name.
    const rows = el.querySelector(DETAILS)?.querySelectorAll(DETAILS_ROW) || [];
    return rows.length > 1 ? rows[0].querySelector(DETAILS_TEXT)?.textContent.trim() || '' : '';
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
    };
  }

  // The video being watched right now, or null during ads and livestreams.
  function readPlayer(video) {
    if (location.pathname !== '/watch' || !video.closest('#movie_player')) return null;
    if (video.closest('.ad-showing') || !Number.isFinite(video.duration) || !video.duration) return null;
    const id = new URLSearchParams(location.search).get('v');
    return id && { id, percent: (video.currentTime / video.duration) * 100 };
  }

  root.BetterYT.page = { currentSurface, findItems, readVideo, readPlayer };
})(globalThis);
