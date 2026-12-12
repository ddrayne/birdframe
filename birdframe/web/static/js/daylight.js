// Times are the recorder's local wall clock, including when the viewer is abroad.
export const minuteOf = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
export const quarterTime = q => [Math.floor(q / 4), q % 4 * 15].map(x => String(x).padStart(2, '0')).join(':');

export function activity(species, filter = '') {
  const rows = filter ? species.filter(s => s.common_name === filter) : species;
  const quarters = Array.from({length: 96}, (_, q) => {
    let count = 0, lead = null, top = 0, voices = 0;
    for (const bird of rows) {
      const n = bird.quarters[q];
      if (!n) continue;
      count += n;
      voices++;
      if (n > top) { top = n; lead = bird.common_name; }
    }
    return {count, lead, voices};
  });
  const peak = quarters.reduce((best, v, i) => v.count > quarters[best].count ? i : best, 0);
  return {quarters, peak, maximum: quarters[peak].count};
}

export function birdsFor(rows, tier, query, sort) {
  const needle = query.trim().toLowerCase();
  const filtered = rows.filter(b => (tier === 'all' || (b.tier === 'tentative') === (tier === 'tentative')) &&
    (b.common_name + ' ' + b.scientific_name).toLowerCase().includes(needle));
  if (sort === 'time') filtered.sort((a, b) => b.last_heard.localeCompare(a.last_heard));
  if (sort === 'count') filtered.sort((a, b) => b.count - a.count);
  if (sort === 'name') filtered.sort((a, b) => a.common_name.localeCompare(b.common_name));
  return filtered;
}
