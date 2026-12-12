const {test} = require('node:test');
const assert = require('node:assert/strict');
const source = import('../../birdframe/public_template/recording.js');
const page = 'https://example.org/observatory/index.html?v=8#listen';
const file = 'audio/5b1a34e56c12232ab010.ogg';

test('a compressed spectrum download cannot seed the player’s byte-range cache', async () => {
  const {fetchSpectrumClip, publicClip} = await source;
  const clip = publicClip(file, page);
  const {signal} = new AbortController();
  const request = await fetchSpectrumClip(clip, signal, (url, options) => new Request(url, options));
  assert.equal(request.url, clip.href);
  assert.equal(request.cache, 'no-store');
  assert.equal(request.mode, 'same-origin');
  assert.equal(request.redirect, 'error');
});

test('public spectra resolve only the exporter’s content-addressed recordings', async () => {
  const {publicClip} = await source;
  assert.equal(publicClip(file, page).href, 'https://example.org/observatory/' + file);
  for (const path of [null, '', 'audio/bird.ogg', '../' + file, '/' + file,
    'https://other.test/' + file, 'https://example.org/' + file,
    file + '?next=1', file + '#t=10', 'audio/../../private.ogg']) {
    assert.equal(publicClip(path, page), null);
  }
  assert.equal(publicClip(file, 'file:///tmp/index.html'), null);
});
