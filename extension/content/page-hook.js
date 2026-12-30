/* Runs in the PAGE world (injected by context-collector.js) to observe
 * console.error, uncaught errors, and unhandled rejections. Relays them to
 * the content script via a CustomEvent. */
(function () {
  if (window.__cfPageHook) return;
  window.__cfPageHook = true;

  /** Stringify console arguments usefully (Events, Errors, objects). */
  function fmt(arg) {
    if (typeof arg === 'string') return arg;
    if (arg instanceof Error) return arg.message + (arg.stack ? ` | ${arg.stack.split('\n')[1] || ''}` : '');
    if (arg && typeof arg === 'object') {
      if (typeof Event !== 'undefined' && arg instanceof Event) {
        // WebSocket/XHR 'error' Events carry no message — the target does.
        let s = `Event(${arg.type || '?'})`;
        try {
          if (arg.message) s += `: ${arg.message}`;
          if (arg.reason) s += ` reason: ${fmt(arg.reason)}`;
          const t = arg.target;
          if (t && t.url) s += ` (target: ${t.url})`;
          else if (t && t.tagName) s += ` (target: <${t.tagName.toLowerCase()}>)`;
        } catch { /* locked-down property access — keep what we have */ }
        return s;
      }
      try { return JSON.stringify(arg); } catch { return String(arg); }
    }
    return String(arg);
  }

  const send = (kind, text) => {
    window.dispatchEvent(new CustomEvent('__cf_page_error', { detail: { kind, text } }));
  };

  const orig = console.error;
  console.error = function () {
    send('console.error', Array.prototype.map.call(arguments, fmt).join(' '));
    return orig.apply(console, arguments);
  };

  window.addEventListener('error', (e) => {
    send('error', `${e.message || 'Script error'} @ ${e.filename || '?'}:${e.lineno || 0}`);
  });

  window.addEventListener('unhandledrejection', (e) => {
    send('unhandledrejection', String((e.reason && e.reason.message) || e.reason));
  });
})();
