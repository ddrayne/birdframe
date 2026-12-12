// Recorder-local civil time. Every vertex points to one specific 15-minute
// aggregate. Joining vertices is solely for display, never for counting.
export const clockLabel = q => [Math.floor(q / 4), q % 4 * 15].map(i => String(i).padStart(2, '0')).join(':');
export function quarter(time) {
  const match = /^(\d\d):(\d\d)$/.exec(time || '');
  return match && +match[1] < 24 && +match[2] < 60 ? +match[1]*4 + +match[2]/15 : null;
}
const ok = s => s.tier === 'confirmed' || s.tier === 'probable';
const amount = n => Number.isFinite(n) && n > 0 ? n : 0;
export function positions(days, bird = '', align = 'clock', richness = false) {
  const cols = align === 'clock' ? 96 : 48;
  let maximum = 0, best = null, total = 0;
  const rows = days.map((d, i) => {
    const all = d.species.filter(ok);
    const voices = bird ? all.filter(s => s.common_name === bird) : all;
    const origin = align === 'clock' ? 0 : quarter(d[align]);
    const gap = !all.length && !(d.coverage?.seconds > 0);
    const row = {d, i, gap, voices, origin, first: origin == null ? null : align === 'clock' ? 0 : Math.round(origin) - 24,
      cells: [], peak: null, count: 0};
    for (let j = 0; j < cols; j++) {
      const q = row.first == null ? -1 : row.first + j;
      if (q < 0 || q > 95) { row.cells.push(null); continue; }
      let count = 0, n = 0;
      for (const s of voices) {
        const hits = amount(s.quarters?.[q]);
        count += hits;
        if (hits) n++;
      }
      const value = richness ? n : count;
      const cell = {i, j, q, count, n, value, gap, day:d.day};
      row.cells.push(cell);
      row.count += count;
      if (!row.peak || value > row.peak.value) row.peak = cell;
      if (value > maximum) { maximum = value; best = cell; }
    }
    total += row.count;
    return row;
  });
  return {rows, cols, maximum, best, total, bird, richness, align};
}

// Keep an older selected day in view when changing the atlas period.
// Near either edge, fill the remaining space with available dates.
export function atlasWindow(days, period, around) {
  const centre = around ? days.findIndex(d => d.day === around) : -1;
  if (centre < 0) return days.slice(-period);
  const start = Math.max(0, Math.min(centre - Math.floor(period / 2), days.length - period));
  return days.slice(start, start + period);
}

export function pickCell(model, date, q) {
  const row = model.rows.find(r => r.d.day === date);
  return row?.cells.find(c => c && c.q === q) || row?.peak || model.best ||
    model.rows.findLast(r => r.peak)?.peak || null;
}

export function leaders(model, cell) {
  if (!cell) return [];
  return model.rows[cell.i].voices.filter(s => amount(s.quarters?.[cell.q]) > 0)
    .sort((a,b) => b.quarters[cell.q] - a.quarters[cell.q] || a.common_name.localeCompare(b.common_name));
}

export function ticks(model) {
  if (model.align === 'clock') return [0, 4, 8, 12, 16, 20, 24].map(h =>
    ({x: h / 24, text: String(h).padStart(2,'0') + ':00'}));
  return [-6,-3,0,3,6].map(h => ({x:(h+6)/12, text:h ? (h>0?'+':'−')+Math.abs(h)+'h' :
    (model.align === 'sunrise' ? 'Sunrise' : 'Sunset')}));
}

export const abbreviated = day => new Date(day+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short'});

// Normalised square root leaves the quieter 15-minute bins visible.
export const elevation = (model, cell) => Math.sqrt((cell?.value || 0) / (model.maximum || 1));
export const palette = [[0, 13,53,66], [.12, 20,95,110], [.32, 39,164,164], [.49, 135,224,196], [.66, 243,226,160], [.85, 255,151,78], [1,255,228,174]];
export function rgb(level) {
  const index = Math.max(1, palette.findIndex(([t]) => t >= level));
  const a = palette[index-1], b = palette[index];
  return a.slice(1).map((v,i) => Math.round(v + (b[i+1]-v)*(level-a[0])/(b[0]-a[0])));
}

// Rolling half-hours start every quarter and never join two civil dates.
export function busiestPair(slots) {
  let q=0, count=0;
  for(let i=0;i<95;i++){
    const sum=amount(slots[i])+amount(slots[i+1]);
    if(sum>count){q=i;count=sum;}
  }
  return count ? {q,count} : null;
}
