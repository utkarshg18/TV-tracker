/* ============================================================
   movie.js – Movie page
   ============================================================ */

import { getMovie, imgUrl } from '../tmdb.js';
import { getMedia, putMedia, deleteMedia } from '../db.js';
import { addMovie } from '../library.js';
import { toast } from '../app.js';
import { esc, localDate } from '../utils.js';
import { icons } from './icons.js';
import { fmtDate, wireBack, sheet } from './components.js';

export async function renderMovie(el, movieId) {
  el.innerHTML = `
    <div class="hero"><div class="hero-bar">
      <button class="hero-btn" data-back aria-label="Back">${icons.back}</button>
    </div></div>
    <div class="spinner"></div>`;
  wireBack(el, '#movies');

  let movie, item;
  try {
    [movie, item] = await Promise.all([getMovie(movieId), getMedia(`movie:${movieId}`)]);
  } catch (err) {
    el.querySelector('.spinner').outerHTML = `<div class="empty-state"><p>${
      err.message === 'NO_API_KEY' ? 'Add your TMDB API key in Profile → Settings first.' : 'Failed to load movie: ' + esc(err.message)
    }</p></div>`;
    return;
  }

  const st = { el, movie, item };
  const year = (movie.release_date || '').slice(0, 4);
  const rt = movie.runtime ? `${Math.floor(movie.runtime / 60)}h ${movie.runtime % 60}m` : '';
  const backdrop = imgUrl(movie.backdrop_path, 'w780') || imgUrl(movie.poster_path, 'w780');

  el.innerHTML = `
    <div class="hero">
      ${backdrop ? `<img src="${backdrop}" alt="">` : ''}
      <div class="hero-bar">
        <button class="hero-btn" data-back aria-label="Back">${icons.back}</button>
        <button class="hero-btn" data-menu aria-label="More options">${icons.more}</button>
      </div>
      <div class="hero-text">
        <div class="hero-title">${esc(movie.title)}</div>
        <div class="hero-sub">${[year, rt].filter(Boolean).join(' · ')}</div>
      </div>
      ${movie.vote_average ? `<div class="hero-rating">${icons.star}${movie.vote_average.toFixed(1)}</div>` : ''}
    </div>
    <div id="movie-body"></div>`;

  wireBack(el, '#movies');
  el.querySelector('[data-menu]').onclick = () => showMenu(st);
  draw(st);
}

function draw(st) {
  const { movie, item } = st;
  const body = st.el.querySelector('#movie-body');
  const watched = item?.status === 'watched';
  const history = item?.watchHistory?.length ? item.watchHistory : (item?.watchedAt ? [item.watchedAt] : []);
  const genres = (movie.genres || []).map(g => g.name).join(', ');

  body.innerHTML = `
    <div class="action-bar">
      ${watched
        ? `<button class="btn btn-success" data-a="watched-menu">${icons.check} Watched${item.watchedAt ? ` · ${fmtDate(item.watchedAt, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}</button>`
        : `<button class="btn btn-primary" data-a="watch">${icons.check} Mark as watched</button>
           ${item ? '' : `<button class="btn btn-outline" data-a="list">${icons.plus} Watch list</button>`}`}
    </div>

    <div class="about-block">
      <h3>Your rating</h3>
      <div class="star-row">${[1,2,3,4,5,6,7,8,9,10].map(n =>
        `<span class="star${item?.rating >= n ? ' on' : ''}" data-v="${n}" role="button" aria-label="${n} out of 10">★</span>`).join('')}</div>
    </div>

    <div class="about-block">
      <h3>Movie info</h3>
      ${movie.release_date ? `<div class="info-row">${icons.calendar}<span>${fmtDate(movie.release_date)}</span></div>` : ''}
      ${movie.runtime ? `<div class="info-row">${icons.clock}<span>${movie.runtime} min</span></div>` : ''}
      ${genres ? `<div class="info-row">${icons.film}<span>${esc(genres)}</span></div>` : ''}
      ${history.length ? `<div class="info-row">${icons.check}<span>Watched ${history.length === 1 ? 'once' : `${history.length} times`}: ${history.map(d => fmtDate(d)).join(', ')}</span></div>` : ''}
    </div>

    ${movie.overview ? `<div class="about-block"><h3>Overview</h3><p class="overview">${esc(movie.overview)}</p></div>` : ''}

    <div class="about-block">
      <h3>Your notes</h3>
      ${item?.notes ? `<p class="overview">${esc(item.notes)}</p>` : ''}
      <button class="btn btn-secondary btn-sm mt-8" data-a="notes">${item?.notes ? 'Edit notes' : 'Add notes'}</button>
    </div>
    <div style="height:16px"></div>`;

  body.querySelectorAll('[data-a]').forEach(b => {
    b.onclick = () => ({
      'watch': () => markWatched(st),
      'list': async () => { st.item = await addMovie(movie, 'watchlist'); toast('Added to watch list'); draw(st); },
      'watched-menu': () => watchedMenu(st),
      'notes': () => notesSheet(st),
    })[b.dataset.a]();
  });

  body.querySelectorAll('.star').forEach(star => {
    star.onclick = async () => {
      if (!st.item) st.item = await addMovie(movie, 'watchlist');
      const v = Number(star.dataset.v);
      st.item.rating = st.item.rating === v ? null : v;
      await putMedia(st.item);
      body.querySelectorAll('.star').forEach(s => s.classList.toggle('on', Number(s.dataset.v) <= (st.item.rating || 0)));
    };
  });
}

async function markWatched(st) {
  const input = prompt('Watch date? (YYYY-MM-DD, leave blank for today)', localDate());
  if (input === null) return; // cancelled
  const dateStr = input.trim() || localDate();
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
    && !isNaN(new Date(dateStr + 'T00:00:00'))
    && dateStr <= localDate();
  if (!valid) { toast('Enter a past date as YYYY-MM-DD'); return; }
  st.item = await addMovie(st.movie, 'watched', dateStr);
  toast('Marked as watched');
  draw(st);
}

function watchedMenu(st) {
  const { overlay, close } = sheet(st.movie.title, `
    <div class="menu-list">
      <button class="btn btn-secondary" data-a="again">Watched it again</button>
      <button class="btn btn-secondary" data-a="undo">Remove last viewing</button>
    </div>`);
  overlay.querySelector('[data-a="again"]').onclick = () => { close(); markWatched(st); };
  overlay.querySelector('[data-a="undo"]').onclick = async () => {
    close();
    const it = st.item;
    const hist = [...(it.watchHistory || (it.watchedAt ? [it.watchedAt] : []))];
    hist.pop();
    it.watchHistory = hist;
    it.watchedAt = hist[hist.length - 1] || null;
    if (!hist.length) it.status = 'watchlist';
    await putMedia(it);
    toast(hist.length ? 'Viewing removed' : 'Moved back to watch list');
    draw(st);
  };
}

function notesSheet(st) {
  const { overlay, close } = sheet(`Notes for ${st.movie.title}`, `
    <textarea class="text-input" placeholder="Your notes…">${esc(st.item?.notes || '')}</textarea>
    <button class="btn btn-primary btn-full mt-12" data-save>Save</button>`);
  overlay.querySelector('[data-save]').onclick = async () => {
    if (!st.item) st.item = await addMovie(st.movie, 'watchlist');
    st.item.notes = overlay.querySelector('textarea').value.trim();
    await putMedia(st.item);
    close();
    toast('Notes saved');
    draw(st);
  };
}

function showMenu(st) {
  if (!st.item) { toast('Not in your movies yet'); return; }
  const { overlay, close } = sheet('Options', `
    <div class="menu-list">
      <button class="btn btn-danger" data-a="remove">Remove from my movies</button>
    </div>`);
  overlay.querySelector('[data-a="remove"]').onclick = async () => {
    close();
    if (!confirm(`Remove "${st.movie.title}"?`)) return;
    await deleteMedia(st.item.id);
    st.item = null;
    toast('Removed');
    draw(st);
  };
}
