const test = require('node:test');
const assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');
const {join} = require('node:path');

const modulePromise = import(pathToFileURL(join(__dirname, '../../birdframe/web/static/js/duet-data.js')));

function detection(common_name, hits, tier = 'confirmed') {
  const quarters = Array.from({length: 96}, (_, q) => hits[q] || 0);
  return {common_name, tier, quarters, count: quarters.reduce((a, b) => a + b, 0)};
}

function date(day, seconds, ...species) {
  return {day, coverage: {seconds}, species};
}

test('monthly rates use only dates with coverage or qualifying detections', async () => {
  const {duetData, duetNames} = await modulePromise;
  const days = [
    date('2026-07-29', null, detection('Robin', {1: 2})),
    date('2026-07-30', null, detection('Wren', {1: 99}, 'tentative')),
    date('2026-07-31', 10),
    date('2026-08-01', 0, detection('Wren', {3: 4}, 'probable')),
    date('2026-08-02', null),
  ];
  assert.deepEqual(duetNames(days), ['Robin', 'Wren']);
  const model = duetData(days, 'Robin', 'Wren');
  assert.deepEqual(model.months.map(({dates, supported, heard}) => [dates, supported, heard]), [
    [3, 2, [1, 0]], [2, 1, [0, 1]],
  ]);
  assert.equal(model.months[0].calendarDays, 31);
  assert.deepEqual(model.months[1].strongest[1], {bird: 'Wren', day: '2026-08-01', q: 3, count: 4});
  assert.equal(model.joint, null);
});

test('overlap counts matching date and quarter and ranks the best evidence from both voices', async () => {
  const {duetData} = await modulePromise;
  const model = duetData([
    date('2026-07-30', 10, detection('Robin', {0: 100, 2: 8, 95: 3}), detection('Wren', {0: 1, 2: 6})),
    date('2026-07-31', 10, detection('Wren', {95: 9})),
    date('2026-08-01', null, detection('Robin', {5: 4})),
  ], 'Robin', 'Wren');
  assert.deepEqual(model.voices.map(({total, active}) => [total, active]), [[115, 4], [16, 3]]);
  assert.equal(model.overlap, 2);
  assert.equal(model.rarer.name, 'Wren');
  assert.deepEqual(model.joint.counts, [8, 6]);
  assert.equal(model.joint.q, 2);
  assert.equal(model.voices[1].clock[95], 9);
});
