/* Generate Chrome Web Store listing screenshots (1280x800 each):
 *  1. editor with annotations and a comment
 *  2. region-select overlay mid-capture
 *  3. exported PDF summary page in a tab
 * Run from tests/:  xvfb-run -a node store-shots.mjs
 */
import { chromium } from 'playwright';
import { createServer } from 'http';
import { rmSync } from 'fs';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';

const EXT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../extension');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../store-assets');
rmSync(OUT, { recursive: true, force: true });
await import('fs').then((fs) => fs.mkdirSync(OUT, { recursive: true }));

const digest = crypto.createHash('sha256').update(EXT_PATH, 'utf8').digest();
let extId = '';
for (let i = 0; i < 16; i++) extId += String.fromCharCode(97 + (digest[i] >> 4)) + String.fromCharCode(97 + (digest[i] & 15));

const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>SaaS Dashboard - Acme</title></head>
<body style="margin:0;font-family:sans-serif;background:#f8fafc">
<div style="position:fixed;top:0;left:0;right:0;background:#1e293b;color:#fff;padding:14px 20px">☰ Acme Dashboard</div>
<div style="padding:70px 24px;display:flex;gap:24px">
  <div style="flex:1;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:20px">
    <h2 style="margin-top:0">Revenue</h2>
    <p style="font-size:32px;font-weight:700;color:#16a34a">$12,430</p>
    <p style="color:#64748b">+8% vs last month</p>
    <button style="font-size:15px;padding:8px 16px;border-radius:8px;border:1px solid #cbd5e1;background:#fff">Export report</button>
  </div>
  <div style="flex:1;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:20px">
    <h2 style="margin-top:0">Active users</h2>
    <p style="font-size:32px;font-weight:700">1,024</p>
    <p style="color:#dc2626">▼ chart fails to load on refresh</p>
  </div>
</div>
</body></html>`;
const server = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(html); });
await new Promise((r) => server.listen(8899, r));

rmSync('/tmp/opencode/pw-profile', { recursive: true, force: true });
const context = await chromium.launchPersistentContext('/tmp/opencode/pw-profile', {
  headless: false,
  args: [`--disable-extensions-except=${EXT_PATH}`, `--load-extension=${EXT_PATH}`, '--no-sandbox', '--no-first-run'],
});

const testPage = await context.newPage();
await testPage.setViewportSize({ width: 1280, height: 800 });
await testPage.goto('http://localhost:8899/');
await testPage.waitForTimeout(400);

const popup = await context.newPage();
await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
await popup.evaluate(() => { window.close = () => {}; });

// capture + annotate
const editorPromise = context.waitForEvent('page');
await testPage.bringToFront();
await popup.locator('#btn-visible').evaluate((b) => b.click());
const editor = await editorPromise;
await editor.waitForURL(/editor\.html/);
await editor.setViewportSize({ width: 1280, height: 800 });
await editor.waitForTimeout(1200);

const stage = editor.locator('#stage');
const sb = await stage.boundingBox();
// box around the "Active users" card (right side of the page)
await editor.locator('[data-tool="rect"]').click();
await editor.mouse.move(sb.x + sb.width * 0.52, sb.y + sb.height * 0.22);
await editor.mouse.down();
await editor.mouse.move(sb.x + sb.width * 0.97, sb.y + sb.height * 0.48, { steps: 6 });
await editor.mouse.up();
await editor.locator('[data-tool="arrow"]').click();
await editor.mouse.move(sb.x + sb.width * 0.30, sb.y + sb.height * 0.62);
await editor.mouse.down();
await editor.mouse.move(sb.x + sb.width * 0.60, sb.y + sb.height * 0.44, { steps: 6 });
await editor.mouse.up();
await editor.fill('#comment-input', 'The Active users chart stays empty after refresh — looks like the API call is not fired.');
await editor.click('#add-comment');
await editor.waitForTimeout(400);
await editor.screenshot({ path: `${OUT}/screenshot-1-editor.png` });
console.log('shot 1: editor');

// region overlay on the target page
await testPage.bringToFront();
await popup.locator('#btn-region').evaluate((b) => b.click());
await testPage.waitForTimeout(500);
await testPage.mouse.move(300, 200);
await testPage.mouse.down();
await testPage.mouse.move(980, 560, { steps: 10 });
await testPage.screenshot({ path: `${OUT}/screenshot-2-region.png` });
await testPage.mouse.up();
console.log('shot 2: region select');

// export and show the PDF
const downloadPromise = editor.waitForEvent('download');
await editor.bringToFront();
await editor.locator('#export').click();
await editor.locator('#modal-ok').click();
const dl = await downloadPromise;
await dl.saveAs('/tmp/opencode/store-shot.pdf');
await editor.locator('#modal-cancel').click(); // keep session

const pdfPage = await context.newPage();
await pdfPage.setViewportSize({ width: 1280, height: 800 });
await pdfPage.goto('file:///tmp/opencode/store-shot.pdf');
await pdfPage.waitForTimeout(2500);
await pdfPage.screenshot({ path: `${OUT}/screenshot-3-pdf.png` });
console.log('shot 3: pdf');

await context.close();
server.close();
console.log('done ->', OUT);
