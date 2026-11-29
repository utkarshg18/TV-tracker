/* ============================================================
   sync.js – Keep your library the same on every device, using a
   PRIVATE GitHub repository as the shared copy.

   The data lives in one gzip-compressed JSON file in that repo:
     tvtracker-data.json.gz  →  { version, savedAt, media, episodes, tombstones }

   A sync: download the file → merge it with this device → save the merged
   result here → upload it if it differs. Merging is per show / episode /
   movie: the newest `updatedAt` wins, and a deletion (tombstone) wins over
   anything older than it. If two devices upload at the same moment GitHub
   rejects the second one (stale sha) and it simply syncs again.

   Needs: settings 'syncRepo' ("owner/name") and 'syncToken' (a fine-grained
   GitHub token with Contents read & write on that repo only). The token
   never leaves this device except to api.github.com.
   ============================================================ */

import { getSetting, setSetting, getSyncSnapshot, applySyncChanges } from './db.js';

const API = 'https://api.github.com';
const FILE = 'tvtracker-data.json.gz';
const TOMBSTONE_DAYS = 180;
const UPLOAD_DELAY = 4000; // ms after the last change

let running = null;
let again = false;
let timer = null;
let status = { state: 'off' };
const listeners = new Set();

// ---- Status for the UI ----
export function onSyncStatus(fn) {
  listeners.add(fn);
  fn(status);
  return () => listeners.delete(fn);
}
function setStatus(s) {
  status = s;
  listeners.forEach(fn => { try { fn(s); } catch {} });
}
export const getSyncStatus = () => status;

export async function getSyncConfig() {
  const [repo, token] = await Promise.all([getSetting('syncRepo'), getSetting('syncToken')]);
  return repo && token ? { repo, token } : null;
}

// ---- GitHub API ----
const headers = (token, accept = 'application/vnd.github+json') => ({
  Authorization: `Bearer ${token}`,
  Accept: accept,
  'X-GitHub-Api-Version': '2022-11-28',
});

async function ghError(res) {
  if (res.status === 401) return new Error('GitHub rejected the token (expired or wrong?)');
  if (res.status === 403) return new Error("The token isn't allowed to change this repository");
  if (res.status === 404) return new Error('Repository not found, or the token has no access to it');
  return new Error(`GitHub error ${res.status}`);
}

// Check the repo exists, is PRIVATE and the token can write to it
export async function testConnection(repo, token) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Repository should look like your-username/tv-tracker-data');
  const res = await fetch(`${API}/repos/${repo}`, { headers: headers(token), cache: 'no-store' });
  if (!res.ok) throw await ghError(res);
  const info = await res.json();
  if (!info.private) {
    throw new Error('That repository is PUBLIC — anyone could read your watch history. Make it private (Settings → Danger Zone → Change visibility) or use a new private one.');
  }
  if (info.permissions && !info.permissions.push) throw new Error("The token can read but not write this repository — give it Contents: Read and write");
  return info;
}

async function pull(cfg) {
  const url = `${API}/repos/${cfg.repo}/contents/${FILE}`;
  const res = await fetch(url, { headers: headers(cfg.token), cache: 'no-store' });
  if (res.status === 404) {
    await testConnection(cfg.repo, cfg.token); // repo fine → file just doesn't exist yet
    return null;
  }
  if (!res.ok) throw await ghError(res);
  const meta = await res.json();
  let bytes;
  if (meta.content) {
    bytes = b64ToBytes(meta.content.replace(/\s/g, ''));
  } else {
    // files over 1 MB don't include content — fetch the raw bytes
    const raw = await fetch(url, { headers: headers(cfg.token, 'application/vnd.github.raw'), cache: 'no-store' });
    if (!raw.ok) throw await ghError(raw);
    bytes = new Uint8Array(await raw.arrayBuffer());
  }
  return { sha: meta.sha, data: normalize(JSON.parse(await gunzip(bytes))) };
}

async function push(cfg, data, sha) {
  const body = {
    message: `Sync from ${deviceName()}`,
    content: bytesToB64(await gzip(JSON.stringify({ version: 1, savedAt: new Date().toISOString(), ...data }))),
    ...(sha ? { sha } : {}),
  };
  const res = await fetch(`${API}/repos/${cfg.repo}/contents/${FILE}`, {
    method: 'PUT',
    headers: { ...headers(cfg.token), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.status === 409 || res.status === 422) {
    const err = new Error('Another device synced at the same time');
    err.conflict = true;
    throw err;
  }
  if (!res.ok) throw await ghError(res);
}

// ---- Merge ----
const ts = r => r?.updatedAt || '';

function normalize(d) {
  return { media: d?.media || [], episodes: d?.episodes || [], tombstones: d?.tombstones || [] };
}

export function merge(local, remote) {
  local = normalize(local);
  remote = normalize(remote);

  const cutoff = new Date(Date.now() - TOMBSTONE_DAYS * 864e5).toISOString();
  const tomb = new Map();
  for (const t of [...local.tombstones, ...remote.tombstones]) {
    if (!tomb.has(t.key) || t.deletedAt > tomb.get(t.key)) tomb.set(t.key, t.deletedAt);
  }

  const pick = (kind, a, b) => {
    const byId = new Map();
    for (const r of [...a, ...b]) {
      const cur = byId.get(r.id);
      if (!cur || ts(r) > ts(cur)) byId.set(r.id, r);
    }
    return [...byId.values()].filter(r => {
      const deletedAt = tomb.get(`${kind}:${r.id}`);
      return !deletedAt || ts(r) > deletedAt; // re-added after deletion → keep
    });
  };

  return {
    media: pick('media', local.media, remote.media),
    episodes: pick('episodes', local.episodes, remote.episodes),
    tombstones: [...tomb]
      .filter(([, at]) => at >= cutoff)
      .map(([key, deletedAt]) => ({ key, deletedAt })),
  };
}

// What this device must change to match `merged`
function diffLocal(local, merged) {
  const out = { putMedia: [], putEpisodes: [], delMedia: [], delEpisodes: [] };
  for (const [kind, put, del] of [['media', 'putMedia', 'delMedia'], ['episodes', 'putEpisodes', 'delEpisodes']]) {
    const mine = new Map(local[kind].map(r => [r.id, r]));
    const keep = new Set();
    for (const r of merged[kind]) {
      keep.add(r.id);
      const l = mine.get(r.id);
      if (!l || ts(l) !== ts(r)) out[put].push(r);
    }
    for (const id of mine.keys()) if (!keep.has(id)) out[del].push(id);
  }
  out.count = out.putMedia.length + out.putEpisodes.length + out.delMedia.length + out.delEpisodes.length;
  return out;
}

// Stable text form, to tell whether the remote copy is already up to date
function canon(d) {
  const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const byKey = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  return JSON.stringify([
    [...d.media].sort(byId).map(r => [r.id, ts(r)]),
    [...d.episodes].sort(byId).map(r => [r.id, ts(r)]),
    [...d.tombstones].sort(byKey).map(t => [t.key, t.deletedAt]),
  ]);
}

// ---- Sync ----
export function syncNow() {
  if (running) { again = true; return running; }
  clearTimeout(timer);
  timer = null;

  running = (async () => {
    const cfg = await getSyncConfig();
    if (!cfg) { setStatus({ state: 'off' }); return; }
    if (!navigator.onLine) { setStatus({ state: 'offline' }); return; }
    setStatus({ state: 'syncing' });

    let localChanged = false;
    try {
      for (let attempt = 0; ; attempt++) {
        const remote = await pull(cfg);
        const local = await getSyncSnapshot();
        const merged = merge(local, remote?.data);

        const diff = diffLocal(local, merged);
        await applySyncChanges(diff, merged.tombstones);
        if (diff.count) localChanged = true;

        if (!remote || canon(merged) !== canon(remote.data)) {
          try {
            await push(cfg, merged, remote?.sha);
          } catch (err) {
            if (err.conflict && attempt < 3) continue; // someone else just synced: redo
            throw err;
          }
        }
        break;
      }
      const at = new Date().toISOString();
      await setSetting('lastSyncAt', at);
      setStatus({ state: 'ok', at });
      if (localChanged) window.dispatchEvent(new Event('tvtracker:synced'));
    } catch (err) {
      setStatus({ state: 'error', message: err.message });
    }
  })().finally(() => {
    running = null;
    if (again) { again = false; syncNow(); }
  });
  return running;
}

// Upload a few seconds after the last change
export function scheduleSync(delay = UPLOAD_DELAY) {
  clearTimeout(timer);
  timer = setTimeout(syncNow, delay);
}

let started = false;
export async function initSync() {
  if (started) return;
  started = true;
  window.addEventListener('tvtracker:changed', async () => {
    if (await getSyncConfig()) scheduleSync();
  });
  window.addEventListener('online', () => syncNow());
  document.addEventListener('visibilitychange', async () => {
    if (!(await getSyncConfig())) return;
    if (document.visibilityState === 'hidden') {
      if (timer) syncNow(); // upload pending changes before the app is put away
    } else {
      const last = await getSetting('lastSyncAt');
      if (!last || Date.now() - new Date(last) > 30_000) syncNow();
    }
  });
  const last = await getSetting('lastSyncAt');
  setStatus((await getSyncConfig()) ? { state: 'ok', at: last } : { state: 'off' });
  syncNow();
}

export async function connectSync(repo, token) {
  repo = repo.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
  token = token.trim();
  await testConnection(repo, token);
  await setSetting('syncRepo', repo);
  await setSetting('syncToken', token);
  return syncNow();
}

export async function disconnectSync() {
  await setSetting('syncToken', null);
  await setSetting('lastSyncAt', null);
  setStatus({ state: 'off' });
}

// ---- Helpers ----
function deviceName() {
  const ua = navigator.userAgent;
  if (/Pixel/i.test(ua)) return 'Pixel';
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad/i.test(ua)) return 'iPhone';
  if (/Windows/i.test(ua)) return 'Windows PC';
  if (/Mac/i.test(ua)) return 'Mac';
  return 'a device';
}

async function gzip(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function b64ToBytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// "2 min ago"
export function ago(iso) {
  if (!iso) return 'never';
  const s = Math.round((Date.now() - new Date(iso)) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}
