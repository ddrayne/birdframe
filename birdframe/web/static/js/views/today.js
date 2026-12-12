import {
  api, app, esc, attr, num, percent, ago, dateLabel, speciesHref, tierBadge, playButton,
  artImg, artLightbox, loadJournal, setListening, startPolling, stopPolling, toast, routeIsCurrent,
} from '../core.js';
import {speciesRows, portrait} from '../components.js';
import {activity, birdsFor, minuteOf, quarterTime} from '../daylight.js';

const icon = path => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const sound = icon('M3 10v4M7 6v12M12 3v18M17 7v10M21 10v4');
const rise = icon('M3 17h18M5 21h14M6 17a6 6 0 1 1 12 0M12 8V2m-3 3 3-3 3 3M3 11l1 1m16 0 1-1');
const set = icon('M3 17h18M5 21h14M6 17a6 6 0 1 1 12 0M12 8V2m-3 3 3 3 3-3M3 11l1 1m16 0 1-1');

function summary(now, journal) {
  const birds = now.today_species;
  const total = birds.reduce((sum, b) => sum + b.count, 0);
  const supported = birds.filter(b => b.tier !== 'tentative').length;
  return `<a href="#journal/${now.day}" title="Open the day journal"><strong>${num(total)}</strong> Detections</a>
    <button type="button" data-jump="all" title="${supported} supported, ${birds.length - supported} tentative"><strong>${birds.length}</strong> Species</button>
    <a href="#listening/${now.day}"><strong>${birds.filter(b => b.clip_url).length}</strong> Recordings</a>
    ${journal?.sunrise && journal.sunset ? `<div class="solar-pair">
      <span title="Sunrise">${rise}<span>Sunrise</span> ${journal.sunrise}</span>
      <span title="Sunset">${set}<span>Sunset</span> ${journal.sunset}</span>
    </div>` : ''}`;
}

function recent(now) {
  const rows = birdsFor(now.today_species, 'all', '', 'time');
  const last = now.latest;
  // The current call's assessment can differ from its species' full-day evidence.
  const first = last && last.timestamp?.startsWith(now.day) ? last : null;
  const birds = first ? [first, ...rows.filter(b => b.common_name !== first.common_name)] : rows;
  if (!birds.length) return `<p class="muted">Waiting for the first detection today. ${last ?
    `Last heard <a href="${speciesHref(last.common_name)}">${esc(last.common_name)}</a> · ${ago(last.seconds_ago)}.` : ''}</p>`;
  return birds.slice(0, 4).map(b => {
    const single = b === first;
    const when = single ? b.at.slice(0, 5) : b.last_heard;
    const confidence = single ? `${percent(b.confidence)} match` : `${num(b.count)} today`;
    return `<div class="recent-call">${portrait(b)}
      <div><a href="${speciesHref(b.common_name)}">${esc(b.common_name)}</a>
      <small><time>${esc(when)}</time> · ${confidence}${b.tier === 'tentative' ? ' · <em>Tentative</em>' : ''}</small></div>
      ${playButton(b.clip_url, b.common_name, 'Best recording · ' + dateLabel(now.day, 'short'))}</div>`;
  }).join('');
}

function pulse(host, journal, now) {
  if (!journal) {
    host.innerHTML = '<p class="muted">Activity is unavailable. Retrying shortly.</p>';
    return;
  }
  const species = journal.species;
  const include = host.querySelector('select')?.value;
  const selected = species.find(b => b.common_name === include)?.common_name || '';
  const old = host.querySelector('input');
  const chosen = old?.dataset.chosen ? +old.dataset.chosen : null;
  const position = minuteOf(now.now) / 1440 * 100;
  const elapsed = Math.min(95, Math.floor(position * .96));
  host.innerHTML = `<div class="window-heading"><h2>Daily activity</h2>
    <select aria-label="Filter daily activity by species"><option value="">All species</option>${species.map(b =>
      `<option ${selected === b.common_name ? 'selected' : ''}>${esc(b.common_name)}</option>`).join('')}</select></div>
    <div class="pulse-graph">
      <div class="pulse-bars" aria-hidden="true"></div>
      <div class="pulse-now" style="left:${position}%"><span>${esc(now.now.slice(0, 5))}</span></div>
      <input type="range" min="0" max="${elapsed}" aria-label="Explore a quarter hour" step="1">
    </div>
    <div class="pulse-time" aria-hidden="true">${['00','04','08','12','16','20','24'].map(t => `<span>${t}</span>`).join('')}</div>
    <div class="pulse-readout"></div>`;
  const select = host.querySelector('select');
  const slider = host.querySelector('input');
  const bars = host.querySelector('.pulse-bars');
  const output = host.querySelector('.pulse-readout');
  const nowLabel = host.querySelector('.pulse-now span');
  if (position < 6) nowLabel.style.transform = 'none';
  if (position > 94) nowLabel.style.transform = 'translateX(-100%)';
  let data;
  function pick(q, manual) {
    if (manual) slider.dataset.chosen = String(q);
    slider.value = String(q);
    bars.querySelector('.current')?.classList.remove('current');
    bars.children[q]?.classList.add('current');
    const point = data.quarters[q];
    const detail = `${quarterTime(q)}–${quarterTime(q+1)} · ${num(point.count)} ${point.count === 1 ? 'detection' : 'detections'}`;
    slider.setAttribute('aria-valuetext', detail);
    const link = '#listening/' + now.day + '?' + new URLSearchParams({q, bird: point.lead || select.value});
    output.innerHTML = `<div><strong>${data.maximum && q === data.peak ? 'Peak · ' : ''}${detail}</strong>
      <small>${point.lead ? esc(point.lead) + (point.voices > 1 ? ` and ${point.voices - 1} more` : '') : 'No detections in this interval'}</small></div>
      <a class="report-link" href="${attr(link)}">Explore <span>↗</span></a>`;
  }
  function draw(q) {
    data = activity(species, select.value);
    bars.innerHTML = data.quarters.map(({count}, i) =>
      `<i class="${i > elapsed ? 'future' : count ? 'heard' : ''}" style="height:${count ? 100 * count / data.maximum : 0}%"></i>`).join('');
    delete slider.dataset.chosen;
    pick(Math.min(q ?? data.peak, elapsed), q != null);
  }
  draw(chosen);
  select.onchange = () => draw(null);
  // Keep positions on a full 24-hour scale even while only part of today is selectable.
  slider.style.width = ((elapsed + 1) / 96 * 100) + '%';
  slider.oninput = () => pick(+slider.value, true);
  slider.onpointerleave = () => {
    const q = Number(slider.dataset.chosen ?? data.peak);
    if (+slider.value !== q) pick(q, false);
  };
  slider.onpointerup = () => pick(+slider.value, true);
  slider.onpointermove = event => {
    if (event.pointerType !== 'mouse' || event.buttons) return;
    const rect = slider.getBoundingClientRect();
    const q = Math.max(0, Math.min(elapsed, Math.floor((event.clientX - rect.left) * (elapsed+1) / rect.width)));
    if (+slider.value !== q) pick(q, false);
  };
}

function prints(images, day) {
  const item = images[0];
  if (!item) return `<div><h2>Today’s painting</h2><p>No edition yet today.</p>
    <a class="report-link" href="#pictures/reimagine?day=${day}">Open the studio ↗</a></div>`;
  const label = item.style.replaceAll('-', ' ');
  return `<button class="print-cover" data-lightbox="${attr(artLightbox(item.id))}" data-caption="${attr(label)} · ${day}" aria-label="Enlarge today’s painting">
    ${artImg(item.id, 240, label)}</button><div><div class="eyebrow">Latest edition · ${esc(item.made)}</div>
    <h2>${esc(label)}</h2><p>${esc(item.cast.slice(0, 3).join(' · '))}</p>
    <a class="report-link" href="#pictures">Browse pictures ↗</a></div>`;
}
function liveFeed(rows) {
  if (!rows?.length) return '<div class="empty">No recent detections.</div>';
  return `<div class="live-feed">${rows.map(row => `<div class="feed-row">
    <a href="${speciesHref(row.common_name)}">${esc(row.common_name)}</a>
    <span class="confidence-line" title="confidence ${row.confidence}"><i style="width:${Math.round(row.confidence * 100)}%"></i></span>
    <time class="mono">${esc(row.at)}</time>
  </div>`).join('')}</div>`;
}

async function captureMoment(button) {
  button.disabled = true;
  button.textContent = 'Starting the painting…';
  try {
    const start = await api('/api/capture', {method: 'POST'});
    if (start.status === 'running') {
      button.textContent = 'Painting in progress…';
    } else {
      button.textContent = `Painting ${start.species?.length || 'this'} moment…`;
    }
    const poll = setInterval(async () => {
      try {
        const job = await api('/api/capture/status');
        if (job.state === 'running') return;
        clearInterval(poll);
        button.disabled = false;
        button.textContent = 'Paint this moment';
        if (job.state === 'done') toast(`Moment captured · frame ${job.result}.`);
        else if (job.state === 'empty') toast('Nothing was heard in the current window.');
        else if (job.state === 'cancelled') toast('The painting was kept off the frame.');
        else toast(`Painting failed: ${job.result || 'unknown error'}`);
      } catch {
        clearInterval(poll); button.disabled = false; button.textContent = 'Paint this moment';
      }
    }, 1800);
  } catch (error) {
    button.disabled = false; button.textContent = 'Paint this moment'; toast(error.message);
  }
}


// Each trace covers a full local day. Use a single square-root scale across
// the most frequently detected supported species so relative heights survive.
function atlasPreview(journal) {
  const rows = birdsFor(journal?.species || [], 'solid', '', 'count').slice(0, 8);
  if (!rows.length) return '<strong>3D atlas ↗</strong><small>Explore other days</small>';
  const maximum = Math.max(1, ...rows.flatMap(row => row.quarters));
  const ridges = rows.map((row, i) => {
    const depth = i / Math.max(1, rows.length - 1);
    const point = (q, n) => {
      const x = 39 - depth * 35 + q * 2.2;
      const y = 51 + depth * 43 + q * .17 - 46 * Math.sqrt(n / maximum);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    };
    const line = row.quarters.map((n, q) => point(q + .5, n)).join(' ');
    const tone = i ? `hsl(${160 + 24*depth} 51% ${80 - 24*depth}%)` : '#ffd394';
    return `<path d="M${point(0, 0)} L${line} ${point(96, 0)}" stroke="${tone}"
      stroke-width="1.4" stroke-linejoin="round" fill="url(#todayRidgeFill)"/>`;
  }).join('');
  const labels = rows.map(row => esc(row.common_name)).join(', ');
  return `<div><strong>3D atlas ↗</strong><small>${rows.length === 1 ? 'One voice today' : 'Top ' + rows.length + ' voices today'}</small></div>
    <svg viewBox="0 0 256 118" preserveAspectRatio="none" role="img" aria-label="Detections per quarter hour, back to front. ${labels}">
      <defs><linearGradient id="todayRidgeFill" x1="0" y1="0" x2="0" y2="1">
        <stop stop-color="#51b6a2"/><stop offset="1" stop-color="#12343a"/>
      </linearGradient></defs>${ridges}
    </svg>`;
}

function fieldNotes(now, journal) {
  const first = [...now.today_species].sort((a,b) => a.first_heard.localeCompare(b.first_heard))[0];
  const leading = birdsFor(now.today_species, 'solid', '', 'count')[0];
  const names = now.new_today || [];
  const line = (label, name, value) => `<div><small>${label}</small>
    <a href="${speciesHref(name)}">${esc(name)}</a> <span>${esc(value)}</span></div>`;
  if (!first) return '<p class="muted">The first voices of the day will appear here.</p>';
  return (first ? line('First detection', first.common_name, first.first_heard) : '') +
    (journal?.first_voice ? line('First sustained song', journal.first_voice.common_name, journal.first_voice.at) : '') +
    (leading ? line('Most heard', leading.common_name, num(leading.count)) : '') +
    (names.length ? `<div><small>New to the life list</small>${names.map(n =>
      `<a href="${speciesHref(n)}">${esc(n)}</a>`).join(', ')}</div>` : '');
}

export async function renderToday(token) {
  stopPolling();
  let now = await api('/api/now');
  if (!routeIsCurrent(token)) return;
  const day = now.day;
  const stamp = dateLabel(day).replace(',', '').replace(/ \d{4}$/, '');
  let journal = null;
  let filter = 'all', busy = false, lastSummary = 0, summaryCursor;
  const defaultStory = () => {
    const leader = birdsFor(now.today_species, 'solid', '', 'count')[0];
    return leader ? `${leader.common_name} leads today’s chorus with ${num(leader.count)} detections.` :
      'Waiting for the first well-supported identification today.';
  };
  app.innerHTML = `<article class="page window-page">
    <header class="window-cover" id="todayHero">
      <div class="cover-copy">
        <div class="cover-date">Edinburgh <i></i> ${esc(stamp)}</div>
        <h1>Today’s chorus</h1>
        <p id="dailyStory">${esc(defaultStory())}</p>
        <div class="cover-actions"><a href="#listening/${day}">${sound} Listen back</a>
          <a href="#atlas">3D atlas <span>↗</span></a></div>
      </div>
    </header>
    <div id="windowCounts" class="window-counts"></div>
    <div class="window-grid">
      <section id="pulse" class="pulse"><h2>Daily activity</h2></section>
      <section class="latest">
        <div class="window-heading"><h2>Last heard</h2><time id="lastAgo"></time></div>
        <div id="recentCalls"></div>
      </section>
    </div>
    <div class="window-grid below">
      <section class="window-edition" id="edition"></section>
      <section class="window-notes"><h2>Field notes</h2><div id="moments"></div>
        <a class="ridge-link" id="atlasPreview" href="#atlas?day=${day}"><strong>3D atlas ↗</strong></a></section>
    </div>
    <section class="today-birds">
      <div class="window-heading"><h2>Species today</h2>
        <div class="segmented" id="todayTier" aria-label="Evidence filter"></div></div>
      <div class="bird-query"><input type="search" id="birdSearch" autocomplete="off" placeholder="Filter by common or scientific name" aria-label="Filter today’s birds">
        <select id="birdOrder" aria-label="Order birds"><option value="count">Most heard</option>
          <option value="time">Most recent</option><option value="name">A–Z</option><option value="tier">By evidence</option></select></div>
      <div id="todaySpecies"></div>
    </section>
    <details class="raw-feed"><summary>Recent detections · last ${now.window_minutes} minutes</summary>
      <p class="muted">Each row is a match above the display threshold. A single bird can trigger many detections.</p>
      <div id="liveFeed"></div>
    </details>
    <div class="paint-now"><p class="muted">Use the recent calls for a new painting. This can use a paid render and send the result to the shared frame.</p>
      <button type="button" class="btn secondary" data-action="capture-moment">Paint this moment</button></div>
  </article>`;

  const el = id => app.querySelector('#' + id);
  const updateList = () => {
    const rows = birdsFor(now.today_species, filter, el('birdSearch').value, el('birdOrder').value);
    el('todaySpecies').innerHTML = speciesRows(rows, {showReasons: true});
  };
  function tiers() {
    const all = now.today_species.length, tentative = now.today_species.filter(b => b.tier === 'tentative').length;
    el('todayTier').innerHTML = [['all', 'All', all], ['solid', 'Supported', all - tentative], ['tentative', 'Tentative', tentative]]
      .map(([type, label, n]) => `<button data-tier="${type}" class="${filter === type ? 'active' : ''}" aria-pressed="${filter === type}">${label} ${n}</button>`).join('');
  }
  function updateSummary() {
    el('windowCounts').innerHTML = summary(now, journal);
    el('moments').innerHTML = fieldNotes(now, journal);
    if (!el('dailyStory').dataset.narrated) el('dailyStory').textContent = defaultStory();
  }
  function live(changed) {
    setListening(now.listening === true, now.listening ? 'Listening' : now.listener_state || 'Status unknown');
    el('lastAgo').textContent = now.latest ? ago(now.latest.seconds_ago) : '';
    if (!changed) return;
    updateSummary();
    el('recentCalls').innerHTML = recent(now);
    el('liveFeed').innerHTML = liveFeed(now.feed);
    tiers();
    updateList();
  }
  function details() {
    const graph = el('pulse');
    // Never replace a focused slider or open select during interaction.
    if (!graph.contains(document.activeElement)) pulse(graph, journal, now);
    else graph.dataset.pending = 'true';
    el('edition').innerHTML = prints(journal?.images || [], day);
    el('atlasPreview').innerHTML = atlasPreview(journal);
    updateSummary();
  }
  async function refreshJournal() {
    lastSummary = Date.now();
    const result = await loadJournal(day).catch(() => null);
    if (!routeIsCurrent(token)) return;
    if (result) {
      journal = result;
      summaryCursor = now.raw_cursor;
    }
    details();
  }
  async function poll() {
    if (busy || !routeIsCurrent(token)) return;
    busy = true;
    try {
      const next = await api('/api/now');
      if (!routeIsCurrent(token)) return;
      if (next.day !== day) return renderToday(token);
      const changed = next.raw_cursor !== now.raw_cursor || next.latest?.id !== now.latest?.id ||
        next.today_species.length !== now.today_species.length || next.feed.length !== now.feed.length ||
        next.min_confidence !== now.min_confidence || next.source_epoch !== now.source_epoch;
      now = next;
      live(changed);
      // A new call changes the day trace. A new print may arrive on a quiet day too.
      const since = Date.now() - lastSummary;
      if (since >= 60000 || ((!journal || summaryCursor !== now.raw_cursor) && since >= 15000)) await refreshJournal();
    } catch {
      if (routeIsCurrent(token)) setListening(false, 'Offline · saved view');
    } finally { busy = false; }
  }

  const graph = el('pulse');
  graph.addEventListener('focusout', () => requestAnimationFrame(() => {
    if (graph.isConnected && graph.dataset.pending && !graph.contains(document.activeElement)) {
      delete graph.dataset.pending;
      pulse(graph, journal, now);
    }
  }));
  el('todayTier').onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    filter = button.dataset.tier;
    tiers();
    el('todayTier').querySelector('.active').focus({preventScroll: true});
    updateList();
  };
  el('birdOrder').onchange = el('birdSearch').oninput = updateList;
  el('windowCounts').onclick = event => {
    if (!event.target.closest('[data-jump]')) return;
    filter = 'all';
    el('birdSearch').value = '';
    tiers();
    updateList();
    app.querySelector('.today-birds').scrollIntoView({block: 'start'});
    el('birdSearch').focus({preventScroll: true});
  };
  app.querySelector('[data-action="capture-moment"]').onclick = event => captureMoment(event.currentTarget);
  live(true);
  api('/api/narration').then(({date, narration}) => {
    if (routeIsCurrent(token) && date === day && narration) {
      el('dailyStory').dataset.narrated = 'yes';
      el('dailyStory').textContent = narration;
    }
  }).catch(() => {});
  await refreshJournal();
  if (routeIsCurrent(token)) startPolling(poll, 5000);
}
