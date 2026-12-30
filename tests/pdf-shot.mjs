import { chromium } from 'playwright';

const context = await chromium.launchPersistentContext('/tmp/opencode/pw-profile2', {
  headless: false,
  args: ['--no-sandbox', '--no-first-run'],
});
const page = await context.newPage();
await page.goto('file:///tmp/opencode/test-feedback.pdf#page=1');
await page.waitForTimeout(2500);
await page.screenshot({ path: '/tmp/opencode/pdf-page1.png' });
await page.goto('file:///tmp/opencode/test-feedback.pdf#page=3');
await page.waitForTimeout(2500);
await page.screenshot({ path: '/tmp/opencode/pdf-page3.png' });
await context.close();
console.log('done');
