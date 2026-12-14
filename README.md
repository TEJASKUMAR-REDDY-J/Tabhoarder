<div align="center">

<img src="assets/hero.png" alt="The TabHoarder: a newspaper desk for every web page" width="100%">

<br>

**Pick anything on a web page. Pick a tool. Read the answer, right beside the page.**<br>
Instant private tools, plus Gemini when you ask for it, in a desk that looks like a broadsheet.

<br>

![Chrome](https://img.shields.io/badge/Chrome-Manifest%20V3-161512?style=flat-square&logo=googlechrome&logoColor=f2ede1)
![Side panel](https://img.shields.io/badge/UI-Side%20panel-161512?style=flat-square)
![Gemini](https://img.shields.io/badge/Gemini-streaming%20%C2%B7%20JSON%20schema-b3261e?style=flat-square&logo=googlegemini&logoColor=f2ede1)
![No build step](https://img.shields.io/badge/build-none%20needed-5e8f3e?style=flat-square)
![Tests](https://img.shields.io/badge/tests-unit%20%2B%20real%20Chrome-5e8f3e?style=flat-square)
![Privacy](https://img.shields.io/badge/privacy-local--first-4b6fb5?style=flat-square)

[**Quick start**](#-quick-start) · [**What it does**](#-the-front-page) · [**Tools**](#-the-tool-rack) · [**Gemini**](#-gemini-used-carefully) · [**Privacy**](#-privacy-and-manners) · [**Inside**](#-inside-the-press-room) · [**Tests**](#-proof-tests-and-benchmark)

</div>

---

## 📰 The front page

TabHoarder lives in Chrome's **side panel**, beside the page you're reading, never on top of it. Everything works the same way, in three moves:

```mermaid
flowchart LR
    A["<b>1 · Pick</b><br/>selection · block · area<br/>page · tabs"] --> B["<b>2 · Tool</b><br/>only the ones that fit<br/>what you picked"]
    B --> C{"✦ Gemini<br/>or instant?"}
    C -->|instant| D["runs in your browser<br/>nothing sent"]
    C -->|✦ Gemini| E["streams in<br/>validated against a schema<br/>retried once if malformed"]
    D --> F["<b>3 · Use it</b><br/>copy · download · file it"]
    E --> F
    F --> G[("The Morgue<br/>searchable archive")]
```

<table>
<tr>
<td width="33%" valign="top"><img src="tabhoarder/docs/screenshots/15-desk.png" alt="The desk: pick buttons and the tool rack"><br><sub><b>The desk.</b> Five ways to pick, then a rack of tools that fit.</sub></td>
<td width="33%" valign="top"><img src="tabhoarder/docs/screenshots/16-desk-summary.png" alt="A Gemini summary on the desk"><br><sub><b>A result.</b> Headline, gist, points, pull quote. Copy it or file it.</sub></td>
<td width="33%" valign="top"><img src="tabhoarder/docs/screenshots/17-desk-area.png" alt="Dragging an area over a chart gives picture tools"><br><sub><b>Pictures count.</b> Drag over a chart and the picture tools appear.</sub></td>
</tr>
</table>

## 🚀 Quick start

1. **Load it.** Clone this repo, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose [`tabhoarder/extension`](tabhoarder/extension).
2. **Add a Gemini key** (optional; every quick tool works without one). The setup page opens by itself. Paste a free key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey), then choose a main model and up to three backups.
3. **Open the desk** with the toolbar icon, **Alt+K**, or **right-click → TabHoarder**.

> No build step, no dependencies, no account. It's plain JavaScript modules, HTML and CSS.

## 🗞 The tool rack

### Step 1: pick what to work on

| Pick | How | Good for |
|---|---|---|
| **Selection** | Select text; the desk follows live | A paragraph, an email, a code snippet |
| **Pick block** | Hover and click any element; **↑/↓** to resize, **Esc** to cancel | A tweet, a table, a product card |
| **Drag area** | Draw a box; it's captured as a picture plus the text under it | Charts, slides, screenshots, anything |
| **Page** | The whole page: text, tables, links, headings | Long reads, documentation |
| **Tabs** | Every tab in the window | Research sessions, shopping comparisons |

### Step 2: pick a tool (only the ones that fit appear)

<table>
<tr><th width="50%">✦ Gemini desk <sub>(streams, schema-checked)</sub></th><th>Quick tools <sub>(instant, nothing leaves the browser)</sub></th></tr>
<tr><td valign="top">

| Tool | Returns |
|---|---|
| **Summarise** | headline, gist, 2–6 points, takeaway |
| **Explain Simply** | plain-words explanation + jargon decoded |
| **Ask About It** | an answer with quoted evidence |
| **Translate** | detected language → any language |
| **Rewrite** | clearer, shorter, formal, friendlier… |
| **Extract to Table** | clean rows from text *or a screenshot* → CSV |
| **Action Items** | tasks, owners, due dates |
| **Flashcards** | 3–10 Q/A cards on the important ideas |
| **Read the Picture** | what a chart or slide says, numbers included |
| **Compare Tabs** | side-by-side table + a verdict |
| **Draft a Reply** | a short reply in the same language |

</td><td valign="top">

| Tool | Does |
|---|---|
| **Word Count** | words, sentences, reading and speaking time |
| **Copy as Markdown** | links, lists, code and tables kept |
| **Table to CSV** | any table, as CSV or Markdown |
| **Extract Links** | every link, tracking tags stripped |
| **Emails & Phones** | contact details pulled out |
| **Clean Link** | `utm_`, `fbclid` & co. removed, with a citation |
| **Change Case · JSON · Base64** | for text you selected |
| **Redact** | emails and numbers blacked out |
| **Remove Duplicate Lines · Page Facts** | tidy a list; length, links, images, language |
| **Page Outline** | headings; click one to jump there |
| **Page Theme** | dark, light or newsprint, **for one site only** |
| **Colour Palette · Pick a Colour · Save Picture** | for pictures |
| **Duplicate Tabs · Group by Site · Copy Tab List** | for tabs |
| **Hoard This Window** | save every tab to the archive, close them, reopen later |

</td></tr>
</table>

### Step 3: use the result

Every result has **Copy** and **Download**, plus **File it**, which saves it into **The Morgue** linked to the exact spot it came from. A status line shows the model that answered, how long it took, and whether the reply was valid first time.

## 🗄 The Morgue and the Scroll Report

A newspaper's archive is called its *morgue*. TabHoarder's is in [`vault.html`](tabhoarder/extension/vault.html):

- **Attention-gated memory.** When you stop on a passage or picture for a few seconds, or scroll back up to re-read it, it's captured. Anything you fly past isn't.
- **Search by vague memory:** *"that latency chart from Tuesday"*. The day is worked out locally, that day's captures are ranked by meaning and by exact words, and only the **six closest** go to Gemini as context.
- **Teleport back.** Click any memory and the page reopens at that exact paragraph, highlighted.
- **Close & distill.** One brief built only from what you actually read across your open tabs.
- **Hoarded sessions.** Windows you hoarded, ready to reopen.
- **The Scroll Report** ([`stats.html`](tabhoarder/extension/stats.html)): distance scrolled, time, categories, a calendar heatmap, trophies, and a shareable *Scroll Wrapped* card.

<table>
<tr>
<td width="50%"><img src="tabhoarder/docs/screenshots/8-vault.png" alt="The Morgue"></td>
<td width="50%"><img src="tabhoarder/docs/screenshots/5-stats.png" alt="The Scroll Report"></td>
</tr>
</table>

## ✦ Gemini, used carefully

```mermaid
sequenceDiagram
    autonumber
    actor You
    participant Desk as Desk (side panel)
    participant Page as The page
    participant G as Gemini API
    You->>Desk: pick + choose a ✦ tool
    Desk->>Page: read only what you picked
    Desk->>G: material + JSON schema (streamGenerateContent, SSE)
    G-->>Desk: tokens stream in → drawn live
    Desk->>Desk: parse → validate schema → tool rules
    alt reply invalid
        Desk->>G: retry once, quoting the exact errors
    end
    alt rate-limited (429) / overloaded
        Desk->>G: next backup model (up to 3)
    end
    Desk-->>You: the story, with model · time · "valid JSON"
```

| Principle | How it's done |
|---|---|
| **Only when you ask** | Zero calls while browsing or capturing. One call per ✦ tool run, archive search or distill. |
| **Structured, always** | `responseMimeType: application/json` + `responseSchema`. Every reply is checked locally (types, enums, required fields, item counts) and against the tool's rules: every table row has every column, and cited ids exist. |
| **One honest retry** | A malformed reply is retried **once**, with the bad reply and the error list sent back. |
| **Quota-aware** | Flash-Lite is the default (largest free tier). Thinking is kept low (`thinkingBudget: 0` on 2.5, `thinkingLevel: "low"` on 3.x, with a fallback if a model rejects it). A model that hits a 429 is skipped for at least a minute. Screenshots are capped so each image costs about 258 tokens. |
| **Cheap retrieval** | Archive search embeds new captures in batches of 100 per call, cached, then sends only the top 6 captures to the model. |
| **Your key stays home** | Kept in extension storage and sent only to `generativelanguage.googleapis.com`. |

## 🔒 Privacy and manners

- **Never captured:** banking, health, mail, chat, sign-in and checkout pages, incognito windows, and any site you add to the exclusion list. A pause switch stops everything.
- **Passive by design:** on-page notes are small, short-lived and **click-through**, so a stray click lands on the page. Nothing moves you off a page unless you press a labelled button. "Seen before" links open in a **background** tab.
- **Local first:** captures, clippings, hoards and stats live in `chrome.storage.local` on your machine. Quick tools never touch the network.

## 🏗 Inside the press room

<details>
<summary><b>File map</b> (click to open)</summary>

| File | Role |
|---|---|
| [`manifest.json`](tabhoarder/extension/manifest.json) | MV3: side panel, context menus, `Alt+K`, content scripts |
| [`sidepanel.html` / `.js`](tabhoarder/extension/sidepanel.js) | The desk: subject picking, tool rack, story renderer, filing |
| [`tools.js`](tabhoarder/extension/tools.js) | Every tool: pure helpers, local tools, Gemini tools (schema + prompt + view) |
| [`pick.js`](tabhoarder/extension/pick.js) | One-shot in-page picker (block / area), injected only on demand |
| [`llm.js`](tabhoarder/extension/llm.js) | Gemini client: SSE streaming, validator, retry, backup models, embeddings |
| [`mind.js`](tabhoarder/extension/mind.js) | Reading memory: day scope, hybrid ranking, search and distill prompts |
| [`content.js`](tabhoarder/extension/content.js) | Scroll measurement, attention-gated capture, teleport, quiet notes |
| [`theme.js`](tabhoarder/extension/theme.js) | Per-site dark / light / newsprint, at `document_start` |
| [`background.js`](tabhoarder/extension/background.js) | Storage queue, screenshot crops, context menus, teleport, budgets |
| [`vault.*` · `stats.*` · `bench.*` · `setup.*`](tabhoarder/extension) | The Morgue, the Scroll Report, The Lab, the key setup page |

</details>

<details>
<summary><b>Design system</b></summary>

Newsprint `#F2EDE1`, ink `#161512`, press red `#B3261E`, square ruled boxes, hard offset shadows, drop caps.
Type: **UnifrakturMaguntia** (masthead), **Playfair Display** (headlines), **Source Serif 4** (body), **IBM Plex Mono** (datelines and labels), all SIL Open Font License, subset to Latin (~1.1 MB).
Category colours on the charts are checked for colour-blind separation.

</details>

## 🧪 Proof: tests and benchmark

```bash
cd tabhoarder
node tests/lib.test.mjs      # scroll maths, categories, badges
node tests/ai.test.mjs       # Gemini client: SSE split mid-line, validation, retry, backups, embeddings, day scope
node tests/tools.test.mjs    # every tool + every Gemini tool's schema, rules and rendering
node tests/chrome_e2e.mjs    # real Chrome + mock Gemini, end to end
```

The Chrome test loads the unpacked extension into a throwaway profile and drives it over the DevTools protocol:
- **Measuring:** scroll distance, inner feeds, iframes, a tab that was open before install.
- **Reading memory:** attention-gated capture, day-scoped search with a forced retry, déjà vu, teleport.
- **The desk:** following the selection, a block picked with a real mouse, an area dragged over a chart, per-site theme, tab tools, the right-click flow.
- **Manners:** click-through notes, privacy pause and exclusions.

**The Lab** ([`bench.html`](tabhoarder/extension/bench.html)) runs a 15-task baseline on any two Gemini models and exports a results table: success, valid-JSON rate first time and after retry, latency, time to first token, tokens and cost. The tasks are:
- **5 desk tools:** summarise, extract a table, read a chart picture, translate into Hindi, action items;
- **5 archive "find" tasks,** including one where nothing matches;
- **4 "ask" tasks:** a number inside a chart, text inside a tweet screenshot, a fact from a work doc, a code detail;
- **1 distill.**

## 📚 The collection

| Extension | What it does |
|---|---|
| [**TabHoarder**](tabhoarder) | The newspaper desk above: pick anything, run local or Gemini tools, keep a searchable reading memory. *Includes everything ScrollMeter does.* |
| [**ScrollMeter**](scrollmeter) | The original: how far you really scroll. Metres per site, categories, a scrolling calendar, zombie-mode alerts, trophies and a shareable Scroll Wrapped card. |

To try one: `chrome://extensions` → **Developer mode** → **Load unpacked** → that extension's `extension` folder. Use one at a time, since both count scrolling.

<details>
<summary><b>FAQ</b></summary>

**Do I need a Gemini key?** No. All 21 quick tools, the scroll stats and capture work without one. A key unlocks the ✦ tools and archive search.

**Does a Gemini app subscription (Plus, Pro, student) raise API limits?** No. An AI Studio key has its own free tier, and TabHoarder is built to stay inside it.

**Why can't it read some pages?** Chrome blocks extensions on its own pages (`chrome://`, the Web Store, the built-in PDF viewer). Tab tools still work there.

**Will it slow pages down?** The content script uses passive listeners only. The picker and the desk's page reader are injected only when you use them.

</details>

<div align="center">
<br>
<sub>━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━</sub><br>
<sub><b>ALL THE NEWS THAT FITS YOUR TABS</b></sub>
</div>
