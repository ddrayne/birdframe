// Local civil quarters. The clock change repeats or skips an hour in the
// underlying archive, so comparisons across days never claim hourly rates.
export const total = xs => xs.reduce((a,b)=>a+b,0);
export function minutes(t) {
  const m=/^(\d{2}):(\d{2})$/.exec(t || '');
  return m && +m[1]<24 && +m[2]<60 ? +m[1]*60 + +m[2] : null;
}
export function median(xs) {
  if(!xs.length)return null;
  const ordered=[...xs].sort((a,b)=>a-b);
  const i=Math.floor(xs.length/2);
  return (ordered[i]+ordered[ordered.length-i-1])/2;
}
export function scatter(xs) {
  const centre=median(xs);
  return median(xs.map(n=>Math.abs(n-centre)));
}
const blank = () => Array(96).fill(0);
export function highest(xs) {
  let q=0;
  for(let i=1;i<xs.length;i++)if(xs[i]>xs[q])q=i;
  return q;
}
export function phase(row, minute) {
  const {dawn,rise,set,dusk}=row;
  if(rise==null || set==null)return 'Local time';
  if(minute>=rise && minute<set)return 'Daylight';
  if(dawn!=null && minute>=dawn && minute<rise)return 'Civil dawn';
  if(dusk!=null && minute>=set && minute<dusk)return 'Civil dusk';
  return dawn!=null && dusk!=null?'Night':'Outside daylight';
}
function dark(row, q) {
  return row.dawn!=null && row.dusk!=null && ((q+1)*15<=row.dawn || q*15>=row.dusk);
}

export function calendar(days) {
  const voices=new Map(), months=new Map();
  const rows=days.map((d,i)=>{
    const day=d.day, month=day.slice(0,7), rise=minutes(d.sunrise), set=minutes(d.sunset);
    const row={i,day,month,d,rise,set,dawn:minutes(d.dawn),dusk:minutes(d.dusk),
      daylight:rise==null || set==null || set<=rise?null:set-rise, all:blank(),byName:new Map()};
    // Clock-only twilight labels that wrap midnight cannot delimit
    // the dark parts of a civil day without their original dates.
    if(row.dawn!=null && row.dusk!=null && (row.dawn>=row.dusk ||
      (rise!=null && row.dawn>rise) || (set!=null && row.dusk<set))){
      row.dawn=row.dusk=null;
    }
    if(!months.has(month))months.set(month,{month,rows:[],totals:new Map(),dates:0,count:0});
    const group=months.get(month);
    group.rows.push(row);
    for(const s of d.species){
      if(!['confirmed','probable'].includes(s.tier) || s.quarters?.length!==96)continue;
      const name=s.common_name;
      const slots=s.quarters.map(n=>Number.isFinite(n) && n>0?n:0);
      const n=total(slots);
      if(!n)continue;
      const q=highest(slots);
      const a={day,i,name,s,slots,n,q,peak:slots[q]};
      row.byName.set(name,a);
      if(!voices.has(name))voices.set(name,{name,s,points:[],n:0,slots:blank(),starts:[],night:[],darkSlots:blank(),nightTotal:0,solarTotal:0});
      const voice=voices.get(name);
      voice.n+=n;
      voice.points.push(a);
      if(!voice.best || voice.best.peak<a.peak)voice.best=a;
      const night=blank();
      slots.forEach((value,j)=>{
        voice.slots[j]+=value;
        row.all[j]+=value;
        if(dark(row,j)){night[j]=value; voice.darkSlots[j]+=value;}
      });
      if(row.dawn!=null && row.dusk!=null)voice.solarTotal+=n;
      const nightN=total(night);
      if(nightN){
        const q=highest(night);
        voice.night.push({day,i,name,q,n:nightN,peak:night[q]});
        voice.nightTotal+=nightN;
      }
      // Search the whole day. Searching near sunrise would force a correlation.
      const first=slots.findIndex((v,j)=>v>=2 && slots[j+1]>=2);
      if(first>=0 && rise!=null)voice.starts.push({day,i,q:first,t:first*15,rise,offset:first*15-rise});
      group.totals.set(name,(group.totals.get(name)||0)+n);
      group.count+=n;
    }
    row.count=total(row.all);
    if(row.count)group.dates++;
    row.q=highest(row.all);
    return row;
  });
  const ranked=Array.from(voices.values()).sort((a,b)=>b.n-a.n||a.name.localeCompare(b.name));
  return {rows,months:[...months.values()],voices,ranked,n:total(rows.map(r=>r.count)),
    dates:rows.filter(r=>r.count>0).length,tracked:rows.filter(r=>r.d.coverage?.seconds!=null).length};
}

// A rolling comparison with the same *local clock* quarter on prior dates.
// A date with some detections is evidence of activity, not 24 h of coverage.
export function atThisHour(rows, i, q) {
  const dates=rows.slice(Math.max(0,i-28),i).filter(r=>r.count);
  const names=new Map();
  for(const row of dates)for(const [name,a] of row.byName){
    const n=a.slots[q];
    if(!n)continue;
    const hit=names.get(name)||{name,dates:0,n:0};
    hit.dates++;hit.n+=n;
    if(!hit.best||hit.best.n<n)hit.best={day:row.day,q,n};
    names.set(name,hit);
  }
  return {dates:dates.length,ranked:[...names.values()].sort((a,b)=>b.dates-a.dates||b.n-a.n||a.name.localeCompare(b.name))};
}

export const offsetChanged=(a,b)=>Number.isFinite(a?.d.utc_offset_minutes) &&
  Number.isFinite(b?.d.utc_offset_minutes) && a.d.utc_offset_minutes!==b.d.utc_offset_minutes;
export function clockChange(rows,starts) {
  const pivot=rows.findLastIndex((r,i)=>offsetChanged(rows[i-1],r));
  if(pivot<14 || pivot+14>=rows.length)return null;
  const before=starts.filter(a=>a.i>=pivot-14 && a.i<pivot);
  const after=starts.filter(a=>a.i>pivot && a.i<=pivot+14);
  if(Math.min(before.length,after.length)<7)return null;
  const shift=rows[pivot].d.utc_offset_minutes-rows[pivot-1].d.utc_offset_minutes;
  if(!Number.isFinite(shift)||!shift)return null;
  return {pivot,shift,before,after,day:rows[pivot].day};
}

export function halfHour(rows,name) {
  const slots=blank();
  const found=[];
  for(const r of rows) {
    const a=r.byName.get(name);
    if(!a)continue;
    a.slots.forEach((value,q)=>{slots[q]+=value;});
    found.push(a);
  }
  const n=total(slots);
  if(!n)return null;
  const sums=slots.slice(0,95).map((v,i)=>v+slots[i+1]);
  const q=highest(sums);
  let best=null,dates=0;
  for(const a of found){
    if(a.slots[q]+a.slots[q+1])dates++;
    for(const j of [q,q+1])if(a.slots[j] && (!best||a.slots[j]>best.n))best={day:a.day,q:j,n:a.slots[j]};
  }
  return {slots,n,q,count:sums[q],best,dates};
}
