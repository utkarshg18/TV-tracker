/* ============================================================
   db.js – IndexedDB wrapper (versioned, v1)
   Stores: media, episodes, settings
   ============================================================ */

const DB_NAME = 'tvtracker';
const DB_VERSION = 1;

let _db = null;

export function openDB() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      // media store
      if (!db.objectStoreNames.contains('media')) {
        const ms = db.createObjectStore('media', { keyPath: 'id' });
        ms.createIndex('type', 'type', { unique: false });
        ms.createIndex('status', 'status', { unique: false });
      }
      // episodes store
      if (!db.objectStoreNames.contains('episodes')) {
        const es = db.createObjectStore('episodes', { keyPath: 'id' });
        es.createIndex('mediaId', 'mediaId', { unique: false });
      }
      // settings store
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
    };
    req.onsuccess = e => { _db = e.target.result; resolve(_db); };
    req.onerror = () => reject(req.error);
  });
}

function tx(storeName, mode = 'readonly') {
  return _db.transaction(storeName, mode).objectStore(storeName);
}

function req2p(r) {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

// ---- Media ----
export async function getMedia(id) {
  await openDB();
  return req2p(tx('media').get(id));
}

export async function getAllMedia() {
  await openDB();
  return req2p(tx('media').getAll());
}

export async function putMedia(item) {
  await openDB();
  item.updatedAt = new Date().toISOString();
  return req2p(tx('media', 'readwrite').put(item));
}

export async function deleteMedia(id) {
  await openDB();
  const store = _db.transaction(['media', 'episodes'], 'readwrite');
  store.objectStore('media').delete(id);
  // delete all episodes for this media
  const epStore = store.objectStore('episodes');
  const idx = epStore.index('mediaId');
  const eps = await req2p(idx.getAll(id));
  eps.forEach(ep => epStore.delete(ep.id));
  return new Promise((res, rej) => {
    store.oncomplete = res;
    store.onerror = () => rej(store.error);
  });
}

// ---- Episodes ----
export async function getWatchedEpisodes(mediaId) {
  await openDB();
  return req2p(tx('episodes').index('mediaId').getAll(mediaId));
}

export async function getEpisode(id) {
  await openDB();
  return req2p(tx('episodes').get(id));
}

export async function putEpisode(ep) {
  await openDB();
  return req2p(tx('episodes', 'readwrite').put(ep));
}

export async function deleteEpisode(id) {
  await openDB();
  return req2p(tx('episodes', 'readwrite').delete(id));
}

export async function getAllEpisodes() {
  await openDB();
  return req2p(tx('episodes').getAll());
}

// ---- Batch episode ops ----
export async function putEpisodes(eps) {
  await openDB();
  const store = tx('episodes', 'readwrite');
  return Promise.all(eps.map(ep => req2p(store.put(ep))));
}

export async function deleteEpisodesForMedia(mediaId) {
  await openDB();
  const store = _db.transaction('episodes', 'readwrite').objectStore('episodes');
  const eps = await req2p(store.index('mediaId').getAll(mediaId));
  return Promise.all(eps.map(ep => req2p(store.delete(ep.id))));
}

// ---- Settings ----
export async function getSetting(key) {
  await openDB();
  const r = await req2p(tx('settings').get(key));
  return r ? r.value : null;
}

export async function setSetting(key, value) {
  await openDB();
  return req2p(tx('settings', 'readwrite').put({ key, value }));
}

// ---- Export / Import ----
export async function exportAll() {
  await openDB();
  const [media, episodes, settings] = await Promise.all([
    req2p(tx('media').getAll()),
    req2p(tx('episodes').getAll()),
    req2p(tx('settings').getAll()),
  ]);
  return { version: 1, exportedAt: new Date().toISOString(), media, episodes, settings };
}

export async function importAll(data, mode = 'merge') {
  await openDB();
  const t = _db.transaction(['media', 'episodes', 'settings'], 'readwrite');
  const ms = t.objectStore('media');
  const es = t.objectStore('episodes');
  const ss = t.objectStore('settings');

  if (mode === 'replace') {
    ms.clear(); es.clear();
    // don't wipe settings (keep API key)
  }

  (data.media || []).forEach(item => ms.put(item));
  (data.episodes || []).forEach(ep => es.put(ep));
  if (mode === 'replace') {
    (data.settings || []).forEach(s => {
      if (s.key !== 'tmdbApiKey') ss.put(s); // keep local key
    });
  }

  return new Promise((res, rej) => {
    t.oncomplete = res;
    t.onerror = () => rej(t.error);
  });
}

