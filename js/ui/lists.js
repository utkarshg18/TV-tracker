/* ============================================================
   lists.js – One list from the profile (#list/<key>)
   ============================================================ */

import { getAllMedia } from '../db.js';
import { icons } from './icons.js';
import { posterTile, subHeader, wireBack, wireNav, emptyState } from './components.js';
import { LISTS } from './profile.js';

export async function renderList(el, key) {
  const list = LISTS[key] || LISTS.shows;
  el.innerHTML = subHeader(list.title) + '<div id="list-body" style="padding-top:8px"><div class="spinner"></div></div>';
  wireBack(el, '#profile');
  const body = el.querySelector('#list-body');
  wireNav(body);

  const recent = m => m.lastWatchedAt || m.watchedAt || m.updatedAt || '';
  const items = (await getAllMedia()).filter(list.filter).sort((a, b) => recent(b).localeCompare(recent(a)));

  if (!items.length) {
    body.innerHTML = emptyState(key.startsWith('movies') ? icons.film : icons.tv, 'Nothing in this list yet.');
    return;
  }

  body.innerHTML = `<div class="poster-grid">${items.map(m => posterTile({
    title: m.title,
    posterPath: m.posterPath,
    nav: m.type === 'tv' ? `#show/${m.tmdbId}` : `#movie/${m.tmdbId}`,
    progress: m.type === 'tv' && m.totalEpisodes
      ? Math.min(100, Math.round((m.watchedCount || 0) / m.totalEpisodes * 100)) : null,
  })).join('')}</div>`;
}
