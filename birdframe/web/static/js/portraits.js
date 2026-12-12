import {api, attr, esc} from './core.js';

const records = new Map();

export function portrait(bird) {
  const name = bird.common_name || bird.scientific_name || '';
  const initials = name.split(/\s+/).slice(0, 2).map(word => word[0]).join('');
  return `<button type="button" disabled class="bird-portrait" data-portrait="${attr(bird.scientific_name)}"
    data-bird="${attr(name)}" aria-label="Reference photo of ${attr(name)}">${esc(initials)}</button>`;
}

function fill(button) {
  const credit = records.get(button.dataset.portrait);
  if (!credit || button.querySelector('img')) return;
  const image = new Image();
  image.loading = 'lazy';
  image.alt = '';
  image.onerror = () => { image.remove(); button.disabled = true; };
  const large = button.closest('.species-dossier-portrait');
  image.src = `/api/portraits/${credit.file}${large ? '' : '?small=true'}`;
  button.append(image);
  button.disabled = false;
  button.title = `Reference photo · ${credit.author} · ${credit.license}`;
}

async function resolve(buttons) {
  const names = new Set();
  for (const button of buttons) {
    const name = button.dataset.portrait;
    if (name && !records.has(name)) names.add(name);
    else fill(button);
  }
  const pending = [...names];
  while (pending.length) {
    const group = pending.splice(0, 40);
    const query = new URLSearchParams();
    for (const name of group) {
      records.set(name, null);
      query.append('name', name);
    }
    try {
      const photos = await api('/api/portraits?' + query);
      for (const [name, photo] of Object.entries(photos)) records.set(name, photo);
      // Buttons can be replaced by a filter or incoming calls while loading.
      document.querySelectorAll('[data-portrait]:disabled').forEach(fill);
    } catch {
      for (const name of group) records.delete(name);
    }
  }
}

export function initPortraits() {
  const viewer = document.querySelector('#portraitViewer');
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-portrait]');
    if (!button) return;
    const photo = records.get(button.dataset.portrait);
    if (!photo) return;
    viewer.innerHTML = `<header><div><small>Reference photograph</small><h2>${esc(button.dataset.bird)}</h2></div>
      <button type="button" class="text-link" data-dismiss>Close</button></header>
      <img src="/api/portraits/${attr(photo.file)}" alt="${attr(button.dataset.bird)}">
      <footer>Photo by <a href="${attr(photo.source)}" target="_blank" rel="noreferrer">${esc(photo.author)}</a>
        · <a href="${attr(photo.licenseUrl)}" target="_blank" rel="noreferrer">${esc(photo.license)}</a>
        · Resized and converted to WebP</footer>`;
    viewer.showModal();
  });
  new MutationObserver(changes => {
    const added = [];
    for (const change of changes) {
      for (const node of change.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches('[data-portrait]')) added.push(node);
        else added.push(...node.querySelectorAll('[data-portrait]'));
      }
    }
    if (added.length) resolve(added);
  }).observe(document.querySelector('#app'), {childList: true, subtree: true});
}
