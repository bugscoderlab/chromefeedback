/* Region-select content script. Injected on demand.
 * Pass 1 (cf-begin-region-select): shows an overlay, user drags a box,
 *         resolves with the rect in viewport CSS pixels (or null if cancelled).
 * Pass 2 (cf-crop): crops a captureVisibleTab dataURL to that rect.
 */
(function () {
  if (window.__cfRegionSelectLoaded) return;
  window.__cfRegionSelectLoaded = true;

  const MIN_SIZE = 8;

  function beginSelect() {
    return new Promise((resolve) => {
      const dim = document.createElement('div');
      dim.style.cssText =
        'position:fixed;inset:0;background:rgba(0,0,0,0.45);cursor:crosshair;' +
        'z-index:2147483646;';
      const box = document.createElement('div');
      box.style.cssText =
        'position:fixed;display:none;outline:2147483647px solid rgba(0,0,0,0.45);' +
        'border:2px solid #2563eb;background:rgba(37,99,235,0.12);z-index:2147483647;' +
        'pointer-events:none;box-sizing:border-box;';
      const label = document.createElement('div');
      label.style.cssText =
        'position:fixed;display:none;background:#2563eb;color:#fff;font:12px/1.4 ' +
        'system-ui,sans-serif;padding:2px 6px;border-radius:4px;z-index:2147483647;' +
        'pointer-events:none;white-space:nowrap;';
      document.documentElement.appendChild(dim);
      document.documentElement.appendChild(box);
      document.documentElement.appendChild(label);

      let startX = 0, startY = 0, dragging = false;
      let done = false;

      function cleanup(result) {
        if (done) return;
        done = true;
        dim.remove(); box.remove(); label.remove();
        document.removeEventListener('mousemove', onMove, true);
        document.removeEventListener('mouseup', onUp, true);
        document.removeEventListener('keydown', onKey, true);
        // The capture fires as soon as we resolve — wait for the browser to
        // actually paint the overlay-free frame first, otherwise the dim
        // overlay and selection border get baked into the screenshot.
        requestAnimationFrame(() => requestAnimationFrame(() => {
          setTimeout(() => resolve(result), 100);
        }));
      }

      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); cleanup(null); }
      }

      function onDown(e) {
        if (e.button !== 0) return;
        e.preventDefault();
        dragging = true;
        startX = e.clientX; startY = e.clientY;
        box.style.display = 'block';
        onMove(e);
      }

      function onMove(e) {
        if (!dragging) return;
        const x = Math.min(startX, e.clientX);
        const y = Math.min(startY, e.clientY);
        const w = Math.abs(e.clientX - startX);
        const h = Math.abs(e.clientY - startY);
        box.style.left = x + 'px';
        box.style.top = y + 'px';
        box.style.width = w + 'px';
        box.style.height = h + 'px';
        label.style.display = 'block';
        label.style.left = x + 'px';
        label.style.top = Math.max(0, y - 22) + 'px';
        label.textContent = `${Math.round(w)} × ${Math.round(h)}`;
      }

      function onUp(e) {
        if (!dragging) return;
        dragging = false;
        const x = Math.min(startX, e.clientX);
        const y = Math.min(startY, e.clientY);
        const w = Math.abs(e.clientX - startX);
        const h = Math.abs(e.clientY - startY);
        if (w < MIN_SIZE || h < MIN_SIZE) return cleanup(null);
        cleanup({ x, y, width: w, height: h });
      }

      dim.addEventListener('mousedown', onDown, true);
      document.addEventListener('mousemove', onMove, true);
      document.addEventListener('mouseup', onUp, true);
      document.addEventListener('keydown', onKey, true);
    });
  }

  function cropImage(dataUrl, rect) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        try {
          // captureVisibleTab returns device pixels; the rect is CSS px.
          const scale = img.naturalWidth / window.innerWidth;
          const sx = Math.max(0, rect.x * scale);
          const sy = Math.max(0, rect.y * scale);
          const sw = Math.min(img.naturalWidth - sx, rect.width * scale);
          const sh = Math.min(img.naturalHeight - sy, rect.height * scale);
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(sw);
          canvas.height = Math.round(sh);
          canvas.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
          resolve(canvas.toDataURL('image/png'));
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => reject(new Error('Could not decode captured image'));
      img.src = dataUrl;
    });
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'cf-begin-region-select') {
      beginSelect().then(sendResponse);
      return true;
    }
    if (msg && msg.type === 'cf-crop') {
      cropImage(msg.dataUrl, msg.rect)
        .then((dataUrl) => sendResponse({ dataUrl }))
        .catch((err) => sendResponse({ error: String(err) }));
      return true;
    }
    return false;
  });
})();
