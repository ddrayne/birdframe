import {loadAtlas, app, attr, dateLabel, esc, num, routeIsCurrent} from '../core.js';

// A quarter is plotted at its midpoint, measured from that day's local sunrise.
// No interpolation, clock-time reconstruction, or inference of microphone uptime.
export function dawnMinutes(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(value || '');
  if (!match || +match[1] > 23 || +match[2] > 59) return null;
  return +match[1] * 60 + +match[2];
}

export function atlasRows(days, bird = '') {
  return (Array.isArray(days) ? days : []).map(day => {
    const species = (Array.isArray(day.species) ? day.species : [])
      .filter(s => ['confirmed', 'probable'].includes(s.tier) && (!bird || s.common_name === bird));
    const quarters = Array.from({length: 96}, (_, i) => species.reduce((sum, s) => {
      const n = Number(s.quarters?.[i]);
      return sum + (Number.isFinite(n) && n > 0 ? n : 0);
    }, 0));
    const sunrise = dawnMinutes(day.sunrise);
    const points = sunrise == null ? [] : quarters.map((count, i) => ({
      minute: i * 15 + 7.5 - sunrise, count,
    })).filter(p => p.minute >= -360 && p.minute <= 360);
    const seconds = day.coverage?.seconds;
    const elapsed = Number(day.coverage?.elapsed_seconds);
    const coverage = typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0
      ? (seconds === 0 ? 'none' : elapsed > 0 && seconds >= elapsed ? 'complete' : 'partial') : 'unknown';
    return {day: day.day, sunrise, sunriseLabel: day.sunrise, species, quarters, points, coverage,
      seconds: coverage === 'unknown' ? null : seconds, elapsed,
      total: quarters.reduce((a, b) => a + b, 0)};
  });
}

export function coverageText(row) {
  const calls = row.total === 0 ? 'No qualifying calls recorded' : `${num(row.total)} qualifying calls`;
  if (row.coverage === 'unknown') return `${calls} · listening coverage unknown`;
  if (row.coverage === 'none') return `${calls} · no recorded listening coverage`;
  const hours = (row.seconds / 3600).toFixed(1);
  return `${calls} · ${hours} hours analysed${row.coverage === 'partial' ? ' · incomplete coverage' : ''}`;
}

export function listeningHref(day, bird) {
  const query = bird ? `?${new URLSearchParams({bird})}` : '';
  return `#listening/${encodeURIComponent(day)}${query}`;
}

// Orthographic projection of time, day and call height. Draw the back rows
// first. Leave gaps for days with no evidence. Flat mode removes occlusion.
export function scene(rows, selected, angle, flat) {
  if (!rows.some(row => row.sunrise != null)) {
    return '<div class="atlas-blank">Sunrise is unavailable for these days, so they cannot be aligned. Their records remain in the day list.</div>';
  }
  const peak = Math.max(0, ...rows.flatMap(row => row.points.map(p => p.count)));
  const max = Math.max(1, peak);
  const compact = typeof window !== 'undefined' && window.innerWidth <= 700;
  const w = compact ? 560 : 1080, h = compact ? 570 : 498;
  const yaw = flat ? 0 : angle * .045;
  const pitch = flat ? Math.PI / 2 : .54;
  const width = w * (flat ? .86 : .72), depth = h * .91;
  const n = Math.max(1, rows.length - 1);
  const step = (h - 142) / n;
  const project = (minute, i, count = 0) => {
    const x = minute * width / 720, z = (i / n - .5) * depth;
    return [
      w / 2 + x * Math.cos(yaw) - z * Math.sin(yaw),
      flat ? 72 + step * i : h * .565 + (z * Math.cos(yaw) + x * Math.sin(yaw)) * Math.sin(pitch)
        - Math.sqrt(count / max) * (compact ? 62 : 75) * Math.cos(pitch),
    ].map(v => +v.toFixed(1));
  };
  const guide = (a, b, style) => `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" class="${style}"/>`;
  const trace = i => {
    const row = rows[i];
    const chosen = row.day === selected;
    const start = project(-360, i), end = project(360, i);
    let ink = '';
    const light = Math.round(71 - 51 * i / n);
    const colour = `hsl(${165 + 9 * i / n} 33% ${light}%)`;
    if (flat) {
      ink = row.points.filter(p => p.count > 0).map(p => {
        const [x, y] = project(p.minute, i);
        const opacity = .17 + .83 * Math.sqrt(p.count / max);
        return `<rect x="${x-width/96}" y="${y-step*.44}" width="${width/48-.6}" height="${step*.88}" opacity="${opacity}" fill="${chosen ? '#f8be72' : '#9ed7b8'}"><title>${p.count} calls</title></rect>`;
      }).join('');
    } else if (row.points.length) {
      const shape = row.points.map(p => project(p.minute, i, p.count).join(',')).join(' ');
      const below = [project(row.points.at(-1).minute, i), project(row.points[0].minute, i)].join(' ');
      ink = `<polygon fill="${colour}" points="${shape} ${below}"/>
        <polyline points="${shape}"/>`;
    }
    const gap = row.coverage !== 'complete' && !row.points.some(p => p.count);
    const label = (chosen || i === 0 || i === n || i % 7 === 0) && !compact
      ? `<text x="${end[0] + 9}" y="${end[1]+3}" class="atlas-date">${esc(dateLabel(row.day, 'short'))}</text>` : '';
    return `<g data-day="${attr(row.day)}" class="atlas-ridge${chosen ? ' is-selected' : ''}${gap ? ' is-gap' : ''}">
      ${guide(start, end, 'atlas-base') }${gap && !flat ? '' : ink}${label}
      ${guide(start, end, 'atlas-row-hit')}</g>`;
  };
  const horizon = project(0, 0), foot = project(0, n);
  const markers = [-360,-180,0,180,360].map(m => {
    const p = project(m, n);
    const title = m === 0 ? 'Sunrise' : `${m > 0 ? '+' : '−'}${Math.abs(m)/60}h`;
    return `<text x="${p[0]}" y="${flat ? h-20 : p[1] + 39}" text-anchor="middle" class="atlas-axis">${title}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="atlasSky" x2="1" y2=".32">
        <stop stop-color="#102c32"/><stop offset=".57" stop-color="#254a44"/><stop offset="1" stop-color="#112f32"/>
      </linearGradient>
      <radialGradient id="atlasGlow">
        <stop stop-color="#fdd598" stop-opacity=".35"/><stop offset="1" stop-color="#fcce96" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="100%" height="100%" fill="url(#atlasSky)"/>
    <ellipse cx="${horizon[0]}" cy="${horizon[1] - 24}" rx="${w*.36}" ry="${h*.51}" fill="url(#atlasGlow)"/>
    <text x="25" y="34" class="atlas-axis">${esc(dateLabel(rows[0].day,'short'))} – ${esc(dateLabel(rows.at(-1).day,'short'))}</text>
    <text x="${w-25}" y="34" class="atlas-axis" text-anchor="end">Peak · ${num(peak)} calls / 15 min</text>
    ${rows.map((_,i) => trace(i)).join('')}
    ${guide([horizon[0] + depth * Math.sin(yaw)*.18, flat ? horizon[1]-7 : horizon[1]-depth*Math.cos(yaw)*Math.sin(pitch)*.18], [foot[0],foot[1]+10], 'atlas-dawn-line')}
    ${markers}
  </svg>`;
}

function detail(row, bird) {
  if (!row) return '<p>No days available in this range.</p>';
  const peak = row.points.reduce((best, p) => p.count > (best?.count || 0) ? p : best, null);
  const q = peak && Math.floor((row.sunrise + peak.minute) / 15);
  const when = peak && `${String(Math.floor(q/4)).padStart(2, '0')}:${String(q%4*15).padStart(2, '0')}`;
  const lead = peak && row.species.reduce((a, b) => a.quarters[q] >= b.quarters[q] ? a : b);
  let href = listeningHref(row.day, bird || lead?.common_name);
  if (lead) href += '&q=' + q;
  const sunrise = row.sunrise == null ? 'Sunrise unavailable · omitted from the aligned view' : `Sunrise ${esc(row.sunriseLabel)}`;
  return `<div class="atlas-detail-top"><div><span class="atlas-kicker">Selected day</span><h2>${esc(dateLabel(row.day))}</h2></div><span class="atlas-detail-sun">${sunrise}</span></div>
    <p>${esc(coverageText(row))}${lead ? ` · Peak in view at ${when} · ${num(peak.count)} calls` : ''}</p>
    <a class="atlas-open" href="${attr(href)}">${lead ? `Explore ${esc(lead.common_name)} at ${when}` : 'Open this listening day'} <span aria-hidden="true">↗</span></a>`;
}

export async function renderAtlas(token, params = new URLSearchParams()) {
  const data = await loadAtlas();
  if (!routeIsCurrent(token)) return;
  const all = atlasRows(data?.days);
  const names = [...new Set(all.flatMap(row => row.species.map(s => s.common_name)).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  let bird = names.includes(params.get('bird')) ? params.get('bird') : '';
  let rows = atlasRows(data?.days, bird);
  let selected = rows.some(row => row.day === params.get('day')) ? params.get('day') : rows.at(-1)?.day;
  let angle = 4.5;
  let flat = params.get('view') === 'flat' || params.get('projection') === 'flat' || Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  app.innerHTML = `<article class="page atlas-page">
    <header class="atlas-intro"><div><a href="#seasons" class="atlas-kicker">← Seasons</a><h1>The chorus <em>in relief</em></h1><p>Follow four weeks of calls as sunrise moves across the calendar.</p></div></header>
    <section class="atlas-panel" aria-labelledby="atlas-title">
      <div class="atlas-panel-head"><div><h2 id="atlas-title">A month around dawn</h2><p>Each row is a day, with the newest in front. Every point is fifteen minutes.</p></div><div class="atlas-controls"><label>Voice <select id="atlas-bird"><option value="">All reliable voices</option>${names.map(name => `<option value="${attr(name)}" ${name === bird ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select></label><button id="atlas-mode" type="button" aria-pressed="${flat}">Flat view</button></div></div>
      <div id="atlas-scene" class="atlas-scene" tabindex="0" aria-label="Chorus atlas. Use left and right arrow keys to change the view, up and down to choose a day. The day list below provides the same information."></div>
      <div class="atlas-instructions"><span>Drag to rotate · use ↑ ↓ to select a day · dashed rows lack evidence</span><span>Confirmed and probable calls · square-root scale</span></div>
      <div class="atlas-detail" id="atlas-detail" aria-live="polite"></div>
    </section>
    <section class="atlas-days" aria-labelledby="atlas-days-heading"><div class="atlas-days-head"><div><div class="atlas-kicker">The evidence</div><h2 id="atlas-days-heading">Days in this view</h2></div><p>Choose a day to inspect it, then open its listening journal. Coverage is shown separately from the calls.</p></div><div id="atlas-day-list" class="atlas-day-list"></div></section>
    <div class="atlas-footnote"><strong>Reading the landscape</strong><p>Each quarter-hour is placed at its midpoint relative to local sunrise. The atlas shows six hours on either side. Day totals include all hours. Taller ridges and brighter cells show more calls. One bird can make many calls. Missing or partial coverage cannot establish silence. Dates without sunrise have no plotted values.</p></div>
  </article>`;
  const host = app.querySelector('#atlas-scene');
  const detailHost = app.querySelector('#atlas-detail');
  const list = app.querySelector('#atlas-day-list');
  const mode = app.querySelector('#atlas-mode');
  const redraw = () => {
    host.innerHTML = scene(rows, selected, angle, flat);
    mode.textContent = flat ? 'Relief view' : 'Flat view';
    if (typeof history !== 'undefined') {
      const choices = new URLSearchParams({view:'classic', day:selected});
      if (bird) choices.set('bird', bird);
      if (flat) choices.set('projection', 'flat');
      history.replaceState(null, '', '#atlas?' + choices);
    }
    detailHost.innerHTML = detail(rows.find(row => row.day === selected), bird);
    list.innerHTML = rows.length ? rows.map(row => `<button type="button" class="atlas-day${row.day === selected ? ' is-selected' : ''}" data-day="${attr(row.day)}" aria-pressed="${row.day === selected}"><span>${esc(dateLabel(row.day, 'short'))}</span><strong>${num(row.total)}</strong><small>${esc(coverageText(row))}${row.sunrise == null ? ' · sunrise unavailable' : ''}</small></button>`).join('') : '<p class="atlas-no-days">No days available in this range.</p>';
  };
  const choose = (day, focus = false) => { if (rows.some(row => row.day === day)) { selected = day; redraw(); if (focus) [...list.querySelectorAll("[data-day]")].find(item => item.dataset.day === day)?.focus(); } };
  app.querySelector('#atlas-bird').addEventListener('change', event => {
    bird = event.target.value;
    rows = atlasRows(data?.days, bird);
    redraw();
  });
  mode.addEventListener('click', () => { flat = !flat; mode.setAttribute('aria-pressed', String(flat)); redraw(); });
  list.addEventListener('click', event => { const button = event.target.closest('[data-day]'); if (button) choose(button.dataset.day, true); });
  host.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { angle = Math.max(-6, Math.min(6, angle + (event.key === 'ArrowLeft' ? -1 : 1))); redraw(); event.preventDefault(); }
    else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { const i = rows.findIndex(row => row.day === selected); const next = Math.max(0, Math.min(rows.length - 1, i + (event.key === 'ArrowUp' ? -1 : 1))); if (rows[next]) choose(rows[next].day); event.preventDefault(); }
  });
  let startX = null, startAngle = angle, dragged = false, pressedDay = null;
  host.addEventListener('pointerdown', event => { if (event.button !== 0) return; startX = event.clientX; startAngle = angle; dragged = false; pressedDay = event.target.closest('[data-day]')?.dataset.day; host.setPointerCapture(event.pointerId); });
  host.addEventListener('pointermove', event => { if (startX == null || flat) return; const distance = event.clientX - startX; if (Math.abs(distance) > 4) dragged = true; angle = Math.max(-6, Math.min(6, startAngle + distance / 30)); if (dragged) host.innerHTML = scene(rows, selected, angle, flat); });
  host.addEventListener('pointerup', () => { if (!dragged && pressedDay) choose(pressedDay); startX = null; pressedDay = null; });
  host.addEventListener('pointercancel', () => { startX = null; dragged = true; });
  if (typeof ResizeObserver !== 'undefined') {
    let compact = window.innerWidth <= 700;
    const observer = new ResizeObserver(() => {
      if (!host.isConnected) { observer.disconnect(); return; }
      if (compact !== (window.innerWidth <= 700)) {
        compact = !compact;
        host.innerHTML = scene(rows, selected, angle, flat);
      }
    });
    observer.observe(host);
  }
  redraw();
}
