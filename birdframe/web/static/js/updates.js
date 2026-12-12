// Running ES modules stay in memory across hash navigation and PWA resumes.
// Read the same numeric entry URL used by the shell and its import map.
export function entryVersion(html) {
  return Number(html.match(/<script\b[^>]*\bsrc=["']\/static\/js\/app\.js\?v=(\d+)["']/i)?.[1]) || 0;
}

function blockedBy() {
  // The player uses a detached Audio object. Keep even paused recordings.
  if (document.querySelector('#audioDock:not([hidden])')) return 'Close the audio player first.';
  if (document.querySelector('.control-save:not([hidden])')) return 'Save or discard your settings first.';
  if (document.querySelector('dialog[open], #lightbox:not([hidden])')) return 'Close the open viewer or editor first.';
  if (document.querySelector('[data-action="capture-moment"]:disabled')) return 'Wait for the painting to finish.';
  return '';
}

function offerReload(reload) {
  document.getElementById('updateNotice')?.remove();
  const bar = document.createElement('div');
  bar.id = 'updateNotice';
  bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;padding:8px 14px;background:var(--surface);font-size:14px';
  const message = document.createElement('span');
  message.setAttribute('role', 'status');
  const announce = () => { message.textContent = ('Birdframe update ready. ' + blockedBy()).trim(); };
  const apply = document.createElement('button');
  apply.type = 'button';
  apply.className = 'btn small';
  apply.textContent = 'Reload';
  apply.onclick = () => blockedBy() ? announce() : reload();
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'btn secondary small';
  dismiss.textContent = 'Later';
  dismiss.onclick = () => bar.remove();
  bar.append(message, apply, dismiss);
  document.querySelector('.app-header').append(bar);
  announce();
}

export function initUpdates() {
  const current = entryVersion(document.querySelector('script[src^="/static/js/app.js?"]')?.outerHTML || '');
  if (!current) return;
  let pending = false;
  let offered = 0;
  let hiddenAt = document.hidden ? Date.now() : null;
  let lastInput = 0;
  for (const type of ['pointerdown', 'keydown', 'input', 'wheel', 'touchstart', 'hashchange']) {
    window.addEventListener(type, () => { lastInput = Date.now(); }, {capture: true, passive: true});
  }

  async function check(woke = false) {
    if (pending || document.hidden) return;
    pending = true;
    const started = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let version;
    try {
      // Bypass the worker's offline shell. An offline or partial response
      // must never be interpreted as a reason to navigate.
      const response = await fetch('/?bf-check=1', {cache: 'no-store', signal: controller.signal});
      if (!response.ok || response.redirected) return;
      version = entryVersion(await response.text());
    } catch { return; }
    finally {
      clearTimeout(timeout);
      pending = false;
    }
    if (document.hidden || version <= current || version < offered) return;
    const reload = () => {
      const url = new URL(location.href);
      url.searchParams.set('v', version);
      location.replace(url.href);
    };
    // Only a resting home page can refresh automatically, immediately on
    // return. A versioned navigation also guards against stale-proxy loops.
    const idleHome = (!location.hash || location.hash === '#today' ||
      location.hash === '#live' || /^#almanac\?story=(light|overview)&day=[\d-]+&q=\d+$/.test(location.hash)) && !window.scrollY &&
      !document.querySelector('#birdSearch')?.value &&
      !document.querySelector('input:focus, select:focus, textarea:focus, [contenteditable]:focus');
    const attempted = new URL(location.href).searchParams.get('v') === String(version);
    if (woke && idleHome && !blockedBy() && !attempted && lastInput < started - 1000 && Date.now() - started < 1500) {
      reload();
    } else if (version > offered) {
      offered = version;
      offerReload(reload);
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else {
      check(hiddenAt !== null && Date.now() - hiddenAt >= 60000);
      hiddenAt = null;
    }
  });
  window.addEventListener('pageshow', event => { if (event.persisted) check(); });
  window.addEventListener('online', () => check());
  setInterval(() => check(), 5 * 60000);
}
