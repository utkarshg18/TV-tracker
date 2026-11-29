/* ============================================================
   explore.js – Search + discovery carousels
   (recommended for you, trending and popular shows & movies)
   ============================================================ */

import { search, getTrending, getPopular, getRecommendations, imgUrl } from '../tmdb.js';
import { getAllMedia } from '../db.js';
import { addShow, addMovie } from '../library.js';
import { toast } from '../app.js';
import { esc } from '../utils.js';
import { icons } from './icons.js';
import { posterTile, sectionHead, emptyState, wireNav } from './components.js';

let debounceTimer = null;
let searchSeq = 0;

export async function renderExplore(el) {
  el.innerHTML = `
    <div class="search-wrap">
      <label class="search-bar">
        ${icons.search}
        <input id="q" type="search" placeholder="Search shows and movies" autocomplete="off" enterkeyhint="search">
      </label>
    </div>
    <div id="explore-body"></div>`;

  const input = el.querySelector('#q');
  const body = el.querySelector('#explore-body');
  wireNav(body);

  const library = new Set((await getAllMedia()).map(m => m.id));
  wireAdd(body, library);

  input.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    const q = input.value.trim();
    if (!q) { drawDiscover(body, library); return; }
    debounceTimer = setTimeout(() => drawSearch(body, q, library), 350);
  });

  drawDiscover(body, library);
}

// Results keep what we need to add them to the library
const cache = new Map(); // "tv:123" -> TMDB result
const keyOf = (r, type) => `${type || r.media_type}:${r.id}`;

function tile(r, type, library) {
  const key = keyOf(r, type);
  cache.set(key, { ...r, media_type: type || r.media_type });
  return posterTile({
    title: r.name || r.title,
    posterPath: r.poster_path,
    nav: `#${key.startsWith('tv') ? 'show' : 'movie'}/${r.id}`,
    add: library.has(key) ? 'added' : 'add',
    data: `data-key="${key}"`,
  });
}

async function drawDiscover(body, library) {
  const seq = ++searchSeq;
  body.innerHTML = '<div class="spinner"></div>';

  // Recommendations from your most recently watched shows
  const mine = (await getAllMedia())
    .filter(m => m.type === 'tv' && m.status !== 'dropped')
    .sort((a, b) => (b.lastWatchedAt || b.updatedAt || '').localeCompare(a.lastWatchedAt || a.updatedAt || ''))
    .slice(0, 3);

  const rows = [
    mine.length && { title: 'Recommended for you', type: 'tv', load: async () => {
      const lists = await Promise.all(mine.map(m => getRecommendations('tv', m.tmdbId).catch(() => ({ results: [] }))));
      const seen = new Set();
      return lists.flatMap(l => l.results || []).filter(r => {
        if (seen.has(r.id) || library.has(`tv:${r.id}`)) return false;
        seen.add(r.id); return true;
      }).slice(0, 20);
    } },
    { title: 'Trending shows',  type: 'tv',    load: async () => (await getTrending('tv')).results },
    { title: 'Trending movies', type: 'movie', load: async () => (await getTrending('movie')).results },
    { title: 'Popular shows',   type: 'tv',    load: async () => (await getPopular('tv')).results },
    { title: 'Popular movies',  type: 'movie', load: async () => (await getPopular('movie')).results },
  ].filter(Boolean);

  try {
    const loaded = await Promise.all(rows.map(r => r.load().catch(err => {
      if (err.message === 'NO_API_KEY' || /rejected the API key/.test(err.message)) throw err;
      return [];
    })));
    if (seq !== searchSeq) return;
    body.innerHTML = rows.map((r, i) => loaded[i]?.length ? `
      ${sectionHead(r.title)}
      <div class="carousel">${loaded[i].map(x => tile(x, r.type, library)).join('')}</div>` : '').join('')
      + '<div style="height:16px"></div>';
  } catch (err) {
    if (seq !== searchSeq) return;
    body.innerHTML = keyError(err);
  }
}

async function drawSearch(body, q, library) {
  const seq = ++searchSeq;
  body.innerHTML = '<div class="spinner"></div>';
  try {
    const data = await search(q);
    if (seq !== searchSeq) return;
    const results = (data.results || []).filter(r => r.media_type === 'tv' || r.media_type === 'movie');
    if (!results.length) { body.innerHTML = emptyState(icons.search, `No results for "${q}"`); return; }

    body.innerHTML = `<div class="card-list">${results.map(r => {
      const key = keyOf(r);
      cache.set(key, r);
      const title = r.name || r.title;
      const year = (r.first_air_date || r.release_date || '').slice(0, 4);
      const img = imgUrl(r.poster_path, 'w185');
      const added = library.has(key);
      return `
        <div class="media-card" data-key="${key}" data-nav="#${r.media_type === 'tv' ? 'show' : 'movie'}/${r.id}">
          ${img ? `<img class="poster-sm" src="${img}" alt="" loading="lazy">` : `<div class="poster-placeholder">${r.media_type === 'tv' ? icons.tv : icons.film}</div>`}
          <div class="card-info">
            <div class="card-title">${esc(title)}</div>
            <div class="card-meta">${[r.media_type === 'tv' ? 'TV show' : 'Movie', year].filter(Boolean).join(' · ')}</div>
            <div class="card-overview">${esc(r.overview || '')}</div>
          </div>
          <button class="add-btn${added ? ' added' : ''}" data-add aria-label="${added ? 'In your list' : 'Add to list'}">${added ? icons.check : icons.plus}</button>
        </div>`;
    }).join('')}</div>`;
  } catch (err) {
    if (seq !== searchSeq) return;
    body.innerHTML = keyError(err);
  }
}

// "+" on any tile/row: add to library (shows → Haven't started, movies → watch list)
function wireAdd(body, library) {
  body.addEventListener('click', async e => {
    const btn = e.target.closest('[data-add]');
    if (!btn) return;
    const key = btn.closest('[data-key]').dataset.key;
    if (library.has(key)) { toast('Already in your list'); return; }
    const r = cache.get(key);
    if (!r) return;
    try {
      if (key.startsWith('tv:')) await addShow(r, 'watchlist');
      else await addMovie(r, 'watchlist');
    } catch (err) { toast('Could not add: ' + err.message); return; }
    library.add(key);
    body.querySelectorAll(`[data-key="${key}"] [data-add]`).forEach(b => {
      b.classList.add('added');
      b.innerHTML = icons.check;
    });
    toast(`Added ${r.name || r.title}`);
  });
}

function keyError(err) {
  if (err.message === 'NO_API_KEY') {
    return emptyState(icons.gear, 'Add your free TMDB API key to search and discover shows.',
      `<button class="btn btn-primary" data-nav="#settings">Open settings</button>`);
  }
  return emptyState(icons.search, err.message);
}
