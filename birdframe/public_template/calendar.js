// Turn the sparse daybook export into the 96 local quarters used by the
// charts. No conversion through the visitor's time zone or wall clock.
export function expandCalendar(payload, site) {
  const bySlug = new Map(site.species.map(bird => [bird.slug, bird]));
  const birds = payload.slugs.map(slug => bySlug.get(slug));
  const days = payload.days.map(row => {
    const species = [];
    for (const voice of row.voices) {
      const [index, tier] = voice;
      const bird = birds[index];
      if (!bird || (tier !== 'confirmed' && tier !== 'probable')) continue;
      const quarters = Array(96).fill(0);
      let count = 0;
      for (let i = 2; i + 1 < voice.length; i += 2) {
        const q = voice[i], n = voice[i + 1];
        if (!Number.isInteger(q) || q < 0 || q >= 96 || !Number.isSafeInteger(n) || n <= 0) continue;
        quarters[q] += n;
        count += n;
      }
      if (count) species.push({common_name: bird.name, scientific_name: bird.scientific,
        tier, count, quarters});
    }
    species.sort((a, b) => b.count - a.count || a.common_name.localeCompare(b.common_name, 'en-GB'));
    const {day, dawn, sunrise, sunset, dusk, utc_offset_minutes} = row;
    return {day, dawn, sunrise, sunset, dusk, utc_offset_minutes, species, coverage: {seconds: null}};
  });
  return {days, today: site.today, place: site.place, local_time: site.generated.slice(11, 16)};
}
