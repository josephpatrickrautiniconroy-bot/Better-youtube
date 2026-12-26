// Draws a video the way YouTube does, for videos YouTube didn't put on the page.
(function (root) {
  'use strict';

  const { h, makeHost } = root.BetterYT.ui;

  const BY_CHANNEL = /^UC[\w-]{22}$/;

  function imageOf(video) {
    if (/^https:\/\/i\.ytimg\.com\//.test(video.image)) return video.image;
    return `https://i.ytimg.com/vi/${encodeURIComponent(video.id)}/${video.isShort ? 'frame0' : 'hq720'}.jpg`;
  }

  function make(video, label = '') {
    const { host, body } = makeHost('card', 'src/cards.css');
    const id = encodeURIComponent(video.id);
    const href = video.isShort ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`;
    const by = video.channelIds?.find((channel) => BY_CHANNEL.test(channel));
    const image = h('img', { src: imageOf(video), alt: '', loading: 'lazy' });
    // Older videos have no large picture.
    image.addEventListener('error', () => { image.src = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`; }, { once: true });
    host.bytVideo = video;
    body.classList.toggle('short', Boolean(video.isShort));
    body.append(
      h('a', { class: 'thumb', href, tabindex: '-1', 'aria-hidden': 'true' }, image,
        video.live ? h('span', { class: 'length live' }, 'LIVE') : video.length ? h('span', { class: 'length' }, video.length) : null),
      h('h3', {}, h('a', { href, title: video.title }, video.title)),
      h('p', {},
        video.channel ? h(by ? 'a' : 'span', { href: by ? `https://www.youtube.com/channel/${by}` : null }, video.channel) : null,
        video.info ? h('span', {}, video.info) : null),
      ...(label ? [h('p', { class: 'label' }, label)] : []));
    return host;
  }

  const inside = (el) => el.querySelector(':scope > better-youtube[data-part="card"]');
  const videoIn = (el) => inside(el)?.bytVideo || null;

  // Puts a video in the place of one of YouTube's, or takes it out again.
  function fill(el, video) {
    const before = inside(el);
    const dark = document.documentElement.hasAttribute('dark');
    if (before && before.bytVideo?.id === video?.id) {
      before.toggleAttribute('data-dark', dark);
      return;
    }
    before?.remove();
    if (!video) return;
    const card = make(video, 'New to you');
    card.toggleAttribute('data-dark', dark);
    el.append(card);
  }

  root.BetterYT.cards = { make, fill, videoIn };
})(globalThis);
