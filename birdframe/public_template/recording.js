// Enhance only the content-addressed clips already offered by the export.
// Native controls remain the player and no audio is fetched during setup.
export function publicClip(src, page) {
  if (!/^audio\/[a-f0-9]{20}\.ogg$/.test(src)) return null;
  const url = new URL(src, page);
  return ['http:', 'https:'].includes(url.protocol) ? url : null;
}

// The host can gzip a whole OGG, while the audio element seeks through its
// original bytes. Keep the analysis response out of the player's range cache.
export function fetchSpectrumClip(src, signal, request = fetch) {
  return request(src, {signal, mode:'same-origin', redirect:'error', cache:'no-store'});
}

const spectrumLabel = '3D <span>spectrum</span>';
const icon = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m2 10 5-4 4 2 4-6 7 6M2 15l5-4 4 2 4-6 7 6M2 20l5-4 4 2 4-6 7 6"/></svg>';

async function toggle(audio) {
  if (!audio.paused) return audio.pause();
  try {
    await audio.play();
  } catch (error) {
    if (error.name === 'AbortError') return;
    // Leave the built-in transport available for retry and error feedback.
    audio.hidden = false;
    const button = audio.nextElementSibling;
    if (button?.classList.contains('clip-play')) button.remove();
    const note = document.querySelector('.spectrum-window[open] .spectrum-note');
    if (note) note.textContent = 'Playback failed. Close this view to retry in the audio player.';
  }
}

// Preserve space for the chart and date controls in narrow chart inspectors.
function compactPlayer(audio, title) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'clip-play';
  function update() {
    const playing = !audio.paused && !audio.ended;
    const verb = playing ? 'Pause' : audio.ended ? 'Replay' : 'Play';
    button.textContent = (playing ? 'Ⅱ ' : '▶ ') + verb;
    button.setAttribute('aria-label', verb + ' the day’s saved recording of ' + title);
    button.title = 'The day’s saved clip may come from a different quarter-hour.';
  }
  update();
  for (const event of ['play', 'pause', 'ended']) audio.addEventListener(event, update);
  button.onclick = () => toggle(audio);
  audio.after(button);
  audio.hidden = true;
}

export function initRecordings(root) {
  const Decoder = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!Decoder || !window.HTMLDialogElement?.prototype.showModal) return;
  let active;
  async function inspect(audio, button, title) {
    if (button.hasAttribute('aria-busy')) return;
    const src = publicClip(audio.getAttribute('src'), location.href);
    if (!src || src.href !== audio.src) return;
    active?.events.abort();
    const events = new AbortController();
    const clip = {audio, events};
    active = clip;
    button.setAttribute('aria-busy', 'true');
    const label = button.querySelector('strong');
    label.textContent = 'Loading…';
    button.removeAttribute('title');
    let retry = false;
    try {
      const [view, response] = await Promise.all([
        import('./spectrum.js'),
        fetchSpectrumClip(src, events.signal),
      ]);
      if (!response.ok) throw Error('Missing clip');
      const bytes = await response.arrayBuffer();
      clip.buffer = await new Decoder(1, 1, 16000).decodeAudioData(bytes);
      if (events.signal.aborted || !root.contains(button) || src.href !== audio.src) return;
      view.openSpectrum(clip, title, () => toggle(audio));
      const dialog = document.querySelector('.spectrum-window[open]');
      dialog.addEventListener('close', () => {
        if (active === clip) active = null;
      }, {once:true});
    } catch {
      if (!events.signal.aborted) {
        retry = true;
        button.title = 'Spectrogram unavailable. Try again or use the player.';
        events.abort();
      }
      if (active === clip) active = null;
    } finally {
      label.innerHTML = retry ? 'Retry 3D' : spectrumLabel;
      button.removeAttribute('aria-busy');
    }
  }

  const enhanced = new WeakSet();
  function enhance(audio) {
    if (enhanced.has(audio) || !publicClip(audio.getAttribute('src'), location.href)) return;
    enhanced.add(audio);
    const title = audio.getAttribute('aria-label')?.replace(/^Listen to /, '') || 'Saved recording';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'clip-spectrum';
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-label', 'Open 3D spectrogram for ' + title);
    button.innerHTML = icon + '<strong aria-live="polite">' + spectrumLabel + '</strong>';
    button.onclick = () => inspect(audio, button, title);
    audio.after(button);
    if (audio.closest('#yearClip, #obsAudio')) compactPlayer(audio, title);
  }
  const players = 'audio[controls][src]';
  root.querySelectorAll(players).forEach(enhance);
  const changes = new MutationObserver(records => {
    if (active && !root.contains(active.audio)) {
      active.audio.pause();
      active.events.abort();
      active = null;
    }
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches(players)) enhance(node);
        node.querySelectorAll(players).forEach(enhance);
      }
    }
  });
  changes.observe(root, {subtree:true, childList:true});
  window.addEventListener('hashchange', () => {
    active?.audio.pause();
    active?.events.abort();
    active = null;
  });
}
