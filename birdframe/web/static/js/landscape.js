import * as T from './vendor/three.module.min.js';
import {ticks, abbreviated, elevation, quarter, clockLabel, rgb} from './relief-data.js';

const W = 15, D = 10, H = 3.16;
const X = t => W * (t - .5), Z = t => D * (t - .5);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const world = (x,y,z) => new T.Vector3(x,y,z);
const vertexShader = `
  varying vec3 vPoint, vNormal;
  varying vec2 vSlot;
  varying vec2 vSun;
  attribute vec2 sun;
  void main() {
    vPoint = position;
    vNormal = normal;
    vSlot = uv;
    vSun = sun;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }`;

const fragmentShader = `
  varying vec3 vPoint, vNormal;
  varying vec2 vSlot;
  varying vec2 vSun;
  uniform vec2 chosen;
  uniform float summit;
  // Anti-aliased isolines in data space, independent of camera tilt.
  float hair(float x, float px) {
    float d = abs(fract(x + .5) - .5);
    float w = max(fwidth(x), .0001);
    return (1. - smoothstep(0., w*px, d)) * (1. - smoothstep(.35,.9,w));
  }
  float curve(float x, float px) {
    return 1. - smoothstep(0., max(.00001, fwidth(x)*px), abs(x));
  }
  vec3 colour(float t) {
    vec3 c=mix(vec3(13.,53.,66.),vec3(20.,95.,110.),smoothstep(0.,.12,t));
    c=mix(c,vec3(39.,164.,164.),smoothstep(.12,.32,t));
    c=mix(c,vec3(135.,224.,196.),smoothstep(.32,.49,t));
    c=mix(c,vec3(243.,226.,160.),smoothstep(.49,.66,t));
    c=mix(c,vec3(255.,151.,78.),smoothstep(.66,.85,t));
    return mix(c,vec3(255.,228.,174.),smoothstep(.85,1.,t))/255.;
  }
  void main() {
    vec3 N = normalize(cross(dFdx(vPoint),dFdy(vPoint)));
    if (N.y < 0.) N = -N;
    N = normalize(mix(vNormal,N,.38));
    vec3 eye = normalize(cameraPosition - vPoint);
    vec3 key = normalize(vec3(-.6,.9,.35));
    float t = clamp(vPoint.y/summit,0.,1.);
    float diffuse = .56 + .47 * max(dot(key,N),0.) + .1*N.y;
    float spec = pow(max(dot(reflect(-key,N),eye),0.),30.);
    float side = 1. - abs(dot(eye,N));
    float rim = pow(side,3.)*.16;
    vec3 c = colour(t) * diffuse + vec3(.58,.9,.88)*(rim + .18*spec);
    c *= .83 + .17 * (vPoint.z/10.+.5);
    float row = hair(vSlot.y,1.);
    float col = hair((vSlot.x+.5)/4.,.8);
    c += vec3(.23,.5,.48)*(.44*row + .12*col);
    float contour = hair(t*13.,.84)*smoothstep(.018,.07,t);
    c = mix(c,vec3(.79,1.,.91),contour*.3);
    float dusk = curve(vSun.y,2.2);
    float dawn = curve(vSun.x,2.2);
    float stepLine = smoothstep(-.55,.1,sin(vPoint.z*23.));
    c = mix(c,vec3(.96,.71,.99),dusk * (.48 + .48*stepLine));
    c = mix(c,vec3(1.,.76,.35),dawn * (.6 + .4*stepLine));
    c = mix(c,vec3(1.,.88,.57),.82*curve(vSlot.y-chosen.y,1.6));
    c += vec3(.25,.17,.05)*curve(vSlot.x-chosen.x,1.1);
    gl_FragColor = vec4(c,1.);
  }`;

// A separate triangle strip for each run of recorded dates. Date breaks have
// no joining faces. The end walls close the sections down to the plinth.
function sculpt(model) {
  const top=[], slot=[], sun=[], indices=[], walls=[], colors=[];
  const rows = model.rows;
  const dx = W/model.cols, dz = D/rows.length;
  const sample = (cell, z) => {
    const row = rows[cell.i], x = X((cell.j+.5)/model.cols);
    const p=world(x,H*elevation(model,cell),z);
    top.push(p.x,p.y,p.z);
    slot.push(cell.j,cell.i);
    for (const key of ['sunrise','sunset']) {
      const t = quarter(row.d[key]);
      sun.push(t == null ? 200 : cell.q+.5 - t);
    }
    return {id:top.length/3-1,p,cell};
  };
  const wall = (a,b) => {
    if (!a || !b) return;
    const along = Math.abs(a.p.x-b.p.x) > .00001;
    for (const [v,high] of [[a,1],[a,0],[b,0],[b,0],[b,1],[a,1]]) {
      walls.push(v.p.x,high ? v.p.y : -.21,v.p.z);
      const col = high ? rgb(elevation(model,v.cell)) : [7,24,36];
      const light = high ? (along ? .7 : .5) : 1;
      colors.push(...col.map(c=>Math.pow(c/255*light,2.2)));
    }
  };
  const strips = [];
  function strip(row, shift) {
    return row.cells.map(c => c && sample(c, Z((row.i+.5+shift)/rows.length)));
  }
  function join(a,b) {
    for (let j=0; j<model.cols-1; j++) {
      const t=a[j], u=a[j+1], v=b[j], w=b[j+1];
      if (!t || !u || !v || !w) continue;
      // Choose the shorter diagonal to preserve narrow local peaks.
      if (Math.abs(t.p.y-w.p.y) < Math.abs(u.p.y-v.p.y)) indices.push(t.id,v.id,w.id,t.id,w.id,u.id);
      else indices.push(t.id,v.id,u.id,v.id,w.id,u.id);
      if (!j || !a[j-1] || !b[j-1]) wall(t,v);
      if (j===model.cols-2 || !a[j+2] || !b[j+2]) wall(u,w);
    }
  }
  const visible = row => row && row.peak && !row.gap;
  for (const row of rows) {
    if (!visible(row)) continue;
    const i = row.i;
    const centre = strip(row,0);
    strips[i] = centre;
    if (visible(rows[i-1])) join(strips[i-1],centre);
    for (const side of [-1,1]) {
      if (visible(rows[i+side])) continue;
      const edge = strip(row,.42*side);
      if (side<0) join(edge,centre); else join(centre,edge);
      for (let j=1; j<edge.length; j++) wall(edge[j-1],edge[j]);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(top,3));
  geometry.setAttribute('uv',new T.Float32BufferAttribute(slot,2));
  geometry.setAttribute('sun',new T.Float32BufferAttribute(sun,2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const wallGeo = new T.BufferGeometry();
  wallGeo.setAttribute('position',new T.Float32BufferAttribute(walls,3));
  wallGeo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  const surface = new T.Mesh(geometry,new T.ShaderMaterial({
    uniforms:{chosen:{value:new T.Vector2(-100,-100)},summit:{value:H}},
    side:T.DoubleSide, vertexShader, fragmentShader,
  }));
  const faces = new T.Mesh(wallGeo,new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide}));
  return {surface, faces, dx, dz};
}

function base(rows) {
  const group = new T.Group();
  const box = new T.Mesh(new T.BoxGeometry(W+.08,.18,D+.08), new T.MeshBasicMaterial({color:0x123445}));
  box.position.y = -.30;
  group.add(box);
  const edges = new T.LineSegments(new T.EdgesGeometry(box.geometry), new T.LineBasicMaterial({color:0x4e8e94,transparent:true,opacity:.6}));
  edges.position.copy(box.position);
  group.add(edges);
  const pts=[];
  for(let i=0;i<=24;i++) pts.push(X(i/24),-.205,-D/2,X(i/24),-.205,D/2);
  for(const r of rows) {
    const z=Z((r.i+.5)/rows.length);
    pts.push(-W/2,-.20,z,W/2,-.20,z);
  }
  const grid = new T.BufferGeometry();
  grid.setAttribute('position',new T.Float32BufferAttribute(pts,3));
  group.add(new T.LineSegments(grid,new T.LineBasicMaterial({color:0x60a9ba,transparent:true,opacity:.25})));
  return group;
}

export function landscape(host, model, selected, {onPick,onError,pose={},compact=false}) {
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(29,1,.1,150);
  const renderer = new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'});
  const canvas = renderer.domElement;
  const hud = document.createElement('canvas');
  const ctx = hud.getContext('2d');
  canvas.className = 'land-gl';
  hud.className = 'land-hud';
  host.append(canvas,hud);
  const {surface,faces,dx,dz} = sculpt(model);
  scene.add(base(model.rows),surface,faces);
  const ray = new T.Raycaster();
  const count = model.rows.length;
  const at = c => world(X((c.j+.5)/model.cols),H*elevation(model,c),Z((c.i+.5)/count));
  const bounds = [world(-W/2,-.34,-D/2),world(W/2,-.34,-D/2),world(-W/2,-.34,D/2),world(W/2,-.34,D/2)];
  for(const row of model.rows) for(const c of row.cells) if(c?.value) bounds.push(at(c));
  const defaults = {yaw:.38, pitch:.64, zoom:1};
  let {yaw,pitch,zoom} = {...defaults,...pose};
  let width=0, height=0, ratio=1, frame=0, stopped=false, hover=null;
  const project = v => {
    const p=v.project(camera);
    return [(p.x+1)*width/2,(1-p.y)*height/2];
  };
  const live = new AbortController();
  const listen = (event,fn,opts={}) => canvas.addEventListener(event,fn,{...opts,signal:live.signal});
  function resize() {
    width=host.clientWidth; height=host.clientHeight;
    if(!width || !height) return;
    ratio=Math.min(devicePixelRatio || 1,2,Math.sqrt(3900000/(width*height)));
    renderer.setPixelRatio(ratio);
    renderer.setSize(width,height,false);
    hud.width=width*ratio;hud.height=height*ratio;
    ctx.setTransform(ratio,0,0,ratio,0,0);
    schedule();
  }

  function aim() {
    const distance=33;
    camera.position.set(distance*Math.sin(yaw)*Math.cos(pitch),distance*Math.sin(pitch),distance*Math.cos(yaw)*Math.cos(pitch));
    camera.lookAt(0,0,0);
    camera.updateMatrixWorld();
    // Fit a perspective frustum to projected data, including the actual peaks.
    let x1=Infinity,y1=Infinity,x2=-Infinity,y2=-Infinity;
    const temp=world();
    for (const p of bounds) {
      temp.copy(p).applyMatrix4(camera.matrixWorldInverse);
      const x=temp.x/-temp.z,y=temp.y/-temp.z;
      x1=Math.min(x1,x);x2=Math.max(x2,x);y1=Math.min(y1,y);y2=Math.max(y2,y);
    }
    const gutter=compact?20:width<500?32:49;
    const scale=Math.max(1,Math.min((width-2*gutter)/(x2-x1),(height-(compact?48:96))/(y2-y1)))*zoom;
    const near=camera.near;
    const xMid=(x1+x2)/2, yMid=(y1+y2)/2-(compact?0:2)/scale;
    camera.aspect=width/height;
    camera.projectionMatrix.makePerspective(
      near*(xMid-width/scale/2),near*(xMid+width/scale/2),
      near*(yMid+height/scale/2),near*(yMid-height/scale/2),near,camera.far);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }

  function label(text,x,y,colour='#aac5c6',align='center',size=11) {
    ctx.fillStyle=colour;
    ctx.textAlign=align;ctx.textBaseline='middle';
    ctx.font=`500 ${size}px -apple-system,BlinkMacSystemFont,Arial,sans-serif`;
    ctx.shadowColor='rgba(0,12,18,.96)';ctx.shadowBlur=4;
    ctx.fillText(text,x,y);ctx.shadowBlur=0;
  }
  function axes() {
    const sx=Math.sin(yaw)>=0?1:-1,sz=Math.cos(yaw)>=0?1:-1;
    const marked=[];
    const safeLabel=(text,x,y,emphasis=false) => {
      if (x<0||x>width||y<0||y>height) return;
      x=clamp(x,21,width-21);y=clamp(y,12,height-12);
      if(marked.some(([u,v])=>Math.abs(x-u)<48 && Math.abs(y-v)<15))return;
      if (x>width-144 && y>height-43 && !compact) return;
      marked.push([x,y]);
      label(text,x,y,emphasis?'#fbd69e':'#b4ced0','center',width<490?10:11);
    };
    for(const [idx,t] of ticks(model).entries()) {
      if(width<510 && idx%2) continue;
      const [x,y]=project(world(X(t.x),-.23,sz*(D/2+.4)));
      safeLabel(t.text,x,y+10,t.x===.5 && model.align!=='clock');
    }
    if(compact) return;
    const interval=width<510?Math.ceil(count/2):Math.ceil(count/4);
    for(let i=count-1;i>=0;i=i===0?-1:Math.max(0,i-interval)) {
      const [x,y]=project(world(sx*(W/2+.52),-.25,Z((i+.5)/count)));
      safeLabel(abbreviated(model.rows[i].d.day),x+Math.sign(sz*sx)*11,y);
    }
  }
  function marker(c,preview=false) {
    if(!c || c.gap) return;
    const [x,y]=project(at(c));
    if(x<0 || x>width || y<0 || y>height) return;
    const ink=preview?'#c5faff':'#ffd18b';
    ctx.strokeStyle=ink;
    ctx.beginPath();ctx.arc(x,y,6.5,0,2*Math.PI);ctx.stroke();
    ctx.fillStyle='#fff1ce';ctx.shadowBlur=10;ctx.shadowColor=ink;
    ctx.beginPath();ctx.arc(x,y,3.4,0,2*Math.PI);ctx.fill();ctx.shadowBlur=0;
    if(compact) return;
    const text=`${abbreviated(c.day)}  ·  ${clockLabel(c.q)}  ·  ${c.value} ${model.richness?'sp.':'calls'}`;
    ctx.font='500 12px -apple-system,BlinkMacSystemFont,Arial,sans-serif';
    const w=ctx.measureText(text).width+25;
    const mid=clamp(x,9+w/2,width-9-w/2);
    const above=y>48;
    const top=above?Math.max(6,y-63):y+29;
    ctx.beginPath();ctx.moveTo(x,y+(above?-7:7));ctx.lineTo(mid,top+(above?27:0));ctx.stroke();
    ctx.fillStyle='rgba(5,24,31,.96)';ctx.strokeStyle=preview?'#6fadaa':'#bf945c';
    ctx.beginPath();ctx.roundRect(mid-w/2,top,w,28,7);ctx.fill();ctx.stroke();
    label(text,mid,top+14,ink,'center',12);
  }
  function draw() {
    frame=0;
    if(stopped||!width||!height)return;
    aim();
    surface.material.uniforms.chosen.value.set(selected?.j??-100,selected?.i??-100);
    renderer.render(scene,camera);
    ctx.clearRect(0,0,width,height);
    axes();marker(hover || selected,Boolean(hover));
  }
  function schedule(){if(!frame&&!stopped)frame=requestAnimationFrame(draw);}
  function pick(e){
    const rect=canvas.getBoundingClientRect();
    ray.setFromCamera({x:(e.clientX-rect.left)/width*2-1,y:1-(e.clientY-rect.top)/height*2},camera);
    const hit=ray.intersectObject(surface,false)[0];
    if(!hit)return null;
    const i=clamp(Math.floor((hit.point.z+D/2)/dz),0,count-1);
    const j=clamp(Math.floor((hit.point.x+W/2)/dx),0,model.cols-1);
    return model.rows[i].cells[j];
  }
  const pointers=new Map();
  let drag=null;
  const span=()=>{const [a,b]=pointers.values();return Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);};
  function changeZoom(factor){zoom=clamp(zoom*factor,.8,2.6);hover=null;schedule();}
  listen('pointerdown',e=>{
    if(e.button!==0)return;
    canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,e);
    hover=null;
    drag={x:e.clientX,y:e.clientY,yaw,pitch,moved:pointers.size>1,distance:pointers.size===2?span():0};
    canvas.classList.add('turning');schedule();
  });
  listen('pointermove',e=>{
    if(!pointers.has(e.pointerId)){
      if(e.pointerType==='mouse'&&!drag){
        const cell=pick(e);
        if(cell!==hover){hover=cell;schedule();}
      }
      return;
    }
    pointers.set(e.pointerId,e);
    if(!drag)return;
    if(pointers.size>1){
      const d=span();if(drag.distance>0)changeZoom(d/drag.distance);
      drag.distance=d;return;
    }
    const a=e.clientX-drag.x,b=e.clientY-drag.y;
    if(Math.hypot(a,b)>4)drag.moved=true;
    if(drag.moved){
      yaw=drag.yaw-a/width*Math.PI*1.55;
      pitch=clamp(drag.pitch+b/height*1.55,.15,1.51);
      schedule();
    }
  });
  function release(e){
    if(!pointers.delete(e.pointerId))return;
    if(drag && !drag.moved && e.type==='pointerup'){
      const cell=pick(e);
      if(cell)onPick(cell);
    }
    drag=null;canvas.classList.remove('turning');
  }
  listen('pointerup',release);listen('pointercancel',release);listen('lostpointercapture',release);
  listen('pointerleave',()=>{hover=null;schedule();});
  listen('wheel',e=>{
    if(!e.ctrlKey&&!e.metaKey)return;
    e.preventDefault();changeZoom(Math.exp(-e.deltaY*.008));
  },{passive:false});
  listen('webglcontextlost',e=>{e.preventDefault();onError(new Error('Graphics context lost'));});
  const observer=new ResizeObserver(resize);
  observer.observe(host);resize();
  return {
    select(cell){selected=cell;hover=null;schedule();},
    reset(){yaw=defaults.yaw;pitch=defaults.pitch;zoom=1;hover=null;schedule();},
    zoom:changeZoom,
    orbit(a,b){yaw+=a;pitch=clamp(pitch+b,.15,1.51);hover=null;schedule();},
    pose:()=>({yaw,pitch,zoom}),
    dispose(){
      stopped=true;live.abort();cancelAnimationFrame(frame);observer.disconnect();
      scene.traverse(obj=>{obj.geometry?.dispose();obj.material?.dispose();});
      renderer.dispose();renderer.forceContextLoss();
      canvas.remove();hud.remove();
    }
  };
}
