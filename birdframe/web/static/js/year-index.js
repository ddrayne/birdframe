import {attr, esc, num} from './core.js';
import {portrait} from './portraits.js';
import {clockLabel} from './relief-data.js';
import {highest, median} from './almanac-data.js';
import {monthName} from './discoveries.js';

// Each cell uses the dates with evidence in that calendar month. Counting
// dates limits the effect of any one high-volume recording on the comparison.
export function mountIndex(host,data) {
  const {months,ranked}=data;
  if(!ranked.length)return;
  const records=ranked.map(v=>{
    const known=v.starts.length>=7;
    const dawn=known?Math.round(median(v.starts.map(s=>s.offset))):null;
    const night=v.solarTotal?v.nightTotal/v.solarTotal:null;
    const series=months.map(m=>{
      let hit,dates=0;
      for(const r of m.rows){
        const a=r.byName.get(v.name);
        if(a){dates++;if(!hit||a.peak>hit.peak)hit=a;}
      }
      return {key:m.month,dates,possible:m.dates,hit};
    });
    return {v,dawn,night,series,peak:highest(v.slots)};
  });
  let limit=12;
  host.innerHTML=`<div class="year-section-heading"><h2>Species index</h2>
    <div><input type="search" placeholder="Find a species" aria-label="Filter species index">
    <select aria-label="Order the species index"><option value="dates">Most dates</option>
      <option value="n">Most detections</option><option value="dark">Most after dark</option>
      <option value="dawn">Earliest starts</option><option value="peak">Peak time</option>
      <option value="name">A–Z</option></select></div></div>
    <p>Each month shows how many dates included a species. A deeper shade means a larger share of dates with detections. Select a month to open that bird’s strongest quarter.</p>
    <div class="index-wrap" tabindex="0" role="region" aria-label="Seasonal species index">
      <table><thead><tr><th>Species</th><th>Dates</th>${months.map(m=>`<th>${monthName(m.month).slice(0,3)}<small>of ${m.dates}</small></th>`).join('')}
        <th>Peak</th><th>Start vs sunrise</th><th>Dark</th><th>Detections</th></tr></thead><tbody></tbody></table>
    </div><div class="index-foot"><span aria-live="polite"></span><button>Show all</button></div>
    <p>Peak is the busiest local quarter across all dates. Start is the median offset of the first two consecutive quarters with at least two detections each, shown from seven qualifying dates. Dark is the share of detections in whole quarters before dawn or after dusk on dates with both twilight times. Dates may be incomplete.</p>`;
  const query=host.querySelector('input'),sort=host.querySelector('select'),more=host.querySelector('.index-foot button');
  const attrs=(a)=>`data-focus="${attr(a.name)}" data-day="${a.day}" data-quarter="${a.q}"`;
  function draw(){
    const term=query.value.trim().toLowerCase();
    const matches=records.filter(({v})=>(v.name+' '+v.s.scientific_name).toLowerCase().includes(term));
    const priority={
      dates:({v})=>-v.points.length,n:({v})=>-v.n,dark:({v})=>-v.nightTotal,
      dawn:r=>r.dawn??Infinity,peak:r=>r.peak,
    }[sort.value];
    matches.sort((a,b)=>priority?priority(a)-priority(b)||b.v.n-a.v.n:a.v.name.localeCompare(b.v.name));
    host.querySelector('tbody').innerHTML=matches.slice(0,limit).map(({v,dawn,night,series,peak})=>
      `<tr><th scope="row"><div>${portrait(v.s)}<button ${attrs(v.best)}>${esc(v.name)}<small>${esc(v.s.scientific_name)}</small></button></div></th>
       <td>${v.points.length}</td>
       ${series.map(({key,dates,possible,hit})=>hit?`<td><button ${attrs(hit)} style="--share:${Math.round(dates/possible*100)}%"
          aria-label="${attr(v.name)} · ${key} · ${dates} of ${possible} dates">${dates}</button></td>`:`<td>${possible?'0':'—'}</td>`).join('')}
       <td>${clockLabel(peak)}</td><td>${dawn==null?'—':(dawn>0?'+':'')+dawn+' min'}</td>
       <td>${night==null?'—':night>0&&night<0.001?'&lt;0.1%':(night*100).toFixed(1)+'%'}</td><td>${num(v.n)}</td></tr>`).join('');
    host.querySelector('.index-foot span').textContent=`${Math.min(matches.length,limit)} of ${matches.length} species`;
    more.hidden=matches.length<=12;
    more.textContent=limit===12?'Show all':'Show fewer';
  }
  more.onclick=()=>{limit=limit===12?records.length:12;draw();if(limit===12)host.scrollIntoView({block:'start'});};
  query.oninput=sort.onchange=()=>{limit=12;draw();};
  draw();
}
