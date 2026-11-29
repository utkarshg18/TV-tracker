/* ============================================================
   shows.js – Shows tab: WATCH LIST (watch next / haven't started)
   and UPCOMING (next episodes to air, grouped by day)
   ============================================================ */

import { getAllMedia, getSetting, setSetting } from '../db.js';
import { syncMany, markNextWatched, needsSync } from '../library.js';
import { replaceHash } from '../app.js';
import { esc, localDate } from '../utils.js';
import { icons } from './icons.js';
import { epCard, posterTile, emptyState, sectionLabel, wireNav, relativeDay } from './components.js';

let activeSync = null;
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function renderShows(el, tab = 'watchlist') {
  if (tab !== 'upcoming') tab = 'watchlist';
  el.innerHTML = `
    <div class="top-tabs">
      <button class="top-tab${tab === 'watchlist' ? ' active' : ''}" data-t="watchlist">Watch list</button>
      <button class="top-tab${tab === 'upcoming' ? ' active' : ''}" data-t="upcoming">Upcoming</button>
    </div>
    <div id="shows-body"><div class="spinner"></div></div>`;

  const body = el.querySelector('#shows-body');
  wireNav(body);

  el.querySelectorAll('.top-tab').forEach(b => {
    b.onclick = () => {
      if (b.classList.contains('active')) return;
      el.querySelectorAll('.top-tab').forEach(x => x.classList.toggle('active', x === b));
      replaceHash(b.dataset.t === 'upcoming' ? '#shows/upcoming' : '#shows');
      load(body, b.dataset.t);
    };
  });

  load(body, tab);
}

async function load(body, tab) {
  activeSync?.cancel();
  body.innerHTML = '<div class="spinner"></div>';
  const all = await getAllMedia();
  const shows = all.filter(m => m.type === 'tv' && m.status !== 'dropped');

  const draw = () => body.isConnected && (tab === 'upcoming'
    ? drawUpcoming(body, shows)
    : drawWatchlist(body, shows, draw));
  await draw();

  // Refresh stale shows from TMDB in the background, redrawing as they land
  let timer;
  const sync = activeSync = syncMany(shows, () => {
    clearTimeout(timer);
    timer = setTimeout(draw, 300);
  });
  sync.done.then(() => {
    if (activeSync !== sync) return;
    clearTimeout(timer);
    draw();
  });
}

function syncNote(shows) {
  const n = shows.filter(needsSync).length;
  return n ? `<div class="sync-note">Updating ${n} show${n === 1 ? '' : 's'}…</div>` : '';
}

// ── WATCH LIST ────────────────────────────────────────────────
async function drawWatchlist(body, shows, redraw) {
  const mode = (await getSetting('watchlistView')) || 'list';
  const recent = s => s.lastWatchedAt || s.updatedAt || '';

  const active = s => s.status === 'watching' || s.status === 'watchlist';
  // Shows being rewatched appear here whatever their status (e.g. Finished)
  const watchNext = shows
    .filter(s => s.next && (s.rewatch || (active(s) && s.watchedCount > 0)))
    .sort((a, b) => recent(b).localeCompare(recent(a)));
  const notStarted = shows
    .filter(s => s.next && !s.rewatch && active(s) && !(s.watchedCount > 0))
    .sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''));

  const note = syncNote(shows);
  if (!watchNext.length && !notStarted.length) {
    body.innerHTML = note || emptyState(icons.tv,
      shows.length ? "You're all caught up! New episodes will show up here when they air."
                   : 'Your watch list is empty. Find a show to start tracking.',
      `<button class="btn btn-primary" data-nav="#explore">Explore shows</button>`);
    return;
  }

  const toggle = `<button class="view-toggle" data-stop data-toggle aria-label="Switch to ${mode === 'list' ? 'grid' : 'list'} view">${mode === 'list' ? icons.grid : icons.list}</button>`;
  let first = true;
  const section = (label, items) => {
    if (!items.length) return '';
    const html = sectionLabel(label, first ? toggle : '') + (mode === 'grid' ? grid(items) : list(items));
    first = false;
    return html;
  };

  body.innerHTML = note + section('Watch next', watchNext) + section("Haven't started", notStarted);

  body.querySelector('[data-toggle]').onclick = async () => {
    await setSetting('watchlistView', mode === 'list' ? 'grid' : 'list');
    redraw();
  };

  const byId = new Map(shows.map(s => [s.id, s]));
  body.querySelectorAll('[data-check]').forEach(btn => {
    btn.onclick = async () => {
      const card = btn.closest('.ep-card');
      const item = byId.get(card.dataset.key);
      btn.classList.add('done');
      btn.disabled = true;
      try {
        await markNextWatched(item);
        await sleep(350);
        card.classList.add('leaving');
        await sleep(280);
      } catch (err) {
        btn.classList.remove('done');
        btn.disabled = false;
        return;
      }
      redraw();
    };
  });
}

function list(items) {
  return `<div class="ep-list">${items.map(s => epCard({
    item: s,
    season: s.next.season,
    episode: s.next.episode,
    name: s.next.name,
    still: s.next.still,
    more: (s.remaining || 1) - 1,
    tag: s.rewatch ? 'Rewatch' : (s.next.episode === 1 ? 'Premiere' : ''),
  })).join('')}</div>`;
}

function grid(items) {
  return `<div class="poster-grid">${items.map(s => posterTile({
    title: s.title,
    posterPath: s.posterPath,
    nav: `#show/${s.tmdbId}`,
    count: s.remaining || null,
    progress: s.totalEpisodes ? Math.min(100, Math.round((s.watchedCount || 0) / s.totalEpisodes * 100)) : null,
  })).join('')}</div>`;
}

// ── UPCOMING ──────────────────────────────────────────────────
function drawUpcoming(body, shows) {
  const today = localDate();
  const items = shows
    .filter(s => s.nextAir?.airDate && s.nextAir.airDate >= today)
    .sort((a, b) => a.nextAir.airDate.localeCompare(b.nextAir.airDate) || a.title.localeCompare(b.title));

  const note = syncNote(shows);
  if (!items.length) {
    body.innerHTML = note || emptyState(icons.calendar, 'No upcoming episodes for the shows you follow.');
    return;
  }

  let html = note, lastDay = null;
  for (const s of items) {
    const n = s.nextAir;
    if (n.airDate !== lastDay) {
      if (lastDay !== null) html += '</div>';
      html += `${sectionLabel(relativeDay(n.airDate))}<div class="ep-list">`;
      lastDay = n.airDate;
    }
    html += epCard({
      item: s,
      season: n.season,
      episode: n.episode,
      name: n.name,
      still: n.still,
      tag: n.episode === 1 ? (n.season === 1 ? 'Series premiere' : 'Premiere') : '',
      check: false,
      side: s.network ? `<span class="network">${esc(s.network)}</span>` : '',
    });
  }
  body.innerHTML = html + '</div>';
}
