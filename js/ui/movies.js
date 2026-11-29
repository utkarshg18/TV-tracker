/* ============================================================
   movies.js – Movies tab: WATCH LIST / WATCHED poster grids
   ============================================================ */

import { getAllMedia } from '../db.js';
import { replaceHash } from '../app.js';
import { icons } from './icons.js';
import { posterTile, emptyState, wireNav } from './components.js';

export function renderMovies(el, tab = 'watchlist') {
  if (tab !== 'watched') tab = 'watchlist';
  el.innerHTML = `
    <div class="top-tabs">
      <button class="top-tab${tab === 'watchlist' ? ' active' : ''}" data-t="watchlist">Watch list</button>
      <button class="top-tab${tab === 'watched' ? ' active' : ''}" data-t="watched">Watched</button>
    </div>
    <div id="movies-body" style="padding-top:8px"></div>`;

  const body = el.querySelector('#movies-body');
  wireNav(body);
  el.querySelectorAll('.top-tab').forEach(b => {
    b.onclick = () => {
      el.querySelectorAll('.top-tab').forEach(x => x.classList.toggle('active', x === b));
      replaceHash(b.dataset.t === 'watched' ? '#movies/watched' : '#movies');
      draw(body, b.dataset.t);
    };
  });
  draw(body, tab);
}

async function draw(body, tab) {
  const movies = (await getAllMedia()).filter(m => m.type === 'movie');
  const items = tab === 'watched'
    ? movies.filter(m => m.status === 'watched').sort((a, b) => (b.watchedAt || '').localeCompare(a.watchedAt || ''))
    : movies.filter(m => m.status !== 'watched').sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''));

  if (!items.length) {
    body.innerHTML = emptyState(icons.film,
      tab === 'watched' ? "Movies you've watched will appear here." : 'Your movie watch list is empty.',
      `<button class="btn btn-primary" data-nav="#explore">Explore movies</button>`);
    return;
  }

  body.innerHTML = `<div class="poster-grid">${items.map(m => posterTile({
    title: m.title, posterPath: m.posterPath, nav: `#movie/${m.tmdbId}`,
  })).join('')}</div>`;
}
