const test = require('node:test');
const assert = require('node:assert/strict');
const facts = import('../../birdframe/web/static/js/almanac-data.js');
const discoveries = import('../../birdframe/web/static/js/discoveries.js');

const wren = 'Eurasian Wren', blackbird = 'Eurasian Blackbird', robin = 'European Robin';
const swift = 'Common Swift', goose = 'Pink-footed Goose';
function voice(common_name, values, tier = 'confirmed') {
  return {common_name, tier, quarters: Array.from({length:96}, (_, q) => values[q] ?? 0)};
}
// Consecutive civil date labels independent of the test runner's time zone.
function archive(n, build = () => ({}), start = '2026-10-11') {
  const first = Date.parse(start + 'T00:00:00Z');
  return Array.from({length:n}, (_, i) => ({
    day:new Date(first + i*86400000).toISOString().slice(0,10),
    dawn:'06:30', sunrise:'07:00', sunset:'17:00', dusk:'17:30',
    utc_offset_minutes:0, species:[], ...build(i),
  }));
}
const note = (data,id) => data.notes.find(item => item.id === id);

test('empty and short histories show only supported facts', async () => {
  const {discover, speciesNote} = await discoveries;
  const empty = discover([], 'Edinburgh');
  assert.deepEqual(empty.notes, []);
  assert.equal(empty.n, 0);
  const small = discover(archive(1, () => ({species:[
    voice(wren,{1:5},'probable'), voice(robin,{1:20},'tentative'),
    {common_name:'Short row',tier:'confirmed',quarters:[99]},
  ]})), 'Edinburgh');
  assert.equal(small.n, 5);
  assert.equal(small.ranked.length, 1);
  assert.deepEqual(small.notes.map(n => n.id), ['overview']);
  assert.equal(speciesNote(small,wren).at.q, 1);
  assert.equal(speciesNote(small,robin), small.notes[0]);
});

test('hour comparison uses the 28 preceding calendar dates and ranks by recurrence', async () => {
  const {calendar, atThisHour} = await facts;
  const {rows,dates,tracked} = calendar(archive(30,i => {
    if (i===0 || i===29) return {species:[voice('Outside',{32:900})]};
    if (i===1) return {species:[voice(wren,{32:1}),voice(robin,{32:100})]};
    if (i===2) return {species:[voice(wren,{32:2})]};
    if (i===3) return {species:[voice(robin,{31:3})]};
    if (i===4) return {coverage:{seconds:240}};
    return {};
  }));
  assert.equal(rows.length,30);
  assert.equal(dates,5);
  assert.equal(tracked,1);
  const hour = atThisHour(rows,29,32);
  assert.equal(hour.dates,3);
  assert.deepEqual(hour.ranked.map(r => [r.name,r.dates,r.n]), [[wren,2,3],[robin,1,100]]);
  assert.deepEqual(hour.ranked[0].best,{day:rows[2].day,q:32,n:2});
  assert.deepEqual(atThisHour(rows,0,32),{dates:0,ranked:[]});
});

test('dawn uses the first sustained pair anywhere in the day, without midnight wrap', async () => {
  const {calendar,phase,median,scatter} = await facts;
  const cases = [
    {0:8,1:1,4:2,5:2,27:6,28:6}, {95:8}, {0:2}, {26:3,27:3},
  ];
  const {rows,voices} = calendar(archive(4,i => ({
    sunrise:i===3 ? null : '07:00', species:[voice(wren,cases[i])],
  })));
  assert.deepEqual(voices.get(wren).starts,[
    {day:rows[0].day,i:0,q:4,t:60,rise:420,offset:-360},
  ]);
  assert.deepEqual([389,390,420,1020,1050].map(m => phase(rows[0],m)),
    ['Night','Civil dawn','Daylight','Civil dusk','Night']);
  assert.equal(phase(rows[3],420),'Local time');
  assert.equal(median([30,-15,15,-30]),0);
  assert.equal(scatter([30,-15,15,-30]),22.5);
});

test('clock shifts omit the transition day and require seven starts each side', async () => {
  const {clockChange} = await facts;
  const {discover,contextFor} = await discoveries;
  for (const [start,before,after] of [['2026-10-11',60,0], ['2026-03-15',0,60]]) {
    const days = archive(29,i => {
      const offset = i<14 ? before : after;
      const q = i===14 ? 1 : 26+offset/15;
      return {utc_offset_minutes:offset,sunrise:offset ? '08:00' : '07:00',
        species:[voice(wren,{[q]:2,[q+1]:2})]};
    },start);
    const data = discover(days,'Edinburgh');
    const starts = data.voices.get(wren).starts;
    const change = clockChange(data.rows,starts);
    assert.equal(change.shift,after-before);
    assert.equal(change.day,days[14].day);
    assert.deepEqual([change.before.length,change.after.length],[14,14]);
    assert.equal(clockChange(data.rows,starts.slice(8)),null);
    assert.equal(clockChange(data.rows,starts.slice(7)).before.length,7);
    assert.equal(clockChange(data.rows.slice(0,28),starts),null);
    assert.equal(note(data,'wren').figure,'30 min');
    const clocks = note(data,'clocks');
    assert.equal(clocks.figure,'60 min');
    assert.equal(clocks.at.day,days[15].day);
    assert.ok(!clocks.starts.some(s => s.i===14));
    assert.equal(contextFor(clocks,'Edinburgh').source,'GOV.UK');
    assert.equal(contextFor(clocks,'Dublin'),null);
    assert.equal(note(discover(days,'Dublin'),'clocks').source,null);
  }
});

test('dark quarters must fit wholly outside twilight and count separate local dates', async () => {
  const {discover} = await discoveries;
  const days = archive(4,i => ({
    dawn:i===3 ? null : '06:30', dusk:'17:30',
    species:[voice('Redwing',[
      {25:2,26:10,69:5,70:3}, {0:1,95:7}, {95:2}, {0:400},
    ][i])],
  }));
  const data = discover(days,'Edinburgh');
  const redwing = data.voices.get('Redwing');
  assert.equal(redwing.n,430);
  assert.equal(redwing.solarTotal,30);
  assert.equal(redwing.nightTotal,15);
  assert.deepEqual(redwing.night.map(a=>[a.i,a.q,a.n]),[[0,70,5],[1,95,8],[2,95,2]]);
  const dark = note(data,'night');
  assert.equal(dark.at.day,days[1].day);
  assert.equal(dark.at.q,95);
  assert.equal(dark.figure,'15');
  assert.equal(note(discover(days.slice(0,2)),'night'),undefined);
});

test('half-hour windows pool the last 28 dates, never midnight neighbours', async () => {
  const {halfHour} = await facts;
  const {discover} = await discoveries;
  const days = archive(29,i => {
    const slots = [{5:500},{0:17,95:18},{64:8,65:10},{64:4,65:11},{64:2},{65:1}][i];
    return slots ? {species:[voice(blackbird,slots)]} : {};
  });
  const data = discover(days);
  const story = note(data,'half-hour');
  assert.equal(story.figure,'51%');
  assert.equal(story.recent.q,64);
  assert.equal(story.recent.count,36);
  assert.equal(story.recent.n,71);
  assert.equal(story.recent.dates,4);
  assert.deepEqual(story.at,{day:days[3].day,q:65,n:11});
  assert.equal(halfHour(data.rows,wren),null);
  assert.equal(halfHour(data.rows,blackbird).q,4); // earliest tied window
  assert.equal(note(discover(days.slice(1,5)),'half-hour'),undefined);
});

test('passage uses archive edges with five dates per voice and at most 21 days apart', async () => {
  const {discover,contextFor} = await discoveries;
  function passage(gap) {
    return archive(9+gap,i=>({species:[
      ...(i<=4 ? [voice(swift,{42:3},'probable')] : []),
      ...(i>=4+gap ? [voice(goose,{25:5})] : []),
    ]}));
  }
  const days = passage(0);
  const local = note(discover(days,'Edinburgh'),'passage');
  assert.equal(local.at.day,days[4].day);
  assert.deepEqual(local.points.map(a=>[a.name,a.i,a.q]),[[goose,4,25],[swift,4,42]]);
  assert.ok(contextFor(local,'Edinburgh').url);
  const away = note(discover(passage(21),'Toronto'),'passage');
  assert.deepEqual(away.points.map(a=>a.i),[25,4]);
  assert.equal(contextFor(away,'Toronto'),null);
  assert.equal(away.source,null);
  assert.equal(note(discover(passage(22)),'passage'),undefined);
  assert.equal(note(discover(days.slice(1)),'passage'),undefined);
});

test('monthly leaders require seven active dates and use supported counts', async () => {
  const {discover} = await discoveries;
  const days = archive(14,i => ({species:[
    voice('European Goldfinch',{40:i<7 ? 8 : 1}),
    voice(robin,{20:i<7 ? 2 : 3}), voice(wren,{42:50},'tentative'),
  ]}),'2026-07-25');
  const lead = note(discover(days),'voices');
  assert.equal(lead.figure,'75%');
  assert.equal(lead.at.day,'2026-08-01');
  days[0].species=[];
  assert.equal(note(discover(days),'voices'),undefined);
});

test('solar comparisons use valid same-day times and stop below fifteen minutes', async () => {
  const {discover} = await discoveries;
  const days = archive(4,i => ({
    sunrise:['07:00','07:15',null,'18:00'][i],
    species:[voice(robin,{24:5})],
  }));
  const data = discover(days,'Toronto');
  assert.deepEqual(data.rows.map(r => r.daylight),[600,585,null,null]);
  const light = note(data,'light');
  assert.equal(light.figure,'0h 15m');
  assert.equal(light.at.day,days[1].day);
  assert.equal(light.at.q,24);
  days[1].sunrise='07:14';
  assert.equal(note(discover(days,'Toronto'),'light'),undefined);
});

test('Wren comparison needs twenty sustained dates, while the profile keeps isolated calls', async () => {
  const {discover,speciesNote,contextFor} = await discoveries;
  const days = archive(21,i=>({
    sunrise:i<10 ? '07:00' : '08:00',
    species:[voice(wren,i===0 ? {0:30} : i<10 ? {26:2,27:2} : {30:2,31:2})],
  }));
  const data = discover(days,'Dublin');
  const morning = note(data,'wren');
  assert.equal(morning.starts.length,20);
  assert.equal(morning.figure,'30 min');
  assert.equal(morning.unit,'before sunrise');
  assert.equal(contextFor(morning,'Dublin'),null);
  assert.equal(speciesNote(data,wren).at.day,days[0].day);
  assert.equal(note(discover(days.slice(0,20)),'wren'),undefined);
});

test('a short archive can return to all species and excludes wrapped twilight', async () => {
  const {discover} = await discoveries;
  const {phase} = await facts;
  const data = discover(archive(4,()=>({
    dawn:'01:30', dusk:'00:10', sunrise:'03:40', sunset:'22:18',
    species:[voice(blackbird,{48:14}),voice('Redwing',{48:9})],
  })));
  assert.ok(note(data,'half-hour'));
  assert.equal(data.notes[0].bird,'');
  assert.equal(data.voices.get('Redwing').solarTotal,0);
  assert.equal(data.voices.get('Redwing').nightTotal,0);
  assert.equal(note(data,'night'),undefined);
  assert.equal(phase(data.rows[0],720),'Daylight');
});

test('missing offsets, afternoon starts and tied counts do not invent discoveries', async () => {
  const {discover} = await discoveries;
  const days = archive(29,i=>({
    utc_offset_minutes:i<14 ? null : 60,
    sunrise:i<14 ? '07:00' : '08:00',
    species:[voice(wren,{68:2,69:2}),voice('European Goldfinch',{40:i<14 ? 8 : 3}),voice(robin,{20:8})],
  }),'2026-07-18');
  const data = discover(days);
  assert.equal(note(data,'clocks'),undefined);
  assert.doesNotMatch(note(data,'light').text,/step in both lines/);
  assert.doesNotMatch(note(data,'wren').label,/dawn/i);
  assert.equal(note(data,'voices'),undefined);
});
