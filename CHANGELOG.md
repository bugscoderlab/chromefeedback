# Changelog

All notable changes to PageNote are documented here. Versions follow
[Semantic Versioning](https://semver.org): `major.minor.patch` — new
features bump minor, fixes bump patch.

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
