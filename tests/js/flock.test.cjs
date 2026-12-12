const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const moduleCode = fs.readFileSync(path.join(__dirname, '../../birdframe/web/static/js/flock-data.js'));
const data = import('data:text/javascript;base64,' + moduleCode.toString('base64'));
const bird = (name, quarters, tier = 'confirmed') => ({common_name: name, quarters, tier});

test('Species clock separates the across-date peak from the strongest recorded quarter', async () => {
  const {flockData} = await data;
  const rows = flockData([
    {day: '2026-12-08', species: [bird('Wren', [3, 4]), bird('Robin', [2, 7], 'tentative')]},
    {day: '2026-12-09', species: [bird('Wren', [3, 0], 'probable'), bird('Lark', [0, 0])]},
    {day: '2026-12-10', species: []},
  ]);
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.equal(row.bird, 'Wren');
  assert.equal(row.peak, 0);
  assert.equal(row.best, 4);
  assert.equal(row.q, 1);
  assert.equal(row.day, '2026-12-08');
  assert.equal(row.days, 2);
  assert.equal(row.total, 10);
});

test('Clock ties use earliest time; single record ties use earliest date then time', async () => {
  const {flockData, flockPosition} = await data;
  const [row] = flockData([
    {day: '2026-12-09', species: [bird('Snipe', [7, 7])]},
    {day: '2026-12-08', species: [bird('Snipe', [7, 7, -1, NaN, null])]},
  ]);
  assert.equal(row.day, '2026-12-08');
  assert.equal(row.q, 0);
  assert.equal(row.peak, 0);
  const [x, height, z] = flockPosition(row, 4, 28);
  assert.ok(Math.abs(Math.hypot(x, z) - .5) < 1e-9);
  assert.ok(Math.abs(height - .69) < 1e-9);
  assert.ok(x > 0 && z < 0);
});
