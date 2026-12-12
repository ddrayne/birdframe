import {flockData, flockPosition} from './flock-data.js';

const tau = 2 * Math.PI;
const clock = q => String(Math.floor(q / 4)).padStart(2, '0') + ':' + String((q % 4) * 15).padStart(2, '0');
const count = n => n.toLocaleString('en-GB');
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const stats = row => `${clock(row.peak)} peak  ·  ${row.days} ${row.days === 1 ? 'day' : 'days'}  ·  ${count(row.total)} calls`;
const pick = ({bird, day, q}) => ({bird, day, q});

// Engrave the scales onto the floor of the 3D clock, including every quarter
// tick. Only measured dates occupy radial positions. No dispersion of ties.
function dialTexture(T, dayCount, profile) {
  const face = document.createElement('canvas');
  face.width = face.height = 1536;
  const c = face.getContext('2d');
  c.translate(768, 768);
  const gradient = c.createRadialGradient(0, 0, 2, 0, 0, 744);
  gradient.addColorStop(0, '#0c3036');
  gradient.addColorStop(.7, '#10393b');
  gradient.addColorStop(1, '#08262d');
  c.fillStyle = gradient;
  c.beginPath();
  c.arc(0, 0, 742, 0, tau);
  c.fill();
  function ring(r, color, width = 1.5) {
    c.lineWidth = width; c.strokeStyle = color;
    c.beginPath(); c.arc(0, 0, r, 0, tau); c.stroke();
  }
  ring(742, '#9db9ab88', 2);
  ring(734, '#97c4bc44');
  // A second, radial histogram on the rim shows activity outside the
  // busiest interval, without changing the species' polar coordinates.
  const maximum = Math.max(1, ...profile);
  ring(692, '#123f43', 66);
  ring(728, '#d4edd65c');
  for (const [slot, value] of profile.entries()) {
    if (!value) continue;
    const relative = Math.sqrt(value / maximum);
    const start = tau * slot / 96 - Math.PI / 2;
    const end = start + tau / 96;
    c.beginPath();
    c.arc(0, 0, 655, start+.003, end-.003);
    c.arc(0, 0, 657 + relative*66, end-.003, start+.003, true);
    c.closePath();
    c.fillStyle = value === maximum ? '#ffbd64' : 'rgba(151,236,208,' + (.34+.56*relative) + ')';
    c.fill();
  }
  ring(645, '#c3eee391', 2);
  for (let d = 1; d < dayCount; d++) {
    const major = d % Math.max(1, Math.round(dayCount / 4)) === 0;
    ring(645 * d / dayCount, major ? '#93c9c391' : '#8bbdb83b', major ? 2 : 1);
  }
  for (let i = 0; i < 96; i++) {
    c.save();
    c.rotate(tau * i / 96);
    const major = i % 12 === 0;
    if (i % 4 === 0) {
      c.strokeStyle = major ? '#acd5ca64' : '#a7d7c933';
      c.lineWidth = 1.7; c.setLineDash([6, 10]);
      c.beginPath(); c.moveTo(0, -14); c.lineTo(0, -645); c.stroke();
      c.setLineDash([]);
    }
    c.strokeStyle = major ? '#ffdd9e' : '#c8f7ed9c';
    c.lineWidth = major ? 3.5 : 2;
    c.beginPath(); c.moveTo(0, -753);
    c.lineTo(0, major ? -720 : i % 4 === 0 ? -731 : -740); c.stroke();
    c.restore();
  }
  ring(11, '#efdaa4', 2.5); ring(25, '#b5d4c98a');
  const texture = new T.CanvasTexture(face);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// Instanced glass droplets. Three-dimensional normals produce a rim and cold
// reflected sky, with a separate lower caustic on the underside.
function glass(T) {
  return new T.ShaderMaterial({
    vertexShader: `varying vec3 N;
      varying vec3 pigment;
      void main() {
        N = normalize(normalMatrix * normal);
        pigment = instanceColor;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.);
      }`,
    fragmentShader: `varying vec3 N;
      varying vec3 pigment;
      void main() {
        vec3 n = normalize(N);
        float edge = pow(1. - max(n.z,0.),1.65);
        float gleam = pow(max(dot(n,normalize(vec3(-.35,.56,.84))),0.),65.);
        float sun = max(dot(n,normalize(vec3(-.45,.85,.3))),0.);
        float bounce = pow(max(dot(n,normalize(vec3(.2,-.76,.52))),0.),6.);
        vec3 light = pigment * (.46 + .8 * sun + .6 * bounce) + vec3(.055, .074, .06) * sun;
        light += (.67 * edge + .94 * gleam) * vec3(1., .99, .92);
        gl_FragColor = vec4(light,1.);
        #include <colorspace_fragment>
      }`,
  });
}

// Some embedded browsers do not expose WebGL2. Retain the same 3D camera,
// coordinates, depth sorting and interactions using the CPU projection.
function drawProjected(c, w, h, dpr, dial, points, clockPoint) {
  c.setTransform(dpr,0,0,dpr,0,0);
  c.clearRect(0,0,w,h);
  const origin = clockPoint(0,0,w,h);
  const px = clockPoint(Math.PI/2,1,w,h), py = clockPoint(Math.PI,1,w,h);
  c.save();
  c.transform((px.x-origin.x)/645,(px.y-origin.y)/645,
              (py.x-origin.x)/645,(py.y-origin.y)/645,origin.x,origin.y);
  c.drawImage(dial,-768,-768);
  c.restore();
  c.strokeStyle = '#91ded67a';
  for (const p of points) {
    c.beginPath();
    c.moveTo(p.bottom.x,p.bottom.y);
    c.lineTo(p.x,p.y);
    c.stroke();
  }
  for (const {x,y,r,highlight,over} of [...points].sort((a,b) => b.z-a.z)) {
    const hot = highlight || over;
    const color = c.createRadialGradient(x-r*.28, y-r*.45, 0, x,y,r);
    color.addColorStop(0,'#f3fff8');
    color.addColorStop(.22,hot ? '#ffe8ae' : '#99f9de');
    color.addColorStop(.8,hot ? '#efa032' : '#3b9b98');
    color.addColorStop(1,hot ? '#fff4cc' : '#81cfc5');
    c.fillStyle = color;
    c.beginPath(); c.arc(x,y,r,0,tau); c.fill();
  }
}

function space(T, root, rows, dayCount) {
  const canvas = document.createElement('canvas');
  let renderer;
  const context = canvas.getContext('webgl2', {alpha:true, antialias:true, powerPreference:'low-power'});
  if (context) renderer = new T.WebGLRenderer({canvas, context, alpha:true});
  const projected = renderer ? null : canvas.getContext('2d');
  canvas.setAttribute('aria-hidden', 'true');
  root.prepend(canvas);
  const world = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, .1, 16);
  const totals = Array.from({length: 96}, (_, i) => rows.reduce((sum, row) => sum + row.slots[i], 0));
  let profile = totals;
  let face = dialTexture(T, dayCount, profile);
  const floor = new T.Mesh(new T.PlaneGeometry(1536/645, 1536/645),
    new T.MeshBasicMaterial({map: face, transparent: true, depthWrite: false}));
  floor.rotation.x = -Math.PI / 2;
  floor.renderOrder = -2;
  world.add(floor);
  const pearls = new T.InstancedMesh(new T.SphereGeometry(1, 28, 18), glass(T), rows.length);
  pearls.frustumCulled = false;
  world.add(pearls);
  const matrix = new T.Matrix4();
  const pin = new T.Color('#ffb34f'), mint = new T.Color('#6de0c1'), blue = new T.Color('#5ca7d3');
  const stems = [], vertexColors = [];
  const balls = rows.map(row => {
    const pos = new T.Vector3(...flockPosition(row, dayCount, rows[0].total));
    const color = blue.clone().lerp(mint, pos.y/.69);
    stems.push(pos.x, .001, pos.z, pos.x, pos.y, pos.z);
    vertexColors.push(.043,.12,.109, color.r, color.g, color.b);
    return {row, pos, color};
  });
  const lines = new T.BufferGeometry();
  lines.setAttribute('position', new T.Float32BufferAttribute(stems, 3));
  lines.setAttribute('color', new T.Float32BufferAttribute(vertexColors, 3));
  const shadows = new T.LineSegments(lines, new T.LineBasicMaterial({vertexColors:true, transparent:true, opacity:.79}));
  world.add(shadows);

  const proj = (point, width, height) => {
    const p = point.clone().project(camera);
    return {x: (p.x + 1) * width / 2, y: (1 - p.y) * height / 2, z: p.z};
  };
  const clockPoint = (angle, radius, w, h) => proj(new T.Vector3(Math.sin(angle) * radius, 0, -Math.cos(angle) * radius), w, h);
  return {
    canvas, clockPoint,
    render(w, h, dpr, orientation, chosen, hover) {
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        if (renderer) {
          renderer.setPixelRatio(dpr);
          renderer.setSize(w, h, false);
        } else {
          canvas.width = Math.floor(w*dpr);
          canvas.height = Math.floor(h*dpr);
        }
      }
      const {angle, tilt, scale} = orientation;
      camera.position.set(Math.sin(angle) * Math.cos(tilt), Math.sin(tilt), Math.cos(angle) * Math.cos(tilt)).multiplyScalar(5);
      camera.lookAt(0, 0, 0);
      const next = rows.find(row => row.bird === chosen)?.slots || totals;
      if (profile !== next) {
        profile = next;
        face.dispose();
        face = dialTexture(T, dayCount, profile);
        floor.material.map = face;
      }
      const rim = 1.25;
      const bottom = -rim * Math.sin(tilt);
      const top = Math.max(-bottom, ...balls.map(({pos}) =>
        pos.y * Math.cos(tilt) - (pos.x * Math.sin(angle) + pos.z * Math.cos(angle)) * Math.sin(tilt)));
      const span = top - bottom + .13;
      const unit = scale * Math.min((w - (w < 560 ? 42 : 62)) / (2*rim), (h - 50) / span);
      const centre = (top + bottom + .13) / 2;
      camera.left = -w / (2*unit); camera.right = -camera.left;
      camera.top = h / (2*unit) + centre; camera.bottom = -h / (2*unit) + centre;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      const points = balls.map(({row, pos, color}, i) => {
        const highlight = chosen === row.bird, over = row.bird === hover;
        const r = clamp((.014 + pos.y*.029) * unit, 4, 15) + (highlight ? 2.5 : over ? 1.5 : 0);
        matrix.makeScale(r/unit, r/unit, r/unit).setPosition(pos);
        pearls.setMatrixAt(i, matrix);
        pearls.setColorAt(i, highlight || over ? pin : color);
        const bottom = proj(new T.Vector3(pos.x, 0, pos.z), w, h);
        return {row, r, highlight, over, bottom, ...proj(pos,w,h)};
      });
      pearls.instanceMatrix.needsUpdate = true;
      pearls.instanceColor.needsUpdate = true;
      if (renderer) renderer.render(world, camera);
      else drawProjected(projected,w,h,dpr,face.image,points,clockPoint);
      return points;
    },
    dispose() {
      for (const mesh of [floor, pearls, shadows]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      pearls.dispose();
      face.dispose();
      renderer?.dispose();
    }
  };
}

function annotate(c, w, h, points, clockPoint, dayCount) {
  c.clearRect(0,0,w,h);
  const mobile = w < 560;
  const badges = [], reserved = [{x: w - 172, y: h - 54, w: 172, h: 54}];
  const blocked = rect => rect.x < 6 || rect.y < 8 || rect.x + rect.w > w - 6 || rect.y + rect.h > h - 8 ||
    reserved.some(b => rect.x < b.x + b.w + 7 && rect.x + rect.w + 7 > b.x &&
      rect.y < b.y + b.h + 4 && rect.y + rect.h + 4 > b.y);
  function stroke(path, color, width = 1) {
    c.strokeStyle = color; c.lineWidth = width;
    c.beginPath(); path.forEach(({x, y}) => c.lineTo(x, y)); c.stroke();
  }
  function circle({x,y}, r, color, width = 1) {
    c.strokeStyle = color; c.lineWidth = width;
    c.beginPath(); c.arc(x, y, r, 0, tau); c.stroke();
  }
  // Small contact marks pin each sphere to the day rings. The radial rule
  // and the orange drop line identify the selected observation through depth.
  for (const p of points) {
    const hot = p.highlight || p.over;
    const {x,y,r} = p;
    const glow = c.createRadialGradient(x,y,r,x,y,r * (hot ? 3.8 : 2.6));
    const tint = hot ? '255,188,97' : '126,255,224';
    glow.addColorStop(0, `rgba(${tint},${hot ? .4 : .14})`);
    glow.addColorStop(1, `rgba(${tint},0)`);
    c.fillStyle = glow;
    c.fillRect(x - 4*r, y - 4*r, 8*r, 8*r);
    circle(p.bottom, 2.1, '#8fdfcb80');
    if (hot) {
      const q = (p.row.peak + .5) / 96;
      stroke([clockPoint(0,0,w,h), p.bottom, clockPoint(tau*q,1.07,w,h)], '#ffcf7c94', 1.5);
      stroke([p.bottom, {x, y: y+r}], '#ffd48b', 1.5);
      circle(p.bottom, 4, '#ffe2a4');
      circle(p, r+4, '#ffe4ab', 1.4);
    }
  }
  c.font = '500 11px ui-monospace, monospace';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  for (let hour = 0; hour < 24; hour += mobile ? 6 : 3) {
    const {x,y} = clockPoint(tau*hour/24,1.24,w,h);
    const rect = {x:x-(mobile ? 10 : 19), y:y-8, w:mobile ? 20 : 38, h:16};
    if (blocked(rect) || points.some(p => Math.abs(p.x-x)<24 && Math.abs(p.y-y)<16)) continue;
    c.fillStyle = hour % 6 ? '#aac8c5' : '#f4e4bf';
    c.fillText(mobile ? clock(hour*4).slice(0,2) : clock(hour*4),x,y);
    reserved.push(rect);
  }
  for (const d of [Math.round(dayCount/2), dayCount]) {
    const {x,y} = clockPoint(0, d/dayCount, w,h);
    const rect = {x:x-26,y:y-7,w:52,h:14};
    if (blocked(rect) || mobile && d === dayCount || points.some(p => Math.abs(p.x-x)<30 && Math.abs(p.y-y)<12)) continue;
    reserved.push(rect);
    c.fillStyle = '#0d3034';
    c.fillRect(rect.x, rect.y, rect.w, rect.h);
    c.fillStyle = '#c2d7d0';
    c.fillText(`${d} ${d === 1 ? 'day' : 'days'}`, x, y);
  }
  const priority = p => p.over ? 2 : p.highlight ? 1 : 0;
  const ordered = [...points].sort((a,b) => priority(b) - priority(a) || b.row.total - a.row.total);
  const highlighted = ordered.find(p => p.over || p.highlight);
  c.textAlign = 'left';
  let limit = mobile ? 4 : w < 810 ? 7 : 9;
  for (const p of ordered) {
    if (limit === 0) break;
    if (p.x < 0 || p.y < 0 || p.x > w || p.y > h) continue;
    const hot = p === highlighted;
    const font = `${hot ? '600' : '500'} ${mobile ? 11 : 12}px -apple-system, BlinkMacSystemFont, sans-serif`;
    c.font = font;
    const title = p.row.bird;
    const details = stats(p.row);
    let width = c.measureText(title).width;
    c.font = '11px -apple-system, BlinkMacSystemFont, sans-serif';
    if (hot) width = Math.max(width, c.measureText(details).width);
    const rw = Math.ceil(width) + (hot ? 22 : 12), rh = hot ? 45 : 22;
    const side = p.x < w*.5 ? -1 : 1;
    let chosen = null;
    for (const dist of (mobile ? [16, 36, 65] : [27, 56, 94, 130])) {
      for (const dir of [side, -side]) {
        for (const dy of [-.5, -.95, .35, .8, 0, -1.5, 1.5]) {
          const rect = {x:p.x + dir*(dist+p.r) - (dir < 0 ? rw : 0), y:p.y+dy*dist-rh/2, w:rw, h:rh};
          if (blocked(rect)) continue;
          if (points.some(b => b.x+b.r+2 > rect.x && b.x-b.r-2 < rect.x+rw &&
            b.y+b.r+2 > rect.y && b.y-b.r-2 < rect.y+rh)) continue;
          chosen = rect;
          break;
        }
        if (chosen) break;
      }
      if (chosen) break;
    }
    if (!chosen && hot) {
      chosen = {x: clamp(p.x-rw/2,8,w-rw-8),y:p.y<h/2 ? h-109 : 9,w:rw,h:rh};
    }
    if (!chosen) continue;
    reserved.push(chosen);
    badges.push({...chosen, point:p});
    limit--;
    const {x,y} = chosen;
    const target = {x:clamp(p.x,x,x+rw), y:y+rh/2};
    const angle = Math.atan2(target.y-p.y,target.x-p.x);
    const origin = {x:p.x+Math.cos(angle)*(p.r+3), y:p.y+Math.sin(angle)*(p.r+3)};
    stroke([origin,target], hot ? '#ffcf82cc' : '#a3e8d0a6');
    c.beginPath(); c.roundRect(x,y,rw,rh,5);
    c.fillStyle = hot ? '#ffdfa5' : '#081f26bc'; c.fill();
    c.font = font;
    c.fillStyle = hot ? '#183632' : '#e2efe6';
    c.fillText(title, x+(hot ? 11 : 6), y+(hot ? 14 : 11));
    if (hot) {
      c.fillStyle = '#304941'; c.font = '11px -apple-system, BlinkMacSystemFont, sans-serif';
      c.fillText(details,x+11,y+31);
    }
  }
  return badges;
}

function mountSpeciesList(root, rows, selected, onPick) {
  const list = document.createElement('section');
  list.className = 'bf-flock-list';
  const intro = document.createElement('p');
  intro.textContent = rows.length ? 'Species by detections · peak time across all dates' : 'No supported detections in this period.';
  list.append(intro);
  for (const row of rows) {
    const button = document.createElement('button');
    button.type = 'button';
    const name = document.createElement('strong'), description = document.createElement('small');
    name.textContent = row.bird;
    description.textContent = stats(row);
    button.append(name,description);
    button.onclick = () => { select(row.bird); onPick(pick(row)); };
    list.append(button);
  }
  function select(bird) {
    list.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(rows[i].bird === bird)));
  }
  root.replaceChildren(list);
  select(selected);
  return {select, reset: () => list.scrollTop = 0, zoom() {}, dispose: () => root.remove()};
}

export async function mountFlock(host, days, {bird = '', onPick, onError}) {
  const root = document.createElement('div');
  root.className = 'bf-flock';
  host.append(root);
  const rows = flockData(days);
  if (!rows.length) return mountSpeciesList(root,rows,bird,onPick);
  const ui = document.createElement('canvas');
  ui.className = 'bf-flock-ui';
  ui.setAttribute('role','group');
  ui.setAttribute('aria-label','Species clock. Drag to orbit. Use arrow keys to select a species by total detections.');
  ui.tabIndex = 0;
  root.append(ui);
  const c = ui.getContext('2d');
  let scene;
  try {
    const T = await import('./vendor/three.module.min.js');
    if (!root.isConnected) return {dispose() {}, select() {}, reset() {}, zoom() {}};
    scene = space(T, root, rows, days.length);
  } catch {
    return mountSpeciesList(root, rows, bird, onPick);
  }

  const resetView = () => ({angle:0, tilt: root.clientWidth < 560 ? .78 : .44, scale:1});
  let pristine = true;
  let orientation = resetView();
  let points = [], badges = [], drag, hover, frame = 0, disposed = false, list;
  function paint() {
    frame = 0;
    if (disposed || list) return;
    const w = root.clientWidth, h = root.clientHeight;
    if (w < 50 || h < 60) return;
    if (pristine) orientation = resetView();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = [Math.round(w*dpr), Math.round(h*dpr)];
    if (ui.width !== size[0] || ui.height !== size[1]) [ui.width, ui.height] = size;
    c.setTransform(dpr,0,0,dpr,0,0);
    points = scene.render(w,h,dpr,orientation,bird,hover);
    badges = annotate(c,w,h,points,scene.clockPoint,days.length);
  }
  function schedule() {
    if (!frame && !disposed && !list) frame = requestAnimationFrame(paint);
  }
  function choose(row) {
    if (!row) return;
    bird = row.bird;
    hover = null;
    schedule();
    onPick(pick(row));
  }
  function hit(event, cycle = false) {
    const {offsetX:x,offsetY:y} = event;
    const badge = badges.find(b => b.x <= x && x < b.x+b.w && b.y <= y && y < b.y+b.h);
    if (badge) return badge.point.row;
    const touch = event.pointerType === 'touch';
    const hits = points.map(p => ({...p, d:Math.hypot(p.x-x,p.y-y)}))
      .filter(p => p.d < Math.max(touch ? 20 : 9, p.r+3))
      .sort((a,b) => a.d - b.d || a.z - b.z);
    if (cycle && hits.length > 1) {
      const stacked = hits.filter(p => Math.hypot(p.x-hits[0].x,p.y-hits[0].y) < 4);
      const current = stacked.findIndex(p => p.row.bird === bird);
      return stacked[(current + 1) % stacked.length].row;
    }
    return hits[0]?.row;
  }
  ui.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    ui.setPointerCapture(e.pointerId);
    drag = {x:e.clientX, y:e.clientY, ...orientation, id:e.pointerId};
  };
  ui.onpointermove = e => {
    if (drag?.id === e.pointerId) {
      const dx = e.clientX-drag.x, dy = e.clientY-drag.y;
      if (Math.hypot(dx,dy) < 5 && !drag.moved) return;
      drag.moved = true;
      pristine = false;
      ui.style.cursor = 'grabbing';
      orientation.angle = drag.angle - dx*.009;
      orientation.tilt = clamp(drag.tilt + dy*.005,.13,1.43);
      hover = null;
      schedule();
    } else if (!drag && e.pointerType === 'mouse') {
      const overBadge = badges.some(b => b.x <= e.offsetX && e.offsetX < b.x+b.w &&
        b.y <= e.offsetY && e.offsetY < b.y+b.h);
      const row = hit(e);
      ui.style.cursor = row ? 'pointer' : 'grab';
      if (!overBadge && hover !== row?.bird) { hover = row?.bird; schedule(); }
    }
  };
  ui.onpointerup = e => {
    if (drag?.id !== e.pointerId) return;
    if (!drag.moved) choose(hit(e,true));
    drag = null; ui.style.cursor = 'grab';
  };
  ui.onpointercancel = ui.onlostpointercapture = () => { drag = null; };
  ui.onpointerleave = () => { hover = null; schedule(); };
  ui.onkeydown = e => {
    let i = rows.findIndex(r => r.bird === bird);
    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = rows.length - 1;
    else i = i < 0 ? 0 : (i + (['ArrowLeft','ArrowUp'].includes(e.key) ? -1 : 1) + rows.length) % rows.length;
    choose(rows[i]);
  };
  const observer = new ResizeObserver(schedule);
  function release() {
    observer.disconnect();
    cancelAnimationFrame(frame);
    if (scene) scene.dispose();
    scene = null;
  }
  scene.canvas.addEventListener('webglcontextlost', () => {
    if (disposed) return;
    release();
    list = mountSpeciesList(root, rows, bird, onPick);
  }, {once:true});
  try {
    observer.observe(root);
    paint();
  } catch (error) {
    release();
    if (onError) onError(error);
    return mountSpeciesList(root,rows,bird,onPick);
  }
  return {
    select(name) { bird = name; hover = null; list?.select(name); schedule(); },
    reset() { pristine = true; orientation = resetView(); list?.reset(); schedule(); },
    zoom(factor) { pristine = false; orientation.scale = clamp(orientation.scale*factor,.65,2.6); schedule(); },
    dispose() { disposed = true; release(); root.remove(); },
  };
}
