/* ============================================================
   components.js – Shared bits of UI markup
   ============================================================ */

import { esc, localDate } from '../utils.js';
import { imgUrl } from '../tmdb.js';
import { navigate, goBack } from '../app.js';
import { icons } from './icons.js';

export const pad2 = n => String(n).padStart(2, '0');
export const epCode = (s, e) => `S${pad2(s)} | E${pad2(e)}`;

// Dates: plain YYYY-MM-DD is treated as a local date (no UTC day shift)
export function toDate(d) {
  if (!d) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + 'T00:00:00') : new Date(d);
}
export function fmtDate(d, opts = { day: 'numeric', month: 'short', year: 'numeric' }) {
  const date = toDate(d);
  return date && !isNaN(date) ? date.toLocaleDateString(undefined, opts) : '';
}

// "Today", "Tomorrow", "Friday", "Mon 7 Dec", "7 Dec 2027"
export function relativeDay(d) {
  const today = localDate();
  if (d === today) return 'Today';
  const date = toDate(d);
  const days = Math.round((date - toDate(today)) / 86400000);
  if (days === 1) return 'Tomorrow';
  if (days > 1 && days < 7) return date.toLocaleDateString(undefined, { weekday: 'long' });
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

// Header with a back button for sub pages
export function subHeader(title, right = '') {
  return `<div class="page-header">
    <button class="btn btn-icon" data-back aria-label="Back">${icons.back}</button>
    <h1>${esc(title)}</h1>${right}
  </div>`;
}
export function wireBack(el, fallback = '#shows') {
  el.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', () => goBack(fallback)));
}

// Any element with data-nav="#route" navigates on tap, unless the tap was
// on an inner action button (data-check / data-add)
export function wireNav(container) {
  container.addEventListener('click', e => {
    if (e.target.closest('[data-check],[data-add],[data-stop]')) return;
    const t = e.target.closest('[data-nav]');
    if (t && container.contains(t)) navigate(t.dataset.nav);
  });
}

export function sectionLabel(text, extra = '') {
  return `<div class="section-row"><span class="section-label">${esc(text)}</span>${extra}</div>`;
}

export function sectionHead(title, nav = '') {
  return nav
    ? `<button class="section-head" data-nav="${nav}"><h2>${esc(title)}</h2>${icons.right}</button>`
    : `<div class="section-head static"><h2>${esc(title)}</h2></div>`;
}

export function emptyState(icon, msg, action = '') {
  return `<div class="empty-state">${icon || ''}<p>${esc(msg)}</p>${action}</div>`;
}

// Landscape episode card (watch list, upcoming)
export function epCard({ item, season, episode, name, still, more = 0, tag = '', sub = '', check = true, side = '' }) {
  const img = imgUrl(still, 'w300') || imgUrl(item.backdropPath, 'w300') || imgUrl(item.posterPath, 'w185');
  return `
    <div class="ep-card" data-key="${esc(item.id)}" data-nav="#show/${item.tmdbId}">
      <div class="ep-card-img">${img ? `<img src="${img}" alt="" loading="lazy">` : ''}</div>
      <div class="ep-card-body">
        <button class="show-pill" data-nav="#show/${item.tmdbId}/about"><span>${esc(item.title)}</span>${icons.right}</button>
        <div class="ep-code">${epCode(season, episode)}${more > 0 ? `<span class="more">+${more}</span>` : ''}${tag ? `<span class="tag">${esc(tag)}</span>` : ''}</div>
        <div class="ep-name">${esc(name || `Episode ${episode}`)}</div>
        ${sub ? `<div class="ep-sub">${esc(sub)}</div>` : ''}
      </div>
      <div class="ep-card-side">
        ${check ? `<button class="check-btn" data-check aria-label="Mark ${epCode(season, episode)} watched">${icons.check}</button>` : side}
      </div>
    </div>`;
}

// Portrait poster tile. add: null | 'add' | 'added'
export function posterTile({ title, posterPath, nav, add = null, count = null, progress = null, data = '' }) {
  const img = imgUrl(posterPath, 'w342');
  return `
    <div class="poster-tile" data-nav="${nav}" ${data}>
      ${img ? `<img src="${img}" alt="${esc(title)}" loading="lazy">` : `<div class="no-img">${esc(title)}</div>`}
      ${add ? `<button class="tile-add${add === 'added' ? ' added' : ''}" data-add aria-label="${add === 'added' ? 'In your list' : 'Add to list'}">${add === 'added' ? icons.check : icons.plus}</button>` : ''}
      ${count ? `<span class="tile-count">${count}</span>` : ''}
      ${progress != null ? `<div class="tile-bar"><div style="width:${progress}%"></div></div>` : ''}
    </div>`;
}

export function strToEl(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.childElementCount === 1 ? t.content.firstElementChild : t.content;
}

export function sheet(title, bodyHtml) {
  const overlay = strToEl(`
    <div class="modal-overlay">
      <div class="modal">
        <button class="modal-close" data-close aria-label="Close">✕</button>
        <h3>${esc(title)}</h3>
        ${bodyHtml}
      </div>
    </div>`);
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.querySelector('[data-close]').onclick = close;
  overlay.onclick = e => { if (e.target === overlay) close(); };
  return { overlay, close };
}
