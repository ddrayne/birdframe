import {analyse, surface} from './spectrum-data.js';
import {topView, relief} from './spectrum-plot.js';

const panel = `
  <header class="spectrum-head">
    <div><small>Saved recording · Spectrogram</small><h2 id="spectrum-title"></h2></div>
    <button type="button" class="spectrum-close" aria-label="Close spectrogram" autofocus>×</button>
  </header>
  <div class="spectrum-tools">
    <label><span>Frequency</span>
      <select aria-label="Frequency range">
        <option value="500">0.5 – 8 kHz</option>
        <option value="0">0 – 8 kHz</option>
        <option value="2000">2 – 8 kHz</option>
      </select>
    </label>
    <button type="button" class="spectrum-mode">Top view</button>
    <button type="button" class="spectrum-reset">Reset</button>
    <div class="spectrum-scale" aria-label="Level relative to the strongest frequency in this range">−58 dB <i></i> 0 dB</div>
  </div>
  <div class="spectrum-chart" tabindex="0" role="group" aria-label="Clip spectrum" aria-describedby="spectrum-guide">
    <div class="spectrum-ticks" aria-hidden="true"></div>
  </div>
  <div class="spectrum-info">
    <div class="spectrum-readout"></div>
    <div id="spectrum-guide"></div>
  </div>
  <div class="spectrum-transport">
    <button type="button" class="spectrum-play">Play</button>
    <output></output>
    <input type="range" aria-label="Spectrogram playback position" min="0" step="0.01" value="0">
    <span></span>
  </div>
  <p class="spectrum-note"></p>`;

const stamp = seconds => seconds.toFixed(2) + ' s';
const band = hz => (hz / 1000).toFixed(2) + ' kHz';

export function openSpectrum(clip, title, togglePlayback) {
  if (clip.events.signal.aborted || !clip.buffer || clip.failed) return;
  const dialog = document.createElement('dialog');
  const {audio} = clip;
  dialog.className = 'spectrum-window';
  dialog.setAttribute('aria-labelledby', 'spectrum-title');
  dialog.innerHTML = panel;
  const find = selector => dialog.querySelector(selector);
  find('h2').textContent = title;
  const chart = find('.spectrum-chart'), ticks = find('.spectrum-ticks');
  const range = find('select'), mode = find('.spectrum-mode'), reset = find('.spectrum-reset');
  const readout = find('.spectrum-readout'), guide = find('#spectrum-guide');
  const time = find('output'), seek = find('input'), play = find('.spectrum-play');
  document.body.append(dialog);
  dialog.showModal();
  const events = new AbortController();
  const options = {signal: events.signal};
  const duration = Number.isFinite(audio.duration) ? audio.duration : clip.buffer.duration;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  seek.max = duration;
  find('.spectrum-transport span').textContent = stamp(duration);
  let engine, data, chartView, canvas, mark, dragging, frame, drawTime = 0;
  let phase = 0, flat = false, useFallback = false;
  function transport() {
    play.textContent = audio.ended ? 'Replay' : audio.paused ? 'Play' : 'Pause';
    time.textContent = stamp(audio.currentTime);
    seek.value = audio.currentTime;
    seek.setAttribute('aria-valuetext', time.textContent + ' of ' + stamp(duration));
  }
  function paint() {
    if (!dialog.open) return;
    transport();
    if (!data || !chartView) return;
    const fraction = Math.min(1, audio.currentTime / duration);
    const point = mark || data.read(Math.min(data.width - 1, Math.floor(fraction * data.width)));
    const info = !Number.isFinite(point.db) ? 'No signal' :
      band(point.hz) + '  ·  ' + (point.db < -58 ? 'below −58 dB' : point.db.toFixed(1) + ' dB');
    const caption = (mark ? 'Point' : 'Peak') + '  ·  ' + stamp(point.time) + '  ·  ' + info;
    if (readout.textContent !== caption) readout.textContent = caption;
    chartView.draw(fraction, mark);
  }
  function animate(now) {
    frame = 0;
    if (!dialog.open || audio.paused || audio.ended || motion.matches) return;
    if (now - drawTime > 32) { paint(); drawTime = now; }
    frame = requestAnimationFrame(animate);
  }
  function sync() {
    paint();
    if (!frame && !audio.paused && !motion.matches) frame = requestAnimationFrame(animate);
  }
  function layout() {
    if (!dialog.open || !chartView) return;
    chartView.layout();
    paint();
  }
  function lose3D() {
    if (!dialog.open) return;
    useFallback = true;
    show(true);
  }
  async function show(plan) {
    const run = ++phase;
    flat = plan;
    chartView?.dispose();
    chartView = mark = dragging = null;
    canvas?.remove();
    canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    chart.prepend(canvas);
    ticks.replaceChildren();
    mode.disabled = reset.disabled = true;
    guide.textContent = 'Analysing this recording…';
    if (!engine) engine = analyse(clip.buffer);
    data = surface(engine, Number(range.value));
    if (data.width < 2) useFallback = true;
    if (!plan && !useFallback) {
      try {
        const T = await import('./vendor/three.module.min.js');
        if (!dialog.open || run !== phase) return;
        chartView = relief(T, canvas, ticks, data, lose3D);
      } catch {
        if (dialog.open && run === phase) lose3D();
        return;
      }
    }
    if (!chartView) {
      flat = true;
      chartView = topView(canvas, ticks, data);
    }
    dialog.classList.toggle('spectrum-flat', flat);
    mode.textContent = flat ? '3D view' : 'Top view';
    mode.disabled = useFallback;
    reset.disabled = flat;
    const prompt = useFallback ? '3D unavailable · Top view' : flat ? 'Top view' : 'Drag or use arrow keys to rotate';
    guide.textContent = prompt + ' · Tap to seek';
    find('.spectrum-note').textContent = (flat ? 'Colour shows' : 'Height and colour show') +
      ' each cell’s strongest signal relative to the peak in this range. The clip can include other birds and background noise.';
    layout();
  }
  const observe = new ResizeObserver(layout);
  observe.observe(chart);
  const close = () => dialog.close();
  motion.addEventListener('change', sync, options);
  dialog.addEventListener('close', () => {
    events.abort();
    cancelAnimationFrame(frame);
    observe.disconnect();
    chartView?.dispose();
    dialog.remove();
  }, {once: true});
  clip.events.signal.addEventListener('abort', close, options);
  for (const event of ['play','pause','ended','seeked','timeupdate','error']) audio.addEventListener(event, sync, options);
  play.onclick = togglePlayback;
  seek.oninput = () => {
    mark = null;
    audio.currentTime = Number(seek.value);
    sync();
  };
  mode.onclick = () => show(!flat);
  reset.onclick = () => {
    mark = null;
    chartView?.rotate?.(0, 0, true);
    paint();
  };
  range.onchange = () => show(flat);
  dialog.onclick = event => {
    if (event.target !== dialog || dragging) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) close();
  };
  find('.spectrum-close').onclick = close;
  chart.onkeydown = event => {
    const delta = {ArrowLeft: [-.08, 0], ArrowRight: [.08, 0], ArrowDown: [0,-.08], ArrowUp: [0,.08]}[event.key];
    if (delta && chartView?.rotate) {
      event.preventDefault();
      mark = null;
      chartView.rotate(...delta);
      paint();
    }
  };
  const inspect = event => {
    const bounds = canvas.getBoundingClientRect();
    return chartView?.pick(event.clientX - bounds.left, event.clientY - bounds.top);
  };
  chart.onpointerdown = event => {
    if (!chartView || event.button || !event.isPrimary) return;
    chart.setPointerCapture(event.pointerId);
    dragging = {x: event.clientX, y: event.clientY, moved: false, id: event.pointerId};
    mark = null;
  };
  chart.onpointermove = event => {
    if (!chartView || !event.isPrimary) return;
    if (dragging) {
      const dx = event.clientX - dragging.x, dy = event.clientY - dragging.y;
      if (!dragging.moved && Math.hypot(dx,dy) < 4) return;
      dragging = {x: event.clientX, y: event.clientY, moved: true, id: event.pointerId};
      if (flat) mark = inspect(event);
      else chartView.rotate(-dx * .006, dy * .006);
    } else if (event.pointerType === 'mouse') mark = inspect(event);
    paint();
  };
  chart.onpointerup = event => {
    if (!dragging || dragging.id !== event.pointerId) return;
    if (!dragging.moved || flat) {
      mark = inspect(event);
      if (mark) audio.currentTime = Math.min(duration, mark.time);
    }
    dragging = null;
    paint();
  };
  chart.onpointercancel = () => { dragging = null; };
  chart.onpointerleave = event => {
    if (!dragging && event.pointerType === 'mouse') { mark = null; paint(); }
  };
  show(false);
  sync();
}
