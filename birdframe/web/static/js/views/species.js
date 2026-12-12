import {
  api, cachedApi, app, attr, esc, num, percent, hourLabel, speciesHref,
  tierBadge, playButton, routeIsCurrent, artImg, artLightbox, journalHref,
} from '../core.js';
import {areaChart, confidenceBars, hourBars} from '../charts.js';
import {clipCards, portrait} from '../components.js';

const tiers = [['all', 'All'], ['confirmed', 'Confirmed'], ['probable', 'Probable'], ['tentative', 'Tentative']];
const filters = {tier: 'all', sort: 'count', query: ''};
const dateFormat = new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'short', year: 'numeric'});
const formatDate = day => dateFormat.format(new Date(day + 'T12:00:00'));
const percentShare = share => percent(share, share < .01 ? 1 : 0);
const styleName = style => style.replaceAll('-', ' ').replace(/^./, letter => letter.toUpperCase());

function directoryRow(species) {
  const name = species.common_name;
  return `<li class="species-index-row">
    <div class="species-index-photo">${portrait(species)}</div>
    <div class="species-index-name">
      <h2><a href="${speciesHref(name)}">${esc(name)}</a></h2>
      <span class="scientific">${esc(species.scientific_name)}</span>
    </div>
    <div class="species-index-evidence">${tierBadge(species.tier, species.reasons)}<small>${esc(species.rarity)}</small></div>
    <div class="species-index-count"><b>${num(species.total)}</b><span class="species-index-count-unit"> detections</span><small>${num(species.days)} ${species.days === 1 ? 'day' : 'days'}</small></div>
    <div class="species-index-date"><time datetime="${species.last_day}">${esc(formatDate(species.last_day))}</time>
      <small>Peak ${esc(hourLabel(species.peak_hour))}</small></div>
    <div class="species-index-play">${playButton(species.clip_url, name, 'Best saved recording from your window')}</div>
  </li>`;
}

function directorySort(list, sort) {
  const byName = (a, b) => a.common_name.localeCompare(b.common_name);
  const byCount = (a, b) => b.total - a.total || byName(a, b);
  if (sort === 'name') return list.sort(byName);
  if (sort === 'recent') return list.sort((a, b) => b.last_day.localeCompare(a.last_day) || byCount(a, b));
  if (sort === 'new') return list.sort((a, b) => b.first_day.localeCompare(a.first_day) || byCount(a, b));
  if (sort === 'rarity') return list.sort((a, b) => a.geo - b.geo || byCount(a, b));
  return list.sort(byCount);
}

async function renderDirectory(token) {
  const {life_list: directory} = await cachedApi('/api/census', 20_000);
  if (!routeIsCurrent(token)) return;
  const counts = new Map(tiers.map(([tier]) =>
    [tier, tier === 'all' ? directory.length : directory.filter(s => s.tier === tier).length]));

  app.innerHTML = `<article class="page library-page">
    <header class="library-heading">
      <div><h1>Species</h1><p class="library-intro">A life list from the window. Open a species to find its recordings and listening history.</p></div>
      <dl class="library-stats"><div><dt>Species recorded</dt><dd>${num(directory.length)}</dd></div></dl>
    </header>
    <section class="species-index" aria-labelledby="species-index-title">
      <h2 id="species-index-title" class="sr-only">Life list</h2>
      <div class="library-index-controls">
        <label><span class="sr-only">Search common or scientific name</span>
          <input id="speciesSearch" type="search" placeholder="Search common or scientific name" autocomplete="off" value="${attr(filters.query)}"></label>
        <label class="library-sort"><span>Sort by</span><select id="speciesSort"><option value="count">Most detected</option><option value="name">A–Z</option><option value="recent">Last heard</option><option value="new">First heard recently</option><option value="rarity">Most unusual here</option></select></label>
      </div>
      <div class="library-index-tabs" id="directoryTier" role="group" aria-label="Filter by reliability">
        ${tiers.map(([tier, label]) => `<button type="button" data-tier="${tier}" aria-pressed="${filters.tier === tier}">${label} <span>${num(counts.get(tier))}</span></button>`).join('')}
      </div>
      <p class="species-index-countline library-muted" id="directoryCount" aria-live="polite"></p>
      <div class="species-index-columns" aria-hidden="true">
        <span>Species</span><span>Reliability</span><span>Detections</span><span>Last heard</span>
      </div>
      <ul id="speciesDirectory" class="species-index-list"></ul>
    </section>
  </article>`;

  const search = document.querySelector('#speciesSearch');
  const sort = document.querySelector('#speciesSort');
  const host = document.querySelector('#speciesDirectory');
  const countline = document.querySelector('#directoryCount');
  const tierBar = document.querySelector('#directoryTier');
  sort.value = filters.sort;

  function draw() {
    const query = filters.query.trim().toLocaleLowerCase();
    const shown = directorySort(directory.filter(s =>
      (filters.tier === 'all' || s.tier === filters.tier) && (!query ||
        s.common_name.toLocaleLowerCase().includes(query) ||
        s.scientific_name.toLocaleLowerCase().includes(query))), filters.sort);
    host.innerHTML = shown.length ? shown.map(directoryRow).join('') : '<li class="empty">No species match these filters.</li>';
    countline.textContent = shown.length === directory.length
      ? num(directory.length) + ' species'
      : num(shown.length) + ' of ' + num(directory.length) + ' species';
  }

  search.addEventListener('input', () => { filters.query = search.value; draw(); });
  sort.addEventListener('change', () => { filters.sort = sort.value; draw(); });
  tierBar.addEventListener('click', event => {
    const button = event.target.closest('button[data-tier]');
    if (!button) return;
    filters.tier = button.dataset.tier;
    tierBar.querySelectorAll('button').forEach(el => el.setAttribute('aria-pressed', String(el === button)));
    draw();
  });
  draw();
}

function rangeLinks(name, days) {
  const ranges = [[null, 'All time'], [7, '7 days'], [30, '30 days'], [90, '90 days']];
  if (days && !ranges.some(([value]) => value === days)) ranges.push([days, days + ' days']);
  return `<nav class="library-range-links" aria-label="Species date range">${ranges.map(([value, label]) =>
    `<a ${value === days ? 'aria-current="page"' : ''} href="${speciesHref(name, value ? '?days=' + value : '')}">${label}</a>`).join('')}</nav>`;
}

function dailyTable(dossier) {
  if (!dossier.daily.length) return '<div class="empty">No days with detections in this range.</div>';
  const clips = new Map(dossier.clips.map(clip => [clip.day, clip]));
  const rows = [...dossier.daily].reverse();
  const show = (items, hidden = false) => `<tbody ${hidden ? 'id="speciesEarlierDays" hidden' : ''}>${items.map(row => {
    const clip = clips.get(row.day);
    return `<tr>
      <td><a href="${journalHref(row.day)}"><time datetime="${row.day}">${esc(formatDate(row.day))}</time></a></td>
      <td>${esc(row.first_time)}–${esc(row.last_time)}</td><td class="number">${num(row.detections)}</td>
      <td class="number">${percent(row.best_confidence)}</td><td>${clip ? playButton(clip.url, dossier.common_name + ' on ' + row.day) : '—'}</td>
    </tr>`;
  }).join('')}</tbody>`;
  return `<div class="library-table-scroll"><table class="day-table">
    <thead><tr><th scope="col">Date</th><th scope="col">Span</th><th scope="col" class="number">Detections</th>
      <th scope="col" class="number">Best match</th><th scope="col">Clip</th></tr></thead>
    ${show(rows.slice(0, 10))}${rows.length > 10 ? show(rows.slice(10), true) : ''}
  </table></div>
  ${rows.length > 10 ? `<button id="speciesMoreDays" type="button" class="btn secondary small" aria-controls="speciesEarlierDays" aria-expanded="false">Show all ${num(rows.length)} days</button>` : ''}`;
}

function observations(dossier) {
  if (!dossier.observations.length) return '';
  return `<details class="library-disclosure">
    <summary>Recent raw matches</summary>
    <p class="library-muted">Individual BirdNET matches, newest first.</p>
    <div class="observation-list">${dossier.observations.map(row => `<div class="observation">
      <time datetime="${attr(row.ts)}">${esc(row.ts.replace('T', ' '))}</time>
      <span>BirdNET match</span><b class="mono">${percent(row.confidence)}</b>
    </div>`).join('')}</div>
  </details>`;
}

function companions(dossier) {
  if (!dossier.companions.length) return '<p class="library-muted">No overlapping detections in this range.</p>';
  return `<div class="companion-list">${dossier.companions.map(item => `<div class="companion">
    <div><a href="${speciesHref(item.common_name)}">${esc(item.common_name)}</a><small><i>${esc(item.scientific_name)}</i></small></div>
    <div>${item.tier ? tierBadge(item.tier) : ''}<small>${num(item.shared_windows)} shared ${item.shared_windows === 1 ? 'interval' : 'intervals'}</small></div>
  </div>`).join('')}</div>`;
}

function artworks(dossier) {
  if (!dossier.images.length) return '';
  return `<section class="library-section">
    <h2>Pictures featuring ${esc(dossier.common_name)}</h2>
    <div class="art-strip">${dossier.images.map(image => {
      const date = image.source_day || image.generated_at.slice(0, 10);
      const style = styleName(image.style);
      return `<figure class="library-art-tile"><button type="button" class="library-art-button image-button"
        data-lightbox="${artLightbox(image.id)}" data-alt="${attr(style)}" data-caption="${attr(formatDate(date) + ' · ' + style)}" aria-label="Enlarge ${attr(style)}">
        ${artImg(image.id, 240, style)}</button>
        <figcaption><a href="${journalHref(date)}">${esc(formatDate(date))}</a> · ${esc(style)}</figcaption>
      </figure>`;
    }).join('')}</div>
  </section>`;
}

function enrichDossier(token, dossier) {
  const path = encodeURIComponent(dossier.scientific_name);
  cachedApi('/api/bird/' + path, 86_400_000).then(wiki => {
    if (!routeIsCurrent(token)) return;
    if (wiki.extract || wiki.url) {
      const naturalHistory = document.querySelector('#speciesNaturalHistory');
      naturalHistory.innerHTML = `<h2>Natural history</h2>
        ${wiki.extract ? `<p>${esc(wiki.extract.slice(0, 430))}${wiki.extract.length > 430 ? '…' : ''}</p>` : ''}
        ${wiki.url ? `<a href="${attr(wiki.url)}" target="_blank" rel="noopener">Wikipedia <span aria-hidden="true">↗</span></a>` : ''}`;
      naturalHistory.hidden = false;
    }
  }).catch(() => {});

  cachedApi('/api/species-extra/' + path, 86_400_000).then(extra => {
    if (!routeIsCurrent(token)) return;
    if (extra.reference_audio) {
      const reference = document.querySelector('#speciesReferenceRecording');
      reference.innerHTML = `<span>Reference recording</span>
        ${playButton(extra.reference_audio, dossier.common_name + ' · reference song', extra.reference_title || 'Reference recording', 'listen-button')}`;
      reference.hidden = false;
      reference.parentElement.hidden = false;
    }
    if (extra.range_map || extra.gbif_url) {
      const range = document.querySelector('#speciesDistribution');
      range.innerHTML = `<h2>Global distribution</h2>
        ${extra.range_map ? `<img class="range-map" loading="lazy" src="${attr(extra.range_map)}" alt="Global distribution map for ${attr(dossier.common_name)}">` : ''}
        <p>BirdNET’s local plausibility rating is <strong>${esc(dossier.rarity)}</strong>.</p>
        ${extra.gbif_url ? `<a href="${attr(extra.gbif_url)}" target="_blank" rel="noopener">Explore GBIF occurrence records <span aria-hidden="true">↗</span></a>` : ''}`;
      range.hidden = false;
    }
  }).catch(() => {});
}

async function renderDossier(token, name, days) {
  const path = '/api/species/' + encodeURIComponent(name);
  let dossier;
  try {
    dossier = await api(path + (days ? '?days=' + days : ''));
  } catch (error) {
    if (!days || error.message !== 'not heard here') throw error;
    if (!routeIsCurrent(token)) return;
    // A narrow range with no hits still has the same species and lifetime record.
    const lifetime = await cachedApi(path, 20_000);
    dossier = {...lifetime, total: 0, days: 0, share: 0, daily: [], clips: [], companions: [], observations: [], clip_url: null};
  }

  if (!routeIsCurrent(token)) return;
  const lifetime = dossier.lifetime ?? dossier;
  const peak = dossier.total ? hourLabel(dossier.hours.indexOf(Math.max(...dossier.hours))) : '—';

  app.innerHTML = `<article class="page library-page">
    <nav class="journal-entry-nav" aria-label="Species navigation"><a href="#species">← All species</a><a href="#almanac?bird=${encodeURIComponent(dossier.common_name)}">Explore in 3D ↗</a></nav>
    <header class="species-dossier-heading library-no-image">
      <div>
        <h1>${esc(dossier.common_name)}</h1>
        <p class="species-latin"><i>${esc(dossier.scientific_name)}</i> ${tierBadge(dossier.tier, dossier.reasons)}</p>
        <p class="species-lifetime">First heard <a href="${journalHref(lifetime.first_day)}">${esc(formatDate(lifetime.first_day))}</a>
          <span>·</span> Last heard <a href="${journalHref(lifetime.last_day)}">${esc(formatDate(lifetime.last_day))}</a></p>
        <div class="species-listen" ${dossier.clip_url ? '' : 'hidden'}>
          ${dossier.clip_url ? `<div><span>Best window recording</span>${playButton(dossier.clip_url, dossier.common_name + ' · your recording', 'Best saved clip from your window', 'listen-button')}</div>` : ''}
          <div id="speciesReferenceRecording" hidden></div>
        </div>
      </div>
      <figure id="speciesDossierPortrait" class="species-dossier-portrait">${portrait(dossier)}</figure>
    </header>

    <section class="library-section species-activity">
      <div class="library-range-head"><div><h2>Listening history</h2>
        <p class="library-muted">Reliability and first and last dates cover the lifetime record.</p></div>${rangeLinks(name, days)}</div>

      <dl class="library-stats">
        <div><dt>Detections</dt><dd>${num(dossier.total)}</dd></div>
        <div><dt>Days heard</dt><dd>${num(dossier.days)}</dd></div>
        <div><dt>Share of detections</dt><dd>${percentShare(dossier.share)}</dd></div>
        <div><dt>Peak hour</dt><dd>${peak}</dd></div>
      </dl>
      ${dossier.total ? `<div class="library-chart-grid">
        <section class="library-chart-panel"><h3>Day by day</h3>
          <p class="library-muted">Daily totals on dates with detections.</p>
          ${areaChart(dossier.daily, 'detections', {height: 175, label: dossier.common_name + ' detections by day'})}</section>
        <section class="library-chart-panel"><h3>When it’s heard</h3>
          <p class="library-muted">Detections by local hour.</p>
          ${hourBars(dossier.hours, {height: 175, label: dossier.common_name + ' detections by hour'})}</section>
      </div>` : '<p class="empty">No detections in this range. Choose a longer range above.</p>'}
    </section>

    <section class="library-section">
      <h2>Recordings from the window</h2>
      <p class="library-muted">The clearest saved clip from each day.</p>
      ${clipCards(dossier.clips)}
    </section>

    <section class="library-section">
      <h2>Detection journal</h2>
      ${dailyTable(dossier)}
      ${observations(dossier)}
    </section>

    ${dossier.total ? `<div class="library-chart-grid library-section">
      <section><h2>Confidence profile</h2>
        <p class="library-muted">${percent(dossier.avg_confidence)} average match · ${percent(dossier.best_confidence)} best match
          ${dossier.rank ? `· #${dossier.rank} by lifetime detections` : ''}</p>
        ${confidenceBars(dossier.confidence_histogram)}</section>
      <section><h2>Soundscape companions</h2>
        <p class="library-muted">Other species detected in the same 15-minute intervals.</p>
        ${companions(dossier)}</section>
    </div>` : ''}

    ${artworks(dossier)}

    <section id="speciesNaturalHistory" class="library-section species-field-notes" hidden></section>
    <section id="speciesDistribution" class="library-section species-field-notes" hidden></section>
  </article>`;

  const more = document.querySelector('#speciesMoreDays');
  more?.addEventListener('click', () => {
    const rows = document.querySelector('#speciesEarlierDays');
    rows.hidden = !rows.hidden;
    more.setAttribute('aria-expanded', String(!rows.hidden));
    more.textContent = rows.hidden ? 'Show all ' + num(dossier.daily.length) + ' days' : 'Show latest 10 days';
  });
  enrichDossier(token, dossier);
}

export async function renderSpecies(token, name = null, params = new URLSearchParams()) {
  if (!name) return renderDirectory(token);
  const days = Number(params.get('days'));
  return renderDossier(token, name, Number.isInteger(days) && days >= 1 && days <= 3660 ? days : null);
}
