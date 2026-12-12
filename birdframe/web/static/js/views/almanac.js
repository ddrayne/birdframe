import {loadCalendar, savedDay, recorderTime, resetCalendar, clockAction} from '../chorus-source.js';
import {app, journalHref, esc, attr, num, dateLabel, playButton, speciesHref, routeIsCurrent} from '../core.js';
import {portrait} from '../portraits.js';
import {clockLabel, abbreviated, rgb} from '../relief-data.js';
import {discover, speciesNote, contextFor, duration, monthName, regionalNote} from '../discoveries.js';
import {notePlot} from '../almanac-plots.js';
import {atThisHour, phase, minutes} from '../almanac-data.js';
import {mountIndex} from '../year-index.js';
import {mountDuet} from '../duet.js';
import {atlasTabs} from './observatory.js';

const range=q=>clockLabel(q)+'–'+clockLabel(q+1);
const option=(key,name)=>`<option value="${attr(key)}">${esc(name)}</option>`;
const source=ref=>ref?`<div class="year-ref">${esc(ref.note)}
  <a href="${attr(ref.url)}" target="_blank" rel="noopener noreferrer">${esc(ref.source)} ↗</a></div>`:'';
const dateRange=rows=>abbreviated(rows[0].day)+(rows[0].day.slice(0,4)===rows.at(-1).day.slice(0,4)?'':' '+rows[0].day.slice(0,4))+
  ' – '+abbreviated(rows.at(-1).day)+' '+rows.at(-1).day.slice(0,4);
const dateTitle=day=>dateLabel(day).replace(/,? \d{4}$/,'');
const voiceAt=(row,q)=>[...row.byName.values()].filter(a=>a.slots[q]>0).sort((a,b)=>b.slots[q]-a.slots[q]);
const voiceOptions=voices=>option('','All species')+[...voices.keys()].sort((a,b)=>a.localeCompare(b)).map(v=>option(v,v)).join('');
const numPad=n=>String(n).padStart(2,'0');
const clamped=(v,max)=>Math.max(0,Math.min(max,v));
function shell(data,archive) {
  const {rows,notes,voices}=data;
  return `<article class="page observatory almanac">
    <header class="obs-head">
      <div class="year-heading"><h1>The listening year</h1>
        <div id="obsRange"><span>${esc(archive.place)} · ${esc(dateRange(rows))}</span>
          <span><b>${num(data.n)}</b> detections · <b>${voices.size}</b> species</span></div></div>
      ${atlasTabs(true)}
    </header>
    <section class="year-stage" aria-label="3D year wheel">
      <div class="year-stories" aria-label="Discoveries">
        ${notes.map((a,i)=>`<button data-story="${a.id}"><span>${numPad(i+1)}</span>${esc(a.label)}</button>`).join('')}
      </div>
      <div class="year-focus">
        <div class="year-viz">
          <div class="year-tools"><select id="yearBird" aria-label="Species shown on the year wheel">${voiceOptions(voices)}</select>
            <span id="yearHint">Drag to rotate · Tap to inspect</span>
            <button id="yearInsight" aria-controls="yearNote yearPoint"></button></div>
          <div id="yearWheel"></div>
          <div class="year-legend"><span><i></i> Sunrise</span><span><i></i> Sunset</span><span class="year-scale"></span>
            <div class="year-camera">
              <button data-zoom="out" aria-label="Zoom out">−</button>
              <button data-zoom="in" aria-label="Zoom in">+</button>
              <button data-zoom="reset" aria-label="Reset camera">↺</button>
            </div>
          </div>
        </div>
        <aside class="year-card">
          <div class="year-byline"><span id="yearIndex"></span><div>
            <button data-turn="-1" aria-label="Previous discovery">←</button>
            <button data-turn="1" aria-label="Next discovery">→</button>
          </div></div>
          <div id="yearNote"></div>
        </aside>
      </div>
      <div class="year-evidence">
        <div id="yearPoint" aria-live="polite"></div>
        <label><span>Date</span><input id="yearDate" type="range" min="0" max="${rows.length-1}" step="1"></label>
        <label><span>Time</span><input id="yearQuarter" type="range" min="0" max="95" step="1"></label>
        <div id="yearClip"></div>
        <a id="yearOpen">Open journal ↗</a>
      </div>
    </section>
    <div class="year-help"><p>Read clockwise by date and outwards from midnight. Higher ridges mean more detections.</p>
      <details><summary>Methods &amp; coverage</summary>
        <p>This is the recorder’s history up to 366 days. BirdNET matched ${voices.size} species on ${data.dates} of ${rows.length} dates at confirmed or probable level. A bird may trigger many detections. A peak can include background noise or misidentifications.</p>
        <p>${data.tracked?'Measured listening time is available on '+data.tracked+' dates, including partial days.':'Listening duration is unavailable for these dates.'} Empty bins can reflect recorder gaps. Days without evidence are left open. Counts have no adjustment for listening effort.</p>
        <p>Height and colour follow the square root of the count in each 15-minute interval, scaled to the current selection. Civil twilight, sunrise and sunset use the station’s location and local date. Clock changes can skip or repeat an hour. The saved clip is the day’s best available match and may be from another interval.</p>
        <p>Use ← → for dates and ↑ ↓ for quarters on the wheel. Each discovery links to its own method. Regional notes give context for interpreting the detections.</p>
      </details></div>
    <section class="year-calendar">
      <div class="year-section-heading"><h2>Month by month</h2>
        <div><button id="yearNow">${clockAction}</button><select id="yearMonth" aria-label="Calendar month">${data.months.map(m=>option(m.month,monthName(m.month)+' '+m.month.slice(0,4))).join('')}</select></div>
      </div>
      <div class="year-grid">
        <div class="year-month"><div id="yearMonthTitle"></div>
          <div class="year-map"><canvas id="yearHeat" tabindex="0" role="group" aria-label="Daily activity. Left and right change time. Up and down change date."></canvas><output hidden></output></div>
          <div class="year-sub" id="yearSun"></div>
          <div id="yearPlace"></div>
        </div>
        <section class="year-detail"><div id="yearDay"></div><div id="yearRecurring"></div></section>
      </div>
    </section>
    <div id="yearDuet"></div>
    <section id="yearIndexTable"></section>
  </article>`;
}

export async function renderAlmanac(token,params,onInterval) {
  if(!routeIsCurrent(token))return;
  const engine=import('../year-wheel.js').catch(()=>null);
  const archive=await loadCalendar();
  if(!routeIsCurrent(token))return;
  const data=discover(archive.days,archive.place);
  const {rows,months,voices,notes}=data;
  if(!rows.length)throw new Error('No dates available.');
  app.innerHTML=shell(data,archive);
  const find=s=>app.querySelector(s), el=id=>find('#year'+id);
  const root=find('.almanac'),host=el('Wheel'),stage=find('.year-stage');
  const map=el('Heat'), ctx=map.getContext('2d');
  let bird='',note,row,q,chart,duet,relative=false,serial=0,clipTimer,clipKey='',revision=0,closed=false;
  let selectedMonth, grid, paintFrame,guideBird,other;
  const alive=()=>!closed&&routeIsCurrent(token);
  const selectedSlots=r=>bird?r.byName.get(bird)?.slots:r.all;
  function sync(){
    const query=new URLSearchParams();
    if(note.id!=='profile')query.set('story',note.id);
    else if(bird)query.set('bird',bird);
    query.set('day',row.day);query.set('q',q);
    if(relative)query.set('align','sunrise');
    if(guideBird&&guideBird!==note.bird)query.set('compare',guideBird);
    if(other&&other!==note.other)query.set('with',other);
    history.replaceState(null,'','#almanac?'+query);
  }
  function schedule(){
    if(!paintFrame&&!closed)paintFrame=requestAnimationFrame(drawMonth);
  }
  const observer=new ResizeObserver(schedule);
  observer.observe(map);
  window.addEventListener('hashchange',()=>{
    closed=true;serial++;revision++;clearTimeout(clipTimer);
    cancelAnimationFrame(paintFrame);observer.disconnect();chart?.dispose();
  },{once:true});

  function drawMonth(){
    paintFrame=0;
    if(!alive()||!selectedMonth)return;
    const w=map.clientWidth,h=map.clientHeight;
    if(!w||!h)return;
    const ratio=Math.min(devicePixelRatio||1,2);
    const visible=selectedMonth.rows;
    const x0=35,y0=27,dx=(w-x0-13)/96,dy=(h-y0-8)/visible.length;
    grid={x0,y0,dx,dy,visible};
    map.width=w*ratio;map.height=h*ratio;
    ctx.setTransform(ratio,0,0,ratio,0,0);
    const max=Math.max(1,...visible.map(r=>Math.max(...(selectedSlots(r)||[0]))));
    ctx.textBaseline='middle';ctx.textAlign='center';ctx.fillStyle='#c4ddda';
    ctx.font='11px -apple-system,BlinkMacSystemFont,sans-serif';
    for(let i=0;i<=24;i+=w<540?6:3)ctx.fillText(numPad(i),x0+dx*i*4,12);
    visible.forEach((r,i)=>{
      const y=y0+dy*i;
      if(i%Math.max(1,Math.ceil(14/dy))===0 || r===row){
        ctx.fillStyle=r===row?'#ffd397':'#b5cece';
        if(r===row || Math.abs(row.i-r.i)*dy>=13)ctx.fillText(r.day.slice(-2),16,y+dy/2);
      }
      if(!r.count && !(r.d.coverage?.seconds>0)){
        ctx.fillStyle='#527274';
        for(let x=x0;x<w-16;x+=9)ctx.fillRect(x,y+dy/2,4,1);
        return;
      }
      const bins=selectedSlots(r);
      for(let j=0;j<96;j++){
        const value=bins?.[j]||0;
        const day=r.rise!=null&&r.set!=null&&(j+.5)*15>=r.rise&&(j+.5)*15<r.set;
        ctx.fillStyle=value?'rgb('+rgb(Math.sqrt(value/max)).join(',')+')':day?'#193c44':'#0e2731';
        ctx.fillRect(x0+dx*j,y,Math.max(1,dx-.42),dy-.75);
      }
      for(const [t,col] of [[r.rise,'#ffce87'],[r.set,'#d7aff5']]){
        if(t==null)continue;
        ctx.fillStyle=col;ctx.fillRect(x0+dx*t/15-.8,y,1.6,dy-.75);
      }
    });
    const y=y0+(row.i-visible[0].i)*dy;
    ctx.strokeStyle='#ffdc9b99';ctx.lineWidth=1;
    ctx.strokeRect(x0-1,y-.5,96*dx+2,dy);
    ctx.strokeStyle='#fff';ctx.lineWidth=2;
    ctx.strokeRect(x0+q*dx-1,y-1,dx+2,dy+1);
  }
  function cell(e){
    if(!grid)return;
    const {x0,y0,dx,dy,visible}=grid;
    const r=visible[Math.floor((e.offsetY-y0)/dy)],slot=Math.floor((e.offsetX-x0)/dx);
    if(r&&slot>=0&&slot<96)return {day:r.day,q:slot};
  }
  map.onclick=e=>{const p=cell(e);if(p)pick(p);};
  const hint=find('.year-map output');
  map.onpointermove=e=>{
    const p=cell(e);
    hint.hidden=!p||e.pointerType!=='mouse';
    if(hint.hidden)return;
    const r=rows.find(r=>r.day===p.day);
    const count=selectedSlots(r)?.[p.q]||0;
    hint.textContent=abbreviated(p.day)+' · '+clockLabel(p.q)+' · '+(r.count||r.d.coverage?.seconds?num(count)+' detections':'No coverage data');
    hint.style.left=clamped(e.offsetX-74,map.clientWidth-hint.offsetWidth-5)+'px';
    hint.style.top=Math.max(0,e.offsetY-37)+'px';
  };
  map.onpointerleave=()=>{hint.hidden=true;};
  map.onkeydown=e=>{
    const dir={ArrowUp:[-1,0],ArrowDown:[1,0],ArrowLeft:[0,-1],ArrowRight:[0,1]}[e.key];
    if(dir){e.preventDefault();pick({day:rows[clamped(row.i+dir[0],rows.length-1)].day,q:clamped(q+dir[1],95)});}
  };
  function monthView(){
    if(selectedMonth?.month!==row.month){
      selectedMonth=months.find(m=>m.month===row.month);
      el('Month').value=row.month;
      const m=selectedMonth;
      const seen=m.rows.filter(r=>bird?r.byName.has(bird):r.count).length;
      const count=bird?(m.totals.get(bird)||0):m.count;
      el('MonthTitle').innerHTML=`<strong>${esc(bird||'All species')}</strong>
        <span>${num(count)} detections · ${seen} of ${m.rows.length} dates shown with matches</span>`;
      el('Place').innerHTML=archive.place==='Edinburgh'?`<h3>Scotland in ${monthName(row.month)}</h3>${source(regionalNote(row.month))}`:'';
    }
    schedule();
    const d=row.d;
    el('Sun').textContent=`Dawn ${d.dawn||'—'}  ·  Sunrise ${d.sunrise||'—'}  ·  Sunset ${d.sunset||'—'}  ·  Dusk ${d.dusk||'—'}`;
    const recent=atThisHour(rows,row.i,q);
    const hits=voiceAt(row,q);
    const choose=(name,sub,where)=>`<button class="year-voice" data-focus="${attr(name)}" data-day="${where.day}" data-quarter="${where.q}">
      <span>${esc(name)}</span><b>${esc(sub)} ↗</b></button>`;
    const daylight=row.daylight!=null?duration(row.daylight)+' daylight':'Daylight unknown';
    const measured=d.coverage?.seconds;
    const support=measured==null?'Listening time unknown':duration(Math.floor(measured/60))+' analysed';
    el('Day').innerHTML=`<div class="year-byline">${esc(dateTitle(row.day))} · ${range(q)}</div>
      <h3>${phase(row,q*15+7.5)} · ${num(row.all[q])} total ${row.all[q]===1?'detection':'detections'}</h3>
      <p>${daylight} · ${support}</p>
      ${hits.slice(0,4).map(a=>choose(a.name,a.slots[q]+' · '+a.s.tier,{day:row.day,q})).join('')||'<p>No qualifying matches in this interval.</p>'}`;
    el('Recurring').innerHTML=`<h3>At this time of day</h3>
      <p>${range(q)} local time in the previous 28 days. ${recent.dates} dates had detections at some point. Listening may be incomplete.</p>
      ${recent.ranked.slice(0,4).map(a=>choose(a.name,a.dates+' dates',a.best)).join('')||'<p>No earlier matches in this quarter.</p>'}`;
  }
  function bestClip(name){
    const day=row.day;
    const key=name?day+'|'+name:'';
    if(clipKey===key)return;
    clipKey=key;clearTimeout(clipTimer);
    const ticket=++revision,box=el('Clip');
    box.innerHTML='';
    if(!name)return;
    box.textContent='Finding clip…';
    clipTimer=setTimeout(async()=>{
      try{
        const journal=await savedDay(day);
        if(!alive()||revision!==ticket)return;
        const s=journal.species.find(s=>s.common_name===name);
        box.innerHTML=s?.clip_url?`${playButton(s.clip_url,name,abbreviated(day)+' · '+(s.clip_at||''),'listen-button')}<span>Day’s best clip<br>${esc(s.clip_at||'')}</span>`:'No saved clip';
      }catch{if(alive()&&revision===ticket)box.textContent='Clip unavailable';}
    },190);
  }
  let inspecting=false;
  function pick(point, inspect=true){
    if(!alive())return;
    row=rows.find(r=>r.day===point.day)||rows.at(-1);
    q=Number.isInteger(point.q)&&point.q>=0&&point.q<96?point.q:row.byName.get(bird)?.q??row.q;
    const count=selectedSlots(row)?.[q]||0;
    const focus=bird?row.byName.get(bird):voiceAt(row,q)[0];
    const info=!row.count&&!row.d.coverage?.seconds?'No evidence':num(count)+' '+(count===1?'detection':'detections');
    inspecting=inspect;
    if(inspect){
      el('Hint').textContent=abbreviated(row.day)+' · '+clockLabel(q)+' · '+info;
      el('Insight').innerHTML='<b>'+info+' ↓</b>'+abbreviated(row.day)+' · '+clockLabel(q);
    }
    el('Point').innerHTML=`<div><strong>${abbreviated(row.day)} · ${range(q)}</strong>
      <span>${info}${focus?' · '+esc(focus.name)+(bird?'':' ('+num(focus.slots[q])+')'):''}</span></div>`;
    const query=new URLSearchParams({q});
    if(focus)query.set('bird',focus.name);
    el('Open').href=focus?'#listening/'+row.day+'?'+query:journalHref(row.day);
    el('Date').value=row.i;el('Date').setAttribute('aria-valuetext',dateLabel(row.day));
    el('Quarter').value=q;el('Quarter').setAttribute('aria-valuetext',range(q));
    bestClip(focus?.name);
    chart?.select(row.day,q);
    monthView();sync();
    onInterval?.(row,q);
  }
  function story(){
    const index=notes.indexOf(note);
    el('Index').textContent=index<0?'Species profile':`Discovery ${numPad(index+1)} / ${numPad(notes.length)}`;
    const storyButtons=root.querySelectorAll('[data-story]');
    for(const b of storyButtons)b.setAttribute('aria-pressed',String(b.dataset.story===note.id));
    const active=find('[data-story][aria-pressed="true"]');
    if(active)active.parentNode.scrollLeft=active.offsetLeft-10;
    const byBird=voices.get(bird);
    const links=note.points?.map(p=>`<button data-focus="${attr(p.name)}" data-day="${p.day}" data-quarter="${p.q}">${esc(p.name)} ↗</button>`).join('')||'';
    el('Note').innerHTML=`<div class="year-title"><h2>${esc(note.title)}</h2>${byBird?portrait(byBird.s):''}</div>
      <div class="year-figure"><strong>${esc(note.figure)}</strong>${esc(note.unit)}</div>
      <div id="yearPlot">${notePlot(note,data,relative)}</div>
      <p>${esc(note.text)}</p>${source(contextFor(note,archive.place))}
      <div class="year-actions">${links}${!links&&bird?`<a href="${speciesHref(bird)}">Species profile ↗</a>`:''}
        ${voices.size>1?'<button data-compare>Compare voices ↓</button>':''}${voices.size&&!bird?'<button data-index>Species index ↓</button>':''}</div>
      <details><summary>How we know</summary><p>${esc(note.method)}</p>
        <button data-return>Return to the highlighted interval</button></details>`;
  }
  async function show(next,point,keepPair=false){
    const recreate=!chart||bird!==next.bird;
    note=next;bird=note.bird;
    selectedMonth=null;
    el('Bird').value=bird;
    story();
    if(!keepPair){
      guideBird=bird||undefined;
      other=note.other;
      duet.select(guideBird,other);
    }
    const stamp=++serial;
    if(recreate){chart?.dispose();chart=null;host.replaceChildren();}
    el('Hint').textContent='Drag to rotate · Tap to inspect';
    el('Insight').innerHTML='<b>'+esc(note.figure)+' ↓</b>'+esc(note.unit);
    pick(point||note.at,false);
    if(!recreate)return;
    const max=Math.max(0,...rows.map(r=>Math.max(...(selectedSlots(r)||[0]))));
    find('.year-scale').innerHTML=`0 <i></i> ${num(max)}`;
    const fail=()=>{
      if(!alive()||stamp!==serial)return;
      host.innerHTML='<p class="year-error">The 3D view is unavailable. Select dates on the calendar below.</p>';
    };
    try{
      const mod=await engine;
      if(stamp!==serial||!alive())return;
      if(!mod)return fail();
      const instance=await mod.mountYearWheel(host,archive.days,{bird,day:row.day,q,onPick:pick,onError:fail});
      if(stamp!==serial||!alive()){instance.dispose();return;}
      chart=instance;
      chart.select(row.day,q);
    }catch{fail();}
  }
  function focus({bird,day,q}){
    if(!voices.has(bird))return;
    relative=false;
    show(speciesNote(data,bird),{day,q},true);
    stage.scrollIntoView({block:'start'});
  }
  mountIndex(el('IndexTable'),data);
  const preset=notes.find(a=>a.id===params.get('story'));
  const chosen=params.get('bird');
  const first=preset||(voices.has(chosen)?speciesNote(data,chosen):notes[0]);
  guideBird=params.get('compare')||first.bird||undefined;
  other=params.get('with')||first.other;
  duet=mountDuet(el('Duet'),archive.days,{bird:guideBird,other,
    onExplore:focus,onChange:(a,b)=>{guideBird=a;other=b;sync();}});
  root.addEventListener('click',e=>{
    const btn=e.target.closest('button');
    if(!btn)return;
    const a=btn.dataset;
    if(a.view){
      const p=new URLSearchParams();
      if(a.view!=='land')p.set('view',a.view);
      if(bird)p.set('bird',bird);
      if(rows.length-1-row.i>=28)p.set('around',row.day);
      p.set('day',row.day);
      p.set('q',q);
      location.hash='atlas'+(p.size?'?'+p:'');
    }else if(a.story||a.turn){
      const current=notes.indexOf(note);
      const base=current<0&&a.turn==='-1'?0:current;
      const next=a.story?notes.find(m=>m.id===a.story):notes[(base+Number(a.turn)+notes.length)%notes.length];
      relative=false;show(next);
    }else if(a.focus){
      if(!btn.closest('#yearNote')){
        guideBird=a.focus;other=bird&&bird!==a.focus?bird:undefined;
        duet.select(guideBird,other);
      }
      focus({bird:a.focus,day:a.day,q:+a.quarter});
    }
    else if(a.zoom==='reset')chart?.reset();
    else if(a.zoom)chart?.zoom(a.zoom==='in'?1.25:.8);
    else if('align' in a){
      relative=!relative;el('Plot').innerHTML=notePlot(note,data,relative);sync();
      find('[data-align]').focus({preventScroll:true});
    }else if('return' in a)pick(note.at);
    else if('index' in a)el('IndexTable').scrollIntoView({block:'start'});
    else if('compare' in a)el('Duet').scrollIntoView({block:'start'});
  });
  el('Insight').onclick=()=>{
    const target=!inspecting?find('.year-card'):find('.year-evidence');
    target.scrollIntoView({block:'start'});
  };
  el('Bird').onchange=e=>{relative=false;show(e.target.value?speciesNote(data,e.target.value):notes[0]);};
  el('Month').onchange=e=>{
    const m=months.find(g=>g.month===e.target.value);
    const r=m.rows.reduce((best,r)=>Math.max(...(selectedSlots(r)||[0]))>Math.max(...(selectedSlots(best)||[0]))?r:best);
    pick({day:r.day});
  };
  el('Date').oninput=e=>pick({day:rows[+e.target.value].day,q});
  el('Quarter').oninput=e=>pick({day:row.day,q:+e.target.value});
  el('Now').onclick=async()=>{
    const now=await recorderTime().catch(()=>null);
    if(!alive())return;

    const local=now?.now?.slice(0,5)||archive.local_time;
    const target={day:archive.today,q:Math.floor(minutes(local)/15)};
    if(now?.day && now.day!==archive.today){
      resetCalendar();
      location.hash='almanac?'+new URLSearchParams({day:now.day,q:target.q});
      return;
    }
    if(bird && !rows.at(-1).byName.has(bird))show(notes[0],target);else pick(target);
  };
  relative=params.get('align')==='sunrise';
  const initial=rows.some(r=>r.day===params.get('day'))?{day:params.get('day'),q:params.has('q')?+params.get('q'):null}:null;
  await show(first,initial,true);
  if(alive()&&params.get('section')==='index')el('IndexTable').scrollIntoView({block:'start'});
  if(alive()&&params.get('section')==='compare')el('Duet').scrollIntoView({block:'start'});
}
