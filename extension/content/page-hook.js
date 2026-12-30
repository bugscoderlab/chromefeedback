/* Runs in the PAGE world (injected by context-collector.js) to observe
 * console.error, uncaught errors, and unhandled rejections. Relays them to
 * the content script via a CustomEvent. */
(function () {
  if (window.__cfPageHook) return;
  window.__cfPageHook = true;

  const send = (kind, text) => {
    window.dispatchEvent(new CustomEvent('__cf_page_error', { detail: { kind, text } }));
  };

  const orig = console.error;
  console.error = function () {
    send('console.error', Array.prototype.map.call(arguments, String).join(' '));
    return orig.apply(console, arguments);
  };

  window.addEventListener('error', (e) => {
    send('error', `${e.message || 'Script error'} @ ${e.filename || '?'}:${e.lineno || 0}`);
  });

  window.addEventListener('unhandledrejection', (e) => {
    send('unhandledrejection', String((e.reason && e.reason.message) || e.reason));
  });
})();
