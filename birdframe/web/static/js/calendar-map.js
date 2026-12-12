import {ticks, abbreviated, clockLabel, elevation, quarter, rgb} from './relief-data.js';

// A complete, unoccluded surface with exactly the same cells as the relief.
export function calendarMap(host, model, selected, {onPick}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'land-map';
  host.append(canvas);
  const ctx = canvas.getContext('2d');
  let width, height, left, top, dx, dz, hover;
  function cellAt(e) {
    const rect=canvas.getBoundingClientRect();
    const i=Math.floor((e.clientY-rect.top-top)/dz);
    const j=Math.floor((e.clientX-rect.left-left)/dx);
    return model.rows[i]?.cells[j] || null;
  }
  function draw() {
    if(!width || !height) return;
    ctx.clearRect(0,0,width,height);
    ctx.font='11px -apple-system,BlinkMacSystemFont,Arial,sans-serif';ctx.textBaseline='middle';
    for(const row of model.rows) {
      const y=top + row.i*dz;
      if(row.i%Math.max(1,Math.ceil(27/dz))===0 || row.i===model.rows.length-1 && dz>26){
        ctx.fillStyle='#bbd1ce';ctx.textAlign='right';
        ctx.fillText(abbreviated(row.d.day),left-9,y+dz/2);
      }
      if(row.gap || row.origin==null) {
        ctx.strokeStyle='#587476'; ctx.setLineDash([3,5]);
        ctx.beginPath();ctx.moveTo(left,y+dz/2);ctx.lineTo(left+dx*model.cols,y+dz/2);ctx.stroke();
        ctx.setLineDash([]);continue;
      }
      for (const cell of row.cells) {
        if (!cell) continue;
        ctx.fillStyle=cell.value?'rgb('+rgb(elevation(model,cell)).join(',')+')':'#163741';
        ctx.fillRect(left+cell.j*dx,y,Math.max(1,dx-.45),Math.max(1,dz-1));
      }
      for (const [time,color] of [[row.d.sunrise,'#ffca73'],[row.d.sunset,'#e2aff2']]){
        const t = quarter(time);
        if(t==null || t-row.first<0 || t-row.first>model.cols) continue;
        ctx.fillStyle=color;
        ctx.fillRect(left+(t-row.first)*dx-1,y+1,2,Math.max(dz-3,1));
      }
    }
    ctx.fillStyle='#bdd5d6';ctx.textAlign='center';
    ticks(model).forEach(({x,text},idx)=>{
      if (width>=520||idx%2===0) ctx.fillText(text,left+dx*model.cols*x,top-18);
    });
    for(const c of [selected,hover]){
      if(!c)continue;
      const x=left+(c.j+.5)*dx,y=top+(c.i+.5)*dz;
      ctx.strokeStyle=c===hover?'white':'#ffd481';ctx.lineWidth=1.5;
      ctx.strokeRect(x-dx/2-1,y-dz/2-1,dx+2,dz+1);
      ctx.lineWidth=1;
      if(c===hover) {
        const text=`${abbreviated(c.day)}  ·  ${clockLabel(c.q)}  ·  ${c.gap?'No coverage data':c.value+(model.richness?' species':' calls')}`;
        const size=ctx.measureText(text).width+20, start=Math.min(width-size-3,Math.max(3,x-size/2));
        ctx.fillStyle='#041618';ctx.fillRect(start,y-35,size,25);
        ctx.fillStyle='#ffda94';ctx.fillText(text,start+size/2,y-23);
      }
    }
  }
  function resize() {
    width=host.clientWidth;height=host.clientHeight;
    const ratio=Math.min(2,window.devicePixelRatio || 1);
    canvas.width=width*ratio;canvas.height=height*ratio;
    ctx.setTransform(ratio,0,0,ratio,0,0);
    left=width<500?54:72; top=49;
    dx=(width-left-24)/model.cols;dz=(height-84)/model.rows.length;
    draw();
  }
  canvas.onclick=e=>{const c=cellAt(e);if(c) onPick(c);};
  canvas.onpointermove=e=>{if(e.pointerType==='mouse'){hover=cellAt(e);draw();}};
  canvas.onpointerleave=()=>{hover=null;draw();};
  const observer=new ResizeObserver(resize);observer.observe(host);resize();
  return {select(c){selected=c;hover=null;draw();},dispose(){observer.disconnect();canvas.remove();}};
}
