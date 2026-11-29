/* ============================================================
   app.js – Router, navigation, toast helper

   Routes:
     #shows[/upcoming]      Watch list / Upcoming
     #movies[/watched]      Movie watch list / watched
     #explore               Search + discovery
     #profile               Stats, lists, your shows & movies
     #show/<id>[/about]     Show page (Episodes / About)
     #movie/<id>            Movie page
     #list/<key>            A list from the profile
     #stats  #settings  #tvtime
   ============================================================ */

import { renderShows }    from './ui/shows.js';
import { renderMovies }   from './ui/movies.js';
import { renderExplore }  from './ui/explore.js';
import { renderProfile }  from './ui/profile.js';
import { renderShow }     from './ui/show.js';
import { renderMovie }    from './ui/movie.js';
import { renderList }     from './ui/lists.js';
import { renderStats }    from './ui/stats.js';
import { renderSettings } from './ui/settings.js';
import { renderTVTimeImport } from './ui/tvtime.js';
import { openDB }         from './db.js';
import { initSync }       from './sync.js';

const view = document.getElementById('view');
const navBtns = document.querySelectorAll('.nav-btn');

// Which bottom tab is highlighted for each page
const TAB_FOR = {
  shows: 'shows', show: 'shows',
  movies: 'movies', movie: 'movies',
  explore: 'explore',
  profile: 'profile', list: 'profile', stats: 'profile', settings: 'profile', tvtime: 'profile',
};

// Old routes from the previous layout
const ALIASES = { home: 'shows', search: 'explore', upcoming: 'shows/upcoming' };

let lastTab = 'shows';

function route(hash) {
  let h = (hash || location.hash || '#shows').replace('#', '');
  const first = h.split('/')[0];
  if (ALIASES[first]) h = ALIASES[first] + h.slice(first.length);
  const [page, ...args] = h.split('/');

  lastTab = TAB_FOR[page] || lastTab;
  navBtns.forEach(b => b.classList.toggle('active', b.dataset.tab === lastTab));

  window.scrollTo(0, 0);
  document.querySelectorAll('.modal-overlay').forEach(m => m.remove());

  switch (page) {
    case 'shows':    renderShows(view, args[0] || 'watchlist'); break;
    case 'movies':   renderMovies(view, args[0] || 'watchlist'); break;
    case 'explore':  renderExplore(view); break;
    case 'profile':  renderProfile(view); break;
    case 'show':     renderShow(view, args[0], args[1]); break;
    case 'movie':    renderMovie(view, args[0]); break;
    case 'list':     renderList(view, args[0]); break;
    case 'stats':    renderStats(view); break;
    case 'settings': renderSettings(view); break;
    case 'tvtime':   renderTVTimeImport(view); break;
    default:         renderShows(view, 'watchlist');
  }
}

// Setting location.hash adds a history entry and fires 'hashchange', which
// is the single place routing happens (back/forward fire it too).
export function navigate(hash) {
  if (location.hash === hash) route(hash);
  else location.hash = hash;
}

// Change the URL without re-rendering (e.g. switching tabs inside a page)
export function replaceHash(hash) {
  history.replaceState(null, '', hash);
}

// Back, or a sensible page if there's no history (opened from a link)
export function goBack(fallback = '#shows') {
  if (history.length > 1) history.back();
  else navigate(fallback);
}

window.addEventListener('hashchange', () => route(location.hash));

navBtns.forEach(btn => {
  btn.addEventListener('click', () => navigate(btn.dataset.nav));
});

// ---- Toast ----
let toastTimer = null;
export function toast(msg) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 2500);
}

// ---- Boot ----
(async function init() {
  await openDB();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(console.error);
  }
  route(location.hash || '#shows');

  // Sync with the private GitHub repo (if set up). When another device's
  // changes arrive, redraw the current page — unless you're typing or a
  // sheet is open, in which case it refreshes next time you navigate.
  window.addEventListener('tvtracker:synced', () => {
    const busy = document.querySelector('.modal-overlay') ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    if (!busy) {
      const y = window.scrollY;
      route(location.hash);
      requestAnimationFrame(() => window.scrollTo(0, y));
    }
  });
  initSync();
})();
