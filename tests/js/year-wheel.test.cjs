const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const code = fs.readFileSync(path.join(__dirname, '../../birdframe/web/static/js/year-wheel-data.js'));
const data = import('data:text/javascript;base64,' + code.toString('base64'));

test('Civil quarter-hour centres invert exactly across rotation and the year seam', async () => {
  const {radius, angle, locate} = await data;
  for (const n of [1, 161, 366]) for (const yaw of [-7, 0, .5, 10]) {
    for (let i = 0; i < n; i++) {
      const a = angle(i,n) + yaw;
      for (const q of [0, 1, 48, 95]) {
        const r = radius(q + .5);
        assert.deepEqual(locate(r*Math.sin(a), -r*Math.cos(a), yaw, n), {i, q});
      }
    }
    assert.equal(locate(0, 0, yaw, n), null);
    assert.equal(locate(1, 1, yaw, n), null);
    assert.equal(locate(-.6*Math.sin(yaw), .6*Math.cos(yaw), yaw, n), null);
  }
});

test('Month arcs retain partial months, recorder gaps and year boundaries', async () => {
  const {monthArcs} = await data;
  const days = ['2025-12-30','2025-12-31','2026-01-01'].map(day => ({day, species:[]}));
  assert.deepEqual(monthArcs(days), [
    {key:'2025-12', text:'Dec', start:0, end:2},
    {key:'2026-01', text:'Jan', start:2, end:3},
  ]);
});
