/* ============================================================
   progress.js – Show progress helpers (aired count, status sync)
   Shared by the show page, the watch list and the profile.
   ============================================================ */

import { localDate } from './utils.js';

const ENDED = new Set(['Ended', 'Canceled']);

// Aired regular-season (season > 0) episodes per season, in order:
// [{ season: 1, aired: 10 }, { season: 2, aired: 3 }, ...]
// Based on TMDB's last_episode_to_air.
export function airedBySeason(show) {
  const regular = (show.seasons || [])
    .filter(s => s.season_number > 0)
    .sort((a, b) => a.season_number - b.season_number);
  const last = show.last_episode_to_air;

  if (!last) return regular.map(s => ({ season: s.season_number, aired: 0 }));

  if (last.season_number <= 0) {
    // Latest airing was a special — count seasons that have started airing
    const today = localDate();
    return regular.map(s => ({
      season: s.season_number,
      aired: s.air_date && s.air_date <= today ? (s.episode_count || 0) : 0,
    }));
  }

  return regular.map(s => ({
    season: s.season_number,
    aired: s.season_number < last.season_number ? (s.episode_count || 0)
         : s.season_number === last.season_number ? last.episode_number
         : 0,
  }));
}

// Number of regular-season episodes that have aired so far
export function airedEpisodeCount(show) {
  return airedBySeason(show).reduce((sum, s) => sum + s.aired, 0);
}

// Count watched episode ids ("tv:ID:S:E") from regular seasons only
export function regularWatchedCount(ids) {
  let n = 0;
  for (const id of ids) {
    if (Number(String(id).split(':')[2]) > 0) n++;
  }
  return n;
}

// Update a stored media item from fresh TMDB show data.
// - totalEpisodes = aired regular episodes (refreshed every time)
// - watching → finished only when caught up AND the show has ended
// - finished → watching when new episodes have aired since last sync
// Returns true if anything visible changed.
export function applyShowProgress(item, show, watchedCount) {
  const snapshot = () => JSON.stringify([item.totalEpisodes, item.watchedCount, item.status]);
  const before = snapshot();

  const aired = airedEpisodeCount(show);
  const prevTotal = item.totalEpisodes;
  const caughtUp = aired > 0 && watchedCount >= aired;

  item.totalEpisodes = aired;
  item.watchedCount = watchedCount;
  if (!item.runtime && show.episode_run_time?.[0]) item.runtime = show.episode_run_time[0];

  if (item.status === 'watching' && caughtUp && ENDED.has(show.status)) {
    item.status = 'finished';
  } else if (item.status === 'finished' && !caughtUp && prevTotal != null && aired > prevTotal) {
    item.status = 'watching';
  }

  item.progressSyncedAt = new Date().toISOString();
  return snapshot() !== before;
}
