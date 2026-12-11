# ScrollMeter

**X-ray vision for your scrolling.** A Chrome extension that measures how far you really scroll, in metres, on every site, and turns it into stats you actually want to look at.

> "You scrolled 1.73 km this week. That's 2.1× Burj Khalifa. You're The Feed Surfer."

## What it does

| | |
|---|---|
| 📏 **Distance** | Every pixel you scroll converted to real metres: inner feeds, iframes and JS smooth-scroll pages included. Live badge on the toolbar icon. |
| 🗂️ **Categories** | Work, Social, Learning, Shopping & Food, Video & Music, Dev & Tech, News, Other. 115+ popular sites known, smart guess for the rest, re-categorise any site in one click. |
| ⏱️ **Active time + Doomscroll index** | Minutes you actually spend scrolling, and metres per minute: 📖 Reading, 👀 Browsing, 🧟 Doomscrolling. |
| 🧟 **Zombie mode** | 10+ minutes of nonstop scrolling with no clicks on Social or Video sites (YouTube, X, Instagram, Reddit...) gets a pop-up. Work and learning sites never nag. |
| 🗓️ **Scrolling calendar** | Heatmap of the last 18 weeks. Tap any day to see its time, distance, pace, categories and top sites. |
| 🏛️ **Landmarks** | From a giraffe (5.5 m) to Kashmir→Kanyakumari, the Great Wall, around the Earth and the Moon. Pop-up when you pass one. |
| 🏆 **Trophy room** | 20 badges from Common to Legendary (Edge of Space: 100 km lifetime, Thumb Odyssey: 1,000 km, Monk Mode: 30 focus days in a row) with progress bars. |
| ⚡ **Top thumb flick** | Your fastest scroll, in km/h. Faster than jogging? |
| 🔥 **Thumb calories** | A joke stat. 0.6 kcal ≈ 20 grains of rice. Gym who? |
| ✦ **Scroll Wrapped** | One-click shareable card (1080×1350 PNG): distance, persona, top site, speed, calories. |
| 🛑 **Daily limit** | Set a limit, get one gentle nudge when you pass it. |

Shortcut: **Alt+Shift+S** opens the popup.

## Install (2 minutes)

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the `extension` folder of this project.
4. Pin ScrollMeter from the puzzle-piece menu. Scroll something.

## Privacy

Everything stays in your browser (`chrome.storage.local`). ScrollMeter stores only site names, distances and times: never page content, URLs or what you read. No network requests, no accounts, no analytics. Export or wipe your data from the stats page.

## Fast by design

- Passive scroll listeners: the extension can never slow down or block scrolling.
- One tiny message every 3 seconds per tab, one small record per day in storage (a few KB per write, however long your history).
- No framework, no build step, no dependencies. Plain JS + CSS. Popup opens instantly.

## Project layout

```
S01-chrome-plugin/
  extension/            the extension (load this folder in Chrome)
    manifest.json       MV3 manifest
    content.js          measures scroll distance, active time, flick speed, autopilot streaks
    background.js       service worker: stores per-day records, badge, pop-ups
    lib.js              shared logic: categories, landmarks, badges, formatting
    popup.html/.js      toolbar popup
    stats.html/.js      full dashboard + Scroll Wrapped
    style.css           design system (Bone light / Obsidian dark)
    fonts/              Instrument Serif + Geist (SIL Open Font License)
    icons/
  tests/
    lib.test.mjs        unit tests for the logic
    chrome_e2e.mjs      end-to-end test in real Chrome
    fixtures/feed.html  test page
  tools/make_icons.py   draws the icon set
  docs/screenshots/     screenshots taken by the e2e test
```

## Testing

```
node tests/lib.test.mjs
node tests/chrome_e2e.mjs
```

The end-to-end test launches its own throwaway Chrome profile (your normal Chrome is untouched), loads the extension, scrolls a test page and checks: exact distance (30,000 px = 7.94 m), inner scrolling feeds, active time, flick speed, lifetime counter, toolbar badge, landmark / zombie / limit pop-ups, zombie mode staying quiet on learning sites, junk messages rejected, and the popup, stats page and Wrapped card rendering without errors. Set `HEADFUL=1` to watch it.

## Credits

Fonts: [Instrument Serif](https://github.com/Instrument/instrument-serif) and [Geist](https://github.com/vercel/geist-font), both SIL Open Font License 1.1 (licence files in `extension/fonts`).
