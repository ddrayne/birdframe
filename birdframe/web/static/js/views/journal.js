import {
  api, cachedApi, app, attr, esc, num, dateLabel, relativeDay, routeIsCurrent,
  speciesHref, artImg, artLightbox, journalHref, pad,
} from '../core.js';
import {activityRibbon, hourBars} from '../charts.js';
import {clipCards, speciesRows} from '../components.js';

const monthFormat = new Intl.DateTimeFormat('en-GB', {month: 'long', year: 'numeric'});
const weekdayFormat = new Intl.DateTimeFormat('en-GB', {weekday: 'long'});
const monthLabel = month => monthFormat.format(new Date(month + '-01T12:00:00'));
const weekday = day => weekdayFormat.format(new Date(day + 'T12:00:00'));
const styleName = style => style.replaceAll('-', ' ').replace(/^./, letter => letter.toUpperCase());
const labelCount = (count, word) => num(count) + ' ' + word + (count === 1 ? '' : 's');
const preferredArt = images => images.find(image => !image.style.includes('(fallback)')) ?? images[0];
let browsingMonth;

function statLine(items) {
  return `<dl class="library-stats">${items.map(([value, label]) =>
    `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;
}

function artButton(image, day, width, eager = false) {
  const name = styleName(image.style);
  const thumbnail = artImg(image.id, width, name);
  return `<button type="button" class="image-button library-art-button"
      data-lightbox="${artLightbox(image.id)}" data-alt="${attr(name)}"
      data-caption="${attr(esc(dateLabel(day) + ' · ' + name))}" aria-label="Enlarge ${attr(name)}">
    ${eager ? thumbnail.replace('loading="lazy"', 'loading="eager"') : thumbnail}
  </button>`;
}

function feature(day, artwork, recent) {
  const voices = day.top_species.filter(s => s.tier !== 'tentative').slice(0, 3);
  const other = day.images.find(image => image !== artwork && !image.style.includes('(fallback)'));
  const editions = [artwork, other].filter(Boolean);
  return `<section class="journal-feature${artwork ? '' : ' library-no-image'}">
    <div class="journal-feature-copy">
      <p class="library-kicker">${recent ? 'Latest listening day' : 'Latest illustrated day'}</p>
      <h2><a href="${journalHref(day.day)}"><time datetime="${day.day}">${esc(dateLabel(day.day, 'short'))}</time></a></h2>
      <p class="journal-feature-numbers">${num(day.species)} species <span>·</span> ${labelCount(day.detections, 'detection')}</p>
      ${voices.length ? `<p class="library-muted">Among the day’s most detected voices were ${voices.map(s => `<a href="${speciesHref(s.common_name)}">${esc(s.common_name)}</a>`).join(', ')}.</p>` : ''}
      <a class="btn" href="${journalHref(day.day)}">Read the entry <span aria-hidden="true">↗</span></a>
    </div>
    ${editions.length ? `<div class="journal-feature-art${editions.length > 1 ? ' journal-feature-pair' : ''}">
      ${editions.map((image, index) => `<figure>${artButton(image, day.day, 480, index === 0)}
        <figcaption>${esc(styleName(image.style))}</figcaption>
      </figure>`).join('')}
    </div>` : ''}
  </section>`;
}

function monthCalendar(month, days) {
  const [year, number] = month.split('-').map(Number);
  const first = (new Date(year, number - 1, 1).getDay() + 6) % 7;
  const length = new Date(year, number, 0).getDate();
  const recorded = new Set(days.map(day => day.day));
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return `<div class="journal-calendar" aria-label="${esc(monthLabel(month))}">
    ${weekdays.map(name => `<span class="journal-calendar-dow">${name}</span>`).join('')}
    ${'<span aria-hidden="true"></span>'.repeat(first)}
    ${Array.from({length}, (_, index) => {
      const day = month + '-' + pad(index + 1);
      return recorded.has(day)
        ? `<a href="${journalHref(day)}" ${relativeDay(day) === 'Today' ? 'aria-current="date"' : ''}
          aria-label="${attr(dateLabel(day))}">${index + 1}</a>`
        : `<span class="journal-calendar-empty" aria-hidden="true">${index + 1}</span>`;
    }).join('')}
  </div>`;
}

function archiveRow(day) {
  const artwork = preferredArt(day.images);
  const voices = day.top_species.filter(s => s.tier !== 'tentative').slice(0, 3);
  return `<li><a class="journal-archive-row" href="${journalHref(day.day)}">
    <time datetime="${day.day}"><b>${esc(day.day.slice(-2).replace(/^0/, ''))}</b><span>${esc(weekday(day.day))}</span></time>
    <div class="journal-archive-copy"><strong>${num(day.species)} species <span>·</span> ${labelCount(day.detections, 'detection')}</strong>
      <small>${voices.length ? esc(voices.map(s => s.common_name).join(', ')) : 'No well-supported species among the top matches'}</small>
      ${day.new_species.length ? `<small class="journal-debuts">${labelCount(day.new_species.length, 'life-list first')}</small>` : ''}
    </div>
    ${artwork ? `<div class="journal-archive-art">${artImg(artwork.id, 240, '')}</div>` : '<span></span>'}
    <span class="library-arrow" aria-hidden="true">↗</span>
  </a></li>`;
}

function dayStory(day, reliable) {
  const leader = reliable.reduce((best, bird) => !best || bird.count > best.count ? bird : best, null);
  const first = day.first_detection;
  return `<p class="library-intro">The first match was <a href="${speciesHref(first.common_name)}">${esc(first.common_name)}</a> at ${esc(first.at.slice(0, 5))}.${leader
    ? ` <a href="${speciesHref(leader.common_name)}">${esc(leader.common_name)}</a> led the well-supported voices with ${labelCount(leader.count, 'detection')}.` : ''}</p>`;
}

function entryPaging(day) {
  return `<nav class="journal-entry-nav" aria-label="Journal days">
    <a href="#journal">← All days</a>
    <div>
      ${day.older ? `<a rel="prev" href="${journalHref(day.older)}"><span aria-hidden="true">← </span>Older<span class="journal-nav-date"> · ${esc(dateLabel(day.older, 'short'))}</span></a>` : ''}
      ${day.newer ? `<a rel="next" href="${journalHref(day.newer)}">Newer<span class="journal-nav-date"> · ${esc(dateLabel(day.newer, 'short'))}</span><span aria-hidden="true"> →</span></a>` : ''}
    </div>
  </nav>`;
}

async function renderDay(token, dayName) {
  const day = await api('/api/day/' + encodeURIComponent(dayName));
  if (!routeIsCurrent(token)) return;
  const artwork = preferredArt(day.images);
  const reliable = day.species.filter(s => s.tier !== 'tentative');
  const tentative = day.species.filter(s => s.tier === 'tentative');
  const weekdayName = relativeDay(day.date);

  app.innerHTML = `<article class="page library-page">
    ${entryPaging(day)}
    <header class="journal-entry${artwork ? '' : ' library-no-image'}">
      <div>
        <p class="library-kicker">Field journal · ${esc(weekdayName === 'Today' || weekdayName === 'Yesterday' ? weekdayName : weekday(day.date))}</p>
        <h1><time datetime="${day.date}">${esc(new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'long', year: 'numeric'}).format(new Date(day.date + 'T12:00:00')))}</time></h1>
        ${dayStory(day, reliable)}
        <a class="btn" href="#listening/${day.date}">Explore the calls <span aria-hidden="true">↗</span></a>
        ${day.new_species.length ? `<div class="journal-firsts"><span class="library-kicker">Life-list firsts</span>
          <p>${day.new_species.map(name => `<a href="${speciesHref(name)}">${esc(name)}</a>`).join(', ')}</p></div>` : ''}
      </div>
      ${artwork ? `<figure class="journal-entry-art">${artButton(artwork, day.date, 480, true)}
        <figcaption>${esc(styleName(artwork.style))}</figcaption></figure>` : ''}
    </header>

    ${statLine([
      [num(day.detections), 'BirdNET detections'],
      [num(day.species_count), 'Species detected'],
      [num(reliable.length), 'Well-supported species'],
      [num(day.clips.length), 'Saved recordings'],
    ])}

    <section class="library-section">
      <h2>Listening through the day</h2>
      <p class="library-muted">Select a bar to see the species and detections that make up that interval.</p>
      <div class="library-chart-grid">
        <section class="library-chart-panel"><h3>Every 15 minutes</h3>
          ${activityRibbon(day.quarters, 'Bird activity by quarter hour', day.quarter_species)}</section>
        <section class="library-chart-panel"><h3>Hour by hour</h3>
          ${hourBars(day.hours, {height: 170, speciesByHour: day.hour_species})}</section>
      </div>
    </section>

    <section class="library-section">
      <h2>Recordings</h2>
      <p class="library-muted">The clearest saved clip for each recorded species.</p>
      ${clipCards(day.clips)}
    </section>

    <section class="library-section library-rollcall">
      <h2>Species heard</h2>
      <p class="library-muted">Confirmed and probable matches, with tentative matches below.</p>
      ${reliable.length ? speciesRows(reliable, {showReasons: true}) : '<p class="library-muted">There were no confirmed or probable matches.</p>'}
      ${tentative.length ? `<details class="library-disclosure"><summary>${num(tentative.length) + ' tentative species'}</summary>
        ${speciesRows(tentative, {showReasons: true})}</details>` : ''}
    </section>

    ${day.images.length > 1 ? `<section class="library-section"><h2>Other pictures from this day</h2><div class="art-strip">
      ${day.images.filter(image => image !== artwork).map(image => `<figure class="library-art-tile">${artButton(image, day.date, 240)}
        <figcaption>${esc(styleName(image.style))}</figcaption></figure>`).join('')}
    </div></section>` : ''}
  </article>`;
}

export async function renderJournal(token, dayName = null) {
  if (dayName) return renderDay(token, dayName);
  const {days, totals} = await cachedApi('/api/journal?limit=366', 20_000);
  if (!routeIsCurrent(token)) return;
  const byMonth = new Map();
  for (const day of days) {
    const month = day.day.slice(0, 7);
    if (!byMonth.has(month)) byMonth.set(month, []);
    byMonth.get(month).push(day);
  }
  const months = [...byMonth.keys()];
  const featured = days.find(day => day.images.some(image => !image.style.includes('(fallback)'))) ?? days[0];

  app.innerHTML = `<article class="page library-page">
    <header class="library-heading">
      <div><h1>Field journal</h1><p class="library-intro">The sounds and pictures of the Edinburgh window, day by day.</p></div>
      ${days.length ? statLine([[num(totals.days), 'Listening days'], [num(totals.species), 'Species recorded']]) : ''}
    </header>
    ${featured ? `${feature(featured, preferredArt(featured.images), featured === days[0])}
      <section class="library-section journal-archive" aria-labelledby="journal-archive-title">
        <h2 id="journal-archive-title">Browse the archive</h2>
        <div class="journal-archive-layout">
          <div class="journal-archive-calendar">
            <div class="journal-month-control">
              <button type="button" id="journalOlder" aria-label="Older month">←</button>
              <select id="journalMonth" aria-label="Archive month">${months.map(month =>
                `<option value="${month}">${esc(monthLabel(month))}</option>`).join('')}</select>
              <button type="button" id="journalNewer" aria-label="Newer month">→</button>
            </div>
            <div id="journalCalendar"></div>
            <p class="library-muted">Dates with stored detections open an entry.</p>
          </div>
          <div>
            <p id="journalMonthCount" class="journal-month-count" aria-live="polite"></p>
            <ul id="journalArchiveRows"></ul>
          </div>
        </div>
      </section>` : '<div class="empty">No listening days have been recorded yet.</div>'}
  </article>`;
  if (!days.length) return;

  const month = document.querySelector('#journalMonth');
  const older = document.querySelector('#journalOlder');
  const newer = document.querySelector('#journalNewer');
  month.value = byMonth.has(browsingMonth) ? browsingMonth : months[0];

  function draw() {
    browsingMonth = month.value;
    const index = months.indexOf(browsingMonth);
    older.disabled = index === months.length - 1;
    newer.disabled = index === 0;
    const entries = byMonth.get(browsingMonth);
    document.querySelector('#journalMonthCount').textContent = monthLabel(browsingMonth) + ' · ' + labelCount(entries.length, 'listening day');
    document.querySelector('#journalCalendar').innerHTML = monthCalendar(browsingMonth, entries);
    document.querySelector('#journalArchiveRows').innerHTML = entries.map(archiveRow).join('');
  }

  month.addEventListener('change', draw);
  older.addEventListener('click', () => { month.selectedIndex += 1; draw(); });
  newer.addEventListener('click', () => { month.selectedIndex -= 1; draw(); });
  draw();
}
