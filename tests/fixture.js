'use strict';
// A stand-in for YouTube, using the card markup youtube.com served in December 2026.

const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function card({ id, title, channel, list, progress }) {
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
        <div class="ytContentMetadataViewModelMetadataRow" role="group"><span class="ytContentMetadataViewModelMetadataText" role="text">${escape(channel)}</span></div>
        <div class="ytContentMetadataViewModelMetadataRow" role="group"><span role="text" aria-label="148 thousand views">148K</span><span role="text">2d ago</span></div>
      </yt-content-metadata-view-model>
    </yt-lockup-metadata-view-model></div></yt-lockup-view-model>`;
}

const item = (video) => `<ytd-rich-item-renderer id="card-${video.id}">${card(video)}</ytd-rich-item-renderer>`;

const STYLE = `<style>
  ytd-rich-item-renderer, yt-lockup-view-model { display: block; }
  ytd-rich-item-renderer { width: 240px; margin: 8px; }
  #contents { display: flex; flex-wrap: wrap; }
</style>`;

function homePage(videos) {
  return `<!doctype html><title>YouTube</title>${STYLE}
    <ytd-app><ytd-browse page-subtype="home"><ytd-rich-grid-renderer><div id="contents">
      <ytd-rich-item-renderer id="card-ad"><ytd-ad-slot-renderer><a href="/watch?v=ad">Ad</a><h3 title="Ad">Ad</h3></ytd-ad-slot-renderer></ytd-rich-item-renderer>
      ${videos.map(item).join('')}
    </div></ytd-rich-grid-renderer></ytd-browse></ytd-app>`;
}

function watchPage(videos) {
  return `<!doctype html><title>Watch</title>${STYLE}
    <ytd-watch-flexy><div id="movie_player"><video></video></div>
    <div id="secondary">${videos.map(card).join('')}</div></ytd-watch-flexy>`;
}

module.exports = { homePage, watchPage, item };
