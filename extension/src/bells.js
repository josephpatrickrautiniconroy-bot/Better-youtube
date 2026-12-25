// Runs inside YouTube's own list of your subscriptions (youtube.com/feed/channels),
// the only place that shows every bell. Other extension scripts can't see the data
// behind YouTube's page, so this one reads it and hands it over as text.
(function () {
  'use strict';

  const BELL_ALL = 2; // 3 is Personalized, 0 is None

  function findBell(node) {
    if (!node || typeof node !== 'object') return null;
    if (node.subscriptionNotificationToggleButtonRenderer) return node.subscriptionNotificationToggleButtonRenderer;
    for (const value of Object.values(node)) {
      const bell = findBell(value);
      if (bell) return bell;
    }
    return null;
  }

  document.addEventListener('better-youtube-read-bells', () => {
    const rows = [...document.querySelectorAll('ytd-channel-renderer')].map((el) => el.data).filter(Boolean);
    const channels = rows.filter((row) => findBell(row.subscribeButton)?.currentStateId === BELL_ALL)
      .map((row) => ({ id: row.channelId, name: row.title?.simpleText || '' }));
    document.dispatchEvent(new CustomEvent('better-youtube-bells', {
      detail: JSON.stringify({ total: rows.length, channels }),
    }));
  });
})();
