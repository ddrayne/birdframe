import {expandCalendar} from './calendar.js';

// Read-only adapter for shared charts and the listening journal. Only public calendar
// entries, the existing compressed quarter-hour records and exported files.
export const app = document.getElementById('main');
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => (
  {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
export const attr = esc;
export const num = n => Number(n).toLocaleString('en-GB');
export const pad = n => String(n).padStart(2, '0');
export const dateLabel = (d, style) => new Date(d + 'T12:00:00').toLocaleDateString('en-GB',
  style === 'short' ? {day:'numeric', month:'short'} : {weekday:'long', day:'numeric', month:'long', year:'numeric'});

let packed, data, readDay, current, calendar, birds, slugs;
export function init(archive, loadDay, route) {
  if (data === archive) return;
  packed = null;
  data = archive;
  readDay = loadDay;
  current = route;
  calendar = new Map(data.days.map(d => [d.day, d]));
  birds = new Map(data.species.map(b => [b.slug, b]));
  slugs = new Map(data.species.map(b => [b.name, b.slug]));
  app.addEventListener('click', e => {
    const zoom = e.target.closest('.plate-zoom');
    if (!zoom) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'chorus-zoom';
    const picture = document.createElement('img');
    picture.src = zoom.dataset.lightbox;
    picture.alt = zoom.dataset.caption;
    dialog.append(picture);
    const close = document.createElement('button');
    close.textContent = 'Close';
    dialog.append(close);
    dialog.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => dialog.remove(), {once:true});
    app.append(dialog);
    dialog.showModal();
  });
}

export const routeIsCurrent = token => current() === token;
export const journalHref = day => calendar.has(day) ? '#day-' + day : '#daybook';
export const speciesHref = name => '#b-' + slugs.get(name);
export const artLightbox = id => data.paintings.find(p => p.id === id).images['1200'];
export const tierBadge = tier => `<span class="chorus-tier">${esc(tier)}</span>`;
export const playButton = (url, name, label = '') => {
  const date = label.split(' · ')[0];
  return `<audio controls preload="none" src="${attr(url)}" aria-label="Listen to ${attr(name)}${date ? ' · '+attr(date) : ''}"></audio>`;
};

export function portrait(record) {
  const name = record.common_name;
  const bird = birds.get(slugs.get(name));
  if (!bird) return '';
  const photo = bird.photo;
  const label = photo ? `${name} · ${photo.author} · ${photo.license}` : name;
  const initials = name.split(/\s+/).slice(0,2).map(word => word[0]).join('');
  return `<a class="bird-portrait" title="${attr(label)}" aria-label="${attr(label)}" href="${attr(speciesHref(name))}">
    ${photo ? `<img src="${attr(photo.url)}" alt="" loading="lazy">` : esc(initials)}</a>`;
}

const localClock = minutes => minutes == null ? null :
  `${pad(Math.floor(Math.round(minutes)/60)%24)}:${pad(Math.round(minutes)%60)}`;

async function records(day) {
  const summary = calendar.get(day);
  const row = {day, coverage:{seconds:null}, species:[], sunrise:localClock(summary?.sunrise),
    sunset:localClock(summary?.sunset)};
  if (!summary || !data.dayVersions[day]) return row;
  const detail = await readDay(day);
  const bySlug = new Map();
  for (const b of detail.birds) {
    const meta = birds.get(b.slug);
    if (!meta || !['confirmed','probable'].includes(b.dailyTier)) continue;
    bySlug.set(b.slug, {common_name:meta.name, scientific_name:meta.scientific, tier:b.dailyTier,
      count:b.count, first_heard:b.first, last_heard:b.last, quarters:Array(96).fill(0),
      clip_url:b.clip?.url});
  }
  for (const [q,slug,n] of detail.voices) {
    const bird = bySlug.get(slug);
    if (bird) bird.quarters[q] = n;
  }
  row.species = [...bySlug.values()];
  return row;
}

// The full, sparse calendar replaces one request per day. Day and recording
// details remain lazy. Let an interrupted fetch be retried by this page.
export function loadCalendar() {
  if (!packed) packed = fetch(data.calendar).then(async response => {
    if (!response.ok) throw Error('Calendar unavailable');
    return expandCalendar(await response.json(), data);
  }).catch(error => { packed = null; throw error; });
  return packed;
}
export const loadPeriod = async n => ({days: (await loadCalendar()).days.slice(-n)});
export const loadAtlas = () => loadPeriod(28);
export const savedDay = day => data.recordingCount && calendar.has(day)
  ? records(day) : Promise.resolve({species:[]});
export const clockAction = 'Snapshot time';
export const recorderTime = async () => ({day:data.today, now:data.generated.slice(11,16)});
export const resetCalendar = () => { packed = null; };

export async function loadJournal(day) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !calendar.has(day)) throw Error('Missing day');
  const row = await records(day);
  row.previous = data.days.find(d => d.day < day)?.day || null;
  row.caption = 'Confirmed and probable matches for this date';
  row.images = data.paintings.flatMap(p => p.day !== day ? [] : [{
    id:p.id, made_day:p.made.slice(0,10), made:p.made.slice(11,16), style:p.style,
    url:p.images['960'], cast:p.brief ? p.birds.filter(n => row.species.some(b => b.common_name === n)) : [],
  }]);
  return row;
}
