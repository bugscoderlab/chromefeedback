/* Shared IndexedDB layer for the PageNote extension.
 * Loaded as a classic script by the service worker (importScripts)
 * and by the editor page. Attaches everything to globalThis.CFDB.
 */
(function () {
  const DB_NAME = 'pagenote';
  const DB_VERSION = 2;
  const STORE = 'screenshots';
  const META = 'meta'; // per-domain data (site notes), keyed by domain

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(META)) {
          db.createObjectStore(META, { keyPath: 'domain' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function tx(db, mode, fn) {
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const store = t.objectStore(STORE);
      const out = fn(store);
      t.oncomplete = () => resolve(out && out._result !== undefined ? out._result : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  function reqResult(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function put(item) {
    const db = await openDB();
    return tx(db, 'readwrite', (store) => store.put(item));
  }

  async function get(id) {
    const db = await openDB();
    return reqResult(db.transaction(STORE, 'readonly').objectStore(STORE).get(id));
  }

  async function getAll() {
    const db = await openDB();
    const items = await reqResult(db.transaction(STORE, 'readonly').objectStore(STORE).getAll());
    items.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    return items;
  }

  async function count() {
    const db = await openDB();
    return reqResult(db.transaction(STORE, 'readonly').objectStore(STORE).count());
  }

  async function del(id) {
    const db = await openDB();
    return tx(db, 'readwrite', (store) => store.delete(id));
  }

  async function clear() {
    const db = await openDB();
    return tx(db, 'readwrite', (store) => store.clear());
  }

  async function getMeta(domain) {
    const db = await openDB();
    return reqResult(db.transaction(META, 'readonly').objectStore(META).get(domain));
  }

  async function putMeta(domain, comment) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction(META, 'readwrite');
      t.objectStore(META).put({ domain, comment, updatedAt: new Date().toISOString() });
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  }

  async function delMeta(domain) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction(META, 'readwrite');
      t.objectStore(META).delete(domain);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  }

  /** Hostname of a URL, '' if unparseable. Sessions are grouped by domain. */
  function domainOf(url) {
    try {
      return new URL(url).hostname || '';
    } catch {
      return '';
    }
  }

  /** Create a new session item. `image` is a Blob or dataURL string. */
  async function createItem({ url, title, image, env, errors }) {
    const blob = typeof image === 'string' ? dataUrlToBlob(image) : image;
    const item = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      url: url || '',
      title: title || '',
      domain: domainOf(url),
      image: blob,
      env: env || null,
      errors: Array.isArray(errors) ? errors : [],
      annotations: [],
      comments: [],
    };
    await put(item);
    return item;
  }

  function dataUrlToBlob(dataUrl) {
    const [head, body] = dataUrl.split(',');
    const mime = (head.match(/data:(.*?);/) || [])[1] || 'image/png';
    const bin = atob(body);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  globalThis.CFDB = { put, get, getAll, count, del, clear, createItem, dataUrlToBlob, domainOf, getMeta, putMeta, delMeta };
})();
