import * as T from './vendor/three.module.min.js';
import {positions, pickCell, elevation, clockLabel, quarter, abbreviated, rgb} from './relief-data.js';
import {turn, inner, angle, radius, step, locate, monthArcs} from './year-wheel-data.js';

const H = .48;
const clamp = (v, min, max) => Math.max(min, Math.min(max,v));
const solar = [['sunrise','#ffb955'], ['sunset','#d6baff']];

// Each day is a separate, two-sided fin. Only successive samples of that
// date are joined. UV coordinates retain the date and quarter for picking.
function relief(model) {
  const xyz = [], uv = [], levels = [], sunlight = [], index = [];
  const n = model.rows.length;
  const width = Math.min(step(n)*.408, .085);
  for (const row of model.rows) {
    if (!row.count) continue;
    const a = angle(row.i,n);
    const rise = quarter(row.d.sunrise), set = quarter(row.d.sunset);
    for (let j = -1; j <= 96; j++) {
      const c = row.cells[j], q = clamp(j+.5,0,96);
      const id = levels.length, r = radius(q), t = elevation(model,c);
      const day = rise == null || set == null ? 1 : clamp(.5+Math.min(q-rise,set-q)/5,0,1);
      for (const dir of [-1,1]) {
        const x = r*Math.sin(a+dir*width), z = -r*Math.cos(a+dir*width);
        xyz.push(x,0,z, x,t*H,z);
        levels.push(t,t);
        sunlight.push(day,day);
        uv.push(row.i,j,row.i,j);
      }
      if (j === -1 || !t && !levels[id-1]) continue;
      // Two side walls plus a sliver of luminous top between them.
      for (const [l,r] of [[0,1],[1,3],[3,2]]) {
        index.push(id+l-4,id+l,id+r, id+r,id+r-4,id+l-4);
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geometry.setAttribute('level',new T.Float32BufferAttribute(levels,1));
  geometry.setAttribute('sunlight',new T.Float32BufferAttribute(sunlight,1));
  geometry.setIndex(index);
  const material = new T.ShaderMaterial({
    side:T.DoubleSide,
    uniforms:{chosen:{value:-1}, height:{value:H}},
    vertexShader: `
      attribute float level, sunlight;
      varying vec3 point;
      varying float peak, date, light;
      void main() {
        point = position;
        light = sunlight;
        date = uv.x;
        peak = level;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec3 point;
      varying float peak, date, light;
      uniform float chosen, height;
      void main(){
        vec3 N = normalize(cross(dFdx(point),dFdy(point)));
        vec3 eye = normalize(cameraPosition-point);
        float key = .55+.50*max(dot(N,normalize(vec3(-.65,.73,.27))),0.);
        float t = point.y/height;
        float cap = smoothstep(.04,.93,abs(N.y));
        float edge = 1.-smoothstep(0.,.012+fwidth(t)*.4,peak-t);
        float fresnel = pow(1.-abs(dot(eye,N)),3.);
        vec3 ink = mix(vec3(.026,.18,.24),vec3(.09,.58,.60),smoothstep(0.,.27,t));
        ink = mix(ink,vec3(.50,.88,.74),smoothstep(.24,.46,t));
        ink = mix(ink,vec3(1.,.75,.42),smoothstep(.44,.63,t));
        ink = mix(ink,vec3(1.,.48,.24),smoothstep(.64,.83,t));
        ink = mix(ink,vec3(1.,.96,.72),smoothstep(.83,1.,t));
        ink *= key*(.54+.46*clamp(t/max(.001,peak),0.,1.));
        ink += vec3(.54,.79,.75)*(.19*edge+.16*cap+.11*fresnel);
        vec3 night = ink*vec3(.84,.67,1.18)+vec3(.03,.01,.04);
        ink = mix(night,ink,max(light,smoothstep(.3,.55,t)));
        ink += vec3(.26,.2,.11)*smoothstep(.53,.95,t);
        if (abs(chosen-date)<.4) ink = mix(ink,vec3(1.,.79,.35),.56);
        gl_FragColor = vec4(ink,1.);
      }`,
  });
  return new T.Mesh(geometry,material);
}

// An engraved circular scale and the actual day/night interval for each
// calendar date. Painted just once, then reprojected with the same camera.
function dial(model, months) {
  const panel = document.createElement('canvas');
  const unit = 900;
  panel.width = panel.height = Math.round(unit*2.2);
  const c = panel.getContext('2d');
  c.translate(panel.width/2,panel.height/2);
  c.scale(unit,unit); c.rotate(-Math.PI/2);
  const n = model.rows.length;
  function sector(a,b,r,R,colour) {
    c.fillStyle = colour;
    c.beginPath(); c.arc(0,0,R,a,b); c.arc(0,0,r,b,a,true); c.closePath(); c.fill();
  }
  function ring(a,b,r,colour,width=1.5) {
    c.strokeStyle=colour; c.lineWidth=width/unit;
    c.beginPath(); c.arc(0,0,r,a,b); c.stroke();
  }
  function spoke(a,r,R,colour,width=1.5) {
    c.strokeStyle = colour; c.lineWidth = width/unit;
    c.beginPath(); c.moveTo(r*Math.cos(a),r*Math.sin(a)); c.lineTo(R*Math.cos(a),R*Math.sin(a)); c.stroke();
  }
  const start = angle(-.5,n), end = angle(n-.5,n);
  const gradient = c.createRadialGradient(0,0,.15,0,0,1.05);
  gradient.addColorStop(0,'#10343c'); gradient.addColorStop(.44,'#15505a'); gradient.addColorStop(1,'#0a2635');
  sector(0,turn,.162,1.044,gradient);
  sector(end,start+turn,inner,1,'#0a2430');
  for (const {d,i,gap} of model.rows) {
    const a=angle(i-.5,n), b=angle(i+.5,n);
    if (gap) sector(a,b,inner,1,'#071821');
    else {
      const rise = quarter(d.sunrise), set = quarter(d.sunset);
      if (rise != null && set != null) sector(a,b,radius(rise),radius(set),'#7bddbc32');
      spoke(a,inner,1,'#81bece26');
    }
    spoke(a,1,i%7===0 ? 1.043 : 1.02,'#a2c8c690',2);
  }
  for (let h=0; h<=24; h++) {
    ring(start,end,radius(4*h),h%6===0 ? '#a1e0d37d' : '#9fcfd531');
    const notch = h%6===0 ? .086 : .032;
    ring(end,end+notch,radius(4*h),'#99bbaf99',2);
    ring(start-notch,start,radius(4*h),'#99bbaf99',2);
  }
  for (const {start:i,end:j} of months) {
    const a=angle(i-.5,n), b=angle(j-.5,n);
    ring(a+.006,b-.006,1.044,'#96d7cb',3);
    spoke(a,.163,1.054,'#c7e0cf8c',2);
    spoke(a,.163,inner,'#ffce84',5);
  }
  spoke(end,.163,1.054,'#bfd6cb8c',2);
  ring(0,turn,1.055,'#90c9bd80',2);
  ring(0,turn,.163,'#bfaa82',2);
  ring(0,turn,.172,'#659b98');
  return panel;
}

function chart(model, host) {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
  canvas.setAttribute('aria-hidden','true');
  const gl = canvas.getContext('webgl2',{alpha:true,antialias:true,powerPreference:'low-power'});
  if (!gl) return;
  const renderer = new T.WebGLRenderer({canvas,context:gl,alpha:true});
  const scene = new T.Scene(), camera = new T.OrthographicCamera(-1,1,1,-1,.1,20);
  const mesh = relief(model), ray = new T.Raycaster();
  scene.add(mesh);
  host.append(canvas);
  return {
    canvas,
    draw({w,h,cx,cy,unit,ratio,yaw,pitch},chosen) {
      if (canvas.width !== Math.floor(w*ratio) || canvas.height !== Math.floor(h*ratio)) {
        renderer.setPixelRatio(ratio);
        renderer.setSize(w,h,false);
      }
      camera.position.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch)).multiplyScalar(5);
      camera.lookAt(0,0,0);
      camera.left=-cx/unit; camera.right=(w-cx)/unit;
      camera.top=cy/unit; camera.bottom=(cy-h)/unit;
      camera.updateProjectionMatrix(); camera.updateMatrixWorld();
      mesh.material.uniforms.chosen.value = chosen;
      renderer.render(scene,camera);
    },
    hit(x,y) {
      ray.setFromCamera({x,y},camera);
      const p = ray.intersectObject(mesh,false)[0]?.uv;
      return p && model.rows[Math.round(p.x)].cells[clamp(Math.round(p.y),0,95)];
    },
    dispose() {
      mesh.geometry.dispose(); mesh.material.dispose(); renderer.dispose();
      canvas.remove();
    },
  };
}

// Orthographic projection shared by the WebGL view, typography and fallback.
function viewFor(w,h,{yaw,pitch,zoom},model,selected) {
  const n = model.rows.length;
  const sin = Math.sin(pitch), cos = Math.cos(pitch);
  const project = (a,r,y=0) => [
    Math.sin(a+yaw)*r, -Math.cos(a+yaw)*r*sin - cos*y,
  ];
  const position = c => project(angle(c.i,n),radius(c.q+.5),H*elevation(model,c));
  let top = 1.18*sin;
  const skyline = new Float32Array(Math.ceil(w)).fill(Infinity);
  for (const row of model.rows) for (const cell of row.cells) {
    if (cell.count) top = Math.max(top,-position(cell)[1]);
  }
  const bottom = 1.18*sin;
  const unit = Math.min((w-38)/2.34,(h-35)/(top+bottom))*zoom;
  const [fx,fy] = selected ? position(selected) : [0,0];
  const follow = Math.max(0,zoom-1)*unit/zoom;
  const cx = w/2-follow*fx;
  const cy = h/2+(top-bottom)*unit/2-follow*fy;
  const screen = ([x,y]) => [cx+unit*x,cy+unit*y];
  for (const row of model.rows) for (const cell of row.cells) {
    if (!cell.count) continue;
    const [x,y] = screen(position(cell));
    const pixel = Math.round(x);
    if (pixel>=0 && pixel<w) skyline[pixel]=Math.min(skyline[pixel],y);
  }
  const ratio = Math.min(devicePixelRatio || 1,2,Math.sqrt(3500000/(w*h)));
  return {
    w,h,ratio,cx,cy,unit,yaw,pitch,skyline,
    point:(a,r,y) => screen(project(a,r,y)),
    sample:c => screen(position(c)),
    floor:(x,y) => locate((x-cx)/unit,(y-cy)/unit/sin,yaw,n),
  };
}

function ground(ctx,panel,{cx,cy,unit,yaw,pitch}) {
  ctx.save();
  ctx.imageSmoothingQuality='high';
  ctx.translate(cx,cy);
  ctx.scale(1,Math.sin(pitch));
  ctx.rotate(yaw);
  const half = unit*1.1;
  ctx.shadowColor='#0009'; ctx.shadowBlur=unit*.095; ctx.shadowOffsetY=unit*.055;
  ctx.drawImage(panel,-half,-half,half*2,half*2);
  ctx.restore();
}

function stroke(c,points,colour,width=1) {
  c.strokeStyle = colour; c.lineWidth = width;
  c.beginPath(); for (const p of points) c.lineTo(...p); c.stroke();
}

// No WebGL2 on some touch panels. Re-use the measured ridges, with the
// furthest silhouettes painted first. Each rising edge remains selectable.
function profiles(c,model,{point,sample,yaw,unit},chosen) {
  const n = model.rows.length;
  const rows = model.rows.filter(r=>r.count).map(row => ({row,a:angle(row.i,n)}))
    .sort((a,b)=>Math.cos(b.a+yaw)-Math.cos(a.a+yaw));
  const hits = [];
  for (const {row,a} of rows) {
    const cells = Math.cos(a+yaw)>0 ? [...row.cells].reverse() : row.cells;
    for (const cell of cells) {
      if (!cell.count) continue;
      const [x,y] = sample(cell);
      const [bx,by] = point(a,radius(cell.q+.5));
      const color = cell.i===chosen ? '#ffd279' : 'rgb('+rgb(elevation(model,cell))+')';
      const fill = c.createLinearGradient(x,by,x,y);
      fill.addColorStop(0,'#0e3542'); fill.addColorStop(1,color);
      stroke(c,[[bx,by],[x,y]],fill,Math.max(1.5,unit/110));
      c.fillStyle = color; c.fillRect(x-1,y-1,2,2);
      hits.push({cell,x,y,by});
    }
  }
  return (x,y) => hits.findLast(h => Math.abs(h.x-x)<Math.max(2,unit/220) && y>=h.y-1 && y<=h.by)?.cell;
}

function track(c,model,view,months,selected,hover) {
  const {w,h,point,sample,yaw,pitch,unit} = view;
  const n = model.rows.length;
  const compact = w<560;
  const reserved = compact ? [] : [{x:w-132,y:h-54,width:132,height:54}];
  function text(label,[x,y],colour,mono=false) {
    c.font=mono ? '500 10px ui-monospace, monospace' :
      '600 '+(compact ? 11 : 12)+'px -apple-system, BlinkMacSystemFont, sans-serif';
    const width=c.measureText(label).width+6;
    if (x-width/2<0 || x+width/2>w || y<10 || y>h-10 ||
        reserved.some(r=>x+width/2>r.x && x-width/2<r.x+r.width && y+8>r.y && y-8<r.y+r.height)) return;
    reserved.push({x:x-width/2,y:y-8,width,height:16});
    c.textAlign='center'; c.textBaseline='middle';
    c.fillStyle=colour;
    c.shadowColor='#071725'; c.shadowBlur=4;
    c.fillText(label,x,y);
    c.shadowBlur=0;
  }
  // Plan-view traces remain readable through tall crests. Never interpolate
  // across absent solar times, recorder gaps, or changes of civil UTC offset.
  for (const [key,colour] of solar) {
    let path = [], previous;
    function line() {
      stroke(c,path,'#081b25a6',3.4);
      stroke(c,path,colour,compact ? 1.1 : 1.5);
      path = [];
    }
    for (const {i,d,gap} of model.rows) {
      const q = quarter(d[key]);
      if (gap || q == null || d.utc_offset_minutes !== previous) line();
      if (!gap && q != null) path.push(point(angle(i,n),radius(q)));
      previous = d.utc_offset_minutes;
    }
    line();
  }
  const active = hover || selected;
  if (active) {
    const a = angle(active.i,n);
    const top = sample(active);
    const foot = point(a,radius(active.q+.5));
    stroke(c,[point(a,inner),point(a,1.05)],'#ffe8b988',1);
    stroke(c,[foot,top],'#fff4b8',1.5);
    c.beginPath(); c.arc(...top,4,0,turn);
    c.shadowColor='#ffb63b'; c.shadowBlur=13;
    c.fillStyle='#fff2bf'; c.fill();
    c.shadowBlur=0;
    c.beginPath(); c.arc(...top,7.5,0,turn);
    c.lineWidth=1.3; c.strokeStyle='#ffdc87'; c.stroke();
  }
  c.save();
  for (const m of months) {
    const a = angle((m.start+m.end-1)/2,n);
    const hot = active && m.start<=active.i && m.end>active.i;
    const p = point(a,1.057), q = point(a,1.094), label=point(a,1.16);
    if (Math.cos(a+yaw)>.3 && label[0]>0 && label[0]<w && label[1]>=0) {
      const left=Math.max(0,Math.floor(label[0]-22));
      const top=Math.min(...view.skyline.subarray(left,left+44));
      label[1]=Math.max(12,Math.min(label[1],top-15));
    }
    stroke(c,[p,q],hot ? '#ffcc78' : '#8bbbbba1',1.2);
    text(m.text,label,hot ? '#ffd288' : '#d3ece6');
  }
  const shift = unit*Math.hypot(Math.sin(yaw),Math.cos(yaw)*Math.sin(pitch))*.2;
  for (const hour of (shift<19 ? [0,12,24] : [0,6,12,18,24])) {
    text(String(hour).padStart(2,'0')+(compact ? '' : ':00'), point(Math.PI,radius(hour*4)), '#e2d7b8', true);
  }
  c.restore();
  if (hover) {
    const [x,y] = sample(hover);
    const label = abbreviated(hover.day)+'   '+clockLabel(hover.q)+'   ·   '+
      (hover.gap ? 'No data' : hover.count.toLocaleString('en-GB')+(hover.count===1 ? ' call' : ' calls'));
    c.font='600 12px -apple-system, BlinkMacSystemFont, sans-serif';
    const width = Math.ceil(c.measureText(label).width)+24;
    const left = clamp(x-width/2,6,w-width-6), top = y<55 ? y+18 : y-48;
    c.beginPath(); c.roundRect(left,top,width,30,7);
    c.fillStyle='#ffe0a5'; c.fill();
    c.fillStyle='#12343b'; c.textAlign='left'; c.textBaseline='middle'; c.fillText(label,left+12,top+15);
  }
}

export async function mountYearWheel(host, days, {bird='',day,q,onPick,onError}) {
  const model = positions(days,bird);
  const months = monthArcs(days);
  const panel = dial(model,months);
  const root = document.createElement('div');
  root.style.cssText='position:absolute;inset:0';
  host.append(root);
  function layer() {
    const canvas = document.createElement('canvas');
    canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:grab';
    root.append(canvas);
    return canvas.getContext('2d');
  }
  const floor = layer();
  floor.canvas.setAttribute('aria-hidden','true');
  let scene;
  try { scene = chart(model,root); } catch { /* retain CPU projection */ }
  const hud = layer(), ui = hud.canvas;
  ui.tabIndex=0;
  ui.setAttribute('role','group');
  ui.setAttribute('aria-label','Year wheel. Drag to rotate. Left and right change date. Up and down change the local quarter-hour.');
  const initial = () => ({yaw:0,pitch:root.clientWidth<560 ? .80 : .54,zoom:1});
  let pose=initial(), pristine=true;
  let selected=pickCell(model,day,q), hover, drag, view, hitProfile, frame=0, disposed=false, dirty=true;
  function prepare(c) {
    const {w,h,ratio} = view;
    const width=Math.floor(w*ratio), height=Math.floor(h*ratio);
    if (c.canvas.width!==width || c.canvas.height!==height) {
      c.canvas.width=width; c.canvas.height=height;
    }
    c.setTransform(ratio,0,0,ratio,0,0);
    c.clearRect(0,0,w,h);
  }
  function paint() {
    frame=0;
    if (disposed) return;
    const w=root.clientWidth,h=root.clientHeight;
    if (w<80 || h<80) return;
    try {
      if (dirty) {
        if (pristine) pose=initial();
        view=viewFor(w,h,pose,model,selected);
        prepare(floor);
        ground(floor,panel,view);
        if (scene) scene.draw(view,selected?.i);
        else hitProfile=profiles(floor,model,view,selected?.i);
        dirty=false;
      }
      prepare(hud);
      track(hud,model,view,months,selected,hover);
    } catch (error) {
      if (scene) software();
      else onError?.(error);
    }
  }
  function schedule(full=true) {
    dirty ||= full;
    if (!frame && !disposed) frame=requestAnimationFrame(paint);
  }
  function software() {
    if (disposed) return;
    scene?.dispose();
    scene=null;
    schedule();
  }
  scene?.canvas.addEventListener('webglcontextlost',software,{once:true});
  function hit({offsetX:x,offsetY:y}) {
    if (!view) return;
    const peak=scene ? scene.hit(2*x/view.w-1,1-2*y/view.h) : hitProfile?.(x,y);
    if (peak) return peak;
    const slot=view.floor(x,y);
    return slot && model.rows[slot.i].cells[slot.q];
  }
  function choose(cell) {
    if (!cell) return;
    selected=cell; hover=null;
    schedule();
    onPick?.({day:cell.day,q:cell.q});
  }
  ui.onpointerdown = e => {
    if (!e.isPrimary || e.button!==0) return;
    ui.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,...pose};
  };
  ui.onpointermove = e => {
    if (drag?.id===e.pointerId) {
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if (!drag.moved && Math.hypot(dx,dy)<4) return;
      drag.moved=true; pristine=false; hover=null;
      ui.style.cursor='grabbing';
      pose.yaw=drag.yaw-dx*.009;
      pose.pitch=clamp(drag.pitch+dy*.005,.18,1.55);
      schedule();
    } else if (e.pointerType==='mouse' && !drag) {
      const next=hit(e);
      ui.style.cursor=next ? 'pointer' : 'grab';
      if (next!==hover) {hover=next; schedule(false);}
    }
  };
  ui.onpointerup = e => {
    if (drag?.id!==e.pointerId) return;
    if (!drag.moved) choose(hit(e));
    drag=null; ui.style.cursor='grab';
  };
  ui.onpointercancel=ui.onlostpointercapture=()=>{drag=null; ui.style.cursor='grab';};
  ui.onpointerleave=()=>{hover=null; schedule(false);};
  ui.onkeydown=e=>{
    if (!selected || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    const i=clamp(selected.i+(e.key==='ArrowRight')-(e.key==='ArrowLeft'),0,model.rows.length-1);
    const q=clamp(selected.q+(e.key==='ArrowUp')-(e.key==='ArrowDown'),0,95);
    choose(model.rows[i].cells[q]);
  };
  const observer=new ResizeObserver(()=>schedule());
  observer.observe(root);
  paint();
  return {
    select(day,q) {selected=pickCell(model,day,q); hover=null; schedule();},
    reset() {pristine=true; hover=null; schedule();},
    zoom(factor) {pristine=false; pose.zoom=clamp(pose.zoom*factor,.6,3.4); hover=null; schedule();},
    dispose() {
      disposed=true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      scene?.dispose();
      root.remove();
    },
  };
}
