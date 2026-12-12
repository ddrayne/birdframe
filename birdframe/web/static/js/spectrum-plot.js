// The same FFT cells, clipping and palette drive both projections.
const floor = -58;
const colours = [
  [9, 35, 41], [16, 59, 70], [21, 106, 105], [68, 171, 145],
  [171, 223, 176], [244, 224, 152], [251, 159, 91], [255, 244, 195],
];
const ramp = Array.from({length: 256}, (_, j) => {
  const x = j * (colours.length - 1) / 255;
  const i = Math.min(Math.floor(x), colours.length - 2);
  return colours[i].map((v, c) => (v + (colours[i + 1][c] - v) * (x - i)) / 255);
});
const level = db => Math.min(1, Math.max(0, 1 - db / floor));
const clamp = (n, max) => Math.min(max, Math.max(0, n));
const span = (n, size) => n / Math.max(1, size - 1);
const labels = (start, end, count) => Array.from({length: count}, (_, i) => start + (end - start) * i / (count - 1));
const tick = (name, x, y) => '<span style="left:' + x + 'px;top:' + y + 'px">' + name + '</span>';
const frequency = f => Number((f / 1000).toFixed(2)) + ' kHz';
const seconds = t => Number(t.toFixed(2)) + ' s';

export function topView(canvas, axis, data) {
  const ctx = canvas.getContext('2d');
  const texture = document.createElement('canvas');
  const {width, height, low, high} = data;
  texture.width = width;
  texture.height = height;
  const paint = texture.getContext('2d');
  const pixels = paint.createImageData(width, height);
  for (let f = 0; f < height; f++) {
    for (let t = 0; t < width; t++) {
      const i = 4 * ((height - 1 - f) * width + t);
      const rgb = ramp[Math.round(255 * level(data.db[f * width + t]))];
      for (let c = 0; c < 3; c++) pixels.data[i + c] = 255 * rgb[c];
      pixels.data[i + 3] = 255;
    }
  }
  paint.putImageData(pixels, 0, 0);
  let w, h;
  const left = 58, top = 23;
  function layout() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = canvas.clientWidth * dpr;
    canvas.height = canvas.clientHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, left * dpr, top * dpr);
    w = Math.max(1, canvas.clientWidth - left - 22);
    h = Math.max(1, canvas.clientHeight - top - 39);
    axis.innerHTML = labels(0, 1, w < 400 ? 4 : 7).map(x => tick(seconds(x * data.seconds), left + x * w, h + top + 19)).join('') +
      labels(0, 1, 6).map(y => tick(frequency(low + (high - low) * y), 29, top + h * (1 - y))).join('');
  }
  function draw(time, point) {
    ctx.drawImage(texture, 0, 0, w, h);
    ctx.fillStyle = '#ffdc99';
    ctx.fillRect(Math.min(time * w, w - 1), 0, 1.5, h);
    if (point) {
      ctx.strokeStyle = '#fff9dc';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc((point.col + .5) * w / width, (1 - (point.row + .5) / height) * h, 5, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }
  function pick(x, y) {
    const t = (x - left) / w, f = 1 - (y - top) / h;
    if (t < 0 || t > 1 || f < 0 || f > 1) return null;
    return data.read(clamp(Math.floor(t * width), width - 1), clamp(Math.floor(f * height), height - 1));
  }
  return {layout, draw, pick, dispose() {}};
}

export function relief(T, canvas, axis, data, onLost) {
  const gl = canvas.getContext('webgl2', {alpha: true, antialias: true});
  if (!gl) throw Error('3D rendering unavailable');
  const renderer = new T.WebGLRenderer({canvas, context: gl, alpha: true, antialias: true});
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  const ray = new T.Raycaster();
  const {width, height, low, high} = data;
  const geometry = new T.PlaneGeometry(10, 6, width - 1, height - 1);
  const positions = geometry.attributes.position;
  const rgb = new Float32Array(data.db.length * 3);
  const y = 2.8;
  for (let i = 0; i < data.db.length; i++) {
    const strength = level(data.db[i]);
    const x = i % width, f = Math.floor(i / width);
    positions.setXYZ(i, span(x, width) * 10 - 5, y * strength, span(f, height) * 6 - 3);
    rgb.set(ramp[Math.round(255 * strength)], 3 * i);
  }
  geometry.setAttribute('ink', new T.BufferAttribute(rgb, 3));
  // Lambertian relief, fine contours every ten dB, and a live scan line. The
  // FFT magnitude alone sets the elevation. Lighting never changes the mesh.
  const material = new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: {cursor: {value: -5}},
    vertexShader: `
      attribute vec3 ink;
      varying vec3 shade, world;
      void main() {
        world = position;
        shade = ink;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec3 shade, world;
      uniform float cursor;
      void main() {
        vec3 n = normalize(cross(dFdx(world), dFdy(world)));
        float lit = dot(n, normalize(vec3(-.55,.82,.2)));
        float strip = world.y / 2.8 * 5.8;
        float edge = abs(fract(strip + .5) - .5);
        float contour = 1. - smoothstep(.0, .013 + min(.07, fwidth(strip) * .18), edge);
        vec3 color = shade * (.81 + .29 * lit) + vec3(.08,.17,.13) * contour * smoothstep(.07,.15,strip);
        float dx = abs(world.x - cursor);
        color += vec3(.18,.09,.02) * exp(-12. * dx);
        gl_FragColor = vec4(mix(color, vec3(1.,.90,.58), 1. - smoothstep(.009,.025,dx)), 1.);
      }`,
  });
  const mesh = new T.Mesh(geometry, material);
  scene.add(mesh);
  // Extend only the four boundaries to the grid so high-amplitude edges
  // meet their axes. Keep the side faces out of the hit-test surface.
  const edge = [];
  for (let i = 0; i < width; i++) edge.push(i);
  for (let j = 1; j < height; j++) edge.push((j+1)*width - 1);
  for (let i = width - 2; i >= 0; i--) edge.push((height-1)*width + i);
  for (let j = height - 2; j >= 0; j--) edge.push(j * width);
  const rim = new T.PlaneGeometry(1, 1, edge.length - 1, 1);
  const rimInk = new Float32Array(6 * edge.length);
  edge.forEach((index, i) => {
    const x = positions.getX(index), z = positions.getZ(index);
    rim.attributes.position.setXYZ(i, x, positions.getY(index), z);
    rim.attributes.position.setXYZ(i + edge.length, x, 0, z);
    for (let c = 0; c < 3; c++) rimInk[3*i+c] = .53 * rgb[3*index+c];
    rimInk.set([.02, .12, .16], 3 * (i + edge.length));
  });
  rim.setAttribute('ink', new T.BufferAttribute(rimInk, 3));
  scene.add(new T.Mesh(rim, material));
  const grid = [];
  for (const x of labels(-5, 5, 7)) grid.push(x, -.04, -3, x, -.04, 3.12);
  for (const z of labels(-3, 3, 6)) grid.push(-5.12, -.04, z, 5, -.04, z);
  const frame = new T.BufferGeometry();
  frame.setAttribute('position', new T.Float32BufferAttribute(grid, 3));
  scene.add(new T.LineSegments(frame, new T.LineBasicMaterial({color: 0x82c2b3})));
  const scan = new T.Mesh(new T.PlaneGeometry(6, y),
    new T.MeshBasicMaterial({color: 0xffdb8d, transparent: true, opacity: .11, side: T.DoubleSide, depthWrite: false}));
  scan.rotation.y = Math.PI / 2;
  scan.position.y = y / 2;
  scene.add(scan);
  const mark = new T.Mesh(new T.SphereGeometry(.057, 14, 10), new T.MeshBasicMaterial({color: 0xffefb9, depthTest: false}));
  mark.renderOrder = 3;
  scene.add(mark);
  let yaw = -.40, pitch = .68;
  function project(x, y, z) {
    const p = new T.Vector3(x, y, z).project(camera);
    return [(1 + p.x) * canvas.clientWidth / 2, (1 - p.y) * canvas.clientHeight / 2];
  }
  function layout() {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    const small = w < 540;
    if (renderer.domElement.width !== Math.floor(w * renderer.getPixelRatio()) ||
        renderer.domElement.height !== Math.floor(h * renderer.getPixelRatio())) {
      renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
    }
    camera.position.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(23);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    // Fit the actual peaks, not a tall empty bounding box, after every orbit.
    const transform = camera.matrixWorldInverse.elements;
    const size = (i) => Math.abs(transform[i]) * 5 + Math.abs(transform[i+8]) * 3;
    const bottom = -size(1);
    let top = 0;
    for (let i = 0; i < positions.count; i++) {
      top = Math.max(top, transform[1] * positions.getX(i) +
        transform[5] * positions.getY(i) + transform[9] * positions.getZ(i));
    }
    const factor = Math.max(size(0) * 2 / Math.max(1,w - (small ? 96 : 122)),
      (top-bottom) / Math.max(1,h - 66));
    const middle = .5 * (top + bottom);
    camera.left = -w * factor / 2;
    camera.right = -camera.left;
    camera.top = middle + h * factor / 2;
    camera.bottom = middle - h * factor / 2;
    camera.updateProjectionMatrix();
    const side = yaw < 0 ? -1 : 1;
    axis.innerHTML = labels(0, 1, small ? 4 : 7).map(t => {
      const [x, y] = project(t * 10 - 5, 0, 3.12);
      return tick(seconds(t * data.seconds), x, y + 16);
    }).join('') + labels(0, 1, small ? 3 : 6).map(f => {
      const [x, y] = project(side * 5.12, 0, f * 6 - 3);
      return tick(frequency(low + f * (high - low)), x + side * (small ? (f === .5 ? 26 : 21) : 28), y - 3);
    }).join('');
  }
  function rotate(dx, dy, reset = false) {
    yaw = reset ? -.4 : clamp(yaw + dx + 1.12, 2.24) - 1.12;
    pitch = reset ? .68 : clamp(pitch + dy - .2, 1.24) + .2;
    layout();
  }
  function draw(time, point) {
    material.uniforms.cursor.value = scan.position.x = time * 10 - 5;
    mark.visible = !!point;
    if (point) mark.position.fromBufferAttribute(positions, point.col + point.row * width);
    renderer.render(scene, camera);
  }
  function pick(x, y) {
    ray.setFromCamera(new T.Vector2(2 * x / canvas.clientWidth - 1, 1 - 2 * y / canvas.clientHeight), camera);
    const hit = ray.intersectObject(mesh, false)[0];
    if (!hit) return null;
    return data.read(clamp(Math.round((hit.point.x + 5) / 10 * (width - 1)), width-1),
      clamp(Math.round((hit.point.z + 3) / 6 * (height - 1)), height-1));
  }
  canvas.addEventListener('webglcontextlost', onLost);
  function dispose() {
    canvas.removeEventListener('webglcontextlost', onLost);
    for (const object of scene.children) object.geometry.dispose();
    for (const mat of new Set(scene.children.map(o => o.material))) mat.dispose();
    renderer.dispose();
    if (!gl.isContextLost()) renderer.forceContextLoss();
  }
  return {layout, pick, rotate, draw, dispose};
}
