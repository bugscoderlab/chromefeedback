# Chrome Web Store listing — copy-paste package

Everything below is ready to paste into the developer dashboard.
Screenshots are in `store-assets/` (1280×800 each, as required).

## Product details

**Name:** PageNote

**Summary** (132-char limit):

> Capture website screenshots, annotate them with drawings and comments, and export one PDF for your issue tracker or AI agent.

**Category:** Developer Tools

**Language:** English

**Detailed description:**

> Turn website feedback into ready-to-file issues.
>
> PageNote captures screenshots of any page three ways — the visible
> area, a drag-and-drop region, or the entire full page — and opens each
> capture in an annotation editor. Draw arrows, boxes, highlights, and
> freehand notes directly on the screenshot, then write plain-text comments
> that explain what is wrong and what you expect instead.
>
> When you are done, export the whole session as a single PDF: a summary
> index page, then each annotated screenshot with its numbered comments and
> the page URL and title on every page. Tall pages are split across pages
> so text stays readable, and you can optionally include clean, unannotated
> originals alongside each marked-up screenshot.
>
> That PDF is the perfect input for an AI agent or a human triager — every
> comment is tied to an exact page, so issues practically file themselves.
>
> Features:
> • Three capture modes: visible area, region select, full-page stitch
> • Annotation tools: pen, arrow, box, highlight, and text — all draggable
>   and resizable
> • Multiple comments per screenshot, editable any time
> • Sessions persist across browser restarts, scoped per website (stored locally only)
> • Each screenshot automatically carries browser, OS, screen size and page
>   errors — developers can reproduce the bug without asking
> • Export to PDF with summary page, page URLs, and optional clean copies
>
> Privacy: everything stays in your browser. No accounts, no tracking,
> no data collection.

## Privacy practices (justification paste)

**Single purpose:** This extension captures screenshots of pages the user
chooses, lets the user annotate them, and exports the result as a PDF.

**Permission justification:**

- `activeTab`, `scripting`, `<all_urls>` — required to capture and
  scroll-stitch pages the user explicitly asks to screenshot, and to run a
  small local collector on pages that records page errors (for inclusion
  in the user's own bug reports). The collector never transmits anything.
- `tabs` — required to read the captured page's URL and title so the PDF
  can reference exactly which page each comment belongs to.
- `downloads` — required to save the generated PDF to the user's downloads
  folder.

**Data:** No data is collected, transmitted, or shared. All screenshots,
annotations, and comments are stored locally in the browser (IndexedDB)
and are removed when the user clears the session. No remote code; the only
bundled library (jsPDF) is included locally in the extension package.

**Mature content:** No.

## Graphic assets

- Icon: included in the upload ZIP (`icons/icon128.png`).
- Screenshots (upload in this order):
  1. `store-assets/screenshot-1-editor.png` — annotation editor with box, arrow, and comment
  2. `store-assets/screenshot-2-region.png` — region select overlay during capture
  3. `store-assets/screenshot-3-pdf.png` — exported PDF summary page

## Store listing checklist

- [ ] Register at https://chrome.google.com/webstore/devconsole/ ($5 one-time)
- [ ] `python3 tools/make_store_zip.py` → upload `pagenote-store.zip`
- [ ] Paste name, summary, description, category, language above
- [ ] Paste privacy justification; select "does not collect data"
- [ ] Upload the 3 screenshots
- [ ] Submit for review
