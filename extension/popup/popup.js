/* Popup logic: capture triggers, session info, export/new-session routing. */

const statusEl = document.getElementById('status');
const countEl = document.getElementById('session-count');

function setStatus(text, ok) {
  statusEl.textContent = text || '';
  statusEl.classList.toggle('ok', !!ok);
}

function send(type, extra) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type, ...(extra || {}) }, (resp) => {
      resolve(resp || { ok: true });
    });
  });
}

function fireAndForget(type) {
  chrome.runtime.sendMessage({ type }, () => { void chrome.runtime.lastError; });
}

async function refreshCount() {
  // The popup can't reach the service worker's IndexedDB directly without
  // messaging, so ask the background page... it exposes count via a message.
  const resp = await send('cf-count');
  const n = (resp && resp.count) || 0;
  const total = (resp && resp.total) || 0;
  countEl.textContent = total > n
    ? `${n} on this site · ${total} total`
    : `${n} screenshot${n === 1 ? '' : 's'}`;
}

async function doCapture(type) {
  // Close instantly so the user can start selecting/dragging on the page
  // without the popup in the way; the background worker does the work.
  fireAndForget(type);
  window.close();
}

document.getElementById('btn-visible').addEventListener('click', () => doCapture('cf-capture-visible'));
document.getElementById('btn-region').addEventListener('click', () => doCapture('cf-capture-region'));
document.getElementById('btn-fullpage').addEventListener('click', () => doCapture('cf-capture-fullpage'));

document.getElementById('btn-editor').addEventListener('click', async () => {
  await send('cf-open-editor');
  window.close();
});

document.getElementById('btn-export').addEventListener('click', async () => {
  await send('cf-export-pdf');
  window.close();
});

document.getElementById('btn-new').addEventListener('click', async () => {
  if (!confirm('Start a new session? This deletes all screenshots and comments in the current one.')) return;
  await send('cf-new-session');
  refreshCount();
  setStatus('New session started', true);
});

refreshCount();
