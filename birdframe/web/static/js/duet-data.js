const reliable = voice => ['confirmed', 'probable'].includes(voice.tier);
const callsAt = (voice, q) => Math.max(0, voice?.quarters?.[q] || 0);

export function duetNames(days) {
  return [...new Set(days.flatMap(day => day.species.filter(reliable).map(voice => voice.common_name)))].sort();
}

export function duetData(days, bird, other) {
  const names = [bird, other];
  const voices = names.map(name => ({name, total: 0, active: 0, clock: Array(96).fill(0),
    strongest: Array(96).fill(null)}));
  const months = new Map();
  let overlap = 0, joint = null;

  for (const day of days) {
    const month = day.day.slice(0, 7);
    if (!months.has(month)) {
      const [year, monthNumber] = month.split('-').map(Number);
      const calendarDays = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
      months.set(month, {month, calendarDays, dates: 0, supported: 0, heard: [0, 0], strongest: [null, null]});
    }
    const summary = months.get(month);
    summary.dates++;
    const available = day.species.filter(reliable);
    if (day.coverage?.seconds > 0 || available.some(voice => voice.count > 0)) summary.supported++;
    const pair = names.map(name => available.find(voice => voice.common_name === name));
    const heard = [false, false];

    for (let q = 0; q < 96; q++) {
      const counts = pair.map(voice => callsAt(voice, q));
      counts.forEach((count, i) => {
        if (!count) return;
        const voice = voices[i];
        voice.total += count;
        voice.active++;
        voice.clock[q] += count;
        heard[i] = true;
        const moment = {bird: voice.name, day: day.day, q, count};
        if (count > (voice.strongest[q]?.count || 0)) voice.strongest[q] = moment;
        if (count > (summary.strongest[i]?.count || 0)) summary.strongest[i] = moment;
      });
      const strength = Math.min(...counts);
      if (strength > 0) {
        overlap++;
        const total = counts[0] + counts[1];
        if (!joint || strength > joint.strength || (strength === joint.strength && total > joint.total)) {
          joint = {day: day.day, q, counts, strength, total};
        }
      }
    }
    heard.forEach((value, i) => { summary.heard[i] += Number(value); });
  }

  const rarer = voices[0].active <= voices[1].active ? voices[0] : voices[1];
  return {voices, months: [...months.values()], overlap, rarer, joint};
}
