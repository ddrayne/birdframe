import {
  api, app, esc, num, dateLabel, hourLabel, speciesHref, tierBadge,
  pageHeader, routeIsCurrent,
} from '../core.js';
import {
  areaChart, dailySpeciesBars, heatmap, hourBars, initChartTooltips, soundscapeScore,
} from '../charts.js';
import {stats} from '../components.js';

const SECTIONS = [
  ['patternDaily', 'Daily totals'], ['patternRhythm', 'Hourly rhythm'],
  ['patternScore', 'Species score'], ['patternHeatmap', 'Day × hour'],
];

function patternUrl(days, tiers) {
  const params = new URLSearchParams();
  if (days) params.set('days', days);
  if (tiers.join(',') !== 'confirmed,probable,tentative') params.set('tiers', tiers.join(','));
  const query = params.toString();
  return `#patterns${query ? `?${query}` : ''}`;
}

function patternControls(days, tiers) {
  return `<div class="pattern-controls card card-pad">
    <div><div class="eyebrow">Time range</div><div class="segmented" style="margin-top:7px">
      ${[[null, 'All time'], [7, '7 days'], [30, '30 days'], [90, '90 days']].map(([value, label]) =>
        `<a class="${String(value ?? '') === String(days ?? '') ? 'active' : ''}" href="${patternUrl(value, tiers)}">${label}</a>`).join('')}
    </div></div>
    <div><div class="eyebrow">Reliability</div><div class="tier-filter" id="patternTiers" style="margin-top:7px">
      ${['confirmed', 'probable', 'tentative'].map(tier => `<label><input type="checkbox" value="${tier}" ${tiers.includes(tier) ? 'checked' : ''}>${tierBadge(tier)}</label>`).join('')}
    </div></div>
  </div>`;
}

function callouts(data) {
  const peakHour = data.hours.indexOf(Math.max(...data.hours));
  const busiest = [...data.daily].sort((a, b) => b.detections - a.detections)[0];
  const leader = data.by_species[0];
  return `<div class="pattern-callouts">
    <div class="pattern-callout soft-card"><strong>${data.hours[peakHour] ? hourLabel(peakHour) : '—'}</strong><span>peak hour · ${num(data.hours[peakHour])} detections</span></div>
    <div class="pattern-callout soft-card"><strong>${busiest ? dateLabel(busiest.day, 'short') : '—'}</strong><span>busiest day · ${num(busiest?.detections || 0)} detections</span></div>
    <div class="pattern-callout soft-card"><strong>${esc(leader?.common_name || '—')}</strong><span>leading species · ${num(leader?.detections || 0)} detections</span></div>
  </div>`;
}

function unusual(data) {
  const rows = [...data.by_species].filter(s => s.geo != null).sort((a, b) => a.geo - b.geo).slice(0, 8);
  if (!rows.length) return '<div class="empty">No species match these filters.</div>';
  return `<div class="companion-list">${rows.map(row => `<div class="companion"><div><a href="${speciesHref(row.common_name)}">${esc(row.common_name)}</a><small>${esc(row.scientific_name)}</small></div>
    <div style="text-align:right">${tierBadge(row.tier)}<small>${esc(row.rarity)} · ${num(row.detections)} ${row.detections === 1 ? 'detection' : 'detections'}</small></div></div>`).join('')}</div>`;
}

function peakHour(row) {
  const hours = row.hours || [];
  return hours.indexOf(Math.max(...hours));
}

export async function renderPatterns(token, params = new URLSearchParams()) {
  const days = params.get('days') ? Number(params.get('days')) : null;
  const tiers = (params.get('tiers') || 'confirmed,probable,tentative').split(',').filter(Boolean);
  const query = new URLSearchParams({tiers: tiers.join(',')});
  if (days) query.set('days', days);
  const data = await api(`/api/patterns?${query}`);
  if (!routeIsCurrent(token)) return;

  app.innerHTML = `<article class="page trends-page">
    ${pageHeader('Listening archive', 'Patterns', 'Detection counts reflect bird calls and phrases.')}
    ${patternControls(days, tiers)}
    ${stats([
      {value: data.totals.species || 0, label: 'species'},
      {value: num(data.totals.detections || 0), label: 'detections'},
      {value: data.totals.days || 0, label: 'days with detections'},
      {value: data.totals.since ? dateLabel(data.totals.since, 'short') : '—', label: 'range begins'},
    ])}
    <div class="trend-highlights">${callouts(data)}</div>

    <nav class="trends-jump" aria-label="Pattern sections">
      <div class="trends-jump-buttons">${SECTIONS.map(([id, label]) => `<button type="button" data-jump="${id}">${label}</button>`).join('')}</div>
      <select class="trends-jump-select" aria-label="Jump to a Patterns section">
        <option value="">Jump to section</option>${SECTIONS.map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}
      </select>
    </nav>

    <div class="dossier-grid trend-section" id="patternDaily" tabindex="-1" aria-label="Daily totals">
      <section class="card dossier-section"><h2>Daily detections</h2>${areaChart(data.daily, 'detections', {label: 'All selected detections by day'})}</section>
      <section class="card dossier-section"><h2>Species per day</h2>${dailySpeciesBars(data.daily)}</section>
    </div>

    <div class="dossier-grid trend-section" id="patternRhythm" tabindex="-1" aria-label="Hourly rhythm">
      <section class="card dossier-section"><h2>Hourly rhythm</h2><p>Inspect an hour to see which species were heard.</p>${hourBars(data.hours, {speciesByHour: data.hour_species})}</section>
      <section class="card dossier-section"><h2>Unusual detections</h2><p>Species with the lowest local plausibility.</p>${unusual(data)}</section>
    </div>

    <section class="card dossier-section trend-section" id="patternScore" tabindex="-1" aria-labelledby="patternScoreTitle">
      <h2 id="patternScoreTitle">Soundscape score</h2>
      <p>Each species has its own intensity scale. Gold outlines mark peak hours.</p>
      <div class="filter-bar trend-filter">
        <label class="search"><span class="sr-only">Search the soundscape score</span><input id="scoreSearch" type="search" placeholder="Find a species…" autocomplete="off"></label>
        <div class="segmented" id="scoreSort" role="group" aria-label="Sort soundscape score"><button type="button" class="active" data-sort="peak" aria-pressed="true">Peak hour</button><button type="button" data-sort="count" aria-pressed="false">Most heard</button><button type="button" data-sort="name" aria-pressed="false">A–Z</button></div>
      </div>
      <div class="section-note trend-result" id="scoreCount" role="status"></div>
      <div id="soundscapeScore"></div>
    </section>

    <section class="card dossier-section trend-section" id="patternHeatmap" tabindex="-1" aria-labelledby="patternHeatmapTitle">
      <h2 id="patternHeatmapTitle">Day × hour</h2><p>Inspect a cell for its species. Scroll across to see all hours.</p>${heatmap(data.heatmap)}
    </section>

    <details class="card card-pad trend-notes">
      <summary>Reading the charts</summary>
      <p class="muted">The date and reliability filters apply to every chart. A quiet cell means there were no stored detections for that hour. The journal has no separate record of microphone uptime.</p>
    </details>
  </article>`;

  const jumpNav = app.querySelector('.trends-jump');
  const jumpTo = id => {
    const section = document.getElementById(id);
    if (!section) return;
    section.scrollIntoView({block: 'start'});
    section.focus({preventScroll: true});
  };
  jumpNav.addEventListener('click', event => jumpTo(event.target.closest('[data-jump]')?.dataset.jump));
  jumpNav.addEventListener('change', event => {
    jumpTo(event.target.value);
    event.target.value = '';
  });

  document.querySelector('#patternTiers')?.addEventListener('change', event => {
    const selected = [...document.querySelectorAll('#patternTiers input:checked')].map(input => input.value);
    if (!selected.length) {
      event.target.checked = true;
      return;
    }
    location.hash = patternUrl(days, selected).slice(1);
  });

  const scoreHost = document.querySelector('#soundscapeScore');
  const scoreSearch = document.querySelector('#scoreSearch');
  let scoreSort = 'peak';
  const drawScore = () => {
    const queryText = scoreSearch.value.trim().toLowerCase();
    const rows = data.by_species.filter(row => !queryText || row.common_name.toLowerCase().includes(queryText) || row.scientific_name.toLowerCase().includes(queryText));
    rows.sort((a, b) => scoreSort === 'count' ? b.detections - a.detections
      : scoreSort === 'name' ? a.common_name.localeCompare(b.common_name)
      : peakHour(a) - peakHour(b) || b.detections - a.detections);
    scoreHost.innerHTML = soundscapeScore(rows);
    document.querySelector('#scoreCount').textContent = `${rows.length} of ${data.by_species.length} species`;
    initChartTooltips(scoreHost);
  };
  scoreSearch.addEventListener('input', drawScore);
  document.querySelector('#scoreSort').addEventListener('click', event => {
    const button = event.target.closest('button[data-sort]');
    if (!button) return;
    scoreSort = button.dataset.sort;
    document.querySelectorAll('#scoreSort button').forEach(el => {
      el.classList.toggle('active', el === button);
      el.setAttribute('aria-pressed', String(el === button));
    });
    drawScore();
  });
  drawScore();
}
