const test = require('node:test');
const assert = require('node:assert/strict');
const calendar = import('../../birdframe/public_template/calendar.js');

const site = {
  today: '2026-10-25', generated: '2026-10-25T19:43', place: 'Edinburgh',
  species: [
    {slug: 'robin', name: 'European Robin', scientific: 'Erithacus rubecula'},
    {slug: 'wren', name: 'Eurasian Wren', scientific: 'Troglodytes troglodytes'},
  ],
};
test('sparse public days expand to chart-ready species, once per local quarter', async () => {
  const {expandCalendar} = await calendar;
  const payload = {slugs: ['wren', 'robin'], days: [
    {day: '2026-10-24', sunrise: '08:01', sunset: '17:57', dawn: '07:24', dusk: '18:34',
      utc_offset_minutes: 60, voices: [[0,'confirmed',0,2,95,1], [1,'probable',25,9]]},
    {day: '2026-10-25', utc_offset_minutes: 0, voices: []},
  ]};
  const archive = expandCalendar(payload, site);
  assert.equal(archive.place, 'Edinburgh');
  assert.equal(archive.today, '2026-10-25');
  assert.equal(archive.local_time, '19:43');
  const [first, second] = archive.days;
  assert.equal(first.sunrise, '08:01');
  assert.equal(first.utc_offset_minutes, 60);
  assert.equal(second.utc_offset_minutes, 0);
  assert.equal(first.coverage.seconds, null);
  assert.deepEqual(second.species, []);
  const [robin, wren] = first.species;
  assert.equal(robin.common_name, 'European Robin');
  assert.equal(robin.tier, 'probable');
  assert.equal(robin.quarters[25], 9);
  assert.equal(wren.scientific_name, 'Troglodytes troglodytes');
  assert.equal(wren.count, 3);
  assert.equal(wren.quarters.length, 96);
  assert.equal(wren.quarters[0], 2);
  assert.equal(wren.quarters[25], 0);
  assert.equal(wren.quarters[95], 1);
  const {discover} = await import('../../birdframe/web/static/js/discoveries.js');
  const {n, dates, tracked} = discover(archive.days, archive.place);
  assert.deepEqual({n, dates, tracked}, {n:12, dates:1, tracked:0});
});

test('unknown species, unqualified days and invalid slots cannot contribute', async () => {
  const {expandCalendar} = await calendar;
  const payload = {slugs: ['wren', 'unknown'], days: [
    {day: '2026-10-25', voices: [[0,'tentative',50,7], [1,'confirmed',3,9],
      [0,'confirmed',-1,12,96,3,7,-3,7,0]]},
  ]};
  assert.deepEqual(expandCalendar(payload, site).days[0].species, []);
});
