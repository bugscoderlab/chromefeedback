# Changelog

All notable changes to PageNote are documented here. Versions follow
[Semantic Versioning](https://semver.org): `major.minor.patch` — new
features bump minor, fixes bump patch.

## 1.13.1 — 2027-01-01

### Fixed
- Popup button labels stay on one line (renamed to "🗂 Screenshots" and
  buttons no longer wrap text).

## 1.13.0 — 2026-12-31

### Added
- **Version handshake with stale-editor force-reload.** The editor reports
  its code version in every ack and at boot; the background compares it to
  the manifest and reloads any editor running older code, redelivering the
  pending action. Long-lived editor tabs can no longer export with an
  outdated layout. e2e asserts the two version constants stay in sync.

## 1.12.2 — 2026-12-30

### Fixed
- **Popup "Export PDF" did nothing when the editor tab was already open**
  (the request sat in a pending queue that only a freshly booted editor
  reads). Reused editors are now asked directly — with an ack, and a
  reload + redelivery fallback for stale editors. e2e covers the path.

## 1.12.1 — 2026-12-30

### Fixed
- Event arguments now include their target: WebSocket/XHR errors read
  `Event(error) (target: wss://…)` instead of stopping at `Event(error)`,
  so webpack-dev-server connection failures point at the failing URL.

## 1.12.0 — 2026-12-30

### Changed
- **Site notes are a list, added one at a time** — same interaction as
  screenshot comments (type → Add, with Edit/Delete per entry). Existing
  single site notes migrate to the first entry automatically.
- **`## Technical details` always sits on the first page**, right under
  the site notes and before the item list — previously a long item list
  could push it to a later page.

## 1.11.2 — 2026-12-30

### Fixed
- Landscape screenshots were missing from the PDF (the aspect-aware
  refactor left their branch empty). e2e now counts embedded images so a
  missing screenshot fails the suite.

## 1.11.1 — 2026-12-30

### Changed
- Item-page layout is aspect-aware: portrait screenshots render in the
  two-column layout (image left, comments right); landscape screenshots
  render full-width with comments below; square screenshots use two
  columns when small and the stacked layout when large.

## 1.11.0 — 2026-12-30

### Changed
- **Technical details moved to the first page.** Browser/OS/viewport info
  appears once per report (it's identical for every shot), and console
  errors are aggregated across screenshots with counts and the screenshot
  numbers they came from.
- **Screenshot pages are two-column when they have comments** — image on
  the left, its comments in a right-hand column. Pages without comments
  keep the full-width image. Very long comments fall back to the stacked
  layout.

## 1.10.1 — 2026-12-30

### Changed
- Each screenshot now shares its page with its own comments and technical
  details — the image scales down to leave room for them instead of
  pushing them to a following page.

## 1.10.0 — 2026-12-30

### Changed
- **One screenshot = one PDF page.** Tall screenshots (e.g. full-page
  captures) are now scaled to fit a single page instead of being sliced
  across pages. (Reverses the 1.2.0-era slicing decision.)

## 1.9.3 — 2026-12-30

### Fixed
- Console errors are stringified usefully — Events and objects no longer
  appear as `[object Event]`; Error messages and basic structure are
  preserved.
- Identical page errors are deduplicated with occurrence counts
  (`(×13)`) instead of flooding the sidebar and PDF with repeats.

## 1.9.2 — 2026-12-30

### Changed
- Full markdown conformance for the PDF text layer: URLs are now autolinks
  (`<https://…>`) in the summary and footers, alongside the existing
  headings, ordered lists, and bullets.

## 1.9.1 — 2026-12-30

### Changed
- PDF summary list uses plain markdown numbering (`1.` `2.`) instead of
  `- [1]` task-list syntax.

## 1.9.0 — 2026-12-30

### Changed
- The PDF text layer is markdown-structured for AI extraction: `#`/`##`/
  `###` headings, `-` bullets, `1.` numbered comments and error lists.

### Fixed
- New Session and clear-after-export now also delete the domain's site
  note.

## 1.8.0 — 2026-12-30

### Added
- **Automatic technical context for developers** — every screenshot now
  carries browser + version, OS, viewport size, language, and capture
  time, plus any page errors (console.error, uncaught exceptions,
  unhandled rejections) seen since the page loaded. Reporters do nothing
  extra; the details sit quietly in the sidebar and appear in a compact
  "Technical details" block on each PDF page. Collected locally by an
  always-on content script; strict-CSP pages degrade gracefully.

## 1.7.0 — 2026-12-30

### Added
- **Alt+Shift+E opens the editor from anywhere** — no popup, no capture
  needed to get back to your screenshot list. Rebindable at
  chrome://extensions/shortcuts.
- e2e coverage for reopening the editor from the popup after closing it.

### Changed
- Popup button renamed to "🗂 View screenshots" so opening the list is
  discoverable next to the capture buttons.

## 1.6.1 — 2026-12-30

### Fixed
- Site note textarea now spans the full sidebar width (it was using the
  browser default size).

## 1.6.0 — 2026-12-30

### Added
- **Site note per domain** — a "Site note" box in the sidebar for overall
  feedback about the whole website (not tied to one screenshot). Saved per
  domain, auto-saved on blur, and printed on the PDF summary page.

### Changed
- Modals: **Esc closes them**, they can show a **single button** (Help now
  has just "Got it"), and global tool shortcuts are suppressed while a
  modal is open.

### Fixed
- Domain jump after capture is now bulletproof: the editor **acks** the
  select message, and if it doesn't (stale code after an extension reload,
  or mid-refresh) the background **reloads the editor tab** and delivers
  the selection via the boot handshake. Also guards against interleaved
  loads racing each other.

## 1.5.1 — 2026-12-30

### Fixed
- Capturing while the PageNote editor tab is active (easy to do, since
  captures focus the editor) no longer saves a screenshot of the editor
  into a bogus domain session. The editor now shows an error banner
  explaining to switch to the website tab first.
- Selecting the newly captured screenshot is now retried if the editor tab
  happened to be mid-reload when the message arrived, so the editor
  reliably jumps to the right domain session.

## 1.5.0 — 2026-12-30

### Added
- **Contextual hint bar** at the bottom of the canvas — a one-line tip that
  changes with the active tool so gestures (auto-select, corner resize,
  Space-drag, double-click edit, Enter vs Shift+Enter) are visible without
  reading docs.
- **❓ Help button** in the toolbar — a cheatsheet covering the whole
  workflow (capture → annotate → comment → export), every tool with its
  shortcut, and the handy gestures.

## 1.4.0 — 2026-12-30

### Added
- **Auto-select after placing** — drawing a box, arrow, or highlight (or
  placing text) immediately switches to the select tool with the new
  annotation selected, ready to move or resize with no extra click.
- **Hold Space for temporary select** — drag any annotation while Space is
  held; releasing Space returns to the previous tool. (Pen keeps the old
  behavior of staying active after each stroke.)

### Changed
- Double-clicking a text annotation now edits it regardless of the active
  tool.

## 1.3.0 — 2026-12-30

### Changed
- **Sessions follow domains.** Every website gets its own feedback queue —
  captures from `example.com` and `other.com` no longer mix. The editor
  shows a domain switcher (visible when more than one site has captures),
  defaults to the active tab's domain, and export / New Session act only
  on the domain being viewed. The popup counter shows "N on this site · M
  total". (Reverses the 1.x "one global session" decision.)

## 1.2.3 — 2026-12-30

### Fixed
- Region captures no longer include the dim selection overlay — the
  content script waits for a repaint after dismissing the overlay before
  the background captures the tab.

## 1.2.2 — 2026-12-30

### Added
- Unexpected errors in the editor now show a dismissible red banner with
  the full message and file:line, so bug reports can quote them verbatim.

## 1.2.1 — 2026-12-30

### Fixed
- Crash ("Maximum call stack size exceeded") when selecting or resizing a
  dense pen stroke — bounds now computed with a loop instead of spreading
  thousands of points into `Math.min`/`Math.max`.

## 1.2.0 — 2026-12-30

### Added
- **Editable text annotations** — double-click a placed text annotation
  (select tool) to change what it says.
- **Resize handle** — a selected annotation shows a blue corner handle;
  drag it to resize. Boxes/highlights/arrows grow from the opposite corner,
  pen strokes scale as a whole, and text grows/shrinks by font size.

### Changed
- Select tool now uses a hand icon (✋) and a grab cursor.
- Removed the width slider — stroke width is fixed and resizing is done
  per-annotation with the handle.
- The text input now explains itself: "Enter to place · Shift+Enter for a
  new line".

## 1.1.0 — 2026-12-30

### Added
- **Text tool** — click anywhere on a screenshot, type, Enter to place
  (Shift+Enter for a new line, Esc cancels). Sized by the width slider,
  colored by the color picker; appears in exported PDFs.
- **Draggable annotations** — with the select tool, click and drag any
  annotation (pen, arrow, box, highlight, text) to reposition it. Moves
  are undoable and saved automatically.

### Changed
- The popup now closes instantly when a capture mode is chosen, so
  region selection can start immediately.

## 1.0.0 — 2026-12-29

- Initial release.
- Three capture modes: visible area, region select, full-page stitching
  (with a 20-screen safety cap and rate-limit-resilient slicing).
- Annotation editor: pen, arrow, box, highlight, undo, select-and-delete.
- Multiple plain-text comments per screenshot.
- Session persistence in IndexedDB across browser restarts.
- PDF export via jsPDF: summary index page, tall screenshots sliced
  across pages, URL/title footer on every page, numbered comments, and
  optional clean (unannotated) originals.
- Playwright end-to-end test suite; store packaging tooling.
