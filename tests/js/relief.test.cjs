const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');

const source = readFileSync(join(__dirname, '../../birdframe/web/static/js/relief-data.js'));
const modulePromise = import('data:text/javascript;base64,' + source.toString('base64'));

test('busiest half hour uses adjacent quarters in a single local day', async () => {
  const {busiestPair} = await modulePromise;
  const slots = Array(96).fill(0);
  assert.equal(busiestPair(slots), null);
  slots[0] = slots[95] = 8;
  slots[64] = 5;
  slots[65] = 6;
  assert.deepEqual(busiestPair(slots), {q:64, count:11});
  slots[94] = 3;
  assert.deepEqual(busiestPair(slots), {q:64, count:11});
});

function species(common_name, tier, detections) {
  return {common_name, tier, quarters: Array.from({length: 96}, (_, q) => detections[q] ?? 0)};
}

function day(date, voices = [], options = {}) {
  return {day: date, sunrise: '08:00', sunset: '16:00', coverage: {seconds: null},
    species: voices, ...options};
}

test('clock mode keeps the complete day, including the first and last quarters', async () => {
  const {clockLabel, positions, quarter, ticks} = await modulePromise;
  const model = positions([day('2026-12-11', [species('Robin', 'confirmed', {0: 2, 95: 3})])]);
  const [row] = model.rows;
  assert.equal(model.cols, 96);
  assert.equal(row.cells[0].count, 2);
  assert.equal(row.cells[95].count, 3);
  assert.equal(model.total, 5);
  assert.equal(clockLabel(model.best.q), '23:45');
  assert.equal(quarter('00:00'), 0);
  assert.equal(quarter('08:30'), 34);
  assert.equal(quarter('08:10'), 32 + 2 / 3);
  assert.equal(quarter('23:45'), 95);
  assert.equal(quarter('24:00'), null);
  assert.equal(quarter('08:60'), null);
  assert.deepEqual(ticks(model).at(-1), {x: 1, text: '24:00'});
});

test('solar alignment repositions original quarters per day and does not wrap midnight', async () => {
  const {positions, ticks} = await modulePromise;
  const voices = [species('Robin', 'confirmed', {0: 2, 32: 5, 33: 7, 64: 11, 95: 3})];
  const days = [day('2026-12-10', voices), day('2026-12-11', voices, {sunrise: '08:10'})];
  const dawn = positions(days, '', 'sunrise');
  assert.equal(dawn.cols, 48);
  assert.deepEqual(dawn.rows.map(row => [row.cells[24].q, row.cells[24].count]), [[32, 5], [33, 7]]);
  assert.equal(dawn.total, 24);
  assert.equal(dawn.best.q, 33);
  assert.deepEqual(ticks(dawn)[2], {x: .5, text: 'Sunrise'});

  const dusk = positions(days, '', 'sunset');
  assert.equal(dusk.rows[0].cells[24].q, 64);
  assert.equal(dusk.maximum, 11);
  const edges = positions([
    day('2026-12-10', voices, {sunrise: '00:00'}),
    day('2026-12-11', voices, {sunrise: '23:59'}),
  ], '', 'sunrise').rows;
  assert.equal(edges[0].cells[23], null);
  assert.equal(edges[0].cells[24].q, 0);
  assert.equal(edges[1].cells[23].q, 95);
  assert.equal(edges[1].cells[24], null);
});

test('richness counts active reliable species, while leaders rank original detection counts', async () => {
  const {elevation, leaders, positions} = await modulePromise;
  const modelDays = [day('2026-12-11', [
    species('Wren', 'probable', {32: 3}), species('Robin', 'confirmed', {32: 3, 65: 16}),
    species('Blackbird', 'confirmed', {32: 4}), species('Owl', 'tentative', {32: 200}),
  ])];
  const calls = positions(modelDays);
  const {cells} = calls.rows[0];
  assert.equal(calls.maximum, 16);
  assert.equal(calls.best.q, 65);
  assert.equal(calls.total, 26);
  assert.equal(elevation(calls, calls.best), 1);
  assert.deepEqual(leaders(calls, cells[32]).map(s => s.common_name), ['Blackbird', 'Robin', 'Wren']);
  assert.deepEqual(leaders(calls, cells[31]), []);

  const richness = positions(modelDays, '', 'clock', true);
  assert.equal(richness.maximum, 3);
  assert.equal(richness.best.q, 32);
  assert.equal(richness.best.count, 10);
  assert.equal(richness.total, calls.total);
  const robin = positions(modelDays, 'Robin');
  assert.equal(robin.total, 19);
  assert.deepEqual(leaders(robin, robin.best).map(s => s.common_name), ['Robin']);
});

test('keeps empty days and coverage distinct from a filter with no matching species', async () => {
  const {pickCell, positions} = await modulePromise;
  const days = [
    day('2026-12-08'),
    day('2026-12-09', [], {coverage: {seconds: 120}}),
    day('2026-12-10', [species('Wren', 'confirmed', {34: 6})], {sunrise: null}),
    day('2026-12-11', [species('Robin', 'probable', {65: 4})]),
  ];
  const robin = positions(days, 'Robin');
  assert.deepEqual(robin.rows.map(row => row.d.day), days.map(item => item.day));
  assert.deepEqual(robin.rows.map(row => row.gap), [true, false, false, false]);
  assert.equal(robin.rows[0].d.coverage.seconds, null);
  assert.equal(robin.rows[2].count, 0);
  assert.equal(pickCell(robin, '2026-12-08', 95).gap, true);
  assert.equal(pickCell(robin, '2026-12-11', 34).q, 34);
  assert.equal(pickCell(robin, '2026-12-11', 96), robin.best);
  assert.equal(pickCell(robin, 'unknown', 0), robin.best);
  assert.equal(pickCell(positions([]), 'unknown', 0), null);

  const dawn = positions(days, '', 'sunrise');
  assert.equal(dawn.rows[2].peak, null);
  assert.ok(dawn.rows[2].cells.every(cell => cell === null));
  assert.equal(positions(days).rows[2].cells[34].count, 6);
});

test('the atlas keeps the requested period and centres older wheel selections', async () => {
  const {atlasWindow} = await modulePromise;
  const dates = Array.from({length:60}, (_,i)=>({day:String(i)}));
  assert.deepEqual(atlasWindow(dates,7,'22'),dates.slice(19,26));
  assert.deepEqual(atlasWindow(dates,28,'1'),dates.slice(0,28));
  assert.deepEqual(atlasWindow(dates,28,'59'),dates.slice(-28));
  assert.deepEqual(atlasWindow(dates,28,'unknown'),dates.slice(-28));
  assert.deepEqual(atlasWindow(dates.slice(0,2),28,'0'),dates.slice(0,2));
});
