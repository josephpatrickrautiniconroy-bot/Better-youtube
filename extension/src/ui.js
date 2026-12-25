// Small helpers for building buttons and panels on the page.
(function (root) {
  'use strict';

  const { api } = root.BetterYT.storage;

  function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
      else if (value === true) el.setAttribute(key, '');
      else if (value !== false && value !== null && value !== undefined) el.setAttribute(key, value);
    }
    el.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
    return el;
  }

  function icon(d) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.append(path);
    return svg;
  }

  // Each piece sits in a shadow root, so YouTube's styles and ours can't clash.
  function makeHost(name, css) {
    const host = document.createElement('better-youtube');
    host.dataset.part = name;
    const shadow = host.attachShadow({ mode: 'open' });
    const sheet = h('link', { rel: 'stylesheet', href: api.runtime.getURL(css) });
    const body = h('div', { class: name });
    body.hidden = true; // until the styles are in
    sheet.addEventListener('load', () => { body.hidden = false; });
    shadow.append(sheet, body);
    return { host, body };
  }

  root.BetterYT.ui = { h, icon, makeHost };
})(globalThis);
