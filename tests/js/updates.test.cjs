const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '../../birdframe/web/static', file), 'utf8');
const shell = v => '<script type="module" src="/static/js/app.js?v=' + v + '"></script>';
function dashboard(hash = '#today', query = '?keep=1') {
  const events = {};
  let now = 100000;
  const el = () => ({style: {}, setAttribute() {}, append(...nodes) { this.children = nodes; }});
  const header = el();
  const tab = {
    html: shell(15), requests: 0, header,
    location: {hash, href: 'https://local/' + query + hash, replace(url) { tab.redirect = url; }},
    URL, AbortController, setTimeout, clearTimeout, Date: {now: () => now},
    setInterval(fn) {tab.tick = fn;},
    addEventListener(type, listener) {events[type] = listener;},
    async fetch(url, options) {
      tab.requests++;
      tab.query = [url, options.cache];
      return {ok: true, text: async () => tab.html};
    },
    async wake() {
      tab.document.hidden = true;
      events.visibilitychange();
      now += 61000;
      tab.document.hidden = false;
      events.visibilitychange();
      await new Promise(setImmediate);
    },
    events,
  };
  tab.window = tab;
  tab.document = {
    addEventListener: tab.addEventListener, createElement: el, getElementById: () => null,
    querySelector(selector) {
      if (selector.startsWith('script')) return {outerHTML: shell(14)};
      if (selector === '.app-header') return header;
      if (tab.blocker && selector.includes(tab.blocker)) return {};
    },
  };
  vm.runInNewContext(read('js/updates.js').replaceAll('export function', 'function') + '\ninitUpdates();', tab);
  return tab;
}

test('waking an idle Today page preserves route and query and never loops', async () => {
  const tab = dashboard();
  await tab.wake();
  assert.deepEqual(tab.query, ['/?bf-check=1', 'no-store']);
  assert.equal(tab.redirect, 'https://local/?keep=1&v=15#today');
  const stale = dashboard('#today', '?v=15');
  await stale.wake();
  assert.equal(stale.redirect, undefined);
});

test('visible activity prompts, and audio or unsaved edits block even a requested refresh', async () => {
  for (const blocker of ['#audioDock', '.control-save', 'dialog[open]']) {
    const tab = dashboard();
    tab.blocker = blocker;
    await tab.wake();
    const [,reload] = tab.header.children[0].children;
    reload.onclick();
    assert.equal(tab.redirect, undefined);
    tab.blocker = null;
    reload.onclick();
    assert.ok(tab.redirect);
  }
  const tab = dashboard();
  await tab.tick();
  assert.equal(tab.redirect, undefined);
  assert.ok(tab.header.children);
});

test('other routes, activity during fetch and hidden tabs are left in place', async () => {
  const settings = dashboard('#settings');
  await settings.wake();
  assert.equal(settings.redirect, undefined);
  const tab = dashboard();
  tab.document.hidden = true;
  await tab.tick();
  assert.equal(tab.requests, 0);
  const pending = tab.wake();
  tab.events.pointerdown();
  await pending;
  assert.equal(tab.redirect, undefined);
});

test('current, older, missing and offline shells never trigger updates', async () => {
  const tab = dashboard();
  for (tab.html of [shell(14), shell(13), '<!doctype html>', '"/static/js/app.js?v=16"']) await tab.wake();
  tab.fetch = async () => { throw new Error('offline'); };
  await tab.wake();
  assert.equal(tab.redirect, undefined);
  assert.equal(tab.header.children, undefined);
});

test('offline worker bypasses API and version checks and never sends HTML for JS', async () => {
  const origin = 'https://local';
  const worker = {location: {origin}, addEventListener(type, listener) {worker[type] = listener;}};
  const store = {match: async key => key === '/' ? 'home' : undefined};
  vm.runInNewContext(read('sw.js'), {self: worker, URL, Response,
    caches: {open: async () => store}, fetch: async () => {throw Error('offline');}});
  const request = (path, mode) => {
    let response;
    worker.fetch({request: {url: origin + path, method: 'GET', mode}, waitUntil() {},
      respondWith(promise) {response = promise;}});
    return response;
  };
  assert.equal(request('/?bf-check=1'), undefined);
  assert.equal(request('/api/clip/3'), undefined);
  assert.equal(await request('/?v=15', 'navigate'), 'home');
  assert.equal((await request('/static/js/uncached.js')).type, 'error');
});

test('resting wheel preserves its selected quarter and an open story stays put', async () => {
  const hash = '#almanac?story=light&day=2026-12-12&q=31';
  const home = dashboard(hash);
  await home.wake();
  assert.equal(home.redirect, 'https://local/?keep=1&v=15' + hash);
  const story = dashboard(hash.replace('light','wren'));
  await story.wake();
  assert.equal(story.redirect, undefined);
  assert.ok(story.header.children);
});
