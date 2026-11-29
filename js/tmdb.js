/* ============================================================
   tmdb.js – TMDB API client
   All fetch calls go through here. API key is loaded from DB.
   Simple in-memory cache (LRU-like, 100 slots) to avoid
   hammering the API when navigating back and forth.
   ============================================================ */

import { getSetting } from './db.js';

const BASE = 'https://api.themoviedb.org/3';
export const IMG = 'https://image.tmdb.org/t/p/w185';
export const IMG_LG = 'https://image.tmdb.org/t/p/w342';

// --- Simple in-memory cache ---
const cache = new Map();
const CACHE_MAX = 100;
function cacheGet(key) { return cache.get(key); }
function cacheSet(key, val) {
  if (cache.size >= CACHE_MAX) {
    // evict oldest
    cache.delete(cache.keys().next().value);
  }
  cache.set(key, val);
}

async function apiKey() {
  const k = await getSetting('tmdbApiKey');
  if (!k) throw new Error('NO_API_KEY');
  return k;
}

const MAX_RETRIES = 3;

async function get(path, params = {}, attempt = 0) {
  const key = path + JSON.stringify(params);
  const cached = cacheGet(key);
  if (cached) return cached;

  const ak = await apiKey();
  const url = new URL(BASE + path);
  const headers = {};
  // Accept either credential TMDB offers: the v4 "API Read Access Token"
  // (a long JWT starting with "eyJ") goes in a Bearer header; the v3
  // "API Key" (32 hex chars) goes in the query string.
  if (ak.startsWith('eyJ')) headers.Authorization = `Bearer ${ak}`;
  else url.searchParams.set('api_key', ak);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));

  const res = await fetch(url.toString(), { headers });
  if (res.status === 429 && attempt < MAX_RETRIES) {
    const retry = Number(res.headers.get('Retry-After')) || 2 ** attempt;
    await new Promise(r => setTimeout(r, retry * 1000));
    return get(path, params, attempt + 1);
  }
  if (res.status === 401) throw new Error('TMDB rejected the API key — check it in Settings');
  if (!res.ok) throw new Error(`TMDB ${res.status}`);
  const data = await res.json();
  cacheSet(key, data);
  return data;
}

// ---- Public API ----

export async function search(query, page = 1) {
  return get('/search/multi', { query, page, include_adult: false });
}

export async function searchTV(query, page = 1) {
  return get('/search/tv', { query, page });
}

export async function searchMovie(query, page = 1) {
  return get('/search/movie', { query, page });
}

export async function getShow(id) {
  return get(`/tv/${id}`, { append_to_response: 'external_ids' });
}

export async function getSeason(showId, seasonNum) {
  return get(`/tv/${showId}/season/${seasonNum}`);
}

export async function getMovie(id) {
  return get(`/movie/${id}`);
}

export async function findByExternalId(externalId, source = 'tvdb_id') {
  return get(`/find/${externalId}`, { external_source: source });
}

export async function getTrending(type = 'all', window = 'week') {
  return get(`/trending/${type}/${window}`);
}

// Upcoming TV episodes – returns shows airing in next 7 days (discover)
export async function getAiringToday() {
  return get('/tv/airing_today', { page: 1 });
}

export function posterUrl(path, size = IMG) {
  if (!path) return null;
  return size + path;
}

// Any TMDB image: size e.g. 'w185', 'w300', 'w342', 'w780'
export function imgUrl(path, size = 'w342') {
  return path ? `https://image.tmdb.org/t/p/${size}${path}` : null;
}

// type: 'tv' | 'movie'
export async function getPopular(type) {
  return get(`/${type}/popular`, { page: 1 });
}

export async function getRecommendations(type, id) {
  return get(`/${type}/${id}/recommendations`, { page: 1 });
}

// Rate-limited fetch for TV Time import
export async function rateLimitedGet(path, params = {}, delayMs = 260) {
  await new Promise(r => setTimeout(r, delayMs));
  return get(path, params);
}

