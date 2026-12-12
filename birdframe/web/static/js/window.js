import {cachedApi, dateLabel, esc, num, speciesHref} from './core.js';
import {initPortraits} from './portraits.js';

function appearance() {
  const root = document.documentElement;
  const toggle = document.querySelector('#appearance');
  const system = matchMedia('(prefers-color-scheme: dark)');
  let followSystem = true;
  try { followSystem = !localStorage.getItem('bf-appearance'); } catch { /* optional */ }
  function apply() {
    if (followSystem) root.dataset.theme = system.matches ? 'night' : 'day';
    const night = root.dataset.theme === 'night';
    const label = night ? 'Switch to daylight' : 'Switch to night';
    toggle.title = label;
    toggle.setAttribute('aria-label', label);
    toggle.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${night ?
      '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>' :
      '<path d="M20 14a8.5 8.5 0 0 1-10-10 8.5 8.5 0 1 0 10 10Z"/>'}</svg>`;
    document.querySelector('meta[name=theme-color]').content = night ? '#091921' : '#f8f7f2';
    toggle.onclick = () => {
      followSystem = false;
      root.dataset.theme = night ? 'day' : 'night';
      try { localStorage.setItem('bf-appearance', root.dataset.theme); } catch { /* private browsing */ }
      apply();
    };
  }
  apply();
  system.addEventListener('change', apply);
}

function finder() {
  const dialog = document.querySelector('#finder');
  const input = document.querySelector('#findQuery');
  const list = document.querySelector('#findResults');
  const pages = [...document.querySelectorAll('.app-header [data-nav]')].map(link =>
    [link.textContent.trim() || link.title, link.hash, 'Page']);
  pages.push(['Today’s activity', '#live', 'Live']);
  pages.push(['Seasonal species index','#almanac?section=index','Atlas'], ['The listening year', '#almanac', '3D year wheel'], ['Compare voices', '#almanac?section=compare', 'Atlas']);
  pages.push(['3D chorus landscape','#atlas','Atlas'], ['3D species clock','#atlas?view=species','Atlas'],
    ['Heatmap','#atlas?view=flat','Atlas'], ['Dawn chart','#atlas?view=classic','Atlas']);
  pages.push(['Paint a day', '#pictures/reimagine', 'Studio'], ['Style library', '#pictures/library', 'Studio']);
  let index = [], pending, message = '';
  function show() {
    const needle = input.value.trim().toLowerCase();
    const matches = (needle ? pages.concat(index) : pages).filter(([name, path, detail]) =>
      (name + ' ' + path + ' ' + detail).toLowerCase().includes(needle)).slice(0, 35);
    if (/^\d{4}-\d\d-\d\d$/.test(needle) && !matches.length &&
        !isNaN(Date.parse(needle)) && new Date(needle).toISOString().startsWith(needle)) {
      matches.push([dateLabel(needle), '#journal/' + needle, 'Open day']);
    }
    list.innerHTML = matches.map(([name, path, detail]) =>
      `<a href="${esc(path)}"><strong>${esc(name)}</strong><small>${esc(detail)}</small></a>`).join('')
      || `<p>${esc(message || 'No matches. Try a species or a date like 2026-12-11.')}</p>`;
    list.scrollTop = 0;
  }
  function search() {
    show();
    if (!input.value.trim() || pending || index.length) return;
    message = 'Searching the archive…';
    show();
    pending = cachedApi('/api/census', 60000).then(async data => {
      let days = data.daily.slice().reverse();
      // The census includes only a small recent slice of daily counts.
      const archive = await cachedApi('/api/journal?limit=366', 60000).catch(() => null);
      if (archive) days = archive.days;
      index = data.life_list.map(b => [b.common_name, speciesHref(b.common_name), b.scientific_name])
        .concat(days.map(d => [dateLabel(d.day), '#journal/' + d.day, num(d.species) + ' species']));
      message = '';
    }).catch(() => { message = 'Archive unavailable. You can still open any page.'; })
      .finally(() => { pending = null; if (dialog.open) show(); });
  }
  function open(menu = false) {
    index = [];
    input.value = '';
    show();
    dialog.showModal();
    (menu ? list.querySelector('a') : input).focus({preventScroll: true});
  }
  document.querySelector('#openFind').onclick = () => open();
  document.querySelector('#moreNav').onclick = () => open(true);
  document.addEventListener('keydown', event => {
    if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
      if (document.querySelector('dialog[open]:not(#finder), #lightbox:not([hidden])')) return;
      event.preventDefault();
      if (dialog.open) dialog.close();
      else open();
    }
  });
  input.addEventListener('input', search);
  list.addEventListener('click', e => { if (e.target.closest('a')) dialog.close(); });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      dialog.close();
      return;
    }
    if (event.key === 'Enter' && event.target === input) list.querySelector('a')?.click();
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const choices = [input, ...list.querySelectorAll('a')];
    const i = choices.indexOf(document.activeElement);
    choices[(i + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length].focus();
  });
}

export function initWindow() {
  appearance();
  finder();
  initPortraits();
  for (const dialog of document.querySelectorAll('.window-dialog')) {
    dialog.addEventListener('click', e => {
      if (e.target === dialog || e.target.closest('[data-dismiss]')) dialog.close();
    });
  }
}
