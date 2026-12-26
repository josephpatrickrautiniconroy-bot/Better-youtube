# Better YouTube

A browser extension that cuts repeats on your YouTube home page, stops one channel or topic taking it over, and gives you a Watch later list that fills itself, and adds controls for the player and the look of the page.

## What it does

- Hides videos you've already watched.
- Hides videos you keep being shown. Ones you ignored go first, ones you pointed at stay longer, and ones you opened stay longest.
- Limits how many videos one channel can have on your home page.
- Limits how many videos about one topic you get.
- Mixes in channels that are new to you, about 30% of the home page to start with. These videos say "New to you".
- Hides every video from a channel you don't want: point at one of its videos and press the crossed-out eye.
- Puts Shorts and live videos in their own tabs on the home page.

Click the extension's icon to see what was hidden and why. Every limit can be changed or turned off in its settings.

### Your Watch later list

The list button at the top of YouTube opens it. Point at any video and press the plus button to add it. In the list you can drag videos into order, remove them, and jump to the previous or next one from the top bar.

These are added for you, and each can be turned off:

- Videos you open in a new tab.
- Videos you left half way, on any device, from your YouTube history.
- New videos from channels with the bell set to **All**. Press **Find my channels** in the list once so it knows which ones.
- Anything you save to YouTube's own Watch later, for example from your phone.

Finished videos come off the list, and a video you remove isn't added again unless you add it yourself. It looks for videos every half hour while YouTube is open.

### The player

A row of buttons sits under every video. Point at one to see what it does and its key.

| | Key |
| --- | --- |
| Speed from 0.07x to 16x, slower / normal / faster | `A` `S` `D`, or Ctrl + mouse wheel |
| Volume | Shift + mouse wheel |
| Volume boost up to 1000%, and bass | |
| Repeat the video, or from one point to another | `R`, `[` and `]` |
| Picture filters: brightness, contrast, color and more | |
| Cinema mode: fades everything around the video | `X` |
| Wide player | `Y` |
| Pop-up player | `U` |
| Screenshot | `G` |
| Play a playlist backwards | |

Every key can be changed. The settings also have: a starting speed, volume, quality and player size, a player that stays in a corner while you scroll, stopping videos from playing by themselves, turning off YouTube's autoplay, pausing other tabs, avoiding 60 fps or using only H.264.

### The look of YouTube

Color themes, your own colors or CSS, hiding comments, suggestions, chat, end screens, info cards and Shorts, opening Shorts in the normal player, opening descriptions, and newest comments first. You can also set how many videos sit in a row. These are off until you turn them on. The popup has quick switches for the ones you may change often.

The banners and rows that split up the videos on the home page, such as Shorts, news and topics, are hidden from the start. You can bring them back in the settings.

It only changes what you see. It doesn't change what YouTube recommends, your subscriptions or your YouTube history. The one exception is **Turn off YouTube's autoplay**, which presses YouTube's own autoplay switch for you. What it remembers stays in your browser.

To find new channels, Shorts and live videos, it searches YouTube for a few words from the titles of videos you watched recently. Those searches are made signed out, so they don't appear in your search history. Nothing is sent to anyone but YouTube.

## Install

First download and unzip `better-youtube.zip`, or use the `extension` folder in this repository. Keep the folder where it is afterwards, because the browser loads the extension from there.

**Opera, Chrome, Edge, Brave**

1. Open `opera://extensions` (or `chrome://extensions`, `edge://extensions`, `brave://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder that contains `manifest.json`.
4. Reload any YouTube tabs you already had open.

**Firefox (140 or newer)**

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on** and choose `manifest.json`.

Firefox removes temporary add-ons when it closes. A permanent install needs the extension to be signed by Mozilla, which isn't set up yet.

## Change it yourself

There is no build step. Edit a file in `extension`, then press the reload button on the extensions page and refresh YouTube.

| File | What it's for |
| --- | --- |
| `extension/src/core.js` | The rules for what gets hidden, the default settings, and the list of words that don't count as topics |
| `extension/src/page.js` | How videos are found on the page. Fix this if YouTube changes its layout |
| `extension/src/content.js` | Applies the rules and records what you've seen and watched |
| `extension/src/discover.js` | Finds videos from channels that are new to you |
| `extension/src/tabs.js` | The Shorts and Live tabs |
| `extension/src/cards.js`, `cards.css` | How the videos it adds look |
| `extension/src/queue.js` | The rules for your list: what goes in and what comes out |
| `extension/src/youtube.js` | Reads your history, subscriptions and Watch later, and searches. Fix this if videos stop being added |
| `extension/src/watchlater.js` | Decides when to look for videos, and finds the channels with the bell on (with `bells.js`) |
| `extension/src/panel.js`, `panel.css` | The list, its buttons and how they look |
| `extension/src/player.js`, `player.css` | The buttons under the video, keys, mouse wheel, sound, player sizes |
| `extension/src/player-page.js` | Quality and video formats, set through YouTube's own player |
| `extension/src/layout.css` | What gets hidden, cinema mode and player sizes. Fix this if hiding stops working |
| `extension/src/themes.js` | The color themes |
| `extension/src/content.css` | How hidden and faded videos look |
| `extension/pages/` | The popup and settings page |

To run the tests: `npm install`, `npx playwright install chromium`, then `npm test` and `npm run test:browser`. Set `CHROMIUM` to the path of a browser to test with that one instead. `npm run lint` checks it for Firefox, and `npm run package` makes the zip.
