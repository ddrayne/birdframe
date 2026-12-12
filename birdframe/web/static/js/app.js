import {initPlayer} from './player.js';
import {initWindow} from './window.js';
import {
  api, state, loading, errorView, initLightbox, stopPolling, setListening, routeIsCurrent,
} from './core.js';
import {renderToday} from './views/today.js';
import {renderJournal} from './views/journal.js';
import {renderObservatory} from './views/observatory.js';
import {renderListening} from './views/listening.js';
import {renderSeasons} from './views/seasons.js';
import {renderSpecies} from './views/species.js';
import {renderPatterns} from './views/patterns.js';
import {renderPictures} from './views/pictures.js';
import {renderSettings} from './views/settings.js';
import {initChartTooltips} from './charts.js';

function parseRoute() {
  const raw = location.hash.slice(1) || 'today';
  const queryAt = raw.indexOf('?');
  const path = queryAt >= 0 ? raw.slice(0, queryAt) : raw;
  const query = queryAt >= 0 ? raw.slice(queryAt + 1) : '';
  let parts;
  try { parts = path.split('/').filter(Boolean).map(decodeURIComponent); }
  catch { parts = ['today']; }
  return {top: parts[0] || 'today', detail: parts[1] || null, params: new URLSearchParams(query)};
}

function markNavigation(top) {
  document.querySelectorAll('[data-nav]').forEach(link => {
    const active = link.dataset.nav === top;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  document.querySelector('#moreNav').classList.toggle('active', ['seasons', 'patterns', 'settings'].includes(top));
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
}

// Going back (swipe or back button) returns to where you were in a long list,
// instead of the top; following a link still starts a page at the top.
const scrollMemory = new Map();
let shownHash = location.hash;
let followedLink = false;
document.addEventListener('click', event => {
  const link = event.target.closest('a[href^="#"]');
  if (link?.hash === '#app') {
    event.preventDefault();
    document.querySelector('#app').focus();
  } else if (link && link.hash !== location.hash) followedLink = true;
}, true);

async function renderRoute() {
  stopPolling();
  scrollMemory.set(shownHash, window.scrollY);
  const restoreTo = followedLink ? null : scrollMemory.get(location.hash);
  followedLink = false;
  shownHash = location.hash;
  const route = parseRoute();
  const valid = ['today', 'journal', 'listening', 'atlas', 'seasons', 'species', 'patterns', 'pictures', 'settings'];
  if (!valid.includes(route.top)) { location.replace('#today'); return; }
  const token = ++state.routeToken;
  markNavigation(route.top === 'listening' ? 'journal' : route.top);
  loading(route.top === 'species' && route.detail ? `Opening the ${route.detail} dossier…`
    : route.top === 'seasons' ? 'Reading the season…' : 'Reading the field journal…');
  window.scrollTo({top: 0, behavior: 'instant'});
  document.title = `${route.detail || route.top} · Birdframe`;
  try {
    if (route.top === 'today') await renderToday(token);
    else if (route.top === 'journal') await renderJournal(token, route.detail);
    else if (route.top === 'atlas' && route.params.get('view') === 'classic') await (await import('./views/atlas.js')).renderAtlas(token, route.params);
    else if (route.top === 'atlas') await renderObservatory(token, route.params);
    else if (route.top === 'listening') await renderListening(token, route.detail, route.params);
    else if (route.top === 'seasons') await renderSeasons(token);
    else if (route.top === 'species') await renderSpecies(token, route.detail, route.params);
    else if (route.top === 'patterns') await renderPatterns(token, route.params);
    else if (route.top === 'pictures') await renderPictures(token, route.detail || 'editions', route.params);
    else if (route.top === 'settings') await renderSettings(token);
    if (token === state.routeToken) {
      initChartTooltips(document);
      document.querySelector('#app')?.focus({preventScroll: true});
      if (restoreTo) window.scrollTo({top: restoreTo, behavior: 'instant'});
    }
  } catch (error) {
    if (token === state.routeToken) errorView(error, route.top === 'today' ? '#journal' : '#today');
  }
}

async function initialise() {
  initPlayer();
  initWindow();
  initLightbox();
  const healthToken = state.routeToken + 1;
  api('/api/health').then(health => {
    if (routeIsCurrent(healthToken) && !document.querySelector('#todayHero')) setListening(health.listening, health.listening ? 'Listening' : health.status);
    state.frameEnabled = health.frame_enabled !== false;
  }).catch(() => { if (routeIsCurrent(healthToken) && !document.querySelector('#todayHero')) setListening(false, 'Status unknown'); });
  await renderRoute();
}

window.addEventListener('hashchange', renderRoute);
initialise();
