/* ============================================================
   library.js – Your library: adding items, "watch next" data,
   background syncing of shows with TMDB.

   Each tracked show stores (besides the basics):
     next        { season, episode, name, still, airDate } | null
                 (null = caught up; undefined = never synced)
     remaining   aired episodes not yet watched
     nextAir     next episode to air { season, episode, name, airDate, still }
     backdropPath, network, showStatus, lastWatchedAt, progressSyncedAt
   ============================================================ */

import { getShow, getSeason } from './tmdb.js';
import { getMedia, putMedia, getWatchedEpisodes, putEpisode } from './db.js';
import { airedBySeason, applyShowProgress, regularWatchedCount } from './progress.js';

const SYNC_MAX_AGE = 24 * 60 * 60 * 1000;

export const epId = (showId, s, e) => `tv:${showId}:${s}:${e}`;

// First aired episode not watched, plus how many aired ones are unwatched
export function findNextEpisode(show, watchedIds) {
  let next = null, remaining = 0;
  for (const { season, aired } of airedBySeason(show)) {
    for (let e = 1; e <= aired; e++) {
      if (!watchedIds.has(epId(show.id, season, e))) {
        remaining++;
        if (!next) next = { season, episode: e };
      }
    }
  }
  return { next, remaining };
}

export function needsSync(item) {
  return item.type === 'tv' && (
    item.next === undefined ||
    item.totalEpisodes == null ||
    !item.progressSyncedAt ||
    Date.now() - new Date(item.progressSyncedAt) > SYNC_MAX_AGE
  );
}

// Refresh one show from TMDB (pass `show` if you already fetched it)
export async function syncShow(item, show = null) {
  show = show || await getShow(item.tmdbId);
  const eps = await getWatchedEpisodes(item.id);
  const ids = new Set(eps.map(e => e.id));

  applyShowProgress(item, show, regularWatchedCount(ids));
  item.title = show.name || item.title;
  item.posterPath = show.poster_path || item.posterPath || null;
  item.backdropPath = show.backdrop_path || item.backdropPath || null;
  item.network = show.networks?.[0]?.name || item.network || null;
  item.showStatus = show.status || null;

  const na = show.next_episode_to_air;
  item.nextAir = na ? {
    season: na.season_number, episode: na.episode_number,
    name: na.name || '', airDate: na.air_date, still: na.still_path || null,
  } : null;

  item.lastWatchedAt = eps.reduce((m, e) => (e.watchedAt && e.watchedAt > m ? e.watchedAt : m), '') || null;

  const { next, remaining } = findNextEpisode(show, ids);
  item.remaining = remaining;
  if (next) {
    let info = null;
    try {
      const season = await getSeason(show.id, next.season);
      info = season.episodes?.find(e => e.episode_number === next.episode);
    } catch {}
    item.next = {
      ...next,
      name: info?.name || `Episode ${next.episode}`,
      still: info?.still_path || null,
      airDate: info?.air_date || null,
    };
  } else {
    item.next = null;
  }

  await putMedia(item);
  return item;
}

// Sync every stale show in the background. onUpdate(item) after each one.
export function syncMany(items, onUpdate, concurrency = 4) {
  let cancelled = false;
  const queue = items.filter(needsSync);
  const count = queue.length;

  const worker = async () => {
    while (queue.length && !cancelled) {
      const item = queue.shift();
      try {
        await syncShow(item);
        if (!cancelled) onUpdate?.(item);
      } catch (err) {
        // No key / bad key: stop instead of failing every show
        if (err.message === 'NO_API_KEY' || /rejected the API key/.test(err.message)) queue.length = 0;
      }
    }
  };

  const done = Promise.all(Array.from({ length: concurrency }, worker));
  return { count, done, cancel: () => { cancelled = true; } };
}

// Mark an episode watched and refresh the show's next-episode data
export async function markEpisodeWatched(item, season, episode, show = null) {
  await putEpisode({
    id: epId(item.tmdbId, season, episode), mediaId: item.id,
    season, episode, watchedAt: new Date().toISOString(),
  });
  if (item.status === 'watchlist') item.status = 'watching';
  return syncShow(item, show);
}

export async function markNextWatched(item) {
  if (!item.next) return item;
  return markEpisodeWatched(item, item.next.season, item.next.episode);
}

// ---- Adding to the library ----

// `show` can be a TMDB search/trending result or full show details
export async function addShow(show, status = 'watchlist') {
  const id = `tv:${show.id}`;
  const existing = await getMedia(id);
  if (existing) return existing;
  const now = new Date().toISOString();
  const item = {
    id, tmdbId: show.id, type: 'tv',
    title: show.name || show.title,
    year: Number((show.first_air_date || '').slice(0, 4)) || null,
    posterPath: show.poster_path || null,
    backdropPath: show.backdrop_path || null,
    status, rating: null, notes: '',
    addedAt: now, updatedAt: now,
    totalEpisodes: null, watchedCount: 0,
    runtime: show.episode_run_time?.[0] || null,
  };
  await putMedia(item);
  return item;
}

// status 'watched' records a viewing on `date` (YYYY-MM-DD or ISO)
export async function addMovie(movie, status = 'watchlist', date = null) {
  const id = `movie:${movie.id}`;
  const now = new Date().toISOString();
  const item = await getMedia(id) || {
    id, tmdbId: movie.id, type: 'movie',
    title: movie.title || movie.name,
    year: Number((movie.release_date || '').slice(0, 4)) || null,
    posterPath: movie.poster_path || null,
    backdropPath: movie.backdrop_path || null,
    status, rating: null, notes: '',
    addedAt: now, updatedAt: now,
    watchedAt: null, watchHistory: [],
    runtime: movie.runtime || null,
  };
  item.status = status;
  if (!item.runtime && movie.runtime) item.runtime = movie.runtime;
  if (!item.backdropPath && movie.backdrop_path) item.backdropPath = movie.backdrop_path;
  if (status === 'watched' && date) {
    item.watchHistory = [...(item.watchHistory || []), date].sort();
    item.watchedAt = item.watchHistory[item.watchHistory.length - 1];
  }
  await putMedia(item);
  return item;
}
