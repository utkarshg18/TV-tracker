/* ============================================================
   settings.js – Settings, Export/Import, Backup reminder
   ============================================================ */

import { getSetting, setSetting, exportAll, importAll, getAllEpisodes, getAllMedia } from '../db.js';
import { toast } from '../app.js';

import { esc } from '../utils.js';
import { subHeader, wireBack } from './components.js';

export async function renderSettings(el) {
  const apiKey = await getSetting('tmdbApiKey') || '';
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
      TV Tracker · All data stored locally · No account needed
    </div>
  `;

  wireBack(el, '#profile');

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
    if (!confirm('Delete ALL data? This cannot be undone.')) return;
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

