const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

const src = fs.readFileSync(path.join(__dirname, '../../birdframe/web/static/js/spectrum-data.js'));
const engine = import('data:text/javascript;base64,' + src.toString('base64'));
const rate = 16000;
function fixture(sample, length = rate, channels = 1) {
  const data = Array.from({length: channels}, (_, ch) =>
    Float32Array.from({length}, (_, i) => sample(i / rate, ch)));
  return {length, sampleRate: rate, duration: length / rate, numberOfChannels: channels, getChannelData: i => data[i]};
}
const tone = (t, hz) => Math.sin(2 * Math.PI * hz * t);

test('Fourier bins recover tones and relative strength even across opposed channels', async () => {
  const {analyse, surface} = await engine;
  const data = analyse(fixture((t,ch) => (ch ? -1 : 1) * (tone(t, 2000) + 0.5 * tone(t, 3000)), rate, 2));
  const field = surface(data, 500);
  const peak = field.read(12);
  assert.equal(peak.hz, 2000);
  assert.equal(peak.time, 0.2);
  assert.ok(Math.abs(peak.db) < 0.1);
  const other = field.read(12, 40);
  assert.equal(other.hz, 3000);
  assert.ok(Math.abs(other.db + 6.02) < 0.1);
});

test('Bounded mesh retains a brief note at its actual frequency and time', async () => {
  const {analyse, surface} = await engine;
  const data = analyse(fixture(t => t > 2.04 && t < 2.08 ? tone(t, 4500) : 0, rate * 15));
  const field = surface(data, 0, 120, 64);
  assert.ok(field.width <= 120 && field.height <= 64);
  const peak = field.read(field.db.indexOf(0) % field.width);
  assert.equal(peak.hz, 4500);
  assert.ok(peak.time >= 2.04 && peak.time <= 2.08);
});

test('No sound never creates a peak, and changing range recalculates the reference', async () => {
  const {analyse, surface} = await engine;
  const silent = surface(analyse(fixture(() => 0, 1)), 0);
  assert.equal(silent.peak, 0);
  assert.equal(silent.read(0).db, -Infinity);
  const data = analyse(fixture(t => tone(t, 250) + tone(t, 2000) / 3));
  const full = surface(data, 0);
  const high = surface(data, 500);
  assert.equal(full.read(15).hz, 250);
  assert.equal(high.read(15).hz, 2000);
  assert.ok(high.peak < full.peak);
});
