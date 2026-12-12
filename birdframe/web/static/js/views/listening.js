import {
  loadJournal, journalHref, artLightbox, app, attr, esc, num, dateLabel, pad, speciesHref, tierBadge, playButton, routeIsCurrent,
} from '../core.js';

const timeOf = q => `${pad(Math.floor(q / 4))}:${pad(q % 4 * 15)}`;
const quarterOf = clock => Number(clock.slice(0, 2)) * 4 + Number(clock.slice(3)) / 15;
const point = (q, radius) => {
  const angle = q * Math.PI / 48;
  return [180 + Math.sin(angle) * radius, 180 - Math.cos(angle) * radius].map(n => n.toFixed(1));
};

function dial(voice, day) {
  const max = Math.max(1, ...voice.quarters);
  let sun = '';
  if (day.sunrise && day.sunset) {
    const start = quarterOf(day.sunrise), end = quarterOf(day.sunset);
    sun = `<path d="M ${point(start, 144)} A 144 144 0 ${end-start > 48 ? 1 : 0} 1 ${point(end, 144)}"
      stroke="#f5c57d" stroke-width="4" stroke-linecap="round" fill="none"/>`;
  }
  const bars = voice.quarters.map((n, i) => {
    const [x, y] = point(i + 0.5, 164);
    return `<g transform="rotate(${i * 3.75 + 1.875} 180 180)">
      <line x1="180" x2="180" y1="109" y2="${107 - n / max * 58}" stroke="${n ? '#acd9b6' : '#618276'}" stroke-width="3.5" stroke-linecap="round"/>
      <line x1="180" x2="180" y1="43" y2="${i % 4 ? 41 : 36}" stroke="#789389"/>
    </g>${i % 12 === 0 ? `<text x="${x}" y="${y}" dy=".35em">${pad(i/4)}</text>` : ''}`;
  }).join('');
  return `<svg viewBox="0 0 360 360" class="song-clock" role="img" aria-label="Calls in each quarter-hour from midnight clockwise. The longest bar is ${max}.">
    <circle cx="180" cy="180" r="144" fill="none" stroke="#57776a"/>
    ${bars}${sun}
    <line class="clock-hand" x1="180" x2="180" y1="114" y2="32" stroke="#fed498" stroke-width="4" stroke-linecap="round"/>
    <text x="180" y="149" class="clock-time"></text>
    <text x="180" y="197" class="clock-count"></text>
    <text x="180" y="219" class="clock-unit"></text>
  </svg>`;
}

function coverage({seconds, elapsed_seconds: elapsed}) {
  if (seconds == null) return 'Listening time unknown for this date';
  const duration = n => n < 60 ? `${Math.round(n)}s` : `${Math.floor(n / 3600)}h ${pad(Math.floor(n / 60) % 60)}m`;
  return `${duration(seconds)} analysed of ${duration(elapsed)} elapsed`;
}

function previousDate(day) {
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export async function renderListening(token, date, params) {
  const day = await loadJournal(date);
  if (!routeIsCurrent(token)) return;
  const editions = day.images;
  let print = editions.find(p => String(p.id) === params.get('print')) || editions[0];
  const birds = [...day.species].sort((a,b) => Number(a.tier === 'tentative') - Number(b.tier === 'tentative'));
  const findBird = name => birds.find(b => b.common_name === name);
  let voice = findBird(params.get('bird')) || findBird(print?.cast[0]) || findBird(day.first_voice?.common_name) || birds[0];
  const previous = day.previous === undefined ? previousDate(day.day) : day.previous;
  const previousLink = name => previous ? `<a href="#listening/${previous}${name ? '?bird=' + encodeURIComponent(name) : ''}">← Previous day</a>` : '';
  const missing = params.get('bird') && !findBird(params.get('bird')) ? params.get('bird') : null;
  let target = /^\d{1,2}$/.test(params.get('q')) ? Number(params.get('q')) : null;
  if (target >= 96 || missing) target = null;

  app.innerHTML = `<article class="page listening-page">
    <header class="listening-top">
      <div><a class="eyebrow" href="${attr(journalHref(day.day))}">← Field journal</a>
      <h1>${dateLabel(day.day)}</h1></div>
      <a class="btn secondary" href="#atlas">Chorus atlas ↗</a>
    </header>
    <div class="listening-facts">
      ${day.first_voice ? `<span>First sustained voice <strong>${esc(day.first_voice.common_name)} · ${day.first_voice.at}</strong></span>` : ''}
      <span>${esc(day.caption || coverage(day.coverage))}</span>
    </div>
    ${missing ? `<p class="missing-voice">No matching calls for ${esc(missing)} on this date.${voice ? ' Showing the day’s other voices.' : ''}</p>` : ''}
    <div class="listening-spread ${print ? '' : 'without-print'}">
      <section class="listening-plate" aria-label="Daily artwork">
        ${print ? `<div class="listening-print"></div>
          <label>Edition <select aria-label="Choose a painting">${editions.map(p =>
            `<option value="${p.id}" ${print === p ? 'selected' : ''}>${esc(p.style)} · ${p.made_day === date ? '' : dateLabel(p.made_day, 'short')} ${p.made}</option>`).join('')}</select></label>` :
          '<p>No painting was archived for this day.</p>'}
      </section>
      <section class="listening-voices" aria-label="Recorded voices">
        ${voice ? `<div class="voice-controls">
          <button type="button" aria-label="Previous species">‹</button>
          <select aria-label="Select a species">${birds.map(b => `<option value="${attr(b.common_name)}">${esc(b.common_name)}${b.tier === 'tentative' ? ' · tentative' : ''} · ${num(b.count)}</option>`).join('')}</select>
          <button type="button" aria-label="Next species">›</button>
        </div>
        <div class="voice-details"></div>` :
          `<h2>No calls to show</h2><p>${day.coverage.seconds > 0 ? 'No calls passed the display threshold during the measured listening time.' : 'There is no measured listening time for this day.'}</p>
          ${previousLink()}`}
      </section>
    </div>
  </article>`;

  function replaceLink() {
    const choices = new URLSearchParams();
    if (print) choices.set('print', print.id);
    if (voice) choices.set('bird', voice.common_name);
    if (target !== null) choices.set('q', target);
    const atlas = app.querySelector('.listening-top .btn');
    atlas.href = '#atlas?' + new URLSearchParams({day: day.day, around: day.day, ...(target !== null && {q:target}), ...(voice && {bird: voice.common_name})});
    if (choices.size) history.replaceState(null, '', `#listening/${day.day}?${choices}`);
  }

  function showPrint() {
    if (!print) return;
    app.querySelector('.listening-print').innerHTML = `<button class="plate-zoom" data-lightbox="${attr(artLightbox(print.id))}"
      data-caption="${attr(print.style)} · ${day.day}" aria-label="Enlarge artwork">
      <img src="${attr(print.url)}" width="960" height="1280" alt="${attr(print.style)} · ${day.day}"></button>
      ${print.cast.length ? `<div class="plate-cast"><span>In the brief</span>${print.cast.map(name =>
        `<button type="button" data-cast="${attr(name)}">${esc(name)}</button>`).join('')}</div>` : ''}`;
    app.querySelectorAll('[data-cast]').forEach(btn => btn.onclick = () => showVoice(findBird(btn.dataset.cast)));
    replaceLink();
  }

  function showVoice(bird) {
    if (!bird) return;
    if (voice !== bird) target = null;
    voice = bird;
    replaceLink();
    app.querySelector('.voice-controls select').value = bird.common_name;
    app.querySelectorAll('[data-cast]').forEach(btn => btn.setAttribute('aria-pressed', btn.dataset.cast === bird.common_name));
    const box = app.querySelector('.voice-details');
    const clip = bird.clip_url ? playButton(bird.clip_url, bird.common_name,
      `${dateLabel(day.day, 'short')} · ${bird.clip_at}`, 'listen-button') : '';
    box.innerHTML = `<div class="voice-id" aria-live="polite">
        <h2><a href="${attr(speciesHref(bird.common_name))}">${esc(bird.common_name)}</a></h2>
        <div><em>${esc(bird.scientific_name)}</em> ${tierBadge(bird.tier)}</div>
      </div>
      <div class="listening-dial">
        ${dial(bird, day)}
        <div class="clock-legend"><span>${day.sunrise && day.sunset ? `Daylight · ${day.sunrise} – ${day.sunset}` : 'Sun times unavailable'}</span>
        <span>${num(bird.count)} calls · ${bird.first_heard} – ${bird.last_heard}</span></div>
        <input type="range" min="0" max="95" step="1" aria-label="Inspect a quarter-hour">
      </div>
      <div class="voice-foot">
        <div>${clip || ''}<span>${clip ? `Saved clip${bird.clip_at ? ' · ' + bird.clip_at : ''}` : 'No recording available for this date'}</span></div>
        ${previousLink(bird.common_name)}
      </div>
      <p class="listening-note">Each bar counts detections in fifteen minutes. A gap can mean silence or missing audio. ${clip ? 'The player uses the best match from this date, which may be from another quarter-hour.' : ''}</p>`;
    const slider = box.querySelector('input');
    const clock = box.querySelector('svg');
    function inspect(q) {
      target = q;
      replaceLink();
      const n = bird.quarters[q];
      const time = `${timeOf(q)}–${timeOf(q+1)}`;
      const unit = n === 1 ? 'call' : 'calls';
      slider.value = q;
      slider.setAttribute('aria-valuetext', `${time}, ${n} ${unit}`);
      clock.querySelector('.clock-hand').setAttribute('transform', `rotate(${(q + 0.5) * 3.75} 180 180)`);
      clock.querySelector('.clock-time').textContent = time;
      clock.querySelector('.clock-count').textContent = num(n);
      clock.querySelector('.clock-unit').textContent = unit;
    }
    inspect(target ?? bird.quarters.indexOf(Math.max(...bird.quarters)));
    slider.oninput = () => inspect(Number(slider.value));
    clock.onclick = event => {
      const rect = clock.getBoundingClientRect();
      const angle = Math.atan2(event.clientX - rect.left - rect.width/2, rect.top + rect.height/2 - event.clientY);
      inspect(Math.floor((angle * 48 / Math.PI + 96) % 96));
    };
  }
  showPrint();
  showVoice(voice);
  const choosePrint = app.querySelector('.listening-plate select');
  if (choosePrint) choosePrint.onchange = () => {
    print = editions.find(p => String(p.id) === choosePrint.value);
    showPrint();
    showVoice(findBird(print.cast[0]) || voice);
  };
  const chooseBird = app.querySelector('.voice-controls select');
  if (chooseBird) chooseBird.onchange = () => showVoice(findBird(chooseBird.value));
  app.querySelectorAll('.voice-controls button').forEach((btn,i) => {
    btn.onclick = () => showVoice(birds[(birds.indexOf(voice) + (i ? 1 : -1) + birds.length) % birds.length]);
  });
}
