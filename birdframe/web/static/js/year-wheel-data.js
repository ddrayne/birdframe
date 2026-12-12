// Keep the recorder's calendar intact, including gaps and daylight-saving days.
// Zero is 12 o'clock on the dial. Leave a small open seam for the hour rule.
export const turn = 2 * Math.PI;
const seam = .48;
export const inner = .20;
export const radius = q => inner + (1 - inner) * q / 96;
export const step = n => (turn - seam) / n;
export const angle = (i, n) => Math.PI + seam / 2 + step(n) * (i + .5);

export function locate(x, z, yaw, n) {
  const t = ((Math.atan2(x, -z) - yaw) % turn + turn) % turn;
  const i = Math.floor(((t - angle(-.5, n) + turn) % turn) / step(n));
  const q = Math.floor((Math.hypot(x,z) - inner) * 96 / (1 - inner));
  return i < n && q >= 0 && q < 96 ? {i, q} : null;
}

export function monthArcs(days) {
  const months = [];
  for (const [i, {day}] of days.entries()) {
    const key = day.slice(0,7);
    if (months.at(-1)?.key !== key) {
      const date = new Date(day + 'T12:00:00');
      const text = date.toLocaleDateString('en-GB', {month:'short'});
      months.push({key, text, start:i, end:i});
    }
    months.at(-1).end = i+1;
  }
  return months;
}
