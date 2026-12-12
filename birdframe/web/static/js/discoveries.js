import {calendar, offsetChanged, halfHour, clockChange, median, scatter, highest} from './almanac-data.js';
import {clockLabel, abbreviated} from './relief-data.js';
import {fieldGuide} from './field-guide.js';

const n=x=>x.toLocaleString('en-GB');
const pct=(x,y)=>Math.round(100*x/y)+'%';
const mm=t=>Math.round(t);
export const duration=t=>Math.floor(t/60)+'h '+String(t%60).padStart(2,'0')+'m';
export const time=t=>String(Math.floor(mm(t)/60)).padStart(2,'0')+':'+String(mm(t)%60).padStart(2,'0');
export const monthName=key=>new Date(key+'-01T12:00:00').toLocaleDateString('en-GB',{month:'long'});
const soc='https://www.the-soc.org.uk/pages/';
const scotland=[
  'Winter is a good time to listen for Great Spotted Woodpeckers drumming in woodland.',
  'Some seabirds begin to revisit their nesting sites as winter draws to a close.',
  'Some winter visitors start moving back towards their breeding grounds in early March.',
  'Listen for the first Cuckoos from mid-April. Curlews are already moving away from the coast to breed.',
  'Watch for newly fledged Robins and Blackbirds. Young birds are a useful clue to local breeding.',
  'While some birds are already feeding young, migrating waders can still be on their way north.',
  'Listen for young birds begging for food. Many adults are still defending territories for another brood.',
  'Some east-coast Arctic Terns cross central Scotland on migration. Night recorders can pick up their calls inland.',
  'Pink-footed Geese reach Scotland from Iceland and Greenland. Listen for migrating Redwings after dark, too.',
  'Berry bushes draw newly arrived thrushes. Redwings can move inland quickly after reaching the coast.',
  'Look for Woodpigeons feeding together in farmland and gathering in woodland to roost.',
  'On the coast near Edinburgh, watch for displaying Eiders and look offshore for Long-tailed Ducks and scoters.'
];
export function regionalNote(key){
  const i=Number(key.slice(5,7))-1;
  return {note:scotland[i],source:'Scottish Ornithologists’ Club',
    url:soc+(i===1?'birding-calendar':monthName(key).toLowerCase())};
}
const orderByPeak=(a,b)=>b.peak-a.peak;
// An entry must have a valid point in the recording. Its text, small chart,
// wheel selection and comparison all come from the same filtered day rows.
export function discover(days,place){
  const data=calendar(days);
  const {rows,ranked,months,voices}=data;
  const notes=[];
  const local=place==='Edinburgh';
  const last=rows.at(-1);
  if(!last)return {...data,notes};
  const visible=rows.filter(r=>r.daylight!=null);
  if(visible.length>=2){
    const long=visible.reduce((a,b)=>a.daylight>b.daylight?a:b);
    const short=visible.reduce((a,b)=>a.daylight<b.daylight?a:b);
    const diff=long.daylight-short.daylight;
    if(diff>=15){
      const anchor=(short.i>long.i?short:long);
      notes.push({id:'light',label:'Daylight',bird:'',at:anchor,graphic:'light',
        title:diff>=180?'The shape of daylight':'The changing day',
        figure:duration(diff),unit:'difference in daylight',
        text:`On ${abbreviated(long.day)}, daylight lasted ${duration(long.daylight)}. On ${abbreviated(short.day)}, it lasted ${duration(short.daylight)}. Follow the daylight band between the two curves. ${rows.some((r,i)=>offsetChanged(rows[i-1],r))?'The step in both lines marks a clock change.':''}`,
        method:'Sunrise and sunset are calculated for this recorder’s location and local date. A bend can also mark a clock change. The comparison uses only dates in this archive.'});
    }
  }
  const wren=voices.get('Eurasian Wren');
  if(wren?.starts.length>=20){
    const starts=wren.starts,offsets=starts.map(s=>s.offset);
    const middle=median(offsets),sun=scatter(offsets),wall=scatter(starts.map(s=>s.t));
    const at=starts.slice().reverse().find(s=>Math.abs(s.offset-middle)<10)||starts.at(-1);
    notes.push({id:'wren',label:Math.abs(middle)<60?'Wren at dawn':'Wren starts',bird:wren.name,other:'European Robin',at,graphic:'starts',starts,
      title:sun<wall?'The Wren and sunrise':'When the Wren starts',
      figure:mm(Math.abs(middle))+' min',unit:(middle<0?'before':'after')+' sunrise',
      text:`That was the median start of sustained Wren activity on ${starts.length} dates. The typical spread was ${mm(wall)} minutes by the clock and ${mm(sun)} minutes relative to sunrise.`,
      method:'The first pair of consecutive quarter-hours with at least two detections in each, searching from midnight. We use the start of the first bin. Spread is the median absolute deviation from each median. Gaps can delay the observed start.'});
    const change=clockChange(rows,starts);
    if(change){
      const {day,shift,pivot,before,after}=change;
      const a=median(before.map(s=>s.t)),b=median(after.map(s=>s.t));
      notes.push({id:'clocks',label:'Clock change',bird:wren.name,at:after[0],graphic:'starts',
        starts:[...before,...after],range:[pivot-14,pivot+14],title:`The clocks went ${shift<0?'back':'forward'}`,
        figure:mm(Math.abs(b-a))+' min',unit:b===a?'change in start time':b<a?'earlier by the clock':'later by the clock',
        text:`On ${abbreviated(day)} the local clock shifted by ${Math.abs(shift)} minutes. The Wren’s median sustained start was ${time(a)} before the change and ${time(b)} after it.`,
        method:`Two weeks either side of the change, excluding the day itself. ${before.length} and ${after.length} dates had a pair of adjacent quarters with at least two Wren detections each. The comparison includes the ordinary seasonal shift in dawn.`,
        source:local?{note:'The UK returns to GMT on the last Sunday in October and begins British Summer Time on the last Sunday in March.',url:'https://www.gov.uk/when-do-the-clocks-change',source:'GOV.UK'}:null});
    }
  }
  const swift=voices.get('Common Swift'),goose=voices.get('Pink-footed Goose');
  if(swift?.points.length>=5 && goose?.points.length>=5){
    const a=swift.points.at(-1),b=goose.points[0];
    const together=a.day===b.day;
    if(Math.abs(a.i-b.i)<=21)notes.push({id:'passage',label:'Swift & goose',bird:goose.name,other:swift.name,at:b,
      points:[b,a],graphic:'pair',title:together?'Swift and goose on the same day':'Swift and goose records',
      figure:abbreviated(b.day),unit:'first Pink-footed Goose in this archive',
      text:`BirdNET logged ${b.n} Pink-footed Goose matches that day. The last Swift record in this archive ${together?'fell on the very same date':'was on '+abbreviated(a.day)}, with ${a.n} ${a.n===1?'detection':'detections'}.${a.s.tier==='probable'?' The Swift ID is probable.':''}`,
      method:'These are the edges of the filtered archive. They cannot establish arrival or departure. Use the dated recordings to check the identifications. The bars show the share of dates with each voice among dates with any supported detection each month.',
      source:local?fieldGuide(goose.name):null});
  }
  const wing=voices.get('Redwing');
  if(wing?.night.length>=3){
    const at=[...wing.night].sort(orderByPeak)[0];
    notes.push({id:'night',label:'Night calls',bird:wing.name,other:'Fieldfare',at,graphic:'night',
      title:'Redwings after dark',figure:n(wing.nightTotal),unit:`detections on ${wing.night.length} dates`,
      text:`${pct(wing.nightTotal,wing.solarTotal)} of Redwing detections on dates with twilight times fell in quarters entirely before dawn or after dusk. The busiest such quarter began at ${clockLabel(at.q)} on ${abbreviated(at.day)}.`,
      method:'Only quarters ending by civil dawn or starting at or after civil dusk count as dark. The date is the local calendar date. These matches alone cannot establish migration or even distinguish a bird overhead from one nearby.'});
  }
  const black=voices.get('Eurasian Blackbird');
  const recent=halfHour(rows.slice(-28),'Eurasian Blackbird');
  if(black && recent?.dates>=4 && recent.n>=50){
    notes.push({id:'half-hour',label:'Blackbird',bird:black.name,other:'European Robin',at:recent.best,graphic:'half',
      recent,title:'Half an hour of Blackbirds',figure:pct(recent.count,recent.n),unit:`between ${clockLabel(recent.q)} and ${clockLabel(recent.q+2)}`,
      text:`Over the last ${Math.min(28,rows.length)} calendar days, ${n(recent.count)} of ${n(recent.n)} Blackbird detections fell in this half hour. That window was active on ${recent.dates} dates.`,
      method:'The largest sum of two adjacent local quarter-hours, pooled across dates. One recording can contain many detections. The wheel shows the full archive with the strongest quarter in this half hour selected.'});
  }
  const finch=voices.get('European Goldfinch'),robin=voices.get('European Robin');
  if(finch && robin){
    const leaders=months.filter(g=>g.dates>=7).flatMap(g=>{
      const [top,second]=[...g.totals].sort((a,b)=>b[1]-a[1]);
      return top[1]===second?.[1]?[]:[[g,top]];
    });
    const i=leaders.findIndex(([,best])=>best[0]===finch.name);
    const early=leaders[i],late=leaders.findLast(([,best],j)=>i>=0 && j>i && best[0]===robin.name);
    if(early && late){
      const [m1,[,a]]=early,[m2,[,b]]=late;
      const label=m=>monthName(m.month)+(m1.month.slice(0,4)===m2.month.slice(0,4)?'':' '+m.month.slice(0,4));
      const at=robin.points.filter(p=>p.day.startsWith(m2.month)).sort(orderByPeak)[0];
      notes.push({id:'voices',label:'Changing lead',bird:robin.name,other:finch.name,at,graphic:'pair',
        title:'From Goldfinch to Robin',figure:pct(b,m2.count),unit:`of ${label(m2)} detections`,
        text:`Goldfinches led in ${label(m1)} with ${n(a)} of ${n(m1.count)} detections. By ${label(m2)}, Robins led with ${n(b)} of ${n(m2.count)}. The bars show their monthly shares.`,
        method:'Each bar shows the species’ share of all supported detections in that month. The comparison needs at least seven dates with data in each named month. The recorder may cover different hours each month.'});
    }
  }
  if(!notes.length || notes[0].bird)notes.unshift({id:'overview',label:'Overview',bird:'',at:last,title:'The listening year',graphic:'light',
    figure:n(data.n),unit:'detections',text:`${ranked.length} species across ${data.dates} dates with supported detections. New comparisons appear as the archive grows.`,
    method:'The wheel shows the available history up to 366 days.'});
  return {...data,notes};
}

export function speciesNote(data,name){
  const v=data.voices.get(name);
  if(!v)return data.notes[0];
  const q=highest(v.slots);
  const sentence=v.starts.length>=7?
    `The median sustained start on ${v.starts.length} dates was ${time(median(v.starts.map(s=>s.t)))}.`:
    `The busiest single quarter was on ${abbreviated(v.best.day)} at ${clockLabel(v.best.q)}.`;
  return {id:'profile',label:'Voice',bird:name,at:v.best,title:name,graphic:'profile',figure:n(v.n),
    unit:`detections on ${v.points.length} ${v.points.length===1?'date':'dates'}`,
    text:`The busiest quarter across dates was ${clockLabel(q)}–${clockLabel(q+1)}, with ${n(v.slots[q])} detections. ${sentence}`,
    method:'The bars count detections by local quarter across the displayed dates. Sustained starts require two adjacent quarters with at least two detections each. Ties use the earlier quarter.'};
}
export function contextFor(note,place){
  if(place!=='Edinburgh')return null;
  return note.source||fieldGuide(note.bird);
}
