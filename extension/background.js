/* Background service worker: capture orchestration, session storage,
 * and editor-tab management for the PageNote extension. */
importScripts('db.js');

let editorTabId = null;
let pendingEditorAction = null; // {type:'select', id} | {type:'export'} — delivered when the editor boots

const EXPECTED_EDITOR_VERSION = chrome.runtime.getManifest().version;

/** True when an ack/boot message reports a version different from the
 *  extension's (or none at all) — i.e. the tab runs stale code. */
function isStaleVersion(reported) {
  return reported !== EXPECTED_EDITOR_VERSION;
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === editorTabId) editorTabId = null;
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'open-editor') openEditor(null);
});

/* -------------------------------------------------- capture helpers */

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error('No active tab');
  return tab;
}

function isOwnPage(url) {
  return typeof url === 'string' && url.startsWith(chrome.runtime.getURL(''));
}

/** Capturing PageNote's own pages (the editor) is never what the user wants
 *  — say so in the editor's error banner instead of saving a bogus shot. */
async function rejectOwnPage(tab) {
  if (!isOwnPage(tab.url)) return;
  sendToTab(tab.id, {
    type: 'cf-show-error',
    text: 'This tab is PageNote itself — switch to the website tab you want to capture, then try again.',
  }).catch(() => {});
  throw new Error('Active tab is a PageNote page');
}

async function captureVisible(windowId) {
  return chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
}

function sendToTab(tabId, message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (resp) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(resp);
    });
  });
}

async function inject(tabId, file) {
  await chrome.scripting.executeScript({ target: { tabId }, files: [file] });
}

/** Ask the tab's collector for environment info + buffered page errors. */
async function collectContext(tabId) {
  try {
    const resp = await sendToTab(tabId, { type: 'cf-collect-context' });
    if (resp && resp.env) return resp;
  } catch { /* collector not there (file://, PDF viewer…) — fine */ }
  return { env: null, errors: [] };
}

/* -------------------------------------------------- capture flows */

async function captureVisibleFlow() {
  const tab = await activeTab();
  await rejectOwnPage(tab);
  const dataUrl = await captureVisible(tab.windowId);
  const ctx = await collectContext(tab.id);
  const item = await CFDB.createItem({ url: tab.url, title: tab.title, image: dataUrl, env: ctx.env, errors: ctx.errors });
  await openEditor(item.id);
}

async function captureRegionFlow() {
  const tab = await activeTab();
  await rejectOwnPage(tab);
  await inject(tab.id, 'content/select-region.js');
  const rect = await sendToTab(tab.id, { type: 'cf-begin-region-select' });
  const shot = await captureVisible(tab.windowId);
  // Hand the shot back to the same content script to crop it on a canvas
  // (service workers have no DOM/canvas).
  const cropped = await sendToTab(tab.id, { type: 'cf-crop', dataUrl: shot, rect });
  if (!cropped || !cropped.dataUrl) {
    throw new Error('Region crop failed: ' + ((cropped && cropped.error) || 'no result'));
  }
  const ctx = await collectContext(tab.id);
  const item = await CFDB.createItem({ url: tab.url, title: tab.title, image: cropped.dataUrl, env: ctx.env, errors: ctx.errors });
  await openEditor(item.id);
}

async function captureFullPageFlow() {
  const tab = await activeTab();
  await rejectOwnPage(tab);
  await inject(tab.id, 'content/capture-fullpage.js');
  const result = await sendToTab(tab.id, { type: 'cf-begin-fullpage-capture' });
  if (!result || !result.dataUrl) {
    throw new Error('Full-page capture failed: ' + ((result && result.error) || 'no result'));
  }
  const ctx = await collectContext(tab.id);
  const item = await CFDB.createItem({ url: tab.url, title: tab.title, image: result.dataUrl, env: ctx.env, errors: ctx.errors });
  await openEditor(item.id);
}

/* The content script stitches the page itself; it asks us for each slice. */
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'cf-capture-slice') {
    captureVisible(sender.tab.windowId)
      .then(sendResponse)
      .catch((err) => sendResponse({ error: String(err) }));
    return true; // async response
  }
  return false;
});

/* -------------------------------------------------- editor tab */

async function findEditorTab() {
  const url = chrome.runtime.getURL('editor/editor.html');
  const tabs = await chrome.tabs.query({ url });
  return tabs[0] || null;
}

async function openEditor(selectId) {
  const url = chrome.runtime.getURL('editor/editor.html');
  // In-memory id is only a fast path: service workers restart and lose
  // variables, so always fall back to finding the tab by its URL.
  let tab = null;
  if (editorTabId !== null) {
    try {
      tab = await chrome.tabs.get(editorTabId);
    } catch {
      editorTabId = null;
    }
  }
  if (!tab) {
    tab = await findEditorTab();
    editorTabId = tab ? tab.id : null;
  }
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    if (selectId) {
      try {
        const ack = await sendToTab(tab.id, { type: 'cf-select-item', id: selectId });
        if (isStaleVersion(ack && ack.v)) throw new Error('stale editor');
      } catch {
        // Stale or mid-reload editor: refresh it so it runs the current
        // version, and deliver the selection through the boot handshake
        // once it's back.
        pendingEditorAction = { type: 'select', id: selectId };
        try {
          await chrome.tabs.reload(tab.id);
        } catch {
          editorTabId = null;
        }
      }
    }
    return false; // reused an existing editor tab
  }
  // New tab: the editor asks for pending work once it has booted
  // (cf-editor-ready), so messages are never lost to a slow page load.
  if (selectId) pendingEditorAction = { type: 'select', id: selectId };
  const created = await chrome.tabs.create({ url });
  editorTabId = created.id;
  return true; // created a new editor tab
}

/* -------------------------------------------------- message routing */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('cf-')) return false;
  if (msg.type === 'cf-capture-slice') return false; // handled by the listener above

  (async () => {
    switch (msg.type) {
      case 'cf-capture-visible':
        return captureVisibleFlow();
      case 'cf-capture-region':
        return captureRegionFlow();
      case 'cf-capture-fullpage':
        return captureFullPageFlow();
      case 'cf-editor-ready': {
        const action = pendingEditorAction;
        pendingEditorAction = null;
        if (isStaleVersion(msg.v)) return { type: 'reload' };
        return action || {};
      }
      case 'cf-count': {
        // Count the active tab's domain session (plus a total), since
        // sessions follow domains.
        const tab = await activeTab();
        const domain = CFDB.domainOf(tab.url);
        const items = await CFDB.getAll();
        const count = items.filter((i) => CFDB.domainOf(i.url) === domain).length;
        return { count, total: items.length };
      }
      case 'cf-open-editor':
        return openEditor(msg.id || null);
      case 'cf-new-session':
        await CFDB.clear();
        if (editorTabId !== null) {
          sendToTab(editorTabId, { type: 'cf-session-cleared' }).catch(() => {});
        }
        return;
      case 'cf-export-pdf': {
        // Reused editor: ask it to export directly (acked — a stale editor
        // won't ack, in which case reload it and deliver via the boot
        // handshake). Newly created editor: its boot consumes the pending
        // action.
        const created = await openEditor(null);
        if (!created) {
          try {
            const ack = await sendToTab(editorTabId, { type: 'cf-export-request' });
            if (isStaleVersion(ack && ack.v)) throw new Error('stale editor');
          } catch {
            pendingEditorAction = { type: 'export' };
            try {
              await chrome.tabs.reload(editorTabId);
            } catch {
              editorTabId = null;
            }
          }
        } else {
          pendingEditorAction = { type: 'export' };
        }
        return;
      }
      default:
        return;
    }
  })()
    .then((result) => {
      const extra = result && typeof result === 'object' ? result : {};
      sendResponse({ ok: true, ...extra });
    })
    .catch((err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
  return true; // async response
});
