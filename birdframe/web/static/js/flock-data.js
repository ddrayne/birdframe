// Each pearl represents a species. A clock peak (sum across dates) and a
// record quarter (one actual date and time) answer different questions.
export function flockData(days) {
  const records = new Map();
  for (const {day, species = []} of days) {
    for (const {common_name: bird, tier, quarters} of species) {
      if (!bird || !['confirmed', 'probable'].includes(tier) || !Array.isArray(quarters)) continue;
      let record = records.get(bird);
      for (let q = 0; q < 96; q++) {
        const count = quarters[q];
        if (!Number.isFinite(count) || count <= 0) continue;
        if (!record) {
          record = {bird, total: 0, dates: new Set(), slots: Array(96).fill(0), best: 0};
          records.set(bird, record);
        }
        record.total += count;
        record.slots[q] += count;
        record.dates.add(day);
        if (count > record.best || (count === record.best &&
            (day < record.day || (day === record.day && q < record.q)))) {
          Object.assign(record, {day, q, best: count});
        }
      }
    }
  }
  return [...records.values()].map(({dates, ...row}) => ({
    ...row, days: dates.size, peak: row.slots.indexOf(Math.max(...row.slots)),
  })).sort((a, b) => b.total - a.total || a.bird.localeCompare(b.bird));
}

export function flockPosition(row, dayCount, largest) {
  // Put points at the midpoint of their local quarter; keep ties co-located.
  const angle = (row.peak + .5) * Math.PI / 48;
  const radius = row.days / dayCount;
  return [Math.sin(angle) * radius, .69 * Math.log1p(row.total) / Math.log1p(largest), -Math.cos(angle) * radius];
}
