# PageNote

Capture website screenshots, annotate them with drawings and comments, and
export everything as a single PDF — ready to hand to an AI agent or issue
tracker.

![icon](extension/icons/icon128.png)

## Features

- **Three capture modes** — visible area, drag-a-region, or full page
  (stitched, with a 20-screen safety cap on infinite-scroll sites).
- **Annotation editor** — pen, arrow, box, highlight, and text tools with color
  and width controls. Every annotation can be dragged to a new position with
  the select tool, deleted, or undone. One editor tab, reused for every
  capture.
- **Comments** — write plain-text comments per screenshot; they're what your
  AI agent turns into issues.
- **Automatic technical context** — browser, OS, screen size, and page
  errors are captured with each screenshot (no setup), so the developer
  reading your PDF can reproduce bugs. Local only.
- **Persistent sessions** — screenshots, annotations, and comments survive
  browser restarts (stored locally in IndexedDB; nothing leaves your
  machine). Sessions are scoped per website: each domain has its own queue,
  and the editor shows a switcher when you work across sites.
- **PDF export** — a summary index page, then each annotated screenshot with
  its numbered comments and the page URL/title on every page. Tall pages are
  sliced across pages instead of shrunk. Optionally include clean
  (unannotated) originals.

## Install locally (load unpacked)

1. Clone or download this repo.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `extension/` folder from this repo.
5. The ✏️ icon appears in your toolbar. Pin it if you like.

### Updating after code changes

On `chrome://extensions`, click the 🔄 reload icon on the extension card,
then reload any tabs where you're testing.

## Usage

1. Click the extension icon → **📷 Visible area**, **⬚ Select region**, or
   **📜 Full page**. (The popup closes instantly so you can start selecting.)
2. The editor opens with your screenshot — draw with pen, arrow, box,
   highlight, or typed text, and add comments.
3. Drag any annotation to reposition it (select tool, or just hold **Space**
   from any tool); undo mistakes with Ctrl+Z. Tool shortcuts: V P A R H T.
4. Capture again anytime; each screenshot joins the session.
5. **📄 Export PDF** → choose whether to include clean originals → download.
6. Optionally clear the session after export, or keep building on it.

## Repository layout

```
extension/          the Chrome extension (this is what you load / zip)
  manifest.json
  background.js     service worker: capture orchestration + editor tab mgmt
  db.js             IndexedDB session store
  popup/            toolbar popup
  content/          injected scripts (region select, full-page stitching)
  editor/           annotation editor + PDF export
  lib/              vendored jsPDF
  icons/            generated icons
tools/
  make_icons.py     regenerates the icons (pure stdlib)
  make_store_zip.py builds the Chrome Web Store upload ZIP
```

## Tests

An end-to-end Playwright suite drives the extension in real Chromium:
all three capture modes, annotation persistence, comment persistence,
PDF export (with clean originals), and session persistence.

```sh
cd tests
npm install
npx playwright install chromium
xvfb-run -a node e2e.mjs   # Linux; on macOS/Windows just: node e2e.mjs
```

`pdf-shot.mjs` renders the exported PDF in Chromium and screenshots it.

## Publishing to the Chrome Web Store

1. Register a developer account at the
   [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole/)
   (one-time $5 fee).
2. Run `python3 tools/make_store_zip.py` — it produces
   `pagenote-store.zip` with the manifest at the ZIP root, as Google
   requires.
3. In the dashboard: **New item** → upload the ZIP.
4. Fill in the listing:
   - **Description draft:** "Capture, annotate, and export website feedback
     as a PDF. Screenshot any page — full page or a selected region — draw
     arrows, boxes and highlights, add written comments, and export one PDF
     with every page's URL and title. Perfect for turning website feedback
     into issue-tracker tickets (manually or via an AI agent)."
   - **Privacy justification:** This extension requests `activeTab`,
     `scripting`, `tabs`, `downloads`, and `<all_urls>` solely to capture
     screenshots of pages you choose and save the resulting PDF to your
     downloads folder. All data is stored locally in your browser
     (IndexedDB). No data is collected, transmitted, or shared.
   - Screenshots of the popup + editor, the 128px icon.
5. Submit for review. Review typically takes a few days; the broad
   `<all_urls>` permission means reviewers will read the privacy
   justification carefully, so keep it accurate.
