import {attr, dateLabel, esc, num} from './core.js';
import {duetData, duetNames} from './duet-data.js';
import {clockLabel} from './relief-data.js';

const monthFormat = new Intl.DateTimeFormat('en-GB', {month: 'short', timeZone: 'UTC'});
const longMonthFormat = new Intl.DateTimeFormat('en-GB', {month: 'long', year: 'numeric', timeZone: 'UTC'});
const monthDate = key => new Date(`${key}-01T12:00:00Z`);
const precisePercent = value => value > 0 && value < .1 ? '<0.1%' : `${Number(value.toFixed(1))}%`;
const quarterLabel = q => `${clockLabel(q)}–${clockLabel(q + 1)}`;
const width = 440, height = 152, left = 38, right = 427, top = 11, baseline = 122;
const chartWidth = right - left;

function graph(host, {kind, values, limit, label, description, ticks, first, readout, onExplore}) {
  const count = values.length;
  const step = chartWidth / count;
  const x = n => left + (n + .5) * step;
  const y = value => baseline - (baseline - top) * value / limit;
  const guides = [0, .5, 1].map(ratio => `<g><line class="duet-grid" x1="${left}" x2="${right}" y1="${y(limit * ratio)}" y2="${y(limit * ratio)}"/><text x="${left - 5}" y="${y(limit * ratio) + 4}" text-anchor="end">${precisePercent(limit * ratio)}</text></g>`).join('');
  const marks = kind === 'clock' ? [0, 1].map(i => {
    const points = values.map((v, n) => `${x(n).toFixed(1)},${y(v[i]).toFixed(1)}`).join(' ');
    return `<polygon class="duet-fill duet-tone-${i}" points="${x(0)},${baseline} ${points} ${x(count - 1)},${baseline}"/><polyline class="duet-trace duet-tone-${i}" points="${points}"/>`;
  }).join('') : values.map((pair, n) => {
    if (!pair) return `<path class="duet-gap" d="M${x(n) - 3} ${baseline - 7}l6 6m-6 0l6 -6"/>`;
    const bar = Math.min(15, step * .26);
    return pair.map((value, i) => `<rect class="duet-bar duet-tone-${i}" x="${x(n) + (i ? 1 : -bar - 1)}" y="${y(value)}" width="${bar}" height="${baseline - y(value)}" rx="1"/>`).join('');
  }).join('');
  const axis = ticks.map(([index, text, anchor = 'middle']) => `<text x="${x(index)}" y="${height - 10}" text-anchor="${anchor}">${esc(text)}</text>`).join('');
  host.innerHTML = `<figcaption><h3>${label}</h3><p>${description}</p></figcaption>
    <div class="duet-plot" role="slider" tabindex="0" aria-label="Inspect ${attr(label.toLowerCase())}" aria-valuemin="1" aria-valuemax="${count}">
      <svg viewBox="0 0 ${width} ${height}" aria-hidden="true">${guides}${marks}${axis}<line class="duet-cursor" x1="0" x2="0" y1="${top}" y2="${baseline}"/></svg>
    </div><div class="duet-readout"></div>`;
  const plot = host.querySelector('.duet-plot');
  const cursor = host.querySelector('.duet-cursor');
  const details = host.querySelector('.duet-readout');
  let position;
  const inspect = target => {
    target = Math.max(0, Math.min(count - 1, target));
    if (target === position) return;
    position = target;
    const data = readout(position);
    cursor.setAttribute('x1', x(position));
    cursor.setAttribute('x2', x(position));
    plot.setAttribute('aria-valuenow', position + 1);
    plot.setAttribute('aria-valuetext', [data.heading, data.note, ...data.metrics.map(item => `${item.name} ${item.value}`)].filter(Boolean).join(', '));
    details.innerHTML = `<div class="duet-readout-title"><strong>${esc(data.heading)}</strong>${data.note ? `<small>${esc(data.note)}</small>` : ''}</div>
      <div class="duet-measures">${data.metrics.map((item, i) => item.moment && onExplore
        ? `<button type="button" class="duet-tone-${i}" data-duet-moment="${i}" title="Open strongest measured quarter for ${attr(item.name)}"><i></i>${esc(item.value)} <span aria-hidden="true">↗</span><span class="sr-only"> ${esc(item.name)}</span></button>`
        : `<span class="duet-tone-${i}"><i></i>${esc(item.value)}<span class="sr-only"> ${esc(item.name)}</span></span>`).join('')}</div>`;
  };
  const point = event => {
    const box = plot.getBoundingClientRect();
    if (box.width) inspect(Math.floor(((event.clientX - box.left) / box.width * width - left) / step));
  };
  plot.addEventListener('pointermove', event => { if (event.pointerType !== 'touch') point(event); });
  plot.addEventListener('pointerdown', point);
  plot.addEventListener('keydown', event => {
    const target = {ArrowLeft: position - 1, ArrowDown: position - 1, ArrowRight: position + 1,
      ArrowUp: position + 1, Home: 0, End: count - 1}[event.key];
    if (target == null) return;
    event.preventDefault();
    inspect(target);
  });
  details.addEventListener('click', event => {
    const target = event.target.closest('[data-duet-moment]');
    if (target) {
      const {bird, day, q} = readout(position).metrics[Number(target.dataset.duetMoment)].moment;
      onExplore({bird, day, q});
    }
  });
  inspect(first);
}

function drawComparisons(host, model, onExplore) {
  const {voices, months, rarer, joint, overlap} = model;
  host.innerHTML = `<div class="duet-graphs"><figure data-duet-graph="clock"></figure><figure data-duet-graph="month"></figure></div>
    <div class="duet-overlap"><div><h3>Shared quarters</h3><p>${rarer.active
      ? `<strong>${num(overlap)} of ${num(rarer.active)}</strong> quarters with ${esc(rarer.name)} also registered ${esc(voices.find(voice => voice !== rarer).name)}.`
      : 'No qualifying detections for both voices in this span.'}</p></div>
      ${joint && onExplore ? `<button type="button" data-duet-joint>Explore strongest shared quarter <span>${esc(dateLabel(joint.day, 'short'))} · ${clockLabel(joint.q)} ↗</span></button>` : ''}
    </div>`;
  const values = Array.from({length: 96}, (_, q) => voices.map(voice => voice.total ? voice.clock[q] / voice.total * 100 : 0));
  const max = Math.max(...values.flat());
  const increment = max <= 10 ? 1 : 5;
  const clockFirst = values.findIndex(pair => pair.includes(max));
  graph(host.querySelector('[data-duet-graph="clock"]'), {
    kind: 'clock', values, limit: Math.max(1, increment * Math.ceil(max / increment)), first: clockFirst,
    label: 'Time of day', description: 'Share of each species’ detections per local quarter-hour',
    ticks: [[-.5, '00', 'start'], [23.5, '06'], [47.5, '12'], [71.5, '18'], [95.5, '24', 'end']], onExplore,
    readout: q => ({heading: quarterLabel(q), metrics: voices.map((voice, i) => ({name: voice.name,
      value: `${precisePercent(values[q][i])} · ${num(voice.clock[q])} ${voice.clock[q] === 1 ? 'call' : 'calls'}`, moment: voice.strongest[q]}))}),
  });

  const monthly = months.map(month => month.supported ? month.heard.map(n => n / month.supported * 100) : null);
  graph(host.querySelector('[data-duet-graph="month"]'), {
    kind: 'month', values: monthly, limit: 100, first: Math.max(0, monthly.findLastIndex(pair => pair?.some(n => n > 0))),
    label: 'Across the months', description: 'Share of dates with evidence on which the species was heard',
    ticks: months.flatMap((month, i) => months.length <= 8 || i % 2 === 0 ? [[i, monthFormat.format(monthDate(month.month))]] : []), onExplore,
    readout: i => {
      const month = months[i];
      return {heading: longMonthFormat.format(monthDate(month.month)),
        note: `${month.supported} of ${month.dates} shown dates with evidence${month.dates < month.calendarDays ? ' · partial month' : ''}`,
        metrics: voices.map((voice, j) => ({name: voice.name, value: monthly[i] ? `${precisePercent(monthly[i][j])} · ${month.heard[j]} ${month.heard[j] === 1 ? 'day' : 'days'}` : '—',
          moment: month.strongest[j]}))};
    },
  });
  host.querySelector('[data-duet-joint]')?.addEventListener('click', () => {
    onExplore({bird: rarer.name, day: joint.day, q: joint.q});
  });
}

export function mountDuet(host, days, {bird, other, onChange, onExplore} = {}) {
  const names = duetNames(days);
  const defaults = ['European Robin', 'Eurasian Wren'];
  host.innerHTML = `<section class="duet" aria-label="Compare voices"><div class="duet-heading"><h2>Compare voices</h2></div>
    ${names.length < 2 ? '<p class="duet-empty">Two species with qualifying detections are needed to make a comparison.</p>' : `
    <div class="duet-controls">${['First voice', 'Second voice'].map((label, i) => `<div class="duet-choice duet-tone-${i}">
      <label><i></i><span class="sr-only">${label}</span><select></select></label>
      <input type="search" aria-label="Search for ${label.toLowerCase()}" placeholder="Find species" autocomplete="off" spellcheck="false">
    </div>`).join('')}</div><div class="duet-body"></div>
    <p class="duet-caption">Dates have evidence when listening time or qualifying detections were recorded. Gaps and partial coverage can hide calls.</p>`}
  </section>`;
  if (names.length < 2) return {select() {}};

  const choices = [...host.querySelectorAll('.duet-choice')];
  const selectInputs = choices.map(choice => choice.querySelector('select'));
  const searches = choices.map(choice => choice.querySelector('input'));
  const body = host.querySelector('.duet-body');
  let pair = [];
  function options(i) {
    const search = searches[i].value.trim().toLowerCase();
    const matches = names.filter(name => name !== pair[1 - i] && (!search || name.toLowerCase().includes(search)));
    const options = matches.includes(pair[i]) ? matches : [pair[i], ...matches];
    selectInputs[i].innerHTML = options.map(name => `<option value="${attr(name)}">${esc(name)}</option>`).join('');
    selectInputs[i].value = pair[i];
    return matches;
  }
  function select(primary, secondary) {
    const first = [primary, defaults[0], ...names].find(name => names.includes(name));
    const second = [secondary, defaults[1], ...names].find(name => name !== first && names.includes(name));
    if (first === pair[0] && second === pair[1]) return;
    pair = [first, second];
    searches.forEach(search => { search.value = ''; });
    selectInputs.forEach((_, i) => options(i));
    drawComparisons(body, duetData(days, ...pair), onExplore);
  }
  function change(i, name) {
    if (name === pair[i]) return;
    const next = [...pair];
    next[i] = name;
    select(...next);
    onChange?.(...pair);
  }
  selectInputs.forEach((input, i) => input.addEventListener('change', () => change(i, input.value)));
  searches.forEach((search, i) => {
    search.addEventListener('input', () => options(i));
    search.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const matches = options(i);
      if (matches.length === 1) change(i, matches[0]);
      selectInputs[i].focus();
    });
  });
  select(bird, other);
  return {select};
}
