/* ============================================================
   show.js – Show page: hero, ABOUT / EPISODES tabs,
   watch next card, season cards with episode checklists
   ============================================================ */

import { getShow, getSeason, imgUrl } from '../tmdb.js';
import {
  getMedia, putMedia, deleteMedia, getWatchedEpisodes,
  putEpisodes, deleteEpisode, deleteEpisodesForMedia,
} from '../db.js';
import { airedBySeason } from '../progress.js';
import {
  addShow, syncShow, findNextEpisode, epId,
  rewatchSet, timesWatched, startRewatch, stopRewatch, markRewatched,
} from '../library.js';
import { toast, navigate, replaceHash } from '../app.js';
import { esc, localDate } from '../utils.js';
import { icons } from './icons.js';
import { epCode, fmtDate, relativeDay, sectionLabel, wireBack, sheet } from './components.js';

const STATUS_LABELS = { watching: 'Watching', watchlist: 'Plan to watch', finished: 'Finished', dropped: 'Dropped' };

// While rewatching, checks/counts/watch-next follow the rewatch progress
const rewatching = st => !!st.item?.rewatch;
const activeSet = st => (rewatching(st) ? rewatchSet(st.item) : st.watched);
// Times watched, using this page's own watched episodes (the stored count
// may not have refreshed yet)
const timesOf = st => st.item?.timesWatched || (st.watched.size ? 1 : timesWatched(st.item));

function heroSub(st) {
  const years = (st.show.first_air_date || '').slice(0, 4);
  const network = st.show.networks?.[0]?.name;
  const n = st.item ? timesOf(st) : 0;
  return [years, network].filter(Boolean).map(esc).join(' · ') + (n > 1 ? ` · Watched ${n}×` : '');
}
function updateHero(st) {
  const sub = st.el.querySelector('.hero-sub');
  if (sub) sub.innerHTML = heroSub(st);
}

export async function renderShow(el, showId, tab) {
  el.innerHTML = `
    <div class="hero"><div class="hero-bar">
      <button class="hero-btn" data-back aria-label="Back">${icons.back}</button>
    </div></div>
    <div class="spinner"></div>`;
  wireBack(el);

  let show, item, eps;
  try {
    [show, item, eps] = await Promise.all([
      getShow(showId), getMedia(`tv:${showId}`), getWatchedEpisodes(`tv:${showId}`),
    ]);
  } catch (err) {
    el.querySelector('.spinner').outerHTML = `<div class="empty-state"><p>${
      err.message === 'NO_API_KEY' ? 'Add your TMDB API key in Profile → Settings first.' : 'Failed to load show: ' + esc(err.message)
    }</p></div>`;
    return;
  }

  // Tracked shows open on Episodes, others on About (unless the URL says)
  const st = {
    el, show, item,
    watched: new Set(eps.map(e => e.id)),
    tab: tab === 'about' || tab === 'episodes' ? tab : (item ? 'episodes' : 'about'),
  };
  if (item) syncShow(item, show).catch(() => {}); // keep stored progress fresh

  const backdrop = imgUrl(show.backdrop_path, 'w780') || imgUrl(show.poster_path, 'w780');

  el.innerHTML = `
    <div class="hero">
      ${backdrop ? `<img src="${backdrop}" alt="">` : ''}
      <div class="hero-bar">
        <button class="hero-btn" data-back aria-label="Back">${icons.back}</button>
        <button class="hero-btn" data-menu aria-label="More options">${icons.more}</button>
      </div>
      <div class="hero-text">
        <div class="hero-title">${esc(show.name)}</div>
        <div class="hero-sub">${heroSub(st)}</div>
      </div>
      ${show.vote_average ? `<div class="hero-rating">${icons.star}${show.vote_average.toFixed(1)}</div>` : ''}
    </div>
    <div class="detail-tabs">
      <button class="detail-tab" data-t="about">About</button>
      <button class="detail-tab" data-t="episodes">Episodes</button>
    </div>
    <div id="tab-body"></div>`;

  wireBack(el);
  el.querySelector('[data-menu]').onclick = () => showMenu(st);
  el.querySelectorAll('.detail-tab').forEach(b => {
    b.onclick = () => { st.tab = b.dataset.t; replaceHash(`#show/${show.id}/${st.tab}`); drawTab(st); };
  });
  drawTab(st);
}

function drawTab(st) {
  st.el.querySelectorAll('.detail-tab').forEach(b => b.classList.toggle('active', b.dataset.t === st.tab));
  const body = st.el.querySelector('#tab-body');
  if (st.tab === 'episodes') drawEpisodes(st, body);
  else drawAbout(st, body);
}

// ── EPISODES TAB ──────────────────────────────────────────────
function drawEpisodes(st, body) {
  const seasons = (st.show.seasons || []).filter(s => s.season_number > 0);
  const aired = new Map(airedBySeason(st.show).map(s => [s.season, s.aired]));

  const rw = rewatching(st);
  body.innerHTML = `
    ${rw ? `
      <div class="rewatch-banner">
        ${icons.rewatch}
        <div><b>Rewatch #${timesOf(st) + 1}</b><span id="rw-progress"></span></div>
        <button class="btn btn-sm btn-outline" data-stoprw>Stop</button>
      </div>` : ''}
    ${sectionLabel(rw ? 'Rewatch next' : 'Watch next')}
    <div id="next-wrap"></div>
    <div class="all-eps-row">
      <span class="section-label">All episodes</span>
      <button class="check-btn sm" data-allcheck aria-label="Mark all episodes">${icons.check}</button>
    </div>
    ${seasons.map(s => `
      <div class="season-card" data-season="${s.season_number}">
        <div class="season-head">
          <h3>${esc(s.name && !/^Season \d+$/.test(s.name) ? s.name : `Season ${s.season_number}`)}</h3>
          ${icons.down.replace('<svg', '<svg class="chev"')}
          <span class="count"></span>
          <button class="check-btn sm" data-season-check aria-label="Mark season ${s.season_number}">${icons.check}</button>
        </div>
        <div class="season-bar"><div></div></div>
        <div class="season-eps"></div>
      </div>`).join('') || '<div class="empty-state"><p>No episode information yet.</p></div>'}
    <div style="height:16px"></div>`;

  st.aired = aired;
  st.seasonMeta = new Map(seasons.map(s => [s.season_number, s]));
  drawNext(st);
  paint(st);

  body.querySelector('[data-allcheck]').onclick = () => toggleAll(st);
  body.querySelector('[data-stoprw]')?.addEventListener('click', () => endRewatch(st));

  body.querySelectorAll('.season-card').forEach(card => {
    const n = Number(card.dataset.season);
    card.querySelector('.season-head').onclick = e => {
      if (e.target.closest('[data-season-check]')) return;
      card.classList.toggle('open');
      if (card.classList.contains('open') && !card.dataset.loaded) loadSeason(st, card, n);
    };
    card.querySelector('[data-season-check]').onclick = () => toggleSeason(st, n);
  });
}

async function drawNext(st) {
  const wrap = st.el.querySelector('#next-wrap');
  if (!wrap) return;
  const total = [...st.aired.values()].reduce((a, b) => a + b, 0);
  const { next } = findNextEpisode(st.show, activeSet(st));

  if (!total) {
    const na = st.show.next_episode_to_air;
    wrap.innerHTML = `<div class="next-card done"><span>${na ? `Premieres ${esc(relativeDay(na.air_date))}` : 'Nothing has aired yet'}</span></div>`;
    return;
  }
  if (!next) {
    wrap.innerHTML = `
      <div class="next-card done"><span>That's all, folks! 🏁</span></div>
      ${st.item ? `<div class="action-bar"><button class="btn btn-primary" data-startrw>${icons.rewatch} Rewatch from the start</button></div>` : ''}`;
    wrap.querySelector('[data-startrw]')?.addEventListener('click', () => beginRewatch(st));
    return;
  }

  let info = null;
  try { info = (await getSeason(st.show.id, next.season)).episodes?.find(e => e.episode_number === next.episode); } catch {}
  const img = imgUrl(info?.still_path, 'w780') || imgUrl(st.show.backdrop_path, 'w780');
  wrap.innerHTML = `
    <div class="next-card">
      ${img ? `<img src="${img}" alt="">` : ''}
      <div class="next-card-text">
        <div class="ep-code">${epCode(next.season, next.episode)}</div>
        <div class="ep-name">${esc(info?.name || `Episode ${next.episode}`)}</div>
      </div>
      <button class="check-btn" data-next aria-label="Mark ${epCode(next.season, next.episode)} watched">${icons.check}</button>
    </div>`;
  wrap.querySelector('[data-next]').onclick = async e => {
    e.currentTarget.classList.add('done');
    await setWatched(st, [[next.season, next.episode]], true);
  };
}

async function loadSeason(st, card, n) {
  const list = card.querySelector('.season-eps');
  list.innerHTML = '<div class="spinner" style="margin:16px auto"></div>';
  try {
    const data = await getSeason(st.show.id, n);
    const today = localDate();
    list.innerHTML = (data.episodes || []).map(ep => {
      const future = !ep.air_date || ep.air_date > today;
      return `
        <div class="ep-row${future ? ' future' : ''}" data-ep="${n}:${ep.episode_number}">
          <div class="ep-num">E${String(ep.episode_number).padStart(2, '0')}</div>
          <div class="ep-info">
            <div class="ep-title">${esc(ep.name || `Episode ${ep.episode_number}`)}</div>
            <div class="ep-date">${ep.air_date ? fmtDate(ep.air_date) : 'TBA'}</div>
          </div>
          <button class="check-btn sm" data-ep-check ${future ? 'disabled' : ''} aria-label="Mark watched">${icons.check}</button>
        </div>`;
    }).join('') || '<div class="ep-row"><div class="ep-info text-muted">No episodes listed</div></div>';
    card.dataset.loaded = '1';
    list.querySelectorAll('[data-ep-check]').forEach(btn => {
      btn.onclick = () => {
        const [s, e] = btn.closest('.ep-row').dataset.ep.split(':').map(Number);
        setWatched(st, [[s, e]], !activeSet(st).has(epId(st.show.id, s, e)));
      };
    });
    paint(st);
  } catch {
    list.innerHTML = '<div class="ep-row" style="color:var(--danger)">Failed to load episodes</div>';
  }
}

// Update every count, bar and check on the tab (from the rewatch progress
// while rewatching, otherwise from the watched episodes)
function paint(st) {
  const id = st.show.id;
  const set = activeSet(st);
  let allAired = 0, allWatched = 0;
  st.el.querySelectorAll('.season-card').forEach(card => {
    const n = Number(card.dataset.season);
    const aired = st.aired.get(n) || 0;
    let w = 0;
    for (let e = 1; e <= aired; e++) if (set.has(epId(id, n, e))) w++;
    allAired += aired; allWatched += w;
    const total = st.seasonMeta.get(n)?.episode_count || aired;
    card.querySelector('.count').textContent = aired ? `${w}/${aired}` : (total ? `0/${total}` : '');
    card.querySelector('.season-bar div').style.width = aired ? `${Math.round(w / aired * 100)}%` : '0%';
    const sc = card.querySelector('[data-season-check]');
    sc.classList.toggle('done', aired > 0 && w === aired);
    sc.disabled = aired === 0;
  });
  st.el.querySelectorAll('.ep-row[data-ep]').forEach(row => {
    const [s, e] = row.dataset.ep.split(':');
    row.querySelector('.check-btn')?.classList.toggle('done', set.has(epId(id, s, e)));
  });
  const all = st.el.querySelector('[data-allcheck]');
  if (all) {
    all.classList.toggle('done', allAired > 0 && allWatched === allAired);
    all.disabled = allAired === 0;
  }
  const prog = st.el.querySelector('#rw-progress');
  if (prog) prog.textContent = `${allWatched} of ${allAired} episodes`;
}

// pairs: [[season, episode], ...]
async function setWatched(st, pairs, watched) {
  const show = st.show;
  if (watched && !st.item) {
    st.item = await addShow(show, 'watching');
    toast('Added to your shows');
  }
  if (!st.item) return;

  if (rewatching(st)) {
    const { completed } = await markRewatched(st.item, pairs, watched, show);
    // A rewatched episode that was never watched before is now watched too
    pairs.forEach(([s, e]) => { if (watched) st.watched.add(epId(show.id, s, e)); });
    if (completed) {
      toast(`Rewatch complete 🎉 Watched ${timesOf(st)} times`);
      updateHero(st);
      drawTab(st);
    } else {
      paint(st);
      drawNext(st);
    }
    return;
  }

  const mediaId = st.item.id;
  const now = new Date().toISOString();

  if (watched) {
    const recs = pairs
      .filter(([s, e]) => !st.watched.has(epId(show.id, s, e)))
      .map(([s, e]) => ({ id: epId(show.id, s, e), mediaId, season: s, episode: e, watchedAt: now }));
    await putEpisodes(recs);
    recs.forEach(r => st.watched.add(r.id));
    if (st.item.status === 'watchlist') st.item.status = 'watching';
  } else {
    for (const [s, e] of pairs) {
      const id = epId(show.id, s, e);
      if (st.watched.has(id)) { await deleteEpisode(id); st.watched.delete(id); }
    }
  }

  paint(st);
  drawNext(st);
  const before = st.item.status;
  await syncShow(st.item, show);
  if (st.item.status !== before) toast(`Moved to ${STATUS_LABELS[st.item.status]}`);
}

function airedPairs(st, onlySeason = null) {
  const pairs = [];
  for (const [s, aired] of st.aired) {
    if (onlySeason !== null && s !== onlySeason) continue;
    for (let e = 1; e <= aired; e++) pairs.push([s, e]);
  }
  return pairs;
}

function toggleSeason(st, n) {
  const pairs = airedPairs(st, n);
  const set = activeSet(st);
  const allDone = pairs.length && pairs.every(([s, e]) => set.has(epId(st.show.id, s, e)));
  setWatched(st, pairs, !allDone);
}

async function toggleAll(st) {
  const pairs = airedPairs(st);
  const set = activeSet(st);
  const allDone = pairs.length && pairs.every(([s, e]) => set.has(epId(st.show.id, s, e)));
  if (rewatching(st)) {
    await setWatched(st, pairs, !allDone);
  } else if (allDone) {
    if (!confirm('Mark every episode as unwatched?')) return;
    await unwatchAll(st);
  } else {
    await setWatched(st, pairs, true);
    toast(`Marked ${pairs.length} episodes watched`);
  }
}

async function unwatchAll(st) {
  if (!st.item) return;
  await deleteEpisodesForMedia(st.item.id);
  st.watched.clear();
  st.item.rewatch = null;
  await syncShow(st.item, st.show);
  drawTab(st);
}

async function beginRewatch(st) {
  if (!st.item) return;
  const { next } = findNextEpisode(st.show, st.watched);
  if (next && !confirm("You haven't finished watching this show yet. Start a rewatch from S01E01 anyway?")) return;
  if (!st.item.timesWatched) st.item.timesWatched = timesOf(st); // lock in the current count
  await startRewatch(st.item, st.show);
  toast(`Rewatch #${timesOf(st) + 1} started`);
  st.tab = 'episodes';
  replaceHash(`#show/${st.show.id}/episodes`);
  drawTab(st);
}

async function endRewatch(st) {
  const done = st.item?.rewatch?.done?.length || 0;
  if (done && !confirm(`Stop this rewatch? The ${done} episode${done === 1 ? '' : 's'} you rewatched still count towards your watch time.`)) return;
  await stopRewatch(st.item, st.show);
  toast('Rewatch stopped');
  drawTab(st);
}

// ── ABOUT TAB ─────────────────────────────────────────────────
function drawAbout(st, body) {
  const { show, item } = st;
  const start = (show.first_air_date || '').slice(0, 4);
  const end = show.in_production ? 'Present' : (show.last_air_date || '').slice(0, 4);
  const runtime = show.episode_run_time?.[0];
  const na = show.next_episode_to_air;
  const genres = (show.genres || []).map(g => g.name).join(', ');
  const seasons = (show.seasons || []).filter(s => s.season_number > 0).length;

  body.innerHTML = `
    <div class="action-bar">
      ${item ? `
        <select class="status-select" data-status aria-label="Status">
          ${Object.entries(STATUS_LABELS).map(([v, l]) => `<option value="${v}"${item.status === v ? ' selected' : ''}>${l}</option>`).join('')}
        </select>
        <button class="btn btn-outline" data-notes>Notes</button>`
      : `<button class="btn btn-primary" data-add>${icons.plus} Add to my shows</button>`}
    </div>

    <div class="about-block">
      <h3>Your rating</h3>
      <div class="star-row">${[1,2,3,4,5,6,7,8,9,10].map(n =>
        `<span class="star${item?.rating >= n ? ' on' : ''}" data-v="${n}" role="button" aria-label="${n} out of 10">★</span>`).join('')}</div>
    </div>

    ${item && st.watched.size ? `
    <div class="about-block">
      <h3>Rewatch</h3>
      <div class="stepper-row">
        <span>Times watched</span>
        <div class="stepper">
          <button data-tw="-1" aria-label="Fewer">−</button>
          <b data-tw-value>${timesOf(st)}</b>
          <button data-tw="1" aria-label="More">+</button>
        </div>
      </div>
      ${rewatching(st)
        ? `<p class="text-sm text-muted mt-8">Rewatching now — rewatch #${timesOf(st) + 1}, ${rewatchSet(item).size} episode${rewatchSet(item).size === 1 ? '' : 's'} in.</p>
           <div class="btn-row mt-8">
             <button class="btn btn-sm btn-primary" data-goto-eps>Continue rewatch</button>
             <button class="btn btn-sm btn-outline" data-stoprw>Stop rewatch</button>
           </div>`
        : `<button class="btn btn-sm btn-outline mt-8" data-startrw>${icons.rewatch} Start a rewatch</button>`}
    </div>` : ''}

    <div class="about-block">
      <h3>Show info</h3>
      ${start ? `<div class="info-row">${icons.calendar}<span>${start}${end && end !== start ? ` – ${end}` : ''}${show.status ? ` · ${esc(show.status)}` : ''}</span></div>` : ''}
      ${show.networks?.length ? `<div class="info-row">${icons.tv}<span>${show.networks.map(n => esc(n.name)).join(', ')}</span></div>` : ''}
      ${runtime ? `<div class="info-row">${icons.clock}<span>${runtime} min per episode</span></div>` : ''}
      <div class="info-row">${icons.list}<span>${seasons} season${seasons === 1 ? '' : 's'} · ${show.number_of_episodes || 0} episodes</span></div>
      ${genres ? `<div class="info-row">${icons.film}<span>${esc(genres)}</span></div>` : ''}
      ${na ? `<div class="info-row">${icons.calendar}<span>Next: ${epCode(na.season_number, na.episode_number)} · ${esc(relativeDay(na.air_date))}</span></div>` : ''}
    </div>

    ${show.overview ? `<div class="about-block"><h3>Overview</h3><p class="overview">${esc(show.overview)}</p></div>` : ''}
    ${item?.notes ? `<div class="about-block"><h3>Your notes</h3><p class="overview">${esc(item.notes)}</p></div>` : ''}
    <div style="height:16px"></div>`;

  body.querySelector('[data-add]')?.addEventListener('click', async () => {
    st.item = await addShow(show, 'watchlist');
    toast('Added to your shows');
    await syncShow(st.item, show).catch(() => {});
    drawTab(st);
  });

  body.querySelector('[data-status]')?.addEventListener('change', async e => {
    st.item.status = e.target.value;
    await putMedia(st.item);
    toast(`Moved to ${STATUS_LABELS[st.item.status]}`);
  });

  body.querySelector('[data-notes]')?.addEventListener('click', () => notesSheet(st));

  // Times watched: set it yourself (e.g. rewatches from before you tracked)
  body.querySelectorAll('[data-tw]').forEach(b => {
    b.onclick = async () => {
      const n = Math.min(99, Math.max(1, timesOf(st) + Number(b.dataset.tw)));
      st.item.timesWatched = n;
      await putMedia(st.item);
      body.querySelector('[data-tw-value]').textContent = n;
      updateHero(st);
    };
  });
  body.querySelector('[data-startrw]')?.addEventListener('click', () => beginRewatch(st));
  body.querySelector('[data-stoprw]')?.addEventListener('click', () => endRewatch(st));
  body.querySelector('[data-goto-eps]')?.addEventListener('click', () => {
    st.tab = 'episodes';
    replaceHash(`#show/${st.show.id}/episodes`);
    drawTab(st);
  });

  body.querySelectorAll('.star').forEach(star => {
    star.onclick = async () => {
      if (!st.item) st.item = await addShow(show, 'watchlist');
      const v = Number(star.dataset.v);
      st.item.rating = st.item.rating === v ? null : v;
      await putMedia(st.item);
      body.querySelectorAll('.star').forEach(s => s.classList.toggle('on', Number(s.dataset.v) <= (st.item.rating || 0)));
    };
  });
}

function notesSheet(st) {
  const { overlay, close } = sheet(`Notes for ${st.show.name}`, `
    <textarea class="text-input" placeholder="Your notes…">${esc(st.item?.notes || '')}</textarea>
    <button class="btn btn-primary btn-full mt-12" data-save>Save</button>`);
  overlay.querySelector('[data-save]').onclick = async () => {
    st.item.notes = overlay.querySelector('textarea').value.trim();
    await putMedia(st.item);
    close();
    toast('Notes saved');
    drawTab(st);
  };
}

function showMenu(st) {
  const { overlay, close } = sheet('Options', `
    <div class="menu-list">
      ${st.item && st.watched.size ? (rewatching(st)
        ? `<button class="btn btn-secondary" data-a="stoprw">Stop rewatch</button>`
        : `<button class="btn btn-secondary" data-a="startrw">${icons.rewatch} Start a rewatch</button>`) : ''}
      <button class="btn btn-secondary" data-a="all">${rewatching(st) ? 'Mark whole rewatch as done' : 'Mark all aired as watched'}</button>
      ${st.item ? `
        <button class="btn btn-secondary" data-a="none">Mark all as unwatched</button>
        <button class="btn btn-danger" data-a="remove">Remove from my shows</button>` : ''}
    </div>`);
  overlay.querySelectorAll('[data-a]').forEach(b => {
    b.onclick = async () => {
      close();
      if (b.dataset.a === 'startrw') {
        await beginRewatch(st);
      } else if (b.dataset.a === 'stoprw') {
        await endRewatch(st);
      } else if (b.dataset.a === 'all') {
        if (!st.aired) st.aired = new Map(airedBySeason(st.show).map(s => [s.season, s.aired]));
        const pairs = airedPairs(st);
        const wasRewatch = rewatching(st);
        await setWatched(st, pairs, true);
        if (!wasRewatch) toast(`Marked ${pairs.length} episodes watched`);
        drawTab(st);
      } else if (b.dataset.a === 'none') {
        if (!confirm('Mark every episode as unwatched?')) return;
        await unwatchAll(st);
      } else if (b.dataset.a === 'remove') {
        if (!confirm(`Remove "${st.show.name}" and its watch history?`)) return;
        await deleteMedia(st.item.id);
        toast('Removed');
        navigate('#shows');
      }
    };
  });
}
