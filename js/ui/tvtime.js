/* ============================================================
   tvtime.js – TV Time GDPR data importer
   
   Handles the actual TV Time GDPR export format:
   - tracking-prod-records-v2.csv  → episode watch history
     cols: series_name, s_id (TVDB ID), season_number, episode_number,
           created_at (watch date), episode_id
   - followed_tv_show.csv          → shows you followed (even with 0 episodes)
     cols: tv_show_name, tv_show_id (TVDB ID), created_at, active
   - tracking-prod-records.csv     → movies (entity_type='movie')
     cols: movie_name, release_date, watch_date, entity_type, movie_name
   ============================================================ */

import { rateLimitedGet, posterUrl } from '../tmdb.js';
import { putMedia, putEpisode, putEpisodes, getMedia } from '../db.js';
import { toast, navigate } from '../app.js';

import { esc } from '../utils.js';

export function renderTVTimeImport(el) {
  el.innerHTML = `
    <div class="page-header">
      <button class="btn btn-icon" id="back">${icons.back}</button>
      <h1>TV Time Import</h1>
    </div>

    <div class="settings-section">
      <h2>Your TV Time GDPR Export</h2>
      <p class="text-sm text-muted" style="line-height:1.6">
        Select files from inside your <strong>gdpr-data.zip</strong>
        (extract it first). The importer needs these files:
      </p>
      <ul class="text-sm text-muted" style="margin:8px 0 0 16px;line-height:2">
        <li><code>tracking-prod-records-v2.csv</code> — episode history</li>
        <li><code>followed_tv_show.csv</code> — shows you followed</li>
        <li><code>tracking-prod-records.csv</code> — movies</li>
      </ul>
      <p class="text-sm text-muted" style="margin-top:8px">
        All three are optional — import whichever you have.
      </p>
    </div>

    <div class="settings-section">
      <h2>Select Files</h2>
      <div class="input-wrap">
        <label>tracking-prod-records-v2.csv <span class="badge badge-accent">episodes</span></label>
        <input type="file" id="file-episodes" accept=".csv" class="text-input" style="padding:8px">
      </div>
      <div class="input-wrap">
        <label>followed_tv_show.csv <span class="badge">followed shows</span></label>
        <input type="file" id="file-followed" accept=".csv" class="text-input" style="padding:8px">
      </div>
      <div class="input-wrap">
        <label>tracking-prod-records.csv <span class="badge badge-warning" style="color:#fff;background:var(--warning)">movies</span></label>
        <input type="file" id="file-movies" accept=".csv" class="text-input" style="padding:8px">
      </div>
      <button class="btn btn-primary btn-full mt-12" id="btn-start">Start Import</button>
    </div>

    <div id="import-status" style="display:none" class="settings-section">
      <h2>Progress</h2>
      <div class="progress-wrap" style="height:8px;margin-bottom:8px">
        <div class="progress-bar" id="imp-bar" style="width:0%;transition:width .4s"></div>
      </div>
      <div id="imp-label" class="text-sm text-muted">Preparing…</div>
      <div class="import-log" id="imp-log"></div>
    </div>

    <div id="unmatched-section" style="display:none" class="settings-section">
      <h2>⚠ Unmatched Items</h2>
      <p class="text-sm text-muted" style="margin-bottom:12px">
        These couldn't be matched automatically. Search for the correct TMDB result.
      </p>
      <div id="unmatched-list"></div>
    </div>
  `;

  el.querySelector('#back').onclick = () => history.back();
  el.querySelector('#btn-start').onclick = () => startImport(el);
}

async function startImport(el) {
  const epFile      = el.querySelector('#file-episodes').files[0];
  const followFile  = el.querySelector('#file-followed').files[0];
  const movieFile   = el.querySelector('#file-movies').files[0];

  if (!epFile && !followFile && !movieFile) {
    toast('Select at least one CSV file');
    return;
  }

  el.querySelector('#btn-start').disabled = true;
  el.querySelector('#import-status').style.display = 'block';

  const bar   = el.querySelector('#imp-bar');
  const label = el.querySelector('#imp-label');
  const log   = el.querySelector('#imp-log');
  const unmatched = [];

  function logLine(msg, cls = '') {
    const d = document.createElement('div');
    d.className = cls;
    d.textContent = msg;
    log.appendChild(d);
    log.scrollTop = log.scrollHeight;
  }

  function setProgress(pct, msg) {
    bar.style.width = Math.min(pct, 100) + '%';
    if (msg) label.textContent = msg;
  }

  // ── 1. Parse files ──────────────────────────────────────────
  let epRows = [], followRows = [], movieRows = [];

  if (epFile) {
    epRows = parseCSV(await epFile.text());
    logLine(`📺 Episode file: ${epRows.length} rows`, 'ok');
  }
  if (followFile) {
    followRows = parseCSV(await followFile.text());
    logLine(`📋 Followed file: ${followRows.length} shows`, 'ok');
  }
  if (movieFile) {
    const allMovieRows = parseCSV(await movieFile.text());
    // This file mixes several row types per movie (column "type"):
    //   watch / rewatch  → a viewing (date = created_at)
    //   follow / towatch → added to a list, NOT a viewing
    //   rewatch_count    → a counter row (means it was watched, no date)
    // Group by title; only real viewings become watch dates.
    const byName = new Map();
    for (const r of allMovieRows) {
      const name = r['movie_name'] || '';
      if (!name || r['entity_type'] !== 'movie') continue;
      if (!byName.has(name)) byName.set(name, { ...r, _watchDates: [], _watched: false });
      const entry = byName.get(name);
      const type = (r['type'] || '').toLowerCase();
      if (type === 'watch' || type === 'rewatch' || (!type && r['watch_date'])) {
        entry._watched = true;
        const d = parseDate(r['watch_date'] || r['created_at']);
        if (d && !entry._watchDates.includes(d)) entry._watchDates.push(d);
      } else if (type === 'rewatch_count') {
        entry._watched = true;
      }
    }
    for (const row of byName.values()) {
      row._watchDates.sort();
      movieRows.push(row);
    }
    const watchedN = movieRows.filter(r => r._watched).length;
    const rewatched = movieRows.filter(r => r._watchDates.length > 1).length;
    logLine(`🎬 Movie file: ${movieRows.length} unique movies — ${watchedN} watched` +
      (rewatched ? ` (${rewatched} more than once)` : '') +
      `, ${movieRows.length - watchedN} on your watch list`, 'ok');
  }

  // ── 2. Build show map: TVDB ID → { name, episodes[], watchedAt } ──
  //    Use tracking-prod-records-v2.csv (best source for episodes)
  //    and followed_tv_show.csv (adds shows with 0 watched eps)
  const showMap = new Map(); // key = tvdbId (string)

  // Add all followed shows first
  for (const r of followRows) {
    const tvdbId = r['tv_show_id'] || r['tv_show_id '] || '';
    const name   = r['tv_show_name'] || '';
    if (!tvdbId || !name) continue;
    if (!showMap.has(tvdbId)) {
      showMap.set(tvdbId, {
        name,
        tvdbId,
        episodes: [],
        followedAt: r['created_at'] || null,
        active: r['active'] === '1',
      });
    }
  }

  // Add episodes from tracking file
  for (const r of epRows) {
    const tvdbId = r['s_id'] || '';
    const name   = r['series_name'] || '';
    const season = parseInt(r['season_number'], 10);
    const epNum  = parseInt(r['episode_number'], 10);
    const watchedAt = r['created_at'] || '';

    if (!tvdbId || !name || isNaN(season) || isNaN(epNum)) continue;

    if (!showMap.has(tvdbId)) {
      showMap.set(tvdbId, { name, tvdbId, episodes: [], followedAt: null, active: true });
    }
    showMap.get(tvdbId).episodes.push({ season, episode: epNum, watchedAt });
  }

  logLine(`\nProcessing ${showMap.size} shows + ${movieRows.length} movies…`);

  const totalItems = showMap.size + movieRows.length;
  let done = 0;

  // ── 3. Match & import shows ──────────────────────────────────
  for (const [tvdbId, show] of showMap) {
    setProgress(Math.round(done / totalItems * 90), `Matching: ${show.name}`);
    done++;

    try {
      let tmdbShow = null;

      // Try TVDB ID lookup first (most accurate)
      if (tvdbId) {
        try {
          const found = await rateLimitedGet(`/find/${tvdbId}`, { external_source: 'tvdb_id' });
          if (found?.tv_results?.length) tmdbShow = found.tv_results[0];
        } catch {}
      }

      // Fall back to title search
      if (!tmdbShow) {
        const cleanName = show.name.replace(/\s*\(\d{4}\)\s*$/, '').trim();
        const res = await rateLimitedGet('/search/tv', { query: cleanName });
        if (res?.results?.length) tmdbShow = res.results[0];
      }

      if (!tmdbShow) {
        logLine(`⚠ Not found: ${show.name} (TVDB: ${tvdbId})`, 'warn');
        unmatched.push({ type: 'tv', title: show.name, tvdbId, show });
        continue;
      }

      const mediaId = `tv:${tmdbShow.id}`;
      const existing = await getMedia(mediaId);

      // Status: active following → watching; inactive → watchlist
      const hasEpisodes = show.episodes.length > 0;
      const status = hasEpisodes ? 'watching' : (show.active ? 'watchlist' : 'watchlist');

      if (!existing) {
        await putMedia({
          id: mediaId,
          tmdbId: tmdbShow.id,
          type: 'tv',
          title: tmdbShow.name,
          year: Number((tmdbShow.first_air_date || '').slice(0, 4)) || null,
          posterPath: tmdbShow.poster_path || null,
          status,
          rating: null,
          notes: '',
          addedAt: toISO(show.followedAt),
          updatedAt: new Date().toISOString(),
          watchedCount: regularCount(show.episodes),
          ...(fullWatches(show.episodes) ? { timesWatched: fullWatches(show.episodes) } : {}),
          totalEpisodes: null, // fetched on demand
          runtime: null,
        });
      } else {
        // Update watched count on existing record
        existing.watchedCount = Math.max(existing.watchedCount || 0, regularCount(show.episodes));
        const fw = fullWatches(show.episodes);
        if (fw && fw > (existing.timesWatched || 1)) existing.timesWatched = fw;
        await putMedia(existing);
      }

      // Save episode watch records (deduplicated)
      if (show.episodes.length > 0) {
        await putEpisodes(episodeRecords(mediaId, show.episodes));
      }

      logLine(`✓ ${show.name} → ${tmdbShow.name} (${show.episodes.length} eps)`, 'ok');
    } catch (err) {
      logLine(`✗ Error for "${show.name}": ${err.message}`, 'err');
    }
  }

  // ── 4. Match & import movies ─────────────────────────────────
  for (const row of movieRows) {
    const name       = row['movie_name'] || '';
    const releaseDate = (row['release_date'] || '').slice(0, 10);
    const year       = releaseDate.slice(0, 4);

    setProgress(Math.round(done / totalItems * 90), `Matching movie: ${name}`);
    done++;

    if (!name) continue;

    try {
      const res = await rateLimitedGet('/search/movie', { query: name });
      let tmdbMovie = null;
      if (res?.results?.length) {
        // prefer year match
        tmdbMovie = year
          ? (res.results.find(r => (r.release_date || '').startsWith(year)) || res.results[0])
          : res.results[0];
      }

      if (!tmdbMovie) {
        logLine(`⚠ Movie not found: ${name}`, 'warn');
        unmatched.push({ type: 'movie', title: name, row });
        continue;
      }

      const mediaId = `movie:${tmdbMovie.id}`;
      const existing = await getMedia(mediaId);
      if (!existing) {
        await putMedia({
          id: mediaId,
          tmdbId: tmdbMovie.id,
          type: 'movie',
          title: tmdbMovie.title,
          year: Number((tmdbMovie.release_date || '').slice(0, 4)) || null,
          posterPath: tmdbMovie.poster_path || null,
          backdropPath: tmdbMovie.backdrop_path || null,
          status: row._watched === false ? 'watchlist' : 'watched',
          rating: null,
          notes: '',
          addedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          ...watchFields(row),
          runtime: null,
        });
      }

      logLine(`✓ Movie: ${name} → ${tmdbMovie.title}`, 'ok');
    } catch (err) {
      logLine(`✗ Error for movie "${name}": ${err.message}`, 'err');
    }
  }

  setProgress(100, `Done! ${done} items processed, ${unmatched.length} unmatched.`);
  logLine(`\n✅ Import complete!`, 'ok');
  if (unmatched.length > 0) {
    logLine(`${unmatched.length} items need manual matching below.`, 'warn');
    renderUnmatched(el, unmatched);
  }

  el.querySelector('#btn-start').disabled = false;
}

// ── Manual match UI for unmatched items ──────────────────────
function renderUnmatched(el, unmatched) {
  const section = el.querySelector('#unmatched-section');
  section.style.display = 'block';
  const list = el.querySelector('#unmatched-list');

  list.innerHTML = unmatched.map((item, i) => `
    <div style="padding:12px 0;border-bottom:1px solid var(--border)" id="fix-item-${i}">
      <div class="text-sm fw-bold">${esc(item.title)} <span class="badge">${item.type}</span></div>
      ${item.tvdbId ? `<div class="text-xs text-muted">TVDB ID: ${item.tvdbId}</div>` : ''}
      <div class="flex gap-8 mt-8">
        <input type="text" class="text-input" id="fix-q-${i}" value="${esc(item.title)}" style="flex:1">
        <button class="btn btn-secondary btn-sm" data-idx="${i}">Search</button>
      </div>
      <div id="fix-results-${i}" style="margin-top:8px"></div>
    </div>
  `).join('');

  list.querySelectorAll('button[data-idx]').forEach(btn => {
    btn.onclick = async () => {
      const idx = Number(btn.dataset.idx);
      const q   = list.querySelector(`#fix-q-${idx}`).value.trim();
      const resDiv = list.querySelector(`#fix-results-${idx}`);
      resDiv.innerHTML = '<div class="spinner" style="margin:8px auto;width:24px;height:24px;border-width:2px"></div>';

      try {
        const item     = unmatched[idx];
        const endpoint = item.type === 'tv' ? '/search/tv' : '/search/movie';
        const data     = await rateLimitedGet(endpoint, { query: q });
        const results  = (data.results || []).slice(0, 6);

        resDiv.innerHTML = results.map(r => {
          const name = r.name || r.title || '';
          const year = (r.first_air_date || r.release_date || '').slice(0, 4);
          const poster = r.poster_path ? `<img src="${posterUrl(r.poster_path)}" style="width:32px;height:48px;object-fit:cover;border-radius:4px;flex-shrink:0">` : '';
          return `
            <div class="flex gap-8 items-center" style="padding:6px 0;border-bottom:1px solid var(--border)">
              ${poster}
              <div style="flex:1;min-width:0">
                <div class="text-sm fw-bold" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(name)} (${year})</div>
                <div class="text-xs text-muted">TMDB ID: ${r.id}</div>
              </div>
              <button class="btn btn-primary btn-sm"
                data-tmdb="${r.id}" data-name="${esc(name)}" data-type="${item.type}"
                data-year="${year}" data-poster="${r.poster_path || ''}" data-uidx="${idx}">
                Pick
              </button>
            </div>`;
        }).join('') || '<div class="text-sm text-muted">No results</div>';

        // Wire pick buttons
        resDiv.querySelectorAll('button[data-tmdb]').forEach(rb => {
          rb.onclick = async () => {
            const uidx    = Number(rb.dataset.uidx);
            const uitem   = unmatched[uidx];
            const tmdbId  = Number(rb.dataset.tmdb);
            const type    = rb.dataset.type;
            const mediaId = `${type}:${tmdbId}`;
            const existing = await getMedia(mediaId);

            if (type === 'tv') {
              if (!existing) {
                await putMedia({
                  id: mediaId, tmdbId, type,
                  title: rb.dataset.name,
                  year: Number(rb.dataset.year) || null,
                  posterPath: rb.dataset.poster || null,
                  status: 'watching', rating: null, notes: '',
                  addedAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
                  watchedCount: regularCount(uitem.show?.episodes || []), totalEpisodes: null, runtime: null,
                  ...(fullWatches(uitem.show?.episodes || []) ? { timesWatched: fullWatches(uitem.show.episodes) } : {}),
                });
              }
              if (uitem.show?.episodes?.length) {
                await putEpisodes(episodeRecords(mediaId, uitem.show.episodes));
              }
            } else {
              if (!existing) {
                await putMedia({
                  id: mediaId, tmdbId, type,
                  title: rb.dataset.name,
                  year: Number(rb.dataset.year) || null,
                  posterPath: rb.dataset.poster || null,
                  status: uitem.row?._watched === false ? 'watchlist' : 'watched', rating: null, notes: '',
                  addedAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
                  ...watchFields(uitem.row || {}), runtime: null,
                });
              }
            }

            list.querySelector(`#fix-item-${uidx}`).innerHTML =
              `<div class="text-sm" style="color:var(--success);padding:8px 0">✓ Matched "${esc(rb.dataset.name)}"</div>`;
            toast(`Matched: ${rb.dataset.name}`);
          };
        });
      } catch (err) {
        resDiv.innerHTML = `<div class="text-sm" style="color:var(--danger)">${esc(err.message)}</div>`;
      }
    };
  });
}

// ── Helpers ──────────────────────────────────────────────────

// TV Time dates look like "2019-03-01 12:34:56" (UTC). Safari can't parse
// that (Invalid Date → toISOString() throws), so normalise to ISO 8601 first.
function parseDate(s) {
  if (!s) return null;
  let str = String(s).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(str)) {
    str = str.replace(' ', 'T') + 'Z';
  } else if (/^\d{4}-\d{2}-\d{2} /.test(str)) {
    str = str.replace(' ', 'T');
  }
  const d = new Date(str);
  return isNaN(d) ? null : d.toISOString();
}

// Date or "now" when missing/unparseable
function toISO(s) {
  return parseDate(s) || new Date().toISOString();
}

// watchedAt = most recent watch; watchHistory = every watch (oldest first)
function watchFields(row) {
  const dates = row._watchDates || [];
  return { watchedAt: dates[dates.length - 1] || null, watchHistory: dates };
}

// Watched episodes from regular seasons (excludes season 0 specials)
function regularCount(episodes) {
  return deduplicateEpisodes(episodes).filter(ep => ep.season > 0).length;
}

// One record per episode. The export has a row for every watch AND every
// rewatch, so: watchedAt = the EARLIEST date, lastWatchedAt = the latest,
// plays = how many times it was watched (distinct dates).
function deduplicateEpisodes(episodes) {
  const byKey = new Map();
  for (const ep of episodes) {
    const key = `${ep.season}:${ep.episode}`;
    const d = parseDate(ep.watchedAt);
    if (!byKey.has(key)) byKey.set(key, { ...ep, _dates: new Set() });
    if (d) byKey.get(key)._dates.add(d);
  }
  return [...byKey.values()].map(ep => {
    const dates = [...ep._dates].sort();
    return {
      season: ep.season, episode: ep.episode,
      watchedAt: dates[0] || ep.watchedAt,
      lastWatchedAt: dates[dates.length - 1] || null,
      plays: Math.max(1, dates.length),
    };
  });
}

// Full watch-throughs = the fewest times any watched (regular) episode was
// played, e.g. every episode watched 5 times → 5. Returns null if just once.
function fullWatches(episodes) {
  const regular = deduplicateEpisodes(episodes).filter(ep => ep.season > 0);
  if (!regular.length) return null;
  const min = Math.min(...regular.map(ep => ep.plays));
  return min > 1 ? min : null;
}

// Episode records to save for a show
function episodeRecords(mediaId, episodes) {
  return deduplicateEpisodes(episodes).map(ep => ({
    id: `${mediaId}:${ep.season}:${ep.episode}`,
    mediaId, season: ep.season, episode: ep.episode,
    watchedAt: toISO(ep.watchedAt),
    ...(ep.plays > 1 ? { plays: ep.plays, lastWatchedAt: ep.lastWatchedAt } : {}),
  }));
}

// RFC 4180-style parser: quoted fields may contain commas, "" escapes and
// line breaks (splitting on newlines first broke rows with multi-line text).
function parseCSV(text) {
  const rows = [];
  let row = [], cur = '', inQ = false;
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1); // strip BOM

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; }
        else inQ = false;
      } else {
        cur += c;
      }
      continue;
    }
    if (c === '"') { inQ = true; continue; }
    if (c === ',') { row.push(cur); cur = ''; continue; }
    if (c === '\r') continue;
    if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; continue; }
    cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }

  if (rows.length < 2) return [];
  const headers = rows[0].map(h => h.trim());
  return rows.slice(1).map(vals => {
    const obj = {};
    headers.forEach((h, i) => { obj[h] = (vals[i] || '').trim(); });
    return obj;
  }).filter(r => Object.values(r).some(v => v));
}

const icons = {
  back: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M15 18l-6-6 6-6"/></svg>`,
};
