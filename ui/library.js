'use strict';
// Local library in the extension's own IndexedDB (never uploaded).
(function (root) {
  const DB = 'nxt-audio-deck', VERSION = 1;
  let dbp = null;
  function open() {
    return dbp ||= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, VERSION);
      req.onupgradeneeded = () => {const db = req.result; db.createObjectStore('tracks', {keyPath: 'id'}); db.createObjectStore('kv');};
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    });
  }
  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode), req = fn(t.objectStore(store));
      t.oncomplete = () => resolve(req ? req.result : undefined); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error);
    });
  }
  const Library = {
    async all() {const list = await tx('tracks', 'readonly', s => s.getAll()); return list.sort((a, b) => a.added - b.added);},
    get: id => tx('tracks', 'readonly', s => s.get(id)),
    put: track => tx('tracks', 'readwrite', s => s.put(track)),
    remove: id => tx('tracks', 'readwrite', s => s.delete(id)),
    getKV: key => tx('kv', 'readonly', s => s.get(key)),
    setKV: (key, value) => tx('kv', 'readwrite', s => s.put(value, key)),
    newId: () => crypto.randomUUID(),
    notify() {try {new BroadcastChannel('nxt-deck-library').postMessage('changed');} catch {}},
  };
  root.DeckLibrary = Library;
})(globalThis);
