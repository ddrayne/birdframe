const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Load the real browser module with just its shared dashboard dependencies
// replaced by deterministic formatting functions; no DOM or network is used.
const source = fs.readFileSync(path.join(__dirname, '../../birdframe/web/static/js/views/atlas.js'), 'utf8')
  .replace("import {loadAtlas, app, attr, dateLabel, esc, num, routeIsCurrent} from '../core.js';", `
    const loadAtlas = null, app = null, routeIsCurrent = null;
    const esc = value => String(value ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[c]));
    const attr = esc, dateLabel = day => day, num = value => String(value);
  `);
const modulePromise = import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const species = (name, tier, index, count) => ({common_name: name, tier, quarters: Array.from({length: 96}, (_, i) => i === index ? count : 0)});

test('aligns real quarter midpoints to sunrise and excludes tentative matches', async () => {
  const {atlasRows, dawnMinutes} = await modulePromise;
  const rows = atlasRows([{day:'2026-12-12', sunrise:'08:34', coverage: {seconds: 3600, elapsed_seconds: 7200}, species: [species('Robin', 'confirmed', 32, 3), species('Wren', 'tentative', 32, 100)]}]);
  assert.equal(dawnMinutes('08:34'), 514);
  assert.equal(dawnMinutes('24:12'), null);
  assert.equal(rows[0].total, 3);
  assert.deepEqual(rows[0].points.find(point => point.count), {minute: -26.5, count: 3});
  assert.equal(rows[0].coverage, 'partial');
});

test('species filter and missing sunrise keep day totals without invented times', async () => {
  const {atlasRows, scene} = await modulePromise;
  const days = [{day:'2026-12-12', sunrise:null, coverage: {}, species:[species('Robin', 'probable', 31, 2), species('Wren', 'confirmed', 32, 5)]}];
  const rows = atlasRows(days, 'Robin');
  assert.equal(rows[0].total, 2);
  assert.deepEqual(rows[0].points, []);
  assert.match(scene(rows, rows[0].day, 3, false), /Sunrise is unavailable/);
});

test('unknown, absent and partial coverage do not imply an observed quiet day', async () => {
  const {atlasRows, coverageText} = await modulePromise;
  const rows = atlasRows([
    {day:'2026-12-10', sunrise:'08:00', species:[], coverage:{seconds:null, elapsed_seconds:86400}},
    {day:'2026-12-11', sunrise:'08:00', species:[], coverage:{seconds:0, elapsed_seconds:86400}},
    {day:'2026-12-12', sunrise:'08:00', species:[], coverage:{seconds:3600, elapsed_seconds:86400}},
  ]);
  assert.match(coverageText(rows[0]), /coverage unknown/);
  assert.match(coverageText(rows[1]), /no recorded listening coverage/);
  assert.match(coverageText(rows[2]), /incomplete coverage/);
});

test('day link preserves the selected bird and escapes query syntax', async () => {
  const {listeningHref} = await modulePromise;
  assert.equal(listeningHref('2026-12-12', 'A & B'), '#listening/2026-12-12?bird=A+%26+B');
  assert.equal(listeningHref('2026-12-12', ''), '#listening/2026-12-12');
});

test('render uses the fixture, filters the chart, and links the selected day', async () => {
  const nodes = Object.fromEntries(['#atlas-scene', '#atlas-detail', '#atlas-day-list', '#atlas-mode', '#atlas-bird'].map(id => [id, {
    innerHTML: '', handlers: {}, addEventListener(type, fn) { this.handlers[type] = fn; },
    setAttribute() {}, querySelectorAll() { return []; },
  }]));
  globalThis.__atlasApp = {innerHTML:'', querySelector(id) { return nodes[id]; }};
  globalThis.__atlasData = {days: [
    {day:'2026-12-10', sunrise:'08:00', coverage:{seconds:null, elapsed_seconds:86400}, species:[species('Robin', 'confirmed', 32, 3)]},
    {day:'2026-12-11', sunrise:'08:01', coverage:{seconds:3600, elapsed_seconds:86400}, species:[species('Wren', 'probable', 32, 7)]},
  ]};
  globalThis.window = {matchMedia: () => ({matches:true})};
  const browserSource = fs.readFileSync(path.join(__dirname, '../../birdframe/web/static/js/views/atlas.js'), 'utf8')
    .replace("import {loadAtlas, app, attr, dateLabel, esc, num, routeIsCurrent} from '../core.js';", `
      const app = globalThis.__atlasApp, loadAtlas = async () => globalThis.__atlasData, routeIsCurrent = () => true;
      const esc = value => String(value ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[c]));
      const attr = esc, dateLabel = day => day, num = value => String(value);
    `);
  const {renderAtlas} = await import('data:text/javascript;base64,' + Buffer.from(browserSource).toString('base64'));
  await renderAtlas(1, new URLSearchParams({bird:'Robin', day:'2026-12-10'}));
  assert.match(nodes['#atlas-detail'].innerHTML, /#listening\/2026-12-10\?bird=Robin/);
  assert.match(nodes['#atlas-detail'].innerHTML, /coverage unknown/);
  assert.match(nodes['#atlas-scene'].innerHTML, /<svg/);
  nodes['#atlas-bird'].handlers.change({target:{value:'Wren'}});
  assert.match(nodes['#atlas-detail'].innerHTML, /bird=Wren/);
  assert.match(nodes['#atlas-detail'].innerHTML, /No qualifying calls recorded/);
  delete globalThis.__atlasApp; delete globalThis.__atlasData; delete globalThis.window;
});
