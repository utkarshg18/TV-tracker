/* ============================================================
   settings.js – Settings, Export/Import, Backup reminder
   ============================================================ */

import { getSetting, setSetting, exportAll, importAll, getAllEpisodes, getAllMedia } from '../db.js';
import { toast } from '../app.js';

import { esc } from '../utils.js';
import { subHeader, wireBack } from './components.js';
import { getSyncConfig, connectSync, disconnectSync, syncNow, onSyncStatus, ago } from '../sync.js';

let unsubscribeSync = null;

export async function renderSettings(el) {
  unsubscribeSync?.();
  const apiKey = await getSetting('tmdbApiKey') || '';
  const syncCfg = await getSyncConfig();
  const syncRepo = (await getSetting('syncRepo')) || '';
  const lastExport = await getSetting('lastExport');
  const daysSince = lastExport
    ? Math.floor((Date.now() - new Date(lastExport)) / 86400000)
    : null;
  const backupWarning = daysSince === null || daysSince >= 30;

  el.innerHTML = `
    ${subHeader('Settings')}

    ${backupWarning ? `
    <div class="backup-banner">
      ⚠️ ${daysSince === null ? 'You haven\'t exported your data yet.' : `Last export was ${daysSince} days ago.`}
      <a href="#" id="quick-export" style="margin-left:auto;white-space:nowrap">Export now</a>
    </div>` : ''}

    <div class="settings-section">
      <h2>TMDB API Key</h2>
      <div class="input-wrap">
        <label>Paste your TMDB API Key or API Read Access Token</label>
        <input type="password" class="text-input" id="api-key" value="${esc(apiKey)}" placeholder="API Key (32 chars) or token (eyJ…)" autocomplete="off" />
      </div>
      <button class="btn btn-primary" id="save-key">Save Key</button>
      <p class="text-sm text-muted mt-8">
        Get a free key at <strong>themoviedb.org → Settings → API</strong>.
        It's stored only on this device.
      </p>
    </div>

    <div class="settings-section" id="sync-section">
      <h2>Sync across devices</h2>
      ${syncCfg ? `
        <p class="text-sm" style="margin-bottom:4px">Synced with <strong>${esc(syncCfg.repo)}</strong> (private GitHub repository)</p>
        <p class="text-sm text-muted" id="sync-status">…</p>
        <div class="btn-row mt-12">
          <button class="btn btn-primary" id="btn-sync-now">Sync now</button>
          <button class="btn btn-secondary" id="btn-sync-off">Disconnect</button>
        </div>
        <p class="text-xs text-muted mt-8">Changes upload a few seconds after you make them, and every device downloads the latest copy when the app opens.</p>`
      : `
        <p class="text-sm text-muted" style="margin-bottom:12px">
          Keep the same shows, episodes and movies on your phone and PC, using a
          <strong>private</strong> GitHub repository. Set this up on each device.
        </p>
        <details style="margin-bottom:12px">
          <summary class="text-sm fw-bold" style="cursor:pointer">How to set it up (2 minutes)</summary>
          <ol class="text-sm text-muted" style="margin:8px 0 0 18px;line-height:1.7">
            <li>On github.com click <b>+ → New repository</b>, name it e.g. <code>tv-tracker-data</code>, choose <b>Private</b>, create.</li>
            <li>Go to <b>Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token</b>.</li>
            <li>Repository access: <b>Only select repositories</b> → your data repository.</li>
            <li>Permissions → Repository permissions → <b>Contents: Read and write</b>. Generate, then copy the token.</li>
            <li>Paste both below and tap <b>Connect</b>. Do the same on your other devices.</li>
          </ol>
        </details>
        <div class="input-wrap">
          <label>Private repository</label>
          <input class="text-input" id="sync-repo" value="${esc(syncRepo)}" placeholder="your-username/tv-tracker-data" autocomplete="off" autocapitalize="off" spellcheck="false">
        </div>
        <div class="input-wrap">
          <label>GitHub token</label>
          <input type="password" class="text-input" id="sync-token" placeholder="github_pat_…" autocomplete="off">
        </div>
        <button class="btn btn-primary" id="btn-sync-connect">Connect</button>
        <p class="text-xs text-muted mt-8">The token stays on this device and is never included in backups. Only your library is synced — not your TMDB key.</p>`}
    </div>

    <div class="settings-section">
      <h2>Backup &amp; Export</h2>
      <p class="text-sm text-muted" style="margin-bottom:12px">
        ${lastExport ? `Last export: ${new Date(lastExport).toLocaleDateString()}` : 'Never exported'}
      </p>
      <div class="btn-row">
        <button class="btn btn-primary" id="btn-export">Export JSON</button>
        <button class="btn btn-secondary" id="btn-export-csv">Export CSV</button>
      </div>
    </div>

    <div class="settings-section">
      <h2>Import</h2>
      <p class="text-sm text-muted" style="margin-bottom:12px">Restore from a previously exported JSON file.</p>
      <input type="file" id="import-file" accept=".json" style="display:none">
      <div class="btn-row">
        <button class="btn btn-secondary" id="btn-import-merge">Import (merge)</button>
        <button class="btn btn-danger" id="btn-import-replace">Import (replace)</button>
      </div>
    </div>

    <div class="settings-section">
      <h2>TV Time Import</h2>
      <p class="text-sm text-muted" style="margin-bottom:12px">Import your old TV Time export (CSV files).</p>
      <button class="btn btn-secondary" id="btn-tvtime">Open TV Time Importer</button>
    </div>

    <div class="settings-section">
      <h2>Danger Zone</h2>
      <button class="btn btn-danger" id="btn-clear">Clear All Data</button>
    </div>

    <div class="section-pad" style="color:var(--text3);font-size:.75rem;text-align:center">
      TV Tracker · ${syncCfg ? 'Synced with your private GitHub repository' : 'All data stored on this device'}
    </div>
  `;

  wireBack(el, '#profile');

  // ---- Sync ----
  const statusEl = el.querySelector('#sync-status');
  if (statusEl) {
    unsubscribeSync = onSyncStatus(s => {
      if (!statusEl.isConnected) return;
      statusEl.style.color = s.state === 'error' ? 'var(--danger)' : '';
      statusEl.textContent =
        s.state === 'syncing' ? 'Syncing…' :
        s.state === 'offline' ? 'Offline — will sync when you are back online' :
        s.state === 'error' ? `Sync failed: ${s.message}` :
        s.state === 'ok' ? `Last synced ${ago(s.at)}` : '';
    });
  }
  el.querySelector('#btn-sync-now')?.addEventListener('click', () => syncNow());
  el.querySelector('#btn-sync-off')?.addEventListener('click', async () => {
    if (!confirm('Stop syncing on this device? Your data stays here and in the GitHub repository.')) return;
    await disconnectSync();
    toast('Sync turned off on this device');
    renderSettings(el);
  });
  el.querySelector('#btn-sync-connect')?.addEventListener('click', async e => {
    const btn = e.currentTarget;
    const repo = el.querySelector('#sync-repo').value;
    const token = el.querySelector('#sync-token').value;
    if (!repo.trim() || !token.trim()) { toast('Enter the repository and the token'); return; }
    btn.disabled = true;
    btn.textContent = 'Connecting…';
    try {
      await connectSync(repo, token);
      toast('Connected — syncing');
      renderSettings(el);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Connect';
      alert(`Couldn't connect: ${err.message}`);
    }
  });

  el.querySelector('#save-key')?.addEventListener('click', async () => {
    const key = el.querySelector('#api-key').value.trim();
    await setSetting('tmdbApiKey', key);
    toast('API key saved');
  });

  el.querySelector('#quick-export')?.addEventListener('click', async e => {
    e.preventDefault();
    await doExportJSON();
  });

  el.querySelector('#btn-export')?.addEventListener('click', doExportJSON);
  el.querySelector('#btn-export-csv')?.addEventListener('click', doExportCSV);

  el.querySelector('#btn-import-merge')?.addEventListener('click', () => doImport('merge', el));
  el.querySelector('#btn-import-replace')?.addEventListener('click', () => doImport('replace', el));

  el.querySelector('#btn-tvtime')?.addEventListener('click', () => {
    window.location.hash = '#tvtime';
  });

  el.querySelector('#btn-clear')?.addEventListener('click', async () => {
    if (!confirm(syncCfg
      ? 'Delete ALL data? Sync is on, so this also deletes it on your other devices and in your GitHub data repository.'
      : 'Delete ALL data? This cannot be undone.')) return;
    if (!confirm('Are you sure? All shows, movies, and watched history will be deleted.')) return;
    // Re-use importAll replace with empty data to clear
    await importAll({ media: [], episodes: [], settings: [] }, 'replace');
    toast('All data cleared');
    renderSettings(el);
  });
}

async function doExportJSON() {
  try {
    const data = await exportAll();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const fname = `tvtracker-backup-${new Date().toISOString().slice(0,10)}.json`;
    await shareOrDownload(blob, fname);
    await setSetting('lastExport', new Date().toISOString());
    toast('Backup saved');
  } catch (err) {
    toast(err.name === 'AbortError' ? 'Export cancelled' : 'Export failed: ' + err.message);
  }
}

async function doExportCSV() {
  try {
    const [eps, media] = await Promise.all([getAllEpisodes(), getAllMedia()]);
    const mediaMap = Object.fromEntries(media.map(m => [m.id, m]));

    const rows = [['mediaId','title','type','season','episode','watchedAt']];
    eps.forEach(ep => {
      const m = mediaMap[ep.mediaId];
      rows.push([ep.mediaId, m?.title||'', 'tv', ep.season, ep.episode, ep.watchedAt||'']);
    });
    media.filter(m => m.type==='movie' && m.status==='watched').forEach(m => {
      rows.push([m.id, m.title, 'movie', '', '', m.watchedAt||'']);
    });

    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g,'""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    await shareOrDownload(blob, `tvtracker-history-${new Date().toISOString().slice(0,10)}.csv`);
    toast('CSV saved');
  } catch (err) {
    toast(err.name === 'AbortError' ? 'Export cancelled' : 'CSV export failed: ' + err.message);
  }
}

async function doImport(mode, el) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json';
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!data.version || !data.media) throw new Error('Invalid backup file');
      if (mode === 'replace' && !confirm(`Replace ALL data with ${data.media.length} items from backup?`)) return;
      await importAll(data, mode);
      toast(`Imported ${data.media.length} items (${mode})`);
      renderSettings(el);
    } catch (err) {
      toast('Import failed: ' + err.message);
    }
  };
  input.click();
}

// Phones: open the share sheet (save to Drive, send to yourself…).
// Computers: download the file. If sharing is refused — browsers only allow
// it straight after a tap, and building the backup can take a moment — fall
// back to a download instead of failing with "Permission denied".
// Throws AbortError only if the user closed the share sheet themselves.
async function shareOrDownload(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  const isPhone = matchMedia('(pointer: coarse)').matches;

  if (isPhone && navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return;
    } catch (err) {
      if (err.name === 'AbortError') throw err; // user cancelled
      // NotAllowedError etc. → download instead
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

