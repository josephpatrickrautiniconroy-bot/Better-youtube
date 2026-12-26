(async function () {
  'use strict';

  const { storage } = globalThis.BetterYT;
  const { api } = storage;
  const enabled = document.getElementById('enabled');
  const summary = document.getElementById('summary');
  const list = document.getElementById('hidden-list');
  const listButton = document.getElementById('open-list');
  const peekButton = document.getElementById('peek');

  let peek = false;

  async function ask(message) {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    try {
      return await api.tabs.sendMessage(tab.id, message);
    } catch {
      return null; // not a YouTube tab, or the tab was open before the extension was installed
    }
  }

  function render(state, on) {
    const hidden = state?.hidden || [];
    peek = Boolean(state?.peek);
    if (!on) summary.textContent = 'Turned off. YouTube looks the way it normally does.';
    else if (!state) summary.textContent = 'Open YouTube to see it work. If YouTube is already open, reload the page.';
    else if (!state.surface) summary.textContent = 'Nothing to tidy on this page. Go to the YouTube home page.';
    else if (!hidden.length) summary.textContent = 'Nothing hidden on this page yet.';
    else summary.textContent = `${hidden.length} ${hidden.length === 1 ? 'video' : 'videos'} hidden on this page`;

    listButton.hidden = !state?.listOn;
    list.hidden = peekButton.hidden = !hidden.length;
    peekButton.textContent = peek ? 'Hide them again' : 'Show them faded';
    list.replaceChildren(...hidden.map((video) => {
      const item = document.createElement('li');
      const title = document.createElement('a');
      const why = document.createElement('p');
      const url = new URL('https://www.youtube.com');
      if (video.id.startsWith('list:')) {
        url.pathname = '/playlist';
        url.searchParams.set('list', video.id.slice(5));
      } else {
        url.pathname = '/watch';
        url.searchParams.set('v', video.id);
      }
      title.href = url.href;
      title.target = '_blank';
      title.textContent = video.title;
      why.className = 'muted';
      why.textContent = video.why;
      item.append(title, why);
      return item;
    }));
  }

  enabled.addEventListener('change', async () => {
    await storage.changeSettings(() => ({ enabled: enabled.checked }));
    // The page hears about the change on its own; give it a moment first.
    setTimeout(async () => render(await ask({ type: 'status' }), enabled.checked), 150);
  });

  peekButton.addEventListener('click', async () => {
    render(await ask({ type: 'peek', on: !peek }), enabled.checked);
  });

  listButton.addEventListener('click', async () => {
    await ask({ type: 'open-list' });
    window.close();
  });

  document.getElementById('settings').addEventListener('click', async () => {
    await api.runtime.openOptionsPage();
    window.close();
  });

  const settings = await storage.loadSettings();
  for (const field of document.querySelectorAll('[data-setting]')) {
    const key = field.dataset.setting;
    if (field.type === 'checkbox') field.checked = settings[key];
    else field.value = settings[key];
    field.addEventListener('change', () =>
      storage.changeSettings(() => ({ [key]: field.type === 'checkbox' ? field.checked : field.value })));
  }
  for (const el of document.querySelectorAll('[data-value]')) {
    el.textContent = `(${settings[el.dataset.value]}${el.dataset.unit})`;
  }
  enabled.checked = settings.enabled;
  render(await ask({ type: 'status' }), enabled.checked);
})();
