/* End-to-end test for the PageNote extension using Playwright.
 * Runs real Chromium with the extension loaded (headful under Xvfb):
 *   visible capture → annotate → comment → region capture → full-page
 *   capture → export PDF (with clean originals) → verify download.
 * Usage: xvfb-run -a node e2e.mjs
 */
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, statSync, rmSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const EXT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../extension');
const PDF_PATH = '/tmp/opencode/test-feedback.pdf';
const PROFILE = '/tmp/opencode/pw-profile';
let failures = 0;

function check(name, cond, extra) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
  if (!cond) failures++;
}

/* ---- serve a tall test page with a fixed header ---- */
const html = `<!DOCTYPE html><html><head><title>Feedback Test Page</title></head>
<body style="margin:0;font-family:sans-serif">
<script>setTimeout(function(){ console.error('pagenote-test-error: chart render failed'); }, 150);</script>
<script>setTimeout(function(){
  var ws = new WebSocket('ws://127.0.0.1:1/');
  ws.onerror = function (e) { console.error('pagenote-ws-failure', e); };
}, 100);</script>
<div style="position:fixed;top:0;left:0;right:0;background:#222;color:#fff;padding:12px;z-index:5">FIXED HEADER</div>
<h1 style="padding:60px 16px 0">Hello Feedback</h1>
<button style="font-size:20px;padding:10px 20px;margin-left:16px">Broken Button</button>
${Array.from({ length: 40 }, (_, i) =>
  `<p style="margin:16px;padding:20px;background:${i % 2 ? '#eef2ff' : '#fef3c7'}">Section ${i + 1} — lorem ipsum content for full-page stitching</p>`).join('')}
</body></html>`;

const server = createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end(html);
});
await new Promise((r) => server.listen(8899, r));

// second "site" for domain-session tests
const server2 = createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end('<title>Other Site</title><h1>Other domain</h1>');
});
await new Promise((r) => server2.listen(8897, '127.0.0.1', r));

/* ---- launch Chromium with the extension ---- */
rmSync(PROFILE, { recursive: true, force: true }); // deterministic runs
const context = await chromium.launchPersistentContext(PROFILE, {
  headless: false,
  args: [
    `--disable-extensions-except=${EXT_PATH}`,
    `--load-extension=${EXT_PATH}`,
    '--no-sandbox',
    '--no-first-run',
    '--no-default-browser-check',
  ],
});

// MV3 service workers start lazily and Playwright may not surface a
// 'serviceworker' event; derive the unpacked-extension ID from the path
// hash (Chrome's generateIdForPath) and verify by loading the popup page.
const digest = (await import('crypto')).createHash('sha256').update(EXT_PATH, 'utf8').digest();
let extId = '';
for (let i = 0; i < 16; i++) {
  extId += String.fromCharCode(97 + (digest[i] >> 4)) + String.fromCharCode(97 + (digest[i] & 15));
}
console.log('extension id (derived):', extId);

context.on('page', (p) => {
  if (p.url().startsWith('http')) {
    p.on('pageerror', (e) => console.log('[testpage error]', e.message));
  }
});

const testPage = await context.newPage();
await testPage.goto('http://localhost:8899/');
await testPage.waitForTimeout(500);

/* popup opened as a plain tab; we click its buttons via evaluate() so the
 * target page stays the active tab, mimicking a real toolbar popup. */
const popup = await context.newPage();
const popupResp = await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
if (!popupResp || !popupResp.ok()) {
  await popup.screenshot({ path: '/tmp/opencode/popup-fail.png' });
  throw new Error(`popup did not load for id ${extId} (status ${popupResp && popupResp.status()})`);
}
console.log('popup loaded OK');
// popup.js calls window.close() after a successful capture; as a tab that
// would destroy our handle, so neutralize it inside this tab only.
await popup.evaluate(() => { window.close = () => {}; });

const editorPromise = context.waitForEvent('page');
await testPage.bringToFront();
await popup.locator('#btn-visible').evaluate((b) => b.click());
const editor = await editorPromise;
await editor.waitForURL(/editor\.html/);
await editor.waitForTimeout(800);

async function thumbCount(page) {
  return page.locator('.thumb').count();
}

/** Wait for the editor to show `n` thumbnails; dump diagnostics on timeout. */
async function waitThumbs(n, timeoutMs) {
  try {
    await editor.waitForFunction(
      (count) => document.querySelectorAll('.thumb').length === count,
      n, { timeout: timeoutMs }
    );
    return true;
  } catch {
    const status = await popup.locator('#status').textContent().catch(() => '?');
    const thumbs = await editor.locator('.thumb').count().catch(() => -1);
    const urls = context.pages().map((p) => p.url()).join(' | ');
    console.log(`DEBUG: wanted ${n} thumbs, have ${thumbs}; popup-status="${status}"; pages=${urls}`);
    return false;
  }
}

/* ---- 1. visible capture already triggered above; wait for it ---- */
check('visible capture lands in editor', await waitThumbs(1, 15000));

/* ---- 0.5. version handshake constants stay in sync ---- */
const verSync = await editor.evaluate(async () => {
  const manifestVer = chrome.runtime.getManifest().version;
  const src = await (await fetch('editor.js')).text();
  const m = src.match(/EDITOR_VERSION = '([^']+)'/);
  return { manifestVer, editorVer: m && m[1] };
});
check('editor version matches manifest (stale-reload handshake)',
  verSync.editorVer === verSync.manifestVer, JSON.stringify(verSync));

/* ---- 1b. discoverability: hint bar + help ---- */
check('hint bar shows guidance for the active tool',
  (await editor.locator('#hint-bar').textContent()).includes('draw'));
await editor.locator('[data-tool="text"]').click();
check('hint bar follows tool switches',
  (await editor.locator('#hint-bar').textContent()).includes('Shift+Enter'));
await editor.locator('#help').click();
check('help modal opens', (await editor.locator('#modal-title').textContent()).includes('Help'));
check('help modal has a single close button',
  (await editor.locator('#modal-cancel').isVisible()) === false);
await editor.keyboard.press('Escape');
check('Esc closes the modal',
  (await editor.locator('#modal-backdrop').isVisible()) === false);

/* ---- 2. annotate: draw a box and an arrow, add a comment ---- */
const stage = editor.locator('#stage');
const box = await stage.boundingBox();
await editor.locator('[data-tool="rect"]').click();
await editor.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.2);
await editor.mouse.down();
await editor.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.5, { steps: 5 });
await editor.mouse.up();

await editor.locator('[data-tool="arrow"]').click();
await editor.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.65);
await editor.mouse.down();
await editor.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.25, { steps: 5 });
await editor.mouse.up();
await editor.waitForFunction(() =>
  document.querySelector('#toolbar .tool.active')?.dataset.tool === 'select' &&
  !document.getElementById('delete-ann').disabled, null, { timeout: 5000 }).catch(() => {});
const autoSel = await editor.evaluate(() => ({
  tool: document.querySelector('#toolbar .tool.active')?.dataset.tool,
  selected: !document.getElementById('delete-ann').disabled,
}));
check('placing a shape auto-selects it', autoSel.tool === 'select' && autoSel.selected, JSON.stringify(autoSel));

/* ---- 2b. text annotation ---- */
await editor.locator('[data-tool="text"]').click();
await editor.mouse.click(box.x + box.width * 0.1, box.y + box.height * 0.72);
await editor.locator('.text-input').fill('Chart is broken');
await editor.locator('.text-input').press('Enter');
await editor.waitForFunction(async () =>
  (await CFDB.getAll())[0].annotations.length === 3, null, { timeout: 5000 }).catch(() => {});

/* ---- geometry of the stage (for hit-testing on-screen positions) ---- */
const geom = await editor.evaluate(async () => {
  const items = await CFDB.getAll();
  const bmp = await createImageBitmap(items[0].image);
  const stage = document.getElementById('stage');
  const cw = stage.width, ch = stage.height;
  const scale = Math.min(cw / bmp.width, ch / bmp.height);
  return { iw: bmp.width, ih: bmp.height, x: (cw - bmp.width * scale) / 2, y: (ch - bmp.height * scale) / 2, s: scale, dpr: devicePixelRatio };
});
const toScreen = (nx, ny) => ({
  x: box.x + (geom.x + nx * geom.s * geom.iw) / geom.dpr,
  y: box.y + (geom.y + ny * geom.s * geom.ih) / geom.dpr,
});

/* ---- 2c. edit the text annotation by double-clicking it ---- */
await editor.locator('[data-tool="select"]').click();
const textPt = await editor.evaluate(async () =>
  (await CFDB.getAll())[0].annotations.find((a) => a.type === 'text').points[0]);
const textScreen = toScreen(textPt.x, textPt.y);
await editor.mouse.dblclick(textScreen.x + 6, textScreen.y + 6);
await editor.locator('.text-input').waitFor({ timeout: 5000 });
await editor.locator('.text-input').fill('Chart still broken after refresh');
await editor.locator('.text-input').press('Enter');
await editor.waitForTimeout(500);
const edited = await editor.evaluate(async () =>
  (await CFDB.getAll())[0].annotations.find((a) => a.type === 'text').text);
check('text annotation editable via double-click', edited === 'Chart still broken after refresh', edited);

/* ---- 2d. resize the box via its corner handle ---- */
const annPts = await editor.evaluate(async () => (await CFDB.getAll())[0].annotations[0].points);
const oldW = Math.abs(annPts[1].x - annPts[0].x);
const handle = toScreen(Math.max(annPts[0].x, annPts[1].x), Math.max(annPts[0].y, annPts[1].y));
await editor.mouse.move(handle.x - 8, handle.y - 8); // select the rect (click near, not on, the handle)
await editor.mouse.down();
await editor.mouse.up();
await editor.mouse.move(handle.x, handle.y);          // grab the handle
await editor.mouse.down();
await editor.mouse.move(handle.x + 50, handle.y + 40, { steps: 6 });
await editor.mouse.up();
await editor.waitForTimeout(500);
const newPts = await editor.evaluate(async () => (await CFDB.getAll())[0].annotations[0].points);
const newW = Math.abs(newPts[1].x - newPts[0].x);
const expectedWDelta = (50 * geom.dpr) / (geom.s * geom.iw);
check('annotation resizes via corner handle',
  Math.abs((newW - oldW) - expectedWDelta) < Math.max(expectedWDelta * 0.2, 0.005),
  `width ${oldW.toFixed(3)} -> ${newW.toFixed(3)}, expected +${expectedWDelta.toFixed(3)}`);

/* ---- 2e. move the box annotation with the select tool ---- */
const annNow = await editor.evaluate(async () => (await CFDB.getAll())[0].annotations[0].points);
const edgePoint = toScreen((annNow[0].x + annNow[1].x) / 2, Math.min(annNow[0].y, annNow[1].y));
const xBefore = annNow[0].x;
await editor.mouse.move(edgePoint.x, edgePoint.y);
await editor.mouse.down();
await editor.mouse.move(edgePoint.x + 60, edgePoint.y + 40, { steps: 6 });
await editor.mouse.up();
await editor.waitForTimeout(600);
const xAfter = (await editor.evaluate(async () => (await CFDB.getAll())[0].annotations[0].points))[0].x;
const expectedDelta = (60 * geom.dpr) / (geom.s * geom.iw);
check('annotation moves with select tool',
  Math.abs((xAfter - xBefore) - expectedDelta) < Math.max(expectedDelta * 0.25, 0.005),
  `dx=${(xAfter - xBefore).toFixed(4)} expected≈${expectedDelta.toFixed(4)}`);

/* ---- 2f. hold Space to move without switching tools ---- */
await editor.locator('[data-tool="pen"]').click();
const arrowPts = await editor.evaluate(async () => (await CFDB.getAll())[0].annotations[1].points);
const mid = toScreen((arrowPts[0].x + arrowPts[1].x) / 2, (arrowPts[0].y + arrowPts[1].y) / 2);
const axBefore = arrowPts[0].x;
await editor.keyboard.down('Space');
await editor.waitForTimeout(150);
await editor.mouse.move(mid.x, mid.y);
await editor.mouse.down();
await editor.mouse.move(mid.x + 40, mid.y + 30, { steps: 5 });
await editor.mouse.up();
await editor.keyboard.up('Space');
await editor.waitForTimeout(500);
const axAfter = (await editor.evaluate(async () => (await CFDB.getAll())[0].annotations[1].points))[0].x;
const expectedAx = (40 * geom.dpr) / (geom.s * geom.iw);
check('Space-drag moves annotation without switching tools',
  Math.abs((axAfter - axBefore) - expectedAx) < Math.max(expectedAx * 0.25, 0.005),
  `dx=${(axAfter - axBefore).toFixed(4)} expected≈${expectedAx.toFixed(4)}`);
const toolAfterSpace = await editor.evaluate(() => document.querySelector('#toolbar .tool.active')?.dataset.tool);
check('releasing Space returns to the previous tool', toolAfterSpace === 'pen', toolAfterSpace);

await editor.fill('#comment-input', 'The broken button does nothing when clicked.');
await editor.click('#add-comment');

await editor.waitForFunction(async () => {
  const items = await CFDB.getAll();
  return items.length === 1 && items[0].annotations.length === 3 && items[0].comments.length === 1
    ? true : false;
}, null, { timeout: 10000 }).catch(() => {});

const saved = await editor.evaluate(async () => {
  const items = await CFDB.getAll();
  return {
    count: items.length,
    annotations: items[0] ? items[0].annotations.length : 0,
    comments: items[0] ? items[0].comments.length : 0,
    url: items[0] ? items[0].url : '',
    title: items[0] ? items[0].title : '',
  };
});
check('annotations persisted', saved.annotations === 3, `${saved.annotations} annotations`);
check('comment persisted', saved.comments === 1);
check('url captured', saved.url === 'http://localhost:8899/', saved.url);
check('title captured', saved.title === 'Feedback Test Page', saved.title);

/* ---- 2d. auto-captured technical context ---- */
const ctxSaved = await editor.evaluate(async () => {
  const it = (await CFDB.getAll())[0];
  return {
    browser: it.env && it.env.browser,
    viewport: it.env && it.env.viewport,
    hasTestError: (it.errors || []).some((e) => e.text.includes('pagenote-test-error')),
    hasWsError: (it.errors || []).some((e) =>
      e.text.includes('pagenote-ws-failure') && e.text.includes('Event(error)') && e.text.includes('target:')),
  };
});
check('environment captured with screenshot',
  !!ctxSaved.browser && ctxSaved.browser.includes('Chrome') && !!ctxSaved.viewport,
  JSON.stringify(ctxSaved));
check('page console errors captured', ctxSaved.hasTestError === true);
check('WebSocket error events name their target URL', ctxSaved.hasWsError === true,
  JSON.stringify(ctxSaved));

/* ---- 3. region capture on the test page ---- */
await testPage.bringToFront();
await popup.locator('#btn-region').evaluate((b) => b.click());
await testPage.waitForTimeout(400); // overlay appears
const tb = await testPage.viewportSize();
await testPage.mouse.move(tb.width * 0.2, 120);
await testPage.mouse.down();
await testPage.mouse.move(tb.width * 0.8, 300, { steps: 8 });
await testPage.mouse.up();
check('region capture lands in editor', await waitThumbs(2, 20000));

const regionShot = await editor.evaluate(async () => {
  const items = await CFDB.getAll();
  const img = items[1].image;
  return { w: 0, type: img.type, size: img.size };
});
check('region shot is a PNG blob', regionShot.type === 'image/png');

// The dim overlay must not be baked into the capture: the test page
// background at the crop corner is near-white (248,250,252); with the
// rgba(0,0,0,0.45) overlay it would average ~137.
const corner = await editor.evaluate(async () => {
  const items = await CFDB.getAll();
  const bmp = await createImageBitmap(items[1].image);
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  const d = ctx.getImageData(5, 5, 1, 1).data;
  return [d[0], d[1], d[2]];
});
const brightness = (corner[0] + corner[1] + corner[2]) / 3;
check('region capture free of overlay tint', brightness > 200, `corner rgb=${corner.join(',')}`);

/* ---- 3. sessions follow domains ---- */
const testPage2 = await context.newPage();
await testPage2.goto('http://127.0.0.1:8897/');
await testPage2.bringToFront();
await popup.locator('#btn-visible').evaluate((b) => b.click());
await editor.waitForFunction(() => document.querySelectorAll('.thumb').length === 1, null, { timeout: 15000 });
const domains = await editor.evaluate(() => ({
  options: [...document.querySelectorAll('#domain-select option')].map((o) => o.value),
  current: document.querySelector('#domain-select').value,
  visible: document.getElementById('domain-section').style.display !== 'none',
}));
check('editor switches to new domain session', domains.current === '127.0.0.1', JSON.stringify(domains));
check('domain switcher lists both sites', domains.options.length === 2 && domains.options.includes('localhost'), domains.options.join(','));
check('new domain session has its own queue', true);

await popup.reload();
await popup.evaluate(() => { window.close = () => {}; });
await testPage2.bringToFront();   // in real use the popup opens over the site tab
await popup.reload();             // so the count reflects that site's domain
await popup.evaluate(() => { window.close = () => {}; });
const countText = await popup.locator('#session-count').textContent();
check('popup counts active site session', countText.includes('1 on this site') && countText.includes('3 total'), countText);

await editor.locator('#domain-select').selectOption('localhost');
await editor.waitForFunction(() => document.querySelectorAll('.thumb').length === 2, null, { timeout: 5000 });
check('switching back to localhost shows its 2 screenshots', true);

/* ---- 3b. capturing PageNote's own editor tab is rejected ---- */
const itemsBefore = await editor.evaluate(async () => (await CFDB.getAll()).length);
await editor.bringToFront(); // simulates: finished annotating, capture again without switching back
await popup.locator('#btn-visible').evaluate((b) => b.click());
await editor.locator('#error-banner').waitFor({ state: 'visible', timeout: 5000 });
const bannerText = await editor.locator('#error-banner').textContent();
await editor.locator('#error-banner').click(); // dismiss
const itemsAfter = await editor.evaluate(async () => (await CFDB.getAll()).length);
check('capturing the editor itself is rejected with a message',
  bannerText.includes('PageNote itself') && itemsAfter === itemsBefore, bannerText);

/* ---- 3c. site notes per domain (comments-style list) ---- */
await editor.locator('#site-note-input').fill('Whole page feels slow on first load.');
await editor.locator('#add-site-note').click();
await editor.waitForTimeout(400);
const noteSaved = await editor.evaluate(async () => {
  const meta = await CFDB.getMeta('localhost');
  return !!(meta && Array.isArray(meta.notes) &&
    meta.notes.some((n) => n.text === 'Whole page feels slow on first load.'));
});
check('site note added to the domain list', noteSaved === true);

/* ---- 4. full-page capture ---- */
await testPage.bringToFront();
await popup.locator('#btn-fullpage').evaluate((b) => b.click());
check('full-page capture lands in editor', await waitThumbs(3, 90000));

const fullShot = await editor.evaluate(async () => {
  const items = await CFDB.getAll();
  const localhostItems = items.filter((i) => i.url.includes('localhost:8899'));
  const bmp = await createImageBitmap(localhostItems[2].image); // visible, region, fullpage
  return { w: bmp.width, h: bmp.height };
});
check('full-page stitch is tall', fullShot.h > 1500, `${fullShot.w}x${fullShot.h}`);

/* ---- 5. export PDF with clean originals ---- */
const downloadPromise = editor.waitForEvent('download', { timeout: 30000 });
await editor.locator('#export').click();
await editor.locator('#opt-clean').check();
await editor.locator('#modal-ok').click();
const download = await downloadPromise;
await download.saveAs(PDF_PATH);

const dlSize = statSync(PDF_PATH).size;
const head = readFileSync(PDF_PATH).subarray(0, 5).toString();
check('PDF downloaded', head === '%PDF-', `${dlSize} bytes`);
const pdfText = readFileSync(PDF_PATH).toString('latin1');
const pageCount = (pdfText.match(/\/Type\s*\/Page[^s]/g) || []).length;
check('PDF pages: summary + one page per screenshot (+ clean copies)',
  pageCount >= 6, `${pageCount} pages`);
const imageCount = (pdfText.match(/\/Subtype\s*\/Image/g) || []).length;
// 6 placements but 4 unique: jsPDF dedupes identical images (items 2 and 3
// have no annotations, so their "clean copy" shares XObjects). Any missing
// screenshot drops this below 4.
check('PDF embeds every screenshot image', imageCount >= 4, `${imageCount} images`);
check('PDF contains only the exported domain', !pdfText.includes('<http://127.0.0.1:8897/>'));
check('PDF summary carries the site note', pdfText.includes('Whole page feels slow'));
const idxTech = pdfText.indexOf('## Technical details');
const idxFirstItem = pdfText.indexOf('1. Feedback Test Page');
check('technical details on page 1, before the item list',
  idxTech !== -1 && idxFirstItem !== -1 && idxTech < idxFirstItem,
  `tech@${idxTech} items@${idxFirstItem}`);
check('PDF is markdown-structured for AI extraction',
  pdfText.includes('# Website Feedback Report') && pdfText.includes('## Screenshot 1 of 3'),
  'headings present');
check('PDF summary uses a plain numbered list', pdfText.includes('1. Feedback Test Page'));
check('PDF URLs are markdown autolinks', pdfText.includes('<http://localhost:8899/>'));
check('PDF carries technical details and console errors',
  pdfText.includes('## Technical details') && pdfText.includes('pagenote-test-error'));

/* ---- 6. keep session on "No", then verify persistence across reload ---- */
await editor.locator('#modal-cancel').click(); // "No, keep it"
await testPage.bringToFront(); // editor defaults to the active tab's domain
await editor.reload();
await editor.waitForFunction(() => document.querySelectorAll('.thumb').length === 3, null, { timeout: 15000 });
check('session persists across editor reload', true);

/* ---- 7. reopen the editor without capturing ---- */
await editor.close();
const editor2Promise = context.waitForEvent('page');
await testPage.bringToFront();
await popup.locator('#btn-editor').evaluate((b) => b.click());
const editor2 = await editor2Promise;
await editor2.waitForURL(/editor\.html/);
await editor2.waitForFunction(() => document.querySelectorAll('.thumb').length === 3, null, { timeout: 15000 });
check('editor opens from the popup without capturing', true);

/* ---- 7b. popup Export PDF works with the editor already open ---- */
await popup.locator('#btn-export').evaluate((b) => b.click());
await editor2.locator('#opt-clean').waitFor({ timeout: 5000 }); // options modal appeared
const dl2Promise = editor2.waitForEvent('download', { timeout: 30000 });
await editor2.locator('#modal-ok').click();
const dl2 = await dl2Promise;
await dl2.saveAs('/tmp/opencode/test-feedback-popup.pdf');
const pdf2Head = readFileSync('/tmp/opencode/test-feedback-popup.pdf').subarray(0, 5).toString();
check('popup Export PDF triggers export on an open editor', pdf2Head === '%PDF-');
await editor2.locator('#modal-cancel').click(); // "No, keep it"

/* ---- 8. new session also clears the site note ---- */
await editor2.locator('#new-session').click();
await editor2.waitForTimeout(300);
await editor2.locator('#modal-ok').click(); // confirm
// Wait for the handler to fully finish: emptying localhost makes the
// editor switch the domain selector to the other site's session. Reading
// the meta any earlier races the (correct, but not instant) delete loop.
await editor2.waitForFunction(
  () => document.querySelector('#domain-select') && document.querySelector('#domain-select').value !== 'localhost',
  null, { timeout: 15000 }).catch(() => {});
const metaAfter = await editor2.evaluate(async () => await CFDB.getMeta('localhost'));
check('new session clears the domain\'s site note',
  metaAfter === undefined || metaAfter === null,
  `meta=${JSON.stringify(metaAfter)}`);

await context.close();
server.close();
server2.close();
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
