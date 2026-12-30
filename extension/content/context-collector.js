/* Always-on context collector. Runs at document_start on every page.
 * Buffers page errors (console.error, uncaught exceptions, unhandled
 * rejections) and answers with environment info when the user captures a
 * screenshot. Nothing is transmitted — the buffer is read locally, only
 * on capture, and only ends up in the user's own PDF. */
(function () {
  if (window.__cfCollectorLoaded) return;
  window.__cfCollectorLoaded = true;
  if (document.documentElement) {
    document.documentElement.setAttribute('data-pagenote-collector', '1');
  }

  const errors = [];        // unique errors, most recent last
  const index = new Map();  // "kind\ntext" -> entry in errors

  function record(kind, text) {
    text = String(text).slice(0, 400);
    const key = `${kind}\n${text}`;
    const existing = index.get(key);
    if (existing) {
      existing.count = (existing.count || 1) + 1;
      existing.at = new Date().toISOString();
      return;
    }
    if (errors.length >= 20) return;
    const entry = { kind, text, at: new Date().toISOString(), count: 1 };
    errors.push(entry);
    index.set(key, entry);
  }

  // 1) page-world hook via an external script — reliable execution, works
  //    at document_start. Blocked only by strict CSP; fallbacks below.
  (function injectPageHook() {
    const parent = document.documentElement || document.head || document.body;
    if (!parent) { setTimeout(injectPageHook, 10); return; }
    try {
      const script = document.createElement('script');
      script.src = chrome.runtime.getURL('content/page-hook.js');
      script.onload = () => script.remove(); // safe once loaded
      parent.appendChild(script);
    } catch { /* strict CSP — fallbacks still apply */ }
  })();

  // 2) events dispatched by the page-world hook
  window.addEventListener('__cf_page_error', (e) => {
    if (e.detail) record(e.detail.kind, e.detail.text);
  });

  // 3) this-world fallback for uncaught errors and rejections
  window.addEventListener('error', (e) => {
    record('error', `${e.message} @ ${e.filename}:${e.lineno}`);
  });
  window.addEventListener('unhandledrejection', (e) => {
    record('unhandledrejection', String((e.reason && e.reason.message) || e.reason));
  });

  function env() {
    const ua = navigator.userAgent;
    const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera'
      : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox'
      : /Version\/.*Safari/.test(ua) ? 'Safari' : 'Browser';
    const ver = (ua.match(/(Edg|OPR|Chrome|Firefox|Version)\/([\d.]+)/) || [])[2] || '';
    return {
      browser: browser + (ver ? ' ' + ver : ''),
      os: (ua.match(/\(([^)]+)\)/) || [])[1] || '',
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      dpr: window.devicePixelRatio || 1,
      language: navigator.language || '',
      capturedAt: new Date().toISOString(),
    };
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'cf-collect-context') {
      sendResponse({ env: env(), errors: errors.slice() });
    }
    return false;
  });
})();
