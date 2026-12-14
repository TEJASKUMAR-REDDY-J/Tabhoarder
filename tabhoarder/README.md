# The TabHoarder

A newspaper desk for any web page, in Chrome's side panel. Pick what you want to work on, then pick a tool. Instant tools run in your browser. Gemini tools stream their answer, and every answer is validated against a JSON schema.

## Pick anything
| Pick | How |
|---|---|
| **Selection** | Select text on the page; the desk follows it live. |
| **Pick block** | Hover and click any paragraph, post, table or picture. ↑/↓ grows or shrinks the outline; Esc cancels. |
| **Drag area** | Drag a box over anything, charts and screenshots included. It is captured as an image, plus the text under it. |
| **Page** | The whole page: text, tables, links and headings. |
| **Tabs** | Every tab in this window. |

Open the desk with the toolbar icon, **Alt+K**, or right-click → TabHoarder. Right-click shortcuts: summarise, explain, translate, extract a table, ask about the page, read a picture.

## Tools
**Gemini desk:** Summarise, Explain Simply, Ask About It (with quoted evidence), Translate, Rewrite, Extract to Table, Action Items, Flashcards, Read the Picture, Compare Tabs, Draft a Reply.

**Quick tools** (instant, nothing sent anywhere):
- **Text:** Word Count, Copy as Markdown, Change Case, Remove Duplicate Lines, Format JSON, Base64, Redact.
- **Links and contacts:** Extract Links (tracking stripped), Emails & Phones, Clean Link.
- **Page:** Table to CSV, Page Outline (click a heading to jump to it), Page Facts.
- **Look:** Page Theme (dark, light or newsprint for one site only, remembered).
- **Pictures:** Colour Palette, Save Picture, Pick a Colour.
- **Tabs:** Copy Tab List, Duplicate Tabs, Group by Site, Hoard This Window (save all tabs to the archive and close them; reopen later).

Any result can be copied, downloaded, or **filed** into The Morgue.

## The Morgue and the Scroll Report
- **The Morgue** is the archive. It holds what you paused to read (captured automatically, text or screenshot), clippings you filed, and hoarded tab sessions.
- **Archive search:** "that latency chart from Tuesday" picks that day, ranks its captures locally, and sends only the closest 6 to Gemini.
- **Teleport back:** reopens the exact paragraph or picture.
- **The Scroll Report** has the Session 1 stats: distance, categories, calendar, badges and Wrapped.
- **Passive by design:** notes are small, short-lived and click-through. Nothing navigates unless you press a labelled button.

## Gemini, done carefully
- **Key:** paste it once on the setup page. The model list comes from your key; Flash-Lite is the default and up to 3 backups take over on rate limits.
- **Thinking:** kept low (off on 2.5, `low` on 3.x).
- **When it calls Gemini:** only when you run a ✦ tool, search the archive, or distill.
- **Validation:** every reply streams, is checked against its schema and the tool's rules (e.g. every table row has every column), and is retried once with the errors quoted back.
- **Benchmark:** **The Lab** (`bench.html`) runs 15 tasks on two models: desk tools, archive search and distill. It produces the results table (success, valid-JSON rate, latency, cost). See [results.md](results.md) once you have run it.

## Load
`chrome://extensions` → Developer mode → **Load unpacked** → `extension/`. Remove older ScrollMeter versions first.

## Tests
```
node tests/lib.test.mjs
node tests/ai.test.mjs       # Gemini client: streaming, validation, retry, backups, embeddings, day scope
node tests/tools.test.mjs    # every tool, and every Gemini tool's schema, check and rendering
node tests/chrome_e2e.mjs    # real Chrome + mock Gemini: scrolling, memory, notes, desk (pickers, tools, theme, tabs, right-click)
```
Fonts (SIL Open Font License, licences in `extension/fonts/`): UnifrakturMaguntia, Playfair Display, Source Serif 4, IBM Plex Mono.
