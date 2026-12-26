// Tiny IndexedDB wrapper. Each signed-in person gets their own database on the device, so two
// people sharing a phone never see each other's cached reports. Reports are sync records (see
// sync.js); photos are Blobs with an `upload` or `remove` flag until the server has caught up.
(function () {
  const LEGACY = 'inspection-app'; // reports made before accounts existed

  function openDb(name) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('reports', { keyPath: 'id' });
        db.createObjectStore('photos', { keyPath: 'id' }).createIndex('reportId', 'reportId');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function store(name) {
    let dbPromise = null;
    const open = () => (dbPromise = dbPromise || openDb(name));
    const tx = async (table, mode, fn) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const t = db.transaction(table, mode);
        const req = fn(t.objectStore(table));
        t.oncomplete = () => resolve(req && req.result);
        t.onerror = t.onabort = () => reject(t.error);
      });
    };
    return {
      allReports: () => tx('reports', 'readonly', s => s.getAll()),
      putReport: r => tx('reports', 'readwrite', s => s.put(r)),
      getPhoto: id => tx('photos', 'readonly', s => s.get(id)),
      putPhoto: p => tx('photos', 'readwrite', s => s.put(p)),
      deletePhoto: id => tx('photos', 'readwrite', s => s.delete(id)),
      photosOf: reportId => tx('photos', 'readonly', s => s.index('reportId').getAll(reportId)),
      deleteReport: async id => {
        const db = await open();
        return new Promise((resolve, reject) => {
          const t = db.transaction(['reports', 'photos'], 'readwrite');
          t.objectStore('reports').delete(id);
          t.objectStore('photos').index('reportId').openCursor(IDBKeyRange.only(id)).onsuccess = e => {
            const c = e.target.result;
            if (c) { c.delete(); c.continue(); }
          };
          t.oncomplete = () => resolve();
          t.onerror = t.onabort = () => reject(t.error);
        });
      },
      destroy: async () => {
        if (dbPromise) (await dbPromise).close();
        dbPromise = null;
        await new Promise(resolve => {
          const req = indexedDB.deleteDatabase(name);
          req.onsuccess = req.onerror = req.onblocked = resolve;
        });
      },
    };
  }

  window.DB = {};
  window.openUserDb = userId => { window.DB = store(`${LEGACY}-${userId}`); };
  window.legacyDb = store(LEGACY);
})();
