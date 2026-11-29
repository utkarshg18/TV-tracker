/* ============================================================
   db.js – IndexedDB wrapper
   Stores: media, episodes, settings, tombstones (v2)

   For syncing between devices:
   - every media/episode write stamps `updatedAt`
   - every delete leaves a tombstone { key: 'media:<id>' | 'episodes:<id>', deletedAt }
   - writes fire a 'tvtracker:changed' event (sync.js uploads soon after)
   - applySyncChanges() writes merged data WITHOUT touching timestamps or
     firing the event, so syncing never loops
   ============================================================ */

const DB_NAME = 'tvtracker';
const DB_VERSION = 2;

// Settings that must never leave this device (not in backups, not synced)
const PRIVATE_SETTINGS = new Set(['syncToken', 'lastSyncAt']);

let _db = null;
let _opening = null;

export function openDB() {
  if (_db) return Promise.resolve(_db);
  if (_opening) return _opening;
  _opening = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('media')) {
        const ms = db.createObjectStore('media', { keyPath: 'id' });
        ms.createIndex('type', 'type', { unique: false });
        ms.createIndex('status', 'status', { unique: false });
      }
      if (!db.objectStoreNames.contains('episodes')) {
        const es = db.createObjectStore('episodes', { keyPath: 'id' });
        es.createIndex('mediaId', 'mediaId', { unique: false });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('tombstones')) {
        db.createObjectStore('tombstones', { keyPath: 'key' });
      }
    };
    req.onsuccess = e => { _db = e.target.result; resolve(_db); };
    req.onerror = () => { _opening = null; reject(req.error); };
  });
  return _opening;
}

const now = () => new Date().toISOString();

function tx(storeName, mode = 'readonly') {
  return _db.transaction(storeName, mode).objectStore(storeName);
}

function req2p(r) {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

function done(t) {
  return new Promise((res, rej) => {
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

function changed() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('tvtracker:changed'));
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
  item.updatedAt = now();
  const r = await req2p(tx('media', 'readwrite').put(item));
  changed();
  return r;
}

export async function deleteMedia(id) {
  await openDB();
  const t = _db.transaction(['media', 'episodes', 'tombstones'], 'readwrite');
  const ts = t.objectStore('tombstones');
  const at = now();
  t.objectStore('media').delete(id);
  ts.put({ key: `media:${id}`, deletedAt: at });
  const epStore = t.objectStore('episodes');
  const eps = await req2p(epStore.index('mediaId').getAll(id));
  eps.forEach(ep => {
    epStore.delete(ep.id);
    ts.put({ key: `episodes:${ep.id}`, deletedAt: at });
  });
  await done(t);
  changed();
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

export async function getAllEpisodes() {
  await openDB();
  return req2p(tx('episodes').getAll());
}

export async function putEpisode(ep) {
  await openDB();
  ep.updatedAt = now();
  const r = await req2p(tx('episodes', 'readwrite').put(ep));
  changed();
  return r;
}

export async function putEpisodes(eps) {
  if (!eps.length) return;
  await openDB();
  const t = _db.transaction('episodes', 'readwrite');
  const store = t.objectStore('episodes');
  const at = now();
  eps.forEach(ep => { ep.updatedAt = at; store.put(ep); });
  await done(t);
  changed();
}

export async function deleteEpisode(id) {
  await openDB();
  const t = _db.transaction(['episodes', 'tombstones'], 'readwrite');
  t.objectStore('episodes').delete(id);
  t.objectStore('tombstones').put({ key: `episodes:${id}`, deletedAt: now() });
  await done(t);
  changed();
}

export async function deleteEpisodesForMedia(mediaId) {
  await openDB();
  const t = _db.transaction(['episodes', 'tombstones'], 'readwrite');
  const store = t.objectStore('episodes');
  const ts = t.objectStore('tombstones');
  const at = now();
  const eps = await req2p(store.index('mediaId').getAll(mediaId));
  eps.forEach(ep => {
    store.delete(ep.id);
    ts.put({ key: `episodes:${ep.id}`, deletedAt: at });
  });
  await done(t);
  changed();
}

// ---- Settings (never synced) ----
export async function getSetting(key) {
  await openDB();
  const r = await req2p(tx('settings').get(key));
  return r ? r.value : null;
}

export async function setSetting(key, value) {
  await openDB();
  return req2p(tx('settings', 'readwrite').put({ key, value }));
}

// ---- Backup export / import ----
export async function exportAll() {
  await openDB();
  const [media, episodes, settings] = await Promise.all([
    req2p(tx('media').getAll()),
    req2p(tx('episodes').getAll()),
    req2p(tx('settings').getAll()),
  ]);
  return {
    version: 1, exportedAt: now(), media, episodes,
    settings: settings.filter(s => !PRIVATE_SETTINGS.has(s.key)),
  };
}

// replace: this device's library becomes exactly the backup. Anything not in
// the backup gets a tombstone, so syncing removes it on other devices too.
export async function importAll(data, mode = 'merge') {
  await openDB();
  const t = _db.transaction(['media', 'episodes', 'settings', 'tombstones'], 'readwrite');
  const ms = t.objectStore('media');
  const es = t.objectStore('episodes');
  const ss = t.objectStore('settings');
  const ts = t.objectStore('tombstones');

  if (mode === 'replace') {
    const at = now();
    const keepM = new Set((data.media || []).map(m => m.id));
    const keepE = new Set((data.episodes || []).map(e => e.id));
    const [oldM, oldE] = await Promise.all([req2p(ms.getAllKeys()), req2p(es.getAllKeys())]);
    oldM.filter(id => !keepM.has(id)).forEach(id => ts.put({ key: `media:${id}`, deletedAt: at }));
    oldE.filter(id => !keepE.has(id)).forEach(id => ts.put({ key: `episodes:${id}`, deletedAt: at }));
    ms.clear(); es.clear();
  }

  (data.media || []).forEach(item => ms.put(item));
  (data.episodes || []).forEach(ep => es.put(ep));
  if (mode === 'replace') {
    (data.settings || []).forEach(s => {
      // keep this device's TMDB key and sync login
      if (s.key !== 'tmdbApiKey' && !PRIVATE_SETTINGS.has(s.key) && s.key !== 'syncRepo') ss.put(s);
    });
  }

  await done(t);
  changed();
}

// ---- Sync support (used by sync.js) ----
export async function getSyncSnapshot() {
  await openDB();
  const [media, episodes, tombstones] = await Promise.all([
    req2p(tx('media').getAll()),
    req2p(tx('episodes').getAll()),
    req2p(tx('tombstones').getAll()),
  ]);
  return { media, episodes, tombstones };
}

// changes: { putMedia: [], putEpisodes: [], delMedia: [ids], delEpisodes: [ids] }
// tombstones: the full merged tombstone list (replaces this device's list)
export async function applySyncChanges(changes, tombstones) {
  await openDB();
  const t = _db.transaction(['media', 'episodes', 'tombstones'], 'readwrite');
  const ms = t.objectStore('media');
  const es = t.objectStore('episodes');
  const ts = t.objectStore('tombstones');
  (changes.putMedia || []).forEach(r => ms.put(r));
  (changes.putEpisodes || []).forEach(r => es.put(r));
  (changes.delMedia || []).forEach(id => ms.delete(id));
  (changes.delEpisodes || []).forEach(id => es.delete(id));
  if (tombstones) {
    ts.clear();
    tombstones.forEach(x => ts.put(x));
  }
  await done(t);
}
