import {loadCalendar, loadPeriod, savedDay} from '../chorus-source.js';
import {app, attr, esc, num, dateLabel, journalHref, routeIsCurrent, playButton, speciesHref} from '../core.js';
import {portrait} from '../portraits.js';
import {clockLabel, positions, pickCell, leaders, abbreviated, busiestPair, atlasWindow} from '../relief-data.js';
import {flockData} from '../flock-data.js';
import {calendarMap} from '../calendar-map.js';

const glyph = path => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const views = [
  ['land', 'Landscape', 'm2 17 5-8 3 4 5-9 7 13-10 4zM2 17l10-3 10 3m-10-3v7'],
  ['species', 'Species clock', 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 3M6 12h.1M12 18h.1M18 12h.1'],
  ['flat', 'Heatmap', 'M3 3h18v18H3zM3 9h18M3 15h18M9 3v18m6-18v18'],
];
const modes = ['clock','sunrise','sunset'];
const dateSpan = days => `${abbreviated(days[0].day)} – ${abbreviated(days.at(-1).day)}`;
const textCount = (n,s) => `${num(n)} ${s}${n===1?'':'s'}`;
const stamped = c => `${clockLabel(c.q)}–${clockLabel(c.q+1)}`;
const opt = (value, label) => `<option value="${attr(value)}">${esc(label)}</option>`;
const clamp = (n, min, max) => Math.max(min,Math.min(max,n));
const humanTime = t => Math.floor(t/3600)+'h '+Math.floor(t%3600/60)+'m';
function coverage(row) {
  const {seconds, elapsed_seconds:elapsed} = row.d.coverage || {};
  if (seconds == null) return 'Listening time unknown';
  if (!seconds) return 'No measured listening time';
  return humanTime(seconds)+' analysed'+(elapsed>seconds?' · partial day':'');
}
// Keep the same vertical scale across rows so quieter dates stay quiet.
function trace(slots, maximum, range=null) {
  if(!maximum)return '';
  const points=slots.map((value,i)=>{
    if(!value)return '';
    const y=(28-27*Math.sqrt(value/maximum)).toFixed(1);
    return 'M'+(i+.5)+' 28V'+y;
  }).join('');
  return `<svg class="obs-trace" aria-hidden="true" viewBox="0 0 ${slots.length} 30" preserveAspectRatio="none">
    <path d="M0 28.5H${slots.length}" opacity=".25"/><path d="${points}"/>
    ${range?`<path d="M${range.q+1} 0V29" stroke-width="2" stroke="#ffd395"/>`:''}</svg>`;
}
function halfHour(record) {
  if(!record)return '';
  const pair=busiestPair(record.slots);
  if(!pair)return '';
  return `<div class="obs-half"><small>Busiest half hour across dates</small>
    <b>${clockLabel(pair.q)}–${clockLabel(pair.q+2)}</b>
    <span>${num(pair.count)} of ${num(record.total)} detections</span>
    ${trace(record.slots,Math.max(...record.slots),pair)}</div>`;
}
const choice = (id, label, options) => `<label>${label}<select id="${id}">${options}</select></label>`;
export function atlasTabs(year){
  const buttons=views.map(([id,title,path]) =>
    `<button type="button" data-view="${id}">${glyph(path)}${title}</button>`).join('');
  return `<div class="obs-tabs" aria-label="Visualisation">
    <a href="#almanac" ${year?'aria-current="page"':''}>${glyph('M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 3v9l6 6')}Year wheel</a>
    ${buttons}</div>`;
}
function page() {
  return `<article class="page observatory">
    <header class="obs-head">
      <div><h1>Chorus atlas</h1><p id="obsRange"></p></div>
      ${atlasTabs(false)}
    </header>
    <div class="obs-desk">
      <div class="obs-filters">
        ${choice('obsBird','Species','')}
        ${choice('obsDays','Period',[7,14,28,56].map(n=>opt(n,n+' days')).join(''))}
        ${choice('obsAlign','Time',opt('clock','Local clock')+opt('sunrise','Around sunrise')+opt('sunset','Around sunset'))}
        ${choice('obsMeasure','Height',opt('calls','Detections')+opt('richness','Species count'))}
        <button class="obs-expand" title="Expand view" aria-label="Expand view" aria-pressed="false">${glyph('M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5')}</button>
      </div>
      <div class="obs-layout">
        <section class="obs-model">
          <div class="obs-stage">
            <div id="obsHost" tabindex="0" role="group" aria-label="Interactive atlas"></div>
            <div class="obs-camera">
              <button data-camera="out" title="Zoom out" aria-label="Zoom out">−</button>
              <button data-camera="in" title="Zoom in" aria-label="Zoom in">+</button>
              <button data-camera="reset" title="Reset camera" aria-label="Reset camera">${glyph('M4 11a8 8 0 1 1 2 7M4 5v6h6')}</button>
            </div>
            <div class="obs-wait" role="status">Building the atlas…</div>
          </div>
          <div class="obs-key"></div>
        </section>
        <aside class="obs-inspect" aria-label="Selected observations">
          <div id="obsInfo">
            <div id="obsStats"></div>
            <input id="obsQuarter" type="range" aria-label="Quarter-hour" step="1" hidden>
            <div id="obsRoster"></div>
          </div>
          <div id="obsAudio"></div>
          <div class="obs-links"></div>
        </aside>
      </div>
      <div class="obs-scrub">
        <button data-move="-1" aria-label="Previous day">‹</button>
        <label for="obsDate" id="obsDayName"></label>
        <button data-move="1" aria-label="Next day">›</button>
        <input type="range" id="obsDate" min="0" step="1" aria-label="Selected day">
        <button id="obsTour">${glyph('M6 4v16l13-8Z')} Play days</button>
        <button id="obsPeak">Go to peak</button>
      </div>
      <p id="obsNotice" role="status"></p>
    </div>
    <div class="obs-guide"><p></p><details><summary>How to read this</summary><div></div></details></div>
    <section class="obs-list"><div class="window-heading"><h2></h2><p></p></div><div id="obsRows"></div></section>
  </article>`;
}

export async function renderObservatory(token, params = new URLSearchParams()) {
  const qs = selector => app.querySelector(selector);
  const id = key => qs('#obs'+key);
  let bird = params.get('bird') || '';
  let period = [7,14,28,56].includes(Number(params.get('days'))) ? +params.get('days') : 28;
  let align = modes.includes(params.get('align')) ? params.get('align') : 'clock';
  let richness = params.get('metric') === 'richness' && !bird;
  let mode = views.find(([id]) => id===params.get('view'))?.[0] || 'land';
  let data=[], days=[], flock=[], model, cell, chart, ticket=0, audioTimer, timer, pose, active=true;
  let loading=false, audioKey='', audioGeneration=0, loadedAt=0;
  let selectedDate=params.get('day'),selectedQuarter=params.has('q') ? +params.get('q') : null;
  let around=params.get('around');
  const alive = () => active && routeIsCurrent(token);
  const cleanup = new AbortController();
  app.innerHTML=page();
  const desk=qs('.obs-desk'), host=id('Host'), notice=id('Notice');
  const tabs=[...app.querySelectorAll('[data-view]')];
  const initial = mode==='land' ? import('../landscape.js').catch(()=>null) : null;
  const waiting = (yes, text='Building the atlas…') => {
    const node=qs('.obs-wait');
    node.textContent=text;node.hidden=!yes;
  };
  function updateLink() {
    const q=new URLSearchParams();
    if(mode!=='land')q.set('view',mode);
    if(period!==28)q.set('days',period);
    if(around)q.set('around',around);
    if(mode!=='species' && align!=='clock')q.set('align',align);
    if(bird)q.set('bird',bird);
    if(richness)q.set('metric','richness');
    if(cell){q.set('day',cell.day);q.set('q',cell.q);}
    const year=new URLSearchParams();
    if(bird)year.set('bird',bird);
    if(cell){year.set('day',cell.day);year.set('q',cell.q);}
    qs('.obs-tabs a').href='#almanac?'+year;
    history.replaceState(null,'','#atlas?'+q);
  }
  function stop() {
    clearInterval(timer);
    timer=null;
    if(id('Tour'))id('Tour').innerHTML=glyph('M6 4v16l13-8Z')+' Play days';
  }
  function expand() {
    const enlarged=desk.classList.toggle('obs-expanded');
    const button=qs('.obs-expand');
    button.setAttribute('aria-pressed',String(enlarged));
    button.title=enlarged?'Exit expanded view':'Expand view';
    button.setAttribute('aria-label',button.title);
    button.innerHTML=glyph(enlarged?'M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5':'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5');
    if(!enlarged)button.focus({preventScroll:true});
  }
  function invalidate() {
    ticket++;
    if(chart?.pose)pose=chart.pose();
    chart?.dispose();chart=null;
    host.replaceChildren();
  }
  function end() {
    if(!active)return;
    active=false;stop();clearTimeout(audioTimer);cleanup.abort();invalidate();
  }
  window.addEventListener('hashchange',end,{once:true,signal:cleanup.signal});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();},{signal:cleanup.signal});
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && desk.classList.contains('obs-expanded') && !document.querySelector('dialog[open]'))expand();
  },{signal:cleanup.signal});

  function audio(day,name) {
    const key=name?day+'|'+name:'';
    if(key===audioKey)return;
    audioKey=key;
    clearTimeout(audioTimer);
    const serial=++audioGeneration;
    const node=id('Audio');
    node.innerHTML='';
    if(!name)return;
    node.innerHTML='<small>Finding the day’s recording…</small>';
    audioTimer=setTimeout(async()=>{
      try {
        const journal=await savedDay(day);
        if(!alive()||serial!==audioGeneration)return;
        const s=journal.species.find(s=>s.common_name===name);
        if(!s?.clip_url){node.innerHTML='<small>No saved clip for this bird and day.</small>';return;}
        const time=s.clip_at || '';
        node.innerHTML=`${playButton(s.clip_url,name,abbreviated(day)+' · '+time,'listen-button')}<span>Day’s best clip <b>${esc(time)}</b><br>Play to see 3D spectrum</span>`;
      }catch{if(alive()&&serial===audioGeneration)node.innerHTML='<small>Recording unavailable</small>';}
    },200);
  }

  function inspect() {
    const slider=id('Quarter');
    slider.hidden=!cell || mode==='species';
    id('Date').disabled=id('Tour').disabled=id('Peak').disabled=!cell;
    if(!cell){
      app.querySelectorAll('[data-move]').forEach(el=>el.disabled=true);
      id('DayName').textContent='—';
      id('Roster').innerHTML='';
      id('Stats').innerHTML='<p>No observation available in this view.</p>';
      qs('.obs-links').innerHTML='';
      audio('','');
      return;
    }
    const row=model.rows[cell.i], list=leaders(model,cell);
    const first=list[0], name=first?.common_name || bird;
    const record=bird && flock.find(s=>s.bird===bird);
    const orbit=mode==='species' && record;
    const title=orbit?bird:dateLabel(cell.day).replace(/,? \d{4}$/,'');
    const sub=orbit?`${num(orbit.total)} detections · ${textCount(orbit.days,'date')}<br>Peak across dates · ${clockLabel(orbit.peak)}`:
      `${stamped(cell)} · Local time`;
    const selectedUnit=richness?'species':cell.count===1?'detection':'detections';
    const rank=orbit?`<small>Strongest interval · ${abbreviated(cell.day)}<br>${stamped(cell)}</small>`:
      `<small>${richness?textCount(cell.count,'detection'):cell.n+' species'} in this quarter-hour</small>`;
    const roster=list.slice(0,3).map(s=>`<div class="obs-leader">${portrait(s)}<button data-isolate="${attr(s.common_name)}"
      title="${orbit?'Open in landscape':bird?'Show all species':'Isolate '+attr(s.common_name)}">${esc(s.common_name)}</button>
      <b>${num(s.quarters[cell.q])}</b></div>`).join('');
    id('Stats').innerHTML=`<div class="obs-kicker">${orbit?'Selected species':'Selected interval'}</div>
      <h2>${esc(title)}</h2><p class="obs-sub">${sub}</p>
      <div class="obs-reading" aria-live="polite"><strong>${cell.gap?'—':num(cell.value)}</strong>
       <div>${cell.gap?'No observations':selectedUnit}${cell.gap?'<small>Coverage unverified</small>':rank}</div></div>`;
    if(!slider.hidden){
      slider.min=row.cells.findIndex(Boolean);
      slider.max=row.cells.findLastIndex(Boolean);
      slider.value=cell.j;
      slider.setAttribute('aria-valuetext',stamped(cell));
      slider.disabled=cell.gap;
    }
    id('Roster').innerHTML=`<div class="obs-voices">${roster || `<p>${cell.gap?'No reliable detections or measured coverage for this date.':'No qualifying calls in this interval.'}</p>`}
      ${list.length>3?`<small>+ ${list.length-3} more species</small>`:''}</div>
      <small class="obs-coverage">${esc(coverage(row))}</small>${halfHour(record)}`;
    audio(cell.day,cell.gap ? '' : name);
    const query = new URLSearchParams({q:cell.q});
    if(name)query.set('bird',name);
    qs('.obs-links').innerHTML=`<a class="atlas-open" href="${cell.gap?journalHref(cell.day):'#listening/'+cell.day+'?'+attr(query.toString())}">Open listening journal ↗</a>
      ${name?`<a class="obs-profile" href="${speciesHref(name)}">Species profile ↗</a>`:''}`;
    id('DayName').textContent=abbreviated(cell.day);
    id('Date').value=cell.i;
    id('Date').setAttribute('aria-valuetext',dateLabel(cell.day));
    app.querySelectorAll('[data-date-index]').forEach(el=>el.setAttribute('aria-pressed',String(+el.dataset.dateIndex===cell.i)));
    app.querySelectorAll('[data-move]').forEach(el=>el.disabled=!nextRow(+el.dataset.move));
    app.querySelectorAll('[data-flock]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.flock===bird)));
    updateLink();
  }

  function select(c,manual=true) {
    if(!c)return;
    if(manual)stop();
    cell=c;
    chart?.select(mode==='species'?bird:cell);
    inspect();
  }

  function pickBird(obj){
    if(!alive()||!obj)return;
    bird=obj.bird;richness=false;
    id('Bird').value=bird;
    model=positions(days,bird,'clock');
    select(pickCell(model,obj.day,obj.q));
  }
  function showDetails(){
    const isFlock=mode==='species';
    const key=qs('.obs-key');
    key.innerHTML=isFlock?'<span>Angle · peak time</span><span>Radius · days heard</span><span>Height · detections (log)</span>':
      `<span class="obs-scale">0 <i></i> ${num(model.maximum)} ${richness?'species':'detections'}</span>
       <span class="obs-sun">Sunrise</span><span class="obs-dusk">Sunset</span>`;
    qs('.obs-guide p').textContent=isFlock?'Select a species or use the arrow keys. Drag to orbit the clock.':
      mode==='land'?'Drag to orbit. Select a point to hear the day’s best recording for its leading bird.':
      'Each square is 15 minutes. Select one to inspect its species and recording.';
    qs('.obs-guide details div').innerHTML=isFlock?
      'Each sphere is one species. Its angle marks the busiest 15-minute time of day across all selected dates. Radius increases with the number of dates heard. Height uses log(1 + detections). The strongest individual interval can fall at a different time. Only confirmed and probable species are included.':
      `Only confirmed and probable species are included. Each sample spans 15 minutes. Height and colour use a square-root scale, rescaled to the maximum in view. The surface joins neighbouring samples for display. The inspector always shows the original counts. Gaps or dashes mark dates with missing evidence. A zero may reflect missing listening time. Dawn and dusk views use six hours either side of the nearest quarter-hour boundary, within the same calendar day. The header totals span all hours and species in these dates. A saved clip can come from another interval on the same date.
      <br>Use ↑ ↓ for days and ← → for intervals. Shift and arrow keys turn the landscape. Pinch or use + and − to zoom.
      <a href="#atlas?view=classic">Original dawn chart ↗</a>`;
    qs('.obs-list h2').textContent=isFlock?'Species by activity':'Day by day';
    qs('.obs-list p').textContent=isFlock?'Peak time across all dates · total detections':'Peak interval · total detections in view';
    const high=isFlock?Math.max(0,...flock.map(s=>Math.max(...s.slots))):model.maximum;
    id('Rows').innerHTML=isFlock?flock.map(s=>`<button data-flock="${attr(s.bird)}">
      <span>${esc(s.bird)}</span>${trace(s.slots,high)}<small>${clockLabel(s.peak)}</small><b>${num(s.total)}</b></button>`).join(''):
      model.rows.slice().reverse().map(r=>`<button data-date-index="${r.i}" ${!r.peak?'disabled':''}>
      <span>${esc(abbreviated(r.d.day))}</span>${r.gap||!r.peak?'':trace(r.cells.map(c=>c?.value),high)}<small>${r.peak?.value?clockLabel(r.peak.q):r.origin==null?'Unaligned':'—'}</small><b>${r.gap||!r.peak?'—':num(r.count)}</b></button>`).join('');
  }

  function controls() {
    const orbit=mode==='species';
    desk.dataset.view=mode;
    id('Bird').innerHTML=(orbit&&flock.length?'':opt('','All species'))+flock.slice().sort((a,b)=>a.bird.localeCompare(b.bird)).map(s=>opt(s.bird,s.bird)).join('');
    id('Bird').value=bird;
    id('Align').value=align;
    id('Measure').value=richness?'richness':'calls';
    id('Measure').disabled=Boolean(bird);
    id('Date').max=days.length-1;
    id('Days').value=period;
    id('Range').textContent=`${dateSpan(days)}   ·   ${flock.length} species   ·   ${num(flock.reduce((a,s)=>a+s.total,0))} detections`;
    if(around){
      const latest=document.createElement('a');
      latest.href='#atlas';
      latest.textContent='Latest dates ↗';
      id('Range').append('  ·  ',latest);
    }
    id('Align').parentNode.hidden=id('Measure').parentNode.hidden=orbit;
    qs('.obs-scrub').hidden=orbit;
    qs('.obs-camera').hidden=mode==='flat';
    host.setAttribute('aria-label',orbit?'Species clock': 'Chorus chart. Up and down change date. Left and right change quarter-hour. Shift and arrows rotate.');
    tabs.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===mode)));
  }

  async function redraw(date, q) {
    stop();invalidate();
    const stamp=ticket;
    notice.textContent='';
    if (bird && !flock.some(s=>s.bird===bird)) {
      notice.textContent=`No qualifying detections of ${bird} in these dates.`;
      bird='';
    }
    const orbit=mode==='species';
    if(orbit && !bird && flock.length)bird=flock[0].bird;
    if (bird || orbit)richness=false;
    const chosen=flock.find(s=>s.bird===bird);
    model=positions(days,bird,orbit?'clock':align,richness);
    if(!orbit && align!=='clock' && model.rows.some(r=>date===r.d.day && r.origin==null)){
      notice.textContent='No '+align+' time for '+abbreviated(date)+'. Showing local clock time.';
      align='clock';
      model=positions(days,bird,align,richness);
    }
    cell=pickCell(model,orbit&&chosen?chosen.day:date,orbit&&chosen?chosen.q:q);
    controls();showDetails();inspect();
    waiting(true);
    const ready=()=>stamp===ticket&&alive();
    const fail=()=>{
      if(!ready())return;
      invalidate();mode='flat';align=model.align;
      notice.textContent='3D is unavailable here. The heatmap shows the same observations.';
      controls();showDetails();inspect();
      chart=calendarMap(host,model,cell,{onPick:select});waiting(false);
    };
    try {
      if(orbit) {
        const {mountFlock}=await import('../flock.js');
        if(!ready())return;
        const instance=await mountFlock(host,days,{bird,onPick:pickBird,onError:fail});
        if(!ready()){instance.dispose();return;}
        chart=instance;
      } else if(mode==='flat')chart=calendarMap(host,model,cell,{onPick:select});
      else {
        const module=await (initial || import('../landscape.js'));
        if(!ready())return;
        if(!module)return fail();
        chart=module.landscape(host,model,cell,{onPick:select,onError:fail,pose});
      }
      waiting(false);
    } catch {fail();}
  }

  async function load(n,first=false) {
    if(loading)return;
    stop();loading=true;
    if(!model)desk.inert=true;
    waiting(true,around?'Opening the selected dates…':'Reading the last '+n+' days…');
    id('Days').disabled=true;
    try {
      if(data.length<n || Date.now()-loadedAt>90000){
        const result=await (around?loadCalendar():loadPeriod(n));
        if(!alive())return;
        if(!result.days?.length)throw new Error('No dates returned.');
        data=result.days;
        if(around && !data.some(d=>d.day===around))around=null;
        loadedAt=Date.now();
      }
      period=n;
      days=atlasWindow(data,n,around);
      flock=flockData(days);
      await redraw(first?selectedDate:around?cell?.day:null,first?selectedQuarter:around?cell?.q:null);
    } catch(error) {
      if(!alive())return;
      if(!days.length)throw error;
      waiting(false);id('Days').value=period;
      notice.textContent='Could not load that range. The previous dates are still shown.';
    } finally {
      loading=false;
      if(alive()){desk.inert=false;id('Days').disabled=false;}
    }
  }

  function nextRow(direction) {
    if(!cell)return null;
    for(let i=cell.i+direction;model.rows[i];i+=direction)if(model.rows[i].peak)return model.rows[i];
    return null;
  }
  function move(i, peak=false, manual=true) {
    const r=model.rows[clamp(i,0,model.rows.length-1)];
    if(!r.peak){
      if(cell)id('Date').value=cell.i;
      notice.textContent='No '+align+' time for '+abbreviated(r.d.day)+'. Select local clock time to inspect this date.';
      return;
    }
    notice.textContent='';
    select((peak ? null : r.cells[cell?.j]) || r.peak,manual);
  }
  function isolate(name) {
    bird=name;
    if(mode==='species' && name)pickBird(flock.find(s=>s.bird===name));
    else redraw();
  }
  qs('.obs-expand').onclick=expand;
  tabs.forEach(btn=>btn.onclick=()=>{
    if(loading || mode===btn.dataset.view)return;
    mode=btn.dataset.view;
    redraw(cell?.day,cell?.q);
  });
  id('Days').onchange=e=>load(Number(e.target.value));
  id('Bird').onchange=e=>isolate(e.target.value);
  id('Align').onchange=e=>{align=e.target.value;redraw();};
  id('Measure').onchange=e=>{richness=e.target.value==='richness';redraw();};
  id('Date').oninput=e=>move(+e.target.value,true);
  id('Quarter').oninput=e=>select(model.rows[cell.i].cells[+e.target.value]);
  id('Peak').onclick=()=>select(model.best || cell);
  id('Tour').onclick=()=>{
    if(timer){stop();return;}
    if(!cell)return;
    id('Tour').textContent='Ⅱ  Pause';
    if(cell.i===days.length-1)move(0,true,false);
    timer=setInterval(()=>{
      if(!alive()||!cell||cell.i===days.length-1)return stop();
      const next=nextRow(1);
      if(next)move(next.i,true,false);else stop();
    },1800);
  };
  qs('.observatory').addEventListener('click',e=>{
    const btn=e.target.closest('button');
    if(!btn||!model||loading)return;
    const d=btn.dataset;
    if(d.camera==='reset')chart?.reset();
    if(d.camera==='in' || d.camera==='out')chart?.zoom(d.camera==='in'?1.21:1/1.21);
    if(d.move && nextRow(+d.move))move(nextRow(+d.move).i,true);
    if(d.isolate){
      if(mode==='species' && bird===d.isolate){ mode='land';align='clock';redraw(cell.day,cell.q); }
      else { bird=bird===d.isolate?'':d.isolate;redraw(cell.day,cell.q); }
    }
    if(d.dateIndex!=null || d.flock){
      if(d.flock)isolate(d.flock);else move(+d.dateIndex,true);
      desk.scrollIntoView({block:'start'});host.focus({preventScroll:true});
    }
  });
  host.onkeydown=e=>{
    if(!cell||mode==='species')return;
    const dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if(dir){
      e.preventDefault();
      if(e.shiftKey&&chart?.orbit)chart.orbit(dir[0]*.15,dir[1]*.1);
      else if(dir[1]){const r=nextRow(dir[1]);if(r)move(r.i);}
      else select(model.rows[cell.i].cells[clamp(cell.j+dir[0],0,model.cols-1)]);
    }
    if(e.key==='+'||e.key==='=')chart?.zoom(1.2);
    if(e.key==='-')chart?.zoom(1/1.2);
  };
  await load(period,true);
}
