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
  const { id, title, list, progress } = video;
  const href = `/watch?v=${id}${list ? `&amp;list=${list}` : ''}`;
  const bar = progress
    ? `<yt-thumbnail-overlay-progress-bar-view-model><div class="ytThumbnailOverlayProgressBarHostWatchedProgressBar">
       <div class="ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment" style="width: ${progress}%;"></div></div></yt-thumbnail-overlay-progress-bar-view-model>` : '';
  return `<yt-lockup-view-model class="ytLockupViewModelWrapper"><div class="ytLockupViewModelHost">
    <a href="${href}" class="ytLockupViewModelContentImage" tabindex="-1" aria-hidden="true">
      <yt-thumbnail-view-model style="display:block;height:140px;background:#567">${bar}</yt-thumbnail-view-model></a>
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

module.exports = { homePage, watchPage, item, historyPage, uploadsPage, savedPage, channelsPage };
