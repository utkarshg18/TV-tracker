/* ============================================================
   profile.js – Profile tab: stats, lists, your shows & movies
   (no social features – everything stays on this device)
   ============================================================ */

import { getAllMedia, getAllEpisodes } from '../db.js';
import { imgUrl } from '../tmdb.js';
import { icons } from './icons.js';
import { posterTile, sectionHead, wireNav } from './components.js';
import { computeStats, splitTime } from './stats.js';
import { onSyncStatus, ago } from '../sync.js';

let unsubscribeSync = null;

export const LISTS = {
  watching:          { title: 'Watching',         filter: m => m.type === 'tv' && m.status === 'watching' },
  watchlist:         { title: 'Plan to watch',    filter: m => m.type === 'tv' && m.status === 'watchlist' },
  finished:          { title: 'Finished',         filter: m => m.type === 'tv' && m.status === 'finished' },
  dropped:           { title: 'Dropped',          filter: m => m.type === 'tv' && m.status === 'dropped' },
  shows:             { title: 'All shows',        filter: m => m.type === 'tv' && m.status !== 'dropped' },
  'movies-watchlist':{ title: 'Movie watch list', filter: m => m.type === 'movie' && m.status !== 'watched' },
  'movies-watched':  { title: 'Movies watched',   filter: m => m.type === 'movie' && m.status === 'watched' },
};

export async function renderProfile(el) {
  const [media, episodes] = await Promise.all([getAllMedia(), getAllEpisodes()]);
  const s = computeStats(media, episodes);
  const tvT = splitTime(s.tvMinutes);
  const mvT = splitTime(s.movieMinutes);
  const recent = m => m.lastWatchedAt || m.watchedAt || m.updatedAt || '';

  const shows = media.filter(LISTS.shows.filter).sort((a, b) => recent(b).localeCompare(recent(a)));
  const movies = media.filter(LISTS['movies-watched'].filter).sort((a, b) => recent(b).localeCompare(recent(a)));

  const timeTile = (label, t) => `
    <div class="stat-tile" data-nav="#stats">
      <div class="label">${label}</div>
      <div class="units">
        <div class="unit"><b>${t.months}</b><span>months</span></div>
        <div class="unit"><b>${t.days}</b><span>days</span></div>
        <div class="unit"><b>${t.hours}</b><span>hours</span></div>
      </div>
    </div>`;
  const countTile = (label, n) => `
    <div class="stat-tile" data-nav="#stats">
      <div class="label">${label}</div>
      <div class="units"><div class="unit"><b>${n.toLocaleString()}</b></div></div>
    </div>`;

  const listCard = key => {
    const items = media.filter(LISTS[key].filter);
    const imgs = items.slice(0, 3).map(m => imgUrl(m.posterPath, 'w185')).filter(Boolean);
    return `
      <div class="list-card" data-nav="#list/${key}">
        <div class="list-collage">${imgs.map(src => `<img src="${src}" alt="" loading="lazy">`).join('')}</div>
        <div class="meta"><b>${LISTS[key].title}</b><span>${items.length} ${key.startsWith('movies') ? 'movie' : 'show'}${items.length === 1 ? '' : 's'}</span></div>
      </div>`;
  };

  el.innerHTML = `
    <div class="profile-banner">
      <div class="profile-avatar">${icons.tv}</div>
      <div>
        <h1>My TV</h1>
        <p>${s.shows} show${s.shows === 1 ? '' : 's'} · ${s.movies} movie${s.movies === 1 ? '' : 's'}</p>
        <p class="sync-chip" data-nav="#settings" id="sync-chip"></p>
      </div>
      <button class="btn btn-icon" data-nav="#settings" aria-label="Settings">${icons.gear}</button>
    </div>

    ${sectionHead('Stats', '#stats')}
    <div class="stat-tiles">
      ${timeTile('TV time', tvT)}
      ${countTile('Episodes watched', s.episodes)}
      ${timeTile('Movie time', mvT)}
      ${countTile('Movies watched', s.movies)}
    </div>

    ${sectionHead('Lists')}
    <div class="list-cards">
      ${['watching', 'watchlist', 'finished', 'dropped', 'movies-watchlist', 'movies-watched'].map(listCard).join('')}
    </div>

    ${shows.length ? `
      ${sectionHead('Shows', '#list/shows')}
      <div class="carousel">${shows.slice(0, 20).map(m => posterTile({ title: m.title, posterPath: m.posterPath, nav: `#show/${m.tmdbId}` })).join('')}</div>` : ''}

    ${movies.length ? `
      ${sectionHead('Movies', '#movies/watched')}
      <div class="carousel">${movies.slice(0, 20).map(m => posterTile({ title: m.title, posterPath: m.posterPath, nav: `#movie/${m.tmdbId}` })).join('')}</div>` : ''}

    <div class="link-list">
      <button class="link-row" data-nav="#settings">${icons.gear}Settings &amp; backup<span class="chev">${icons.right}</span></button>
      <button class="link-row" data-nav="#tvtime">${icons.tv}Import from TV Time<span class="chev">${icons.right}</span></button>
    </div>
    <div style="height:8px"></div>`;

  wireNav(el);

  const chip = el.querySelector('#sync-chip');
  unsubscribeSync?.();
  unsubscribeSync = onSyncStatus(st => {
    if (!chip.isConnected) return;
    chip.className = 'sync-chip' + (st.state === 'error' ? ' error' : '');
    chip.textContent =
      st.state === 'off' ? 'Sync across devices: off' :
      st.state === 'syncing' ? '☁ Syncing…' :
      st.state === 'offline' ? '☁ Offline' :
      st.state === 'error' ? '⚠ Sync problem — tap to fix' :
      `☁ Synced ${ago(st.at)}`;
  });
}
