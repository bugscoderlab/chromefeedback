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

await editor.fill('#comment-input', 'The broken button does nothing when clicked.');
await editor.click('#add-comment');

await editor.waitForFunction(async () => {
  const items = await CFDB.getAll();
  return items.length === 1 && items[0].annotations.length === 2 && items[0].comments.length === 1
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
check('annotations persisted', saved.annotations === 2, `${saved.annotations} annotations`);
check('comment persisted', saved.comments === 1);
check('url captured', saved.url === 'http://localhost:8899/', saved.url);
check('title captured', saved.title === 'Feedback Test Page', saved.title);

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

/* ---- 4. full-page capture ---- */
await testPage.bringToFront();
await popup.locator('#btn-fullpage').evaluate((b) => b.click());
check('full-page capture lands in editor', await waitThumbs(3, 90000));

const fullShot = await editor.evaluate(async () => {
  const items = await CFDB.getAll();
  const bmp = await createImageBitmap(items[2].image);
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
check('PDF has many pages (summary + slices + clean copies)', pageCount >= 6, `${pageCount} pages`);

/* ---- 6. keep session on "No", then verify persistence across reload ---- */
await editor.locator('#modal-cancel').click(); // "No, keep it"
await editor.reload();
await editor.waitForFunction(() => document.querySelectorAll('.thumb').length === 3, null, { timeout: 15000 });
check('session persists across editor reload', true);

await context.close();
server.close();
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
