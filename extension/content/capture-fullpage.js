/* Full-page capture content script. Injected on demand.
 * Scrolls the page viewport-by-viewport, asks the background worker for a
 * captureVisibleTab slice after each scroll, stitches slices on a canvas,
 * and resolves cf-begin-fullpage-capture with the final PNG dataURL.
 */
(function () {
  if (window.__cfFullpageLoaded) return;
  window.__cfFullpageLoaded = true;

  const MAX_VIEWPORTS = 20; // safety cap against infinite-scroll pages
  const SETTLE_MS = 350;    // wait after each scroll (paint + lazy content)

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** captureVisibleTab is rate-limited (~2/second); retry through quota errors. */
  async function captureSlice() {
    const attempt = () => new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: 'cf-capture-slice' }, (resp) => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        if (resp && resp.error) return reject(new Error(resp.error));
        resolve(resp);
      });
    });
    for (let tries = 0; ; tries++) {
      try {
        return await attempt();
      } catch (err) {
        if (tries >= 6 || !/quota/i.test(String(err))) throw err;
        await sleep(700);
      }
    }
  }

  function loadImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not decode slice'));
      img.src = dataUrl;
    });
  }

  async function beginCapture() {
    const root = document.documentElement;
    const prevScroll = { x: window.scrollX, y: window.scrollY };
    const prevBehavior = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';

    // Hide fixed-position elements so they don't smear across slices.
    const fixed = [];
    for (const el of document.querySelectorAll('*')) {
      try {
        if (getComputedStyle(el).position === 'fixed') {
          fixed.push([el, el.style.visibility]);
          el.style.visibility = 'hidden';
        }
      } catch { /* cross-origin internals etc. — skip */ }
    }

    try {
      const docW = Math.max(root.scrollWidth, document.body ? document.body.scrollWidth : 0, window.innerWidth);
      let docH = Math.max(root.scrollHeight, document.body ? document.body.scrollHeight : 0, window.innerHeight);
      docH = Math.min(docH, window.innerHeight * MAX_VIEWPORTS);

      window.scrollTo(0, 0);
      await sleep(SETTLE_MS);
      const first = await loadImage(await captureSlice());
      const px = first.naturalWidth / window.innerWidth; // device px per CSS px

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(docW * px);
      canvas.height = Math.round(docH * px);
      const ctx = canvas.getContext('2d');

      for (let y = 0; y < docH; y += window.innerHeight) {
        window.scrollTo(0, y);
        await sleep(SETTLE_MS);
        const dataUrl = await captureSlice();
        const img = await loadImage(dataUrl);
        ctx.drawImage(img, 0, Math.round(y * px));
      }

      return { dataUrl: canvas.toDataURL('image/png') };
    } finally {
      for (const [el, vis] of fixed) el.style.visibility = vis;
      root.style.scrollBehavior = prevBehavior;
      window.scrollTo(prevScroll.x, prevScroll.y);
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'cf-begin-fullpage-capture') {
      beginCapture()
        .then(sendResponse)
        .catch((err) => sendResponse({ error: String((err && err.message) || err) }));
      return true;
    }
    return false;
  });
})();
