const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../../birdframe/web/static/js/daylight.js'));
const daily = import('data:text/javascript;base64,' + source.toString('base64'));

const rows = [
  {common_name: 'Robin', scientific_name: 'Erithacus rubecula', count: 4, tier: 'confirmed',
    last_heard: '00:31', quarters: [2, 0, 2]},
  {common_name: 'Dunnock', scientific_name: 'Prunella modularis', count: 3, tier: 'tentative',
    last_heard: '00:37', quarters: [0, 0, 3]},
];

test('Daily chart counts detections, names the leading voice and keeps the earliest tied peak', async () => {
  const {activity} = await daily;
  const trace = activity(rows);
  assert.equal(trace.peak, 2);
  assert.equal(trace.maximum, 5);
  assert.deepEqual(trace.quarters[2], {count: 5, voices: 2, lead: 'Dunnock'});
  assert.deepEqual(trace.quarters[1], {count: 0, voices: 0, lead: null});
  assert.equal(trace.quarters.length, 96);
  const robin = activity(rows, 'Robin');
  assert.equal(robin.peak, 0);
  assert.equal(robin.quarters[2].lead, 'Robin');
  assert.equal(activity([]).maximum, 0);
});

test('Wall-clock labels are independent of the browser time zone', async () => {
  const {minuteOf, quarterTime} = await daily;
  assert.equal(minuteOf('07:00:30'), 420);
  assert.equal(quarterTime(31), '07:45');
  assert.equal(quarterTime(95), '23:45');
  assert.equal(quarterTime(96), '24:00');
});

test('Today combines search, time order and evidence without mutating the snapshot', async () => {
  const {birdsFor} = await daily;
  const [robin, dunnock] = rows;
  assert.deepEqual(birdsFor(rows, 'all', '  MoDULaris ', 'count'), [dunnock]);
  assert.deepEqual(birdsFor(rows, 'solid', '', 'time'), [robin]);
  assert.deepEqual(birdsFor(rows, 'tentative', 'Robin', 'name'), []);
  assert.deepEqual(birdsFor(rows, 'all', '', 'time'), [dunnock, robin]);
  assert.equal(rows[0], robin);
});
