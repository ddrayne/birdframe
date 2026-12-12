import {esc} from './core.js';
import {abbreviated} from './relief-data.js';
import {highest, offsetChanged} from './almanac-data.js';

const gold='#ffce87', cyan='#7be4d3', purple='#d7aff5';
const line=(x,y,X,Y,colour,attr='')=>`<path d="M${x},${y} L${X},${Y}" stroke="${colour}" fill="none" ${attr}/>`;
const text=(s,x,y,anchor='middle')=>`<text x="${x}" y="${y}" fill="#bad3d2" font-size="10.8" text-anchor="${anchor}">${esc(s)}</text>`;
const svg=(body,label)=>`<svg viewBox="0 0 316 102" role="img" aria-label="${esc(label)}">${body}</svg>`;
const legend=(name,ink)=>`<span><i style="background:${ink}"></i>${esc(name)}</span>`;
const coord=(a,b,t)=>(a+(b-a)*t).toFixed(1);
function starts(note,data,relative){
  const {starts}=note;
  const [from,to]=note.range||[0,data.rows.length-1];
  const x=i=>coord(37,310,(i-from)/Math.max(1,to-from));
  const y=value=>relative?coord(75,5,(value+120)/240):coord(75,5,(value-120)/480);
  const tick=relative?['−2h','Sun','+2h']:['02:00','06:00','10:00'];
  const axis=[75,40,5].map((py,i)=>line(37,py,310,py,'#aecace33')+text(tick[i],31,py+4,'end')).join('');
  let dots='', clipped=0, previous=null;
  for(const r of data.rows.slice(from,to+1)){
    if(r.rise==null){ previous=null;continue; }
    const p=[x(r.i),y(relative?0:r.rise)];
    if(previous && p[1]>=5 && p[1]<=75 && previous[1]>=5 && previous[1]<=75) dots+=line(...previous,...p,gold,'stroke-width="1.6"');
    previous=p;
  }
  for(const a of starts){
    const t=+y(relative?a.offset:a.t);
    if(t<5||t>75)clipped++;
    const py=Math.min(75,Math.max(5,t));
    dots+=`<circle cx="${x(a.i)}" cy="${py}" r="${note.range?3:1.85}" fill="${py===t?cyan:'#f39781'}" fill-opacity=".82"/>`;
  }
  const axes=text(abbreviated(data.rows[from].day),37,97,'start')+text(abbreviated(data.rows[to].day),310,97,'end');
  return svg(axis+dots+axes,'Wren starts and sunrise, '+(relative?'relative to sunrise':'local clock time'))+
    `<div class="year-key">${legend('Wren',cyan)}${legend('Sunrise',gold)}${clipped?legend(clipped+' outside', '#f39781'):''}
      <button data-align aria-pressed="${relative}">${relative?'Local clock':'Align sunrise'} ⇄</button></div>`;
}

function light(rows){
  const x=i=>coord(34,310,i/Math.max(1,rows.length-1));
  const y=m=>coord(79,3,m/1440);
  let body=[0,12,24].map(h=>text(h+'h',27,y(h*60)*1+3,'end')+line(34,y(h*60),310,y(h*60),'#ffffff22')).join('');
  const width=Math.max(1,277/rows.length);
  let prev;
  for(const r of rows){
    if(!r.daylight){prev=null;continue;}
    body+=line(x(r.i),y(r.rise),x(r.i),y(r.set),'#518b8544',`stroke-width="${width}"`);
    if(prev)for(const [field,colour] of [['rise',gold],['set',purple]]){
      body+=line(x(prev.i),y(prev[field]),x(r.i),y(r[field]),colour,'stroke-width="2"');
    }
    if(offsetChanged(prev,r))body+=line(x(r.i),2,x(r.i),80,'#c9dfdc','stroke-dasharray="2 4"');
    prev=r;
  }
  if(rows.length>1)body+=text(abbreviated(rows[0].day),34,97,'start')+text(abbreviated(rows.at(-1).day),310,97,'end');
  return svg(body,'Hours between sunrise and sunset by local date')+`<div class="year-key">${legend('Sunrise',gold)}${legend('Sunset',purple)}</div>`;
}

function pair(note,data){
  const months=data.months;
  const presence=note.id==='passage';
  const dx=310/months.length;
  let body=line(3,79,313,79,'#ffffff2a');
  for(const [i,m] of months.entries()){
    const x=3+(i+.5)*dx;
    for(const [j,name] of [note.bird,note.other].entries()){
      if(!m.dates)continue;
      const v=presence?m.rows.filter(r=>r.byName.has(name)).length/m.dates:(m.totals.get(name)||0)/m.count;
      const ht=v*(presence?72:74);
      const w=dx*.28;
      if(v)body+=`<rect x="${x+(j-1)*w+(j?1:-1)}" y="${79-ht}" width="${w}" height="${ht}" fill="${j?gold:cyan}" rx="1.8"><title>${esc(name)} · ${m.month} · ${(v*100).toFixed(1)}%</title></rect>`;
    }
    if(months.length<10 || i%2===0)body+=text(new Date(m.month+'-01T12:00:00').toLocaleString('en-GB',{month:'short'}),x,97);
  }
  body+=line(3,42,313,42,'#cadaec44','stroke-dasharray="2 4"')+text('50%',3,39,'start');
  return svg(body,presence?'Share of active dates by month':'Share of detections by month')+`<div class="year-key">${legend(note.bird,cyan)}${legend(note.other,gold)}</div>`;
}

export function notePlot(note,data,relative){
  if(note.graphic==='light')return light(data.rows);
  if(note.graphic==='starts')return starts(note,data,relative);
  if(note.graphic==='pair')return pair(note,data);
  const night=note.graphic==='night', half=note.graphic==='half';
  const voice=data.voices.get(note.bird);
  const slots=half?note.recent.slots:voice.slots;
  const ymax=Math.max(...slots,1);
  const top=highest(slots);
  let body=line(2,80,314,80,'#ffffff33');
  for(let q=0;q<96;q++){
    const x=(q+.5)*3.25+2;
    const on=half?(q===note.recent.q || q===note.recent.q+1):q===top;
    const bar=(count,colour)=>count?line(x,79,x,79-count/ymax*74,colour,'stroke-width="2.4"'):'';
    body+=bar(slots[q],night?'#5a8e99':on?gold:cyan);
    if(night)body+=bar(voice.darkSlots[q],purple);
  }
  body+=['00','06','12','18','24'].map((v,i)=>text(v,8+i*75,97)).join('');
  return svg(body,'Detections by local quarter-hour')+`<div class="year-key">${legend(night?'All Redwing':'Detections',night?'#5a8e99':cyan)}${legend(night?'After dark':half?'Peak half hour':'Peak quarter',night?purple:gold)}</div>`;
}
