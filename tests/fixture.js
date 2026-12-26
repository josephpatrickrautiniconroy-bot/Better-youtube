'use strict';
// A stand-in for YouTube, using the card markup youtube.com served in December 2026.

const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

// Home cards put everything on one row with a linked channel name. Sidebar cards,
// and home cards for collaborations, show the name as plain text.
function details({ channel, collab }, surface) {
  const stats = '<span class="ytContentMetadataViewModelMetadataText" role="text" aria-label="148 thousand views">148K</span>' +
    '<span class="ytContentMetadataViewModelMetadataText" role="text" aria-label="2 days ago">2d ago</span>';
  const row = (content) => `<div class="ytContentMetadataViewModelMetadataRow" role="group">${content}</div>`;
  const plain = `<span role="text">${escape(channel)}</span>${collab ? `<span role="text">and ${escape(collab)}</span>` : ''}`;
  if (surface === 'sidebar') return row(plain) + row(stats);
  return row((collab ? plain : `<span><span><a href="/@${encodeURIComponent(channel)}">${escape(channel)}</a></span></span>`) + stats);
}

function card(video, surface) {
  const { id, title, list, progress, live } = video;
  const href = `/watch?v=${id}${list ? `&amp;list=${list}` : ''}`;
  const bar = progress
    ? `<yt-thumbnail-overlay-progress-bar-view-model><div class="ytThumbnailOverlayProgressBarHostWatchedProgressBar">
       <div class="ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment" style="width: ${progress}%;"></div></div></yt-thumbnail-overlay-progress-bar-view-model>` : '';
  return `<yt-lockup-view-model class="ytLockupViewModelWrapper"><div class="ytLockupViewModelHost">
    <a href="${href}" class="ytLockupViewModelContentImage" tabindex="-1" aria-hidden="true">
      <yt-thumbnail-view-model style="display:block;height:140px;background:#567">${bar}${live ? '<badge-shape class="ytBadgeShapeThumbnailLive">LIVE</badge-shape>' : ''}</yt-thumbnail-view-model></a>
    <yt-lockup-metadata-view-model>
      <h3 class="ytLockupMetadataViewModelHeadingReset" title="${escape(title)}">
        <a href="${href}" class="ytLockupMetadataViewModelTitle"><span role="text">${escape(title)}</span></a></h3>
      <yt-content-metadata-view-model class="ytContentMetadataViewModelHost">
        ${details(video, surface)}
      </yt-content-metadata-view-model>
    </yt-lockup-metadata-view-model></div></yt-lockup-view-model>`;
}

const item = (video) => `<ytd-rich-item-renderer id="card-${video.id}">${card(video, 'home')}</ytd-rich-item-renderer>`;

const MASTHEAD = '<ytd-masthead style="display:flex;justify-content:flex-end;height:56px"><div id="end" style="display:flex;align-items:center"><div id="buttons"></div></div></ytd-masthead>';

const STYLE = `<style>
  ytd-rich-item-renderer, yt-lockup-view-model { display: block; }
  ytd-rich-item-renderer { width: 240px; margin: 8px; }
  #contents { display: flex; flex-wrap: wrap; }
</style>`;

function homePage(videos) {
  return `<!doctype html><title>YouTube</title>${STYLE}${MASTHEAD}
    <ytd-app><ytd-browse page-subtype="home"><ytd-rich-grid-renderer><div id="contents">
      <ytd-rich-item-renderer id="card-ad"><ytd-ad-slot-renderer><a href="/watch?v=ad">Ad</a><h3 title="Ad">Ad</h3></ytd-ad-slot-renderer></ytd-rich-item-renderer>
      ${videos.map(item).join('')}
    </div></ytd-rich-grid-renderer></ytd-browse></ytd-app>`;
}

function watchPage(videos) {
  return `<!doctype html><title>Watch</title><meta name="title" content="Half watched"><link itemprop="name" content="Someone"><meta itemprop="duration" content="PT1M40S">${STYLE}${MASTHEAD}
    <ytd-watch-flexy><div id="movie_player"><video></video></div>
    <ytd-watch-metadata><h1>Half watched</h1><ytd-channel-name><span id="text">Someone</span></ytd-channel-name></ytd-watch-metadata>
    <div id="secondary">${videos.map((video) => card(video, 'sidebar')).join('')}</div></ytd-watch-flexy>`;
}

// A watch page with a stand-in player that notes what it's asked to do.
function playerPage() {
  return `<!doctype html><html light><head><title>Half watched - YouTube</title>
    <style>body { margin: 0 } ytd-player, ytd-watch-flexy, #below > *, #related, ytd-comments, ytd-playlist-panel-video-renderer { display: block }
      ytd-player { position: relative; width: 800px; height: 450px } #movie_player { position: relative; width: 100%; height: 100%; overflow: hidden }
      video { position: absolute; width: 800px; height: 450px; left: 0; top: 0 } .ytp-chrome-bottom { position: absolute; bottom: 0; left: 12px; width: 776px }
      #comments { height: 3000px }</style></head><body>${MASTHEAD}
    <input id="search">
    <ytd-watch-flexy><ytd-player><div id="movie_player"><div class="html5-video-container"><video autoplay></video></div>
      <div class="ytp-chrome-bottom"><button id="play">Play</button><button class="ytp-next-button">Next</button><button class="ytp-size-button">Size</button><button><div class="ytp-autonav-toggle-button" aria-checked="true">Auto</div></button></div></div></ytd-player>
    <div id="below"><ytd-watch-metadata><h1 id="title">Half watched</h1></ytd-watch-metadata><ytd-comments id="comments">Comments</ytd-comments></div>
    <div id="secondary"><ytd-playlist-panel-renderer><div id="items">
      ${['one', 'two', 'three'].map((id) => `<ytd-playlist-panel-video-renderer ${id === 'two' ? 'selected' : ''}><a data-id="${id}" href="/watch?v=${id}&amp;list=PL1">${id}</a></ytd-playlist-panel-video-renderer>`).join('')}
      </div></ytd-playlist-panel-renderer><div id="related">Related</div></div></ytd-watch-flexy>
    <script>
      const player = document.querySelector('#movie_player');
      const video = document.querySelector('video');
      window.calls = [];
      window.clicked = [];
      player.classList.toggle('ad-showing', location.search.includes('ad=1'));
      player.setVolume = (v) => { calls.push(['volume', v]); video.volume = v / 100; };
      player.setPlaybackRate = (v) => { video.playbackRate = v; };
      player.getAvailableQualityLevels = () => ['hd1080', 'hd720', 'large', 'auto'];
      player.setPlaybackQualityRange = (v) => calls.push(['quality', v]);
      document.querySelector('#play').onclick = () => video.play();
      document.querySelector('.ytp-size-button').onclick = () => document.querySelector('ytd-watch-flexy').toggleAttribute('theater');
      document.querySelector('.ytp-autonav-toggle-button').onclick = (e) => { e.target.ariaChecked = String(e.target.ariaChecked !== 'true'); };
      for (const a of document.querySelectorAll('[data-id]')) a.onclick = (e) => { e.preventDefault(); clicked.push(a.dataset.id); };
      // Recorded clips don't say how long they are until the end has been read.
      fetch('/clip.webm').then((r) => r.blob()).then(async (blob) => {
        const url = URL.createObjectURL(blob);
        const probe = document.createElement('video');
        probe.src = url;
        probe.currentTime = 1e6;
        await new Promise((done) => { probe.onseeked = done; });
        Object.defineProperty(video, 'duration', { get: () => probe.duration });
        video.src = url;
      });
    </script></body></html>`;
}

// The data YouTube puts in its own pages, cut down to the parts the extension reads.

const withData = (contents, body = '') =>
  `<!doctype html><title>YouTube</title><script>var ytInitialData = ${JSON.stringify({ contents })};</script>${MASTHEAD}${body}`;

function lockup({ id, title, channel, channelId, length, progress, age }) {
  const text = (content) => ({ text: { content } });
  return {
    lockupViewModel: {
      contentId: id,
      contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
      contentImage: { thumbnailViewModel: { overlays: [{ thumbnailBottomOverlayViewModel: {
        badges: [{ thumbnailBadgeViewModel: { text: length || 'LIVE' } }],
        ...(progress ? { progressBar: { thumbnailOverlayProgressBarViewModel: { startPercent: progress } } } : {}),
      } }] } },
      metadata: { lockupMetadataViewModel: {
        title: { content: title },
        image: { browseEndpoint: { browseId: channelId } },
        metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [
          text(channel), { leadingIcon: { name: 'PLAY_ARROW_OUTLINED' }, ...text('36K') }, ...(age ? [text(age)] : []),
        ] }] } },
      } },
    },
  };
}

const historyPage = (videos) => withData(videos.map(lockup));
const uploadsPage = historyPage;
const savedPage = (videos) => withData(videos.map(({ id, title, channel, length }) => ({
  playlistVideoRenderer: {
    videoId: id, isPlayable: true, title: { runs: [{ text: title }] },
    shortBylineText: { runs: [{ text: channel }] }, lengthText: { simpleText: length },
  },
})));

// The list of subscriptions loads more rows as you reach the end.
function channelsPage(channels) {
  const rows = channels.map(({ id, name, bell }) => ({
    channelId: id, title: { simpleText: name },
    subscribeButton: { subscribeButtonRenderer: { notificationPreferenceButton: { subscriptionNotificationToggleButtonRenderer: { currentStateId: bell } } } },
  }));
  return `<!doctype html><title>Channels</title>${MASTHEAD}
    <ytd-browse><div id="rows"></div><ytd-continuation-item-renderer></ytd-continuation-item-renderer></ytd-browse>
    <script>
      const rows = ${JSON.stringify(rows)};
      const more = () => {
        for (const data of rows.splice(0, 2)) {
          const el = document.createElement('ytd-channel-renderer');
          el.style.cssText = 'display:block;height:900px';
          el.data = data;
          document.querySelector('#rows').append(el);
        }
        if (!rows.length) document.querySelector('ytd-continuation-item-renderer')?.remove();
      };
      more();
      addEventListener('scroll', () => setTimeout(more, 300));
    </script>`;
}

const resultsPage = (videos) => withData(videos.map(({ id, title, channel, length, live, short }) => ({
  videoRenderer: {
    videoId: id, title: { runs: [{ text: title }] }, ownerText: { runs: [{ text: channel }] },
    ...(length ? { lengthText: { simpleText: length } } : {}),
    ...(live ? { badges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_LIVE_NOW', label: 'LIVE' } }] }
      : { shortViewCountText: { simpleText: '41K' }, publishedTimeText: { simpleText: '5mo ago' } }),
    navigationEndpoint: { commandMetadata: { webCommandMetadata: { url: short ? `/shorts/${id}` : `/watch?v=${id}` } } },
  },
})));

const shortsPage = (videos) => withData(videos.map(({ id, title }) => ({
  shortsLockupViewModel: {
    onTap: { innertubeCommand: { reelWatchEndpoint: { videoId: id } } },
    overlayMetadata: { primaryText: { content: title }, secondRow: { metadataParts: [{ text: { content: '13K views' } }] } },
    thumbnailViewModel: { thumbnailViewModel: { image: { sources: [{ url: 'https://i.ytimg.com/vi/x/oar2.jpg' }] } } },
  },
})));

const followedPage = (names) => withData(names.map((name) => ({ channelRenderer: { title: { simpleText: name } } })));

module.exports = { resultsPage, shortsPage, followedPage, homePage, watchPage, playerPage, item, historyPage, uploadsPage, savedPage, channelsPage };
