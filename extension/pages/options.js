(async function () {
  'use strict';

  const { core, storage } = globalThis.BetterYT;
  const fields = [...document.querySelectorAll('[data-setting]')];
  const saved = document.getElementById('saved');
  let savedTimer = 0;

  // How each list setting is written in its text box.
  const LISTS = {
    hiddenChannels: { parse: (t) => t.split('\n'), format: (v) => v.join('\n') },
    alwaysShowChannels: { parse: (t) => t.split('\n'), format: (v) => v.join('\n') },
    ignoredWords: { parse: (t) => t.split(/[,\n]/), format: (v) => v.join(', ') },
    topicGroups: { parse: core.parseTopicGroups, format: core.formatTopicGroups },
  };

  const SHORTCUT_NAMES = {
    speedDown: 'Slower', speedReset: 'Normal speed', speedUp: 'Faster',
    loop: 'Repeat on or off', loopStart: 'Repeat from here', loopEnd: 'Repeat until here',
    cinema: 'Cinema mode', wide: 'Wide player', popup: 'Pop-up player', screenshot: 'Screenshot',
    filters: 'Picture filters on or off', boostDown: 'Less boost', boostUp: 'More boost', reverse: 'Play playlist backwards',
  };
  let shortcuts = {};
  const shortcutFields = {};

  function showShortcuts() {
    for (const [action, field] of Object.entries(shortcutFields)) field.value = shortcuts[action];
  }

  function onShortcut(action, event) {
    if (event.key === 'Tab' || event.key === 'Escape') return;
    event.preventDefault();
    const clear = event.key === 'Backspace' || event.key === 'Delete';
    const key = clear ? '' : core.keyName(event);
    if (!key && !clear) return;
    // A key does one thing, so take it away from whatever had it.
    const other = key && Object.keys(shortcuts).find((name) => name !== action && shortcuts[name] === key);
    if (other) shortcuts[other] = '';
    shortcuts[action] = key;
    showShortcuts();
    save().then(() => say(other ? `Saved. "${SHORTCUT_NAMES[other]}" no longer has a key.` : 'Saved'));
  }

  for (const [action, name] of Object.entries(SHORTCUT_NAMES)) {
    const label = document.createElement('label');
    const field = document.createElement('input');
    field.type = 'text';
    field.readOnly = true;
    field.placeholder = 'None';
    field.dataset.shortcut = action;
    field.addEventListener('keydown', (event) => onShortcut(action, event));
    label.append(name, field);
    document.getElementById('shortcuts').append(label);
    shortcutFields[action] = field;
  }

  // Keeps settings that aren't on this page, such as the picture filters.
  async function save() {
    await storage.saveSettings({ ...(await storage.loadSettings()), ...read(), shortcuts });
  }

  function show(settings, only = fields) {
    shortcuts = { ...settings.shortcuts };
    showShortcuts();
    document.getElementById('own-colours').hidden = settings.theme !== 'custom';
    for (const field of only) {
      const key = field.dataset.setting;
      if (field.type === 'checkbox') field.checked = settings[key];
      else field.value = LISTS[key] ? LISTS[key].format(settings[key]) : settings[key];
    }
  }

  function read() {
    const settings = {};
    for (const field of fields) {
      const key = field.dataset.setting;
      if (field.type === 'checkbox') settings[key] = field.checked;
      else settings[key] = LISTS[key] ? LISTS[key].parse(field.value) : field.value;
    }
    return settings;
  }

  function say(text) {
    saved.textContent = text;
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => { saved.textContent = ''; }, 2000);
  }

  async function showHistorySize() {
    const { seen, watched } = await storage.loadHistory();
    document.getElementById('history-size').textContent =
      `Remembers ${Object.keys(seen).length} videos you've been shown and ${Object.keys(watched).length} you've watched.`;
  }

  async function showBells() {
    const { read, channels } = await storage.loadBells();
    const names = Object.values(channels).map((c) => c.name).sort((a, b) => a.localeCompare(b));
    document.getElementById('bell-channels').textContent = !read
      ? 'To start, open your list on YouTube and press "Find my channels".'
      : names.length ? `Channels found: ${names.join(', ')}` : 'No channel had its bell set to All.';
  }

  // Asking twice on the same button avoids a pop-up dialog.
  function confirmTwice(id, action) {
    const button = document.getElementById(id);
    const label = button.textContent;
    let timer = 0;
    const reset = () => { clearTimeout(timer); timer = 0; button.textContent = label; };
    button.addEventListener('click', async () => {
      if (!timer) {
        button.textContent = 'Click again to confirm';
        timer = setTimeout(reset, 4000);
        return;
      }
      reset();
      await action();
    });
  }

  for (const field of fields) {
    const range = core.RANGES[field.dataset.setting];
    if (range) [field.min, field.max] = range;
    if (core.DECIMALS.has(field.dataset.setting)) field.step = 'any';
    field.addEventListener('change', async () => {
      await save();
      show(await storage.loadSettings(), [field]); // shows the value after limits are applied
      say('Saved');
    });
  }

  confirmTwice('clear-history', async () => {
    await storage.clearHistory();
    await showHistorySize();
    say('Cleared');
  });

  confirmTwice('clear-list', async () => {
    await storage.clearQueue();
    say('Your list is empty. Videos can be added to it again.');
  });

  confirmTwice('reset-settings', async () => {
    await storage.saveSettings({});
    show(await storage.loadSettings());
    say('Settings reset');
  });

  storage.api.storage.onChanged.addListener(async (changes) => {
    if (changes.settings && !document.activeElement?.matches('textarea, input[type="number"]')) {
      show(await storage.loadSettings());
    }
    if (changes.seen || changes.watched) showHistorySize();
    if (changes.bells) showBells();
  });

  show(await storage.loadSettings());
  await showHistorySize();
  await showBells();
})();
