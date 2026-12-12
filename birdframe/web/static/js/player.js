const playIcon = '<path d="m9 5 11 7-11 7Z"/>';
const pauseIcon = '<path d="M8 5h3v14H8zm6 0h3v14h-3z"/>';
const replayIcon = '<path d="M5 10a7 7 0 1 1 1.5 7.4M5 5v5h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>';
const speakerIcon = '<path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10"/>';
const mutedIcon = '<path d="M4 9v6h4l5 4V5L8 9zm12 1 4 4m0-4-4 4"/>';
const clipButtons = '[data-audio]';
const waveWidth = 144;

function clock(seconds) {
  const whole = Math.floor(Math.max(0, seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

function clipSource(button) {
  try {
    const url = new URL(button.dataset.audio, document.baseURI);
    return ['http:', 'https:'].includes(url.protocol) ? url : null;
  } catch { return null; }
}

function waveform(buffer) {
  const bins = waveWidth / 2;
  const peaks = new Float32Array(bins);
  const channels = Array.from({length: buffer.numberOfChannels}, (_, channel) => buffer.getChannelData(channel));
  for (let bin = 0; bin < bins; bin++) {
    const start = Math.floor(bin * buffer.length / bins);
    const end = Math.floor((bin + 1) * buffer.length / bins);
    for (const samples of channels) {
      for (let i = start; i < end; i++) peaks[bin] = Math.max(peaks[bin], Math.abs(samples[i]));
    }
  }
  const largest = Math.max(...peaks) || 1;
  return Array.from(peaks, (peak, bin) => {
    const half = 1 + 13 * Math.sqrt(peak / largest);
    return `M${2 * bin + 1} ${(16 - half).toFixed(2)}V${(16 + half).toFixed(2)}`;
  }).join(' ');
}

export function initPlayer() {
  const dock = document.querySelector('#audioDock');
  if (!dock || dock.classList.contains('recording-player')) return;

  dock.classList.add('recording-player');
  dock.setAttribute('role', 'region');
  dock.setAttribute('aria-label', 'Recording player');
  dock.innerHTML = `
    <button type="button" class="recording-play" aria-label="Play recording">
      <svg viewBox="0 0 24 24" aria-hidden="true">${playIcon}</svg>
    </button>
    <div class="recording-copy">
      <strong class="recording-title"></strong>
      <small class="recording-meta"></small>
      <small class="recording-status" role="status"></small>
    </div>
    <div class="recording-timeline">
      <div class="recording-seek">
        <span class="recording-line" aria-hidden="true"></span>
        <svg class="recording-wave" viewBox="0 0 ${waveWidth} 32" preserveAspectRatio="none" aria-hidden="true">
          <defs><clipPath id="recording-wave-progress"><rect width="0" height="32"/></clipPath></defs>
          <path class="recording-wave-rest"/>
          <path class="recording-wave-played" clip-path="url(#recording-wave-progress)"/>
        </svg>
        <input class="recording-position" type="range" aria-label="Recording position" min="0" max="1" step="any" value="0" disabled>
      </div>
      <div class="recording-times" aria-hidden="true"><span>0:00</span><span>–:––</span></div>
    </div>
    <button type="button" class="recording-spectrum" aria-haspopup="dialog" aria-label="Open 3D spectrum" hidden>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m2 10 5-4 4 2 4-6 7 6M2 15l5-4 4 2 4-6 7 6M2 20l5-4 4 2 4-6 7 6"/></svg>
      <span>3D spectrum</span>
    </button>
    <div class="recording-volume">
      <button type="button" class="recording-mute" aria-label="Mute recording">
        <svg viewBox="0 0 24 24" aria-hidden="true">${speakerIcon}</svg>
      </button>
      <input class="recording-level" type="range" aria-label="Recording volume" min="0" max="1" step="0.05" value="1">
    </div>
    <button type="button" class="recording-close" aria-label="Close recording player">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10m0-10L7 17"/></svg>
    </button>`;

  const toggle = dock.querySelector('.recording-play');
  const spectrum = dock.querySelector('.recording-spectrum');
  const close = dock.querySelector('.recording-close');
  const title = dock.querySelector('.recording-title');
  const meta = dock.querySelector('.recording-meta');
  const message = dock.querySelector('.recording-status');
  const seek = dock.querySelector('.recording-position');
  const timeline = dock.querySelector('.recording-timeline');
  const waveClip = dock.querySelector('#recording-wave-progress rect');
  const wavePaths = dock.querySelectorAll('.recording-wave > path');
  const [playedTime, totalTime] = dock.querySelectorAll('.recording-times span');
  const volume = dock.querySelector('.recording-volume');
  const mute = dock.querySelector('.recording-mute');
  const level = dock.querySelector('.recording-level');
  const main = document.querySelector('#app');
  let active = null;

  function isPlaying(clip) {
    return clip && !clip.failed && !clip.audio.paused && !clip.audio.ended;
  }

  function updateInline(button) {
    const playing = Boolean(isPlaying(active) && clipSource(button)?.href === active.source.href);
    const verb = playing ? 'Pause' : 'Play';
    const mark = playing ? 'Ⅱ' : '▶';
    const label = button.classList.contains('listen-button') ? `${mark} ${verb}` : mark;
    button.classList.toggle('playing', playing);
    button.setAttribute('aria-label', `${verb} ${button.dataset.audioTitle || 'recording'}`);
    if (button.textContent !== label) button.textContent = label;
  }

  function reportStatus(text, failed = false) {
    message.textContent = text;
    meta.hidden = Boolean(text);
    dock.toggleAttribute('data-playback-error', failed);
  }

  function updatePosition() {
    const audio = active?.audio;
    const duration = Number.isFinite(audio?.duration) && audio.duration > 0 ? audio.duration : 0;
    const position = duration ? Math.min(audio.currentTime, duration) : 0;
    const fraction = duration ? position / duration : 0;
    seek.disabled = !duration || Boolean(active?.failed);
    seek.max = duration || 1;
    seek.value = position;
    seek.setAttribute('aria-valuetext', `${clock(position)} of ${clock(duration)}`);
    playedTime.textContent = clock(position);
    totalTime.textContent = duration ? clock(duration) : '–:––';
    timeline.style.setProperty('--recording-played', `${fraction * 100}%`);
    waveClip.setAttribute('width', fraction * waveWidth);
  }

  function updatePlayback() {
    const playing = isPlaying(active);
    const replay = Boolean(active?.failed || active?.audio.ended);
    toggle.querySelector('svg').innerHTML = playing ? pauseIcon : replay ? replayIcon : playIcon;
    toggle.setAttribute('aria-label', playing ? 'Pause recording' :
      active?.failed ? 'Retry recording' : replay ? 'Replay recording' : 'Play recording');
    document.querySelectorAll(clipButtons).forEach(updateInline);
  }

  function applyVolume(audio) {
    audio.volume = Number(level.value);
    audio.muted = level.dataset.muted === 'true';
    const muted = audio.muted || audio.volume === 0;
    mute.querySelector('svg').innerHTML = muted ? mutedIcon : speakerIcon;
    mute.setAttribute('aria-label', muted ? 'Unmute recording' : 'Mute recording');
    volume.style.setProperty('--recording-level', `${muted ? 0 : audio.volume * 100}%`);
  }

  function releaseClip() {
    const previous = active;
    active = null;
    if (!previous) return;
    previous.events.abort();
    spectrum.hidden = true;
    previous.audio.pause();
    previous.audio.removeAttribute('src');
    previous.audio.load();
  }

  function playbackError(clip) {
    if (active !== clip || clip.failed) return;
    clip.failed = true;
    spectrum.hidden = true;
    reportStatus('Could not play this recording.', true);
    updatePlayback();
    updatePosition();
  }

  function play(clip) {
    clip.audio.play().catch(error => {
      if (error.name !== 'AbortError') playbackError(clip);
    });
  }

  async function loadWaveform(clip) {
    const Decoder = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    // Reference recordings may be cross-origin or long. Their media element
    // can play directly without a second request or a CORS dependency.
    if (!Decoder || clip.source.origin !== location.origin ||
        !/^\/api\/(clip|species-clip)\//.test(clip.source.pathname)) return;
    try {
      const {signal} = clip.events;
      const response = await fetch(clip.source, {signal, cache: 'no-store'});
      if (!response.ok) return;
      const bytes = await response.arrayBuffer();
      const buffer = await new Decoder(1, 1, 16000).decodeAudioData(bytes);
      if (active !== clip || clip.failed) return;
      const path = waveform(buffer);
      clip.buffer = buffer;
      spectrum.hidden = false;
      wavePaths.forEach(element => element.setAttribute('d', path));
      timeline.setAttribute('data-waveform', '');
    } catch {
      // Playback and seeking still work if the sample cannot be decoded.
    }
  }

  function startClip(source, button) {
    releaseClip();
    const audio = new Audio();
    const events = new AbortController();
    const clip = {source, audio, events, button, failed: false};
    active = clip;

    dock.hidden = false;
    title.textContent = button.dataset.audioTitle || 'Bird recording';
    meta.textContent = button.dataset.audioMeta || 'Your window recording';
    timeline.removeAttribute('data-waveform');
    wavePaths.forEach(element => element.removeAttribute('d'));
    reportStatus('Loading recording…');
    applyVolume(audio);
    updatePosition();
    updatePlayback();

    const options = {signal: events.signal};
    ['timeupdate', 'durationchange', 'seeked'].forEach(event => {
      audio.addEventListener(event, updatePosition, options);
    });
    audio.addEventListener('loadedmetadata', () => loadWaveform(clip), {...options, once: true});
    audio.addEventListener('play', updatePlayback, options);
    audio.addEventListener('playing', () => reportStatus(''), options);
    audio.addEventListener('pause', () => {
      if (!clip.failed) reportStatus('');
      updatePlayback();
    }, options);
    audio.addEventListener('ended', updatePlayback, options);
    audio.addEventListener('error', () => playbackError(clip), options);
    audio.src = source.href;
    play(clip);
  }

  function togglePlayback() {
    if (!active) return;
    if (active.failed) startClip(active.source, active.button);
    else if (isPlaying(active)) active.audio.pause();
    else play(active);
  }

  document.addEventListener('click', event => {
    const button = event.target.closest(clipButtons);
    if (!button) return;
    const source = clipSource(button);
    if (!source) return;
    event.preventDefault();
    if (source.href === active?.source.href) {
      active.button = button;
      togglePlayback();
    } else {
      startClip(source, button);
    }
  });

  // The Today poll and Listening controls can replace a playing button.
  if (main) {
    new MutationObserver(records => {
      if (!isPlaying(active)) return;
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          if (node.matches(clipButtons)) updateInline(node);
          node.querySelectorAll(clipButtons).forEach(updateInline);
        }
      }
    }).observe(main, {childList: true, subtree: true});
  }

  spectrum.addEventListener('click', async () => {
    const clip = active;
    if (!clip?.buffer || clip.failed || spectrum.hasAttribute('aria-busy')) return;
    spectrum.setAttribute('aria-busy', 'true');
    try {
      const {openSpectrum} = await import('./spectrum.js');
      if (clip === active) openSpectrum(clip, title.textContent, togglePlayback);
    } catch {
      if (clip === active) reportStatus('Spectrum unavailable. Playback is still available.');
    } finally { spectrum.removeAttribute('aria-busy'); }
  });

  toggle.addEventListener('click', togglePlayback);
  seek.addEventListener('input', () => {
    if (!active || seek.disabled) return;
    active.audio.currentTime = Number(seek.value);
    updatePosition();
  });
  seek.addEventListener('keydown', event => {
    const steps = {ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 5, PageDown: -5};
    const step = steps[event.key];
    if (!step || !active || seek.disabled) return;
    event.preventDefault();
    const audio = active.audio;
    audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + step));
    updatePosition();
  });
  mute.addEventListener('click', () => {
    if (!active) return;
    const unmuting = active.audio.muted || active.audio.volume === 0;
    if (unmuting && Number(level.value) === 0) level.value = 1;
    level.dataset.muted = String(!unmuting);
    applyVolume(active.audio);
  });
  level.addEventListener('input', () => {
    if (!active) return;
    level.dataset.muted = 'false';
    applyVolume(active.audio);
  });
  close.addEventListener('click', () => {
    const restoreFocus = dock.contains(document.activeElement);
    const button = active?.button;
    const source = active?.source.href;
    releaseClip();
    dock.hidden = true;
    updatePlayback();
    if (restoreFocus) {
      const replacement = button?.isConnected ? button :
        Array.from(document.querySelectorAll(clipButtons)).find(el => clipSource(el)?.href === source);
      (replacement || main)?.focus({preventScroll: true});
    }
  });
  dock.addEventListener('keydown', event => {
    if (event.key === 'Escape') close.click();
  });
}
