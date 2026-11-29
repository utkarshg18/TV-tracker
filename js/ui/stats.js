/* ============================================================
   stats.js – Watch statistics (page + shared calculation)
   ============================================================ */

import { getAllMedia, getAllEpisodes } from '../db.js';
import { subHeader, wireBack } from './components.js';

export function computeStats(media, episodes) {
  const tv = media.filter(m => m.type === 'tv');
  const movies = media.filter(m => m.type === 'movie' && m.status === 'watched');
  const runtimeOf = new Map(tv.map(m => [m.id, m.runtime || 40]));

  // Episode time uses each show's own runtime (default 40 min), counting
  // every play — rewatched episodes count once per watch
  const plays = ep => Math.max(1, ep.plays || 1);
  const totalPlays = episodes.reduce((n, ep) => n + plays(ep), 0);
  const tvMinutes = episodes.reduce((sum, ep) => sum + (runtimeOf.get(ep.mediaId) || 40) * plays(ep), 0);
  // Movie time counts every viewing (default 100 min)
  const movieViews = movies.reduce((n, m) => n + Math.max(1, m.watchHistory?.length || 0), 0);
  const movieMinutes = movies.reduce((sum, m) => sum + (m.runtime || 100) * Math.max(1, m.watchHistory?.length || 0), 0);

  const rated = tv.filter(m => m.rating);
  return {
    episodes: totalPlays,               // every episode watch, rewatches included
    uniqueEpisodes: episodes.length,
    rewatchedEpisodes: totalPlays - episodes.length,
    showsRewatched: tv.filter(m => (m.timesWatched || 1) > 1).length,
    shows: tv.filter(m => m.status !== 'dropped').length,
    finished: tv.filter(m => m.status === 'finished').length,
    movies: movies.length,
    movieViews,
    tvMinutes,
    movieMinutes,
    avgRating: rated.length ? (rated.reduce((s, m) => s + m.rating, 0) / rated.length).toFixed(1) : '—',
  };
}

// minutes → { months, days, hours } (a month = 30 days)
export function splitTime(minutes) {
  const totalHours = Math.floor(minutes / 60);
  const totalDays = Math.floor(totalHours / 24);
  return { months: Math.floor(totalDays / 30), days: totalDays % 30, hours: totalHours % 24 };
}

export async function renderStats(el) {
  el.innerHTML = subHeader('Stats') + '<div class="spinner"></div>';
  wireBack(el, '#profile');

  const [media, episodes] = await Promise.all([getAllMedia(), getAllEpisodes()]);
  const s = computeStats(media, episodes);
  const tvT = splitTime(s.tvMinutes);
  const mvT = splitTime(s.movieMinutes);

  // Episodes per month, last 12 months
  const byMonth = {};
  const now = new Date();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    byMonth[`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`] = 0;
  }
  episodes.forEach(ep => {
    const key = ep.watchedAt?.slice(0, 7);
    if (key && byMonth[key] !== undefined) byMonth[key]++;
  });
  const months = Object.keys(byMonth);
  const counts = Object.values(byMonth);
  const max = Math.max(...counts, 1);

  const bars = months.map((m, i) => `
    <div style="display:flex;flex-direction:column;align-items:center;gap:4px;flex:1">
      <div style="font-size:.65rem;color:var(--text3);min-height:16px">${counts[i] || ''}</div>
      <div style="flex:1;display:flex;align-items:flex-end;width:100%">
        <div style="width:100%;height:${Math.round(counts[i] / max * 100)}%;min-height:2px;background:var(--accent);border-radius:3px 3px 0 0"></div>
      </div>
      <div style="font-size:.65rem;color:var(--text3)">${new Date(m + '-01T00:00:00').toLocaleDateString(undefined, { month: 'narrow' })}</div>
    </div>`).join('');

  el.innerHTML = subHeader('Stats') + `
    <div class="stats-grid">
      <div class="stat-card" style="grid-column:span 2">
        <div class="stat-label">TV time</div>
        <div class="stat-value">${tvT.months} <small style="font-size:.9rem">months</small> ${tvT.days} <small style="font-size:.9rem">days</small> ${tvT.hours} <small style="font-size:.9rem">hours</small></div>
      </div>
      <div class="stat-card"><div class="stat-value">${s.episodes.toLocaleString()}</div><div class="stat-label">Episodes watched (incl. rewatches)</div></div>
      <div class="stat-card"><div class="stat-value">${s.rewatchedEpisodes.toLocaleString()}</div><div class="stat-label">Episode rewatches</div></div>
      <div class="stat-card"><div class="stat-value">${s.showsRewatched}</div><div class="stat-label">Shows rewatched</div></div>
      <div class="stat-card"><div class="stat-value">${s.shows}</div><div class="stat-label">Shows tracked</div></div>
      <div class="stat-card"><div class="stat-value">${s.finished}</div><div class="stat-label">Shows finished</div></div>
      <div class="stat-card"><div class="stat-value">${s.avgRating}</div><div class="stat-label">Average show rating</div></div>
      <div class="stat-card" style="grid-column:span 2">
        <div class="stat-label">Movie time</div>
        <div class="stat-value">${mvT.months} <small style="font-size:.9rem">months</small> ${mvT.days} <small style="font-size:.9rem">days</small> ${mvT.hours} <small style="font-size:.9rem">hours</small></div>
      </div>
      <div class="stat-card"><div class="stat-value">${s.movies}</div><div class="stat-label">Movies watched</div></div>
      <div class="stat-card"><div class="stat-value">${s.movieViews}</div><div class="stat-label">Movie viewings</div></div>
    </div>
    <div class="settings-section">
      <h2>Episodes per month</h2>
      <div style="display:flex;gap:4px;height:110px;align-items:flex-end">${bars}</div>
    </div>
    <p class="sync-note">Times are estimates from each show's and movie's runtime.</p>`;
  wireBack(el, '#profile');
}
