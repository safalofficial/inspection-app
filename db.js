// Tiny IndexedDB wrapper. Reports are JSON records; photos are Blobs in their own store.
window.DB = (function () {
  const NAME = 'inspection-app';
  const VERSION = 1;
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('reports')) db.createObjectStore('reports', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('photos')) {
          const photos = db.createObjectStore('photos', { keyPath: 'id' });
          photos.createIndex('reportId', 'reportId');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  function tx(store, mode, fn) {
    return open().then(db => new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      let result;
      Promise.resolve(fn(s)).then(r => { result = r; });
      t.oncomplete = () => resolve(result && result.result !== undefined ? result.result : result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    }));
  }

  return {
    allReports: () => tx('reports', 'readonly', s => s.getAll()),
    getReport: id => tx('reports', 'readonly', s => s.get(id)),
    putReport: r => tx('reports', 'readwrite', s => s.put(r)),
    deleteReport: id => open().then(db => new Promise((resolve, reject) => {
      const t = db.transaction(['reports', 'photos'], 'readwrite');
      t.objectStore('reports').delete(id);
      const idx = t.objectStore('photos').index('reportId');
      idx.openCursor(IDBKeyRange.only(id)).onsuccess = e => {
        const c = e.target.result;
        if (c) { c.delete(); c.continue(); }
      };
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    })),
    getPhoto: id => tx('photos', 'readonly', s => s.get(id)),
    putPhoto: p => tx('photos', 'readwrite', s => s.put(p)),
    deletePhoto: id => tx('photos', 'readwrite', s => s.delete(id)),
  };
})();
