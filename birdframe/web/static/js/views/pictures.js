import {
  api, app, attr, esc, formBody, num, dateLabel, routeIsCurrent,
  sendImageToFrame, toast, artImg, artLightbox,
} from '../core.js';
import {hourBars, initChartTooltips} from '../charts.js';

const aliases = {gallery: 'editions', make: 'reimagine', styles: 'library'};
const nice = value => String(value || '').replaceAll('-', ' ').replace(/\b\w/g, c => c.toUpperCase());
const styleName = image => image.style.replace(/ \(fallback\)$/, '');
const isFallback = image => image.style !== styleName(image);
const imageDay = image => image.source_day || image.generated_at.slice(0, 10);
const speciesList = image => image.species?.join(', ') || 'A quiet garden';
const picturedBirds = image => image.art_profile?.cast?.join(', ') || speciesList(image);
const altText = image => `${nice(image.style)} birdframe artwork`;
const archiveBatch = 16;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function shell(active, content) {
  const tabs = [['editions', 'Editions'], ['reimagine', 'Reimagine a day'], ['library', 'Style library']];
  return `<article class="page pictures-page">
    <header class="studio-head">
      <div><h1>Pictures</h1><p>Paintings from the birds heard at the window.</p></div>
      <nav class="studio-nav" aria-label="Pictures">
        ${tabs.map(([id, name]) => `<a ${active === id ? 'aria-current="page"' : ''} href="#pictures/${id}">${name}</a>`).join('')}
      </nav>
    </header>${content}</article>`;
}

function tagList(tags = [], limit = 99) {
  return `<div class="art-tags">${tags.slice(0, limit).map(tag => `<span>${esc(nice(tag))}</span>`).join('')}</div>`;
}

function frameOutcome(image) {
  const delivery = image.delivery;
  return delivery?.state === 'completed' ? (delivery.simulated === false ? 'Displayed' :
    delivery.simulated === true ? 'Simulated' : 'Completed') :
    delivery?.state === 'posted' ? 'Accepted by frame' : nice(delivery?.state) || (image.last_sent ? 'Last sent to frame' : '');
}

function featuredEdition(image, style) {
  const day = imageDay(image);
  return `<section class="studio-feature">
    <button class="studio-feature-art" type="button" data-open-print="${image.id}" aria-label="View featured print">
      ${artImg(image.id, 480, altText(image))}
    </button>
    <div class="studio-feature-copy">
      <div class="eyebrow">${isFallback(image) ? 'Latest edition' : 'Latest painting'}</div>
      <time datetime="${attr(day)}">${esc(dateLabel(day))}</time>
      <h2>${esc(nice(image.style))}</h2>
      ${style?.description ? `<p class="studio-feature-description">${esc(style.description)}</p>` : ''}
      <div class="studio-feature-cast"><span>Birds in this edition</span><p>${esc(picturedBirds(image))}</p></div>
      <div class="studio-feature-actions">
        <button type="button" class="btn" data-open-print="${image.id}">View print <span aria-hidden="true">↗</span></button>
        <a href="#listening/${attr(day)}?print=${image.id}">Listen to the day <span aria-hidden="true">→</span></a>
      </div>
    </div>
  </section>`;
}

function editionCard(image, style) {
  const day = imageDay(image);
  return `<article class="studio-print">
    <button class="studio-print-art" type="button" data-open-print="${image.id}" aria-label="View ${attr(nice(image.style))}, ${attr(dateLabel(day))}">
      ${artImg(image.id, 240, altText(image))}
      <span aria-hidden="true">↗</span>
    </button>
    <time datetime="${attr(day)}">${esc(dateLabel(day, 'short'))} ${esc(day.slice(0, 4))}${style?.collection ? `<span> · ${esc(style.collection)}</span>` : ''}</time>
    <h3>${esc(nice(image.style))}</h3>
    <p>${esc(picturedBirds(image))}</p>
  </article>`;
}

function printDetails(image, style, frameEnabled) {
  const day = imageDay(image);
  const profile = image.art_profile;
  const render = profile?.render;
  const outcome = frameOutcome(image);
  return `<div class="studio-view-art">
    <img id="studioLargePrint" src="${artLightbox(image.id)}" alt="${attr(altText(image))}">
  </div>
  <div class="studio-view-info">
    <nav class="studio-view-nav" aria-label="Browse editions">
      <button type="button" data-print-step="-1" aria-label="Previous edition">←</button>
      <span id="studioPrintPosition" aria-live="polite"></span>
      <button type="button" data-print-step="1" aria-label="Next edition">→</button>
    </nav>
    <div class="eyebrow">${esc(style?.collection || 'Archived edition')}</div>
    <h2 id="studioPrintTitle">${esc(nice(image.style))}</h2>
    <time datetime="${attr(day)}">${esc(dateLabel(day))}</time>
    <p>${esc(picturedBirds(image))}</p>
    <div class="studio-view-actions">
      <a href="#listening/${attr(day)}?print=${image.id}">Listen to the day <span aria-hidden="true">→</span></a>
      <a href="#pictures/reimagine?day=${attr(day)}">Reimagine this day <span aria-hidden="true">→</span></a>
    </div>
    <div class="studio-frame-actions">
      <button type="button" class="btn secondary" data-print-eink aria-pressed="false">E-ink preview</button>
      ${frameEnabled ? `<button type="button" class="btn secondary" data-send-image="${image.id}">Send to frame</button>` : ''}
    </div>
    ${outcome ? `<p class="studio-delivery">${esc(outcome)}</p>` : ''}
    <details class="studio-notes">
      <summary>Edition notes and prompt</summary>
      ${profile?.cast?.length ? `<h3>Birds in the listening day</h3><p>${esc(speciesList(image))}</p>` : ''}
      ${render ? `<h3>Painter</h3><p>${esc(render.model)} · ${esc(render.quality)} · ${num(render.width)} × ${num(render.height)} · ${Math.round(render.elapsed_ms / 1000)}s</p>` : ''}
      ${image.style_reason ? `<h3>Why this style</h3><p>${esc(image.style_reason)}</p>` : ''}
      ${profile ? `<h3>${esc(profile.archetype)} · ${num(profile.species_count)} species</h3><p>${esc(profile.summary)}</p>${tagList(profile.tags, 6)}` : ''}
      <h3>Made</h3><p>${esc(new Date(image.generated_at).toLocaleString('en-GB', {dateStyle: 'medium', timeStyle: 'short'}))}</p>
      <h3>Exact art prompt</h3><p class="prompt-copy">${esc(image.prompt || 'Prompt provenance predates this edition.')}</p>
    </details>
  </div>`;
}

function seasonFor(image) {
  const month = Number(imageDay(image).slice(5, 7));
  return image.art_profile?.season || ['winter', 'spring', 'summer', 'autumn'][Math.floor(month % 12 / 3)];
}

async function renderEditions(token, params) {
  const [history, library] = await Promise.all([api('/api/history?before=0'), api('/api/styles')]);
  if (!routeIsCurrent(token)) return;
  const images = history.images;
  let before = history.next_before ?? null;
  const styleMap = new Map(library.styles.map(style => [style.name, style]));
  const collectionFor = image => styleMap.get(styleName(image))?.collection || 'Uncategorised';
  const options = values => [...new Set(values)].sort().map(value => `<option value="${attr(value)}">${esc(value)}</option>`).join('');
  const latest = images.find(image => !isFallback(image)) || images[0];
  app.innerHTML = shell('editions', `
    ${latest ? featuredEdition(latest, styleMap.get(styleName(latest))) : ''}
    <section class="studio-archive" aria-labelledby="studioArchiveTitle">
      <div class="studio-section-head"><h2 id="studioArchiveTitle">The archive</h2><span id="editionCount" tabindex="-1"></span></div>
      <form class="studio-filters" id="studioFilters" role="search" aria-label="Filter editions" ${images.length ? '' : 'hidden'}>
        <label class="studio-filter-search"><span>Search editions</span><input id="editionSearch" type="search" placeholder="Bird, style, or date"></label>
        <label><span>Collection</span><select id="editionCollection"><option value="">All collections</option>${options([...library.styles.map(style => style.collection), 'Uncategorised'])}</select></label>
        <label><span>Season</span><select id="editionSeason"><option value="">All seasons</option>${['spring', 'summer', 'autumn', 'winter'].map(value => `<option value="${value}">${nice(value)}</option>`).join('')}</select></label>
        <label><span>Order</span><select id="editionOrder"><option value="recent">Recently added</option><option value="newest">Newest listening day</option><option value="oldest">Oldest listening day</option></select></label>
        <div class="studio-filter-meta">
          <label class="studio-check"><input type="checkbox" id="editionPosted"> Sent to frame</label>
          <span id="editionResult" role="status"></span>
          <button type="reset" class="text-link" id="editionReset" hidden>Clear filters</button>
        </div>
      </form>
      <div class="studio-print-grid" id="editionGrid"></div>
      <div class="studio-more">
        <button type="button" class="btn secondary" id="editionMore" hidden></button>
        <span id="editionMoreStatus" role="status"></span>
      </div>
    </section>
    <dialog class="studio-modal studio-viewer" id="studioViewer" aria-labelledby="studioPrintTitle">
      <button class="studio-close" type="button" data-close-print aria-label="Close print">×</button>
      <div class="studio-view-layout"></div>
    </dialog>`);

  const ui = id => app.querySelector('#' + id);
  const filter = ui('studioFilters');
  const grid = ui('editionGrid');
  const more = ui('editionMore');
  const dialog = ui('studioViewer');
  const view = dialog.querySelector('.studio-view-layout');
  const renderCards = rows => rows.map(image => editionCard(image, styleMap.get(styleName(image)))).join('');
  const indexImage = image => ({
    image,
    search: [imageDay(image), dateLabel(imageDay(image)), nice(image.style), collectionFor(image), speciesList(image)].join(' ').toLowerCase(),
  });
  const indexable = images.map(indexImage);
  let rows = images;
  let gallery = rows;
  let current = 0;
  let displayed = 0;
  let filtered = false;

  const showMore = (limit = archiveBatch) => {
    const next = rows.slice(displayed, displayed + limit);
    grid.insertAdjacentHTML('beforeend', renderCards(next));
    displayed += next.length;
    more.hidden = displayed >= rows.length && before === null;
    more.textContent = displayed < rows.length ? 'Show more editions'
      : filtered ? 'Search earlier editions' : 'Load earlier editions';
  };
  const draw = (limit = archiveBatch) => {
    const query = ui('editionSearch').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const collection = ui('editionCollection').value;
    const season = ui('editionSeason').value;
    const posted = ui('editionPosted').checked;
    const order = ui('editionOrder').value;
    rows = indexable.filter(({image, search}) => query.every(word => search.includes(word))
      && (!collection || collectionFor(image) === collection)
      && (!season || seasonFor(image) === season)
      && (!posted || image.posted_at)).map(({image}) => image);
    if (order !== 'recent') rows.sort((a, b) => order === 'oldest'
      ? imageDay(a).localeCompare(imageDay(b)) : imageDay(b).localeCompare(imageDay(a)));
    filtered = Boolean(query.length || collection || season || posted || order !== 'recent');
    ui('editionReset').hidden = !filtered;
    ui('editionCount').textContent = `${num(images.length)} ${images.length === 1 ? 'edition' : 'editions'}${before === null ? '' : ' loaded'}`;
    ui('editionResult').textContent = filtered
      ? `${num(rows.length)} ${rows.length === 1 ? 'match' : 'matches'}${before === null ? '' : ' in loaded editions'}`
      : '';
    displayed = 0;
    grid.innerHTML = rows.length ? '' : `<p class="studio-empty">${images.length
      ? before === null ? 'No editions match these filters.' : 'No matches in the editions loaded so far.'
      : 'The first painting will appear here once a listening day is pictured.'}</p>`;
    showMore(limit);
  };
  filter.addEventListener('submit', event => event.preventDefault());
  filter.addEventListener('input', () => draw());
  filter.addEventListener('reset', () => queueMicrotask(draw));
  more.addEventListener('click', async () => {
    const notice = ui('editionMoreStatus');
    notice.textContent = '';
    if (displayed < rows.length) {
      const first = displayed;
      showMore();
      grid.querySelectorAll('[data-open-print]')[first]?.focus();
      return;
    }

    more.disabled = true;
    more.textContent = 'Loading earlier editions…';
    try {
      const page = await api(`/api/history?before=${before}`);
      if (!routeIsCurrent(token)) return;
      const loadedIds = new Set(images.map(image => image.id));
      const earlier = page.images.filter(image => !loadedIds.has(image.id));
      indexable.push(...earlier.map(indexImage));
      images.push(...earlier);
      before = page.next_before ?? null;
      const firstNew = new Set(earlier.map(image => String(image.id)));
      const previousCount = displayed;
      draw(previousCount + archiveBatch);
      const buttons = [...grid.querySelectorAll('[data-open-print]')];
      const newPrint = buttons.find(button => firstNew.has(button.dataset.openPrint));
      more.disabled = false;
      (newPrint || (more.hidden ? ui('editionCount') : more)).focus();
    } catch (error) {
      if (!routeIsCurrent(token)) return;
      more.textContent = 'Retry loading earlier editions';
      notice.textContent = error.message;
    } finally {
      more.disabled = false;
    }
  });
  draw();

  const showPrint = () => {
    const image = gallery[current];
    view.innerHTML = printDetails(image, styleMap.get(styleName(image)), history.frame_enabled !== false);
    view.querySelector('#studioPrintPosition').textContent = `${num(current + 1)} of ${num(gallery.length)}`;
    view.querySelector('[data-print-step="-1"]').disabled = current === 0;
    view.querySelector('[data-print-step="1"]').disabled = current === gallery.length - 1;
  };
  const openPrint = (id, all = false) => {
    gallery = all || !rows.some(image => image.id === Number(id)) ? images : rows;
    current = gallery.findIndex(image => image.id === Number(id));
    if (current < 0) return;
    showPrint();
    dialog.showModal();
  };
  const move = step => {
    if (!gallery[current + step]) return;
    current += step;
    showPrint();
    const next = view.querySelector(`[data-print-step="${step}"]:not(:disabled)`);
    (next || dialog.querySelector('[data-close-print]')).focus();
  };

  app.querySelector('.pictures-page').addEventListener('click', event => {
    const button = event.target.closest('[data-open-print]');
    if (button) openPrint(button.dataset.openPrint, Boolean(button.closest('.studio-feature')));
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog || event.target.closest('[data-close-print]') || event.target.closest('a')) dialog.close();
    const step = event.target.closest('[data-print-step]');
    if (step) move(Number(step.dataset.printStep));
    const eink = event.target.closest('[data-print-eink]');
    if (eink) {
      const image = gallery[current];
      const enabled = eink.getAttribute('aria-pressed') !== 'true';
      const print = view.querySelector('#studioLargePrint');
      eink.setAttribute('aria-pressed', String(enabled));
      eink.textContent = enabled ? 'Original colours' : 'E-ink preview';
      print.onerror = enabled ? () => {
        print.onerror = null;
        eink.setAttribute('aria-pressed', 'false');
        eink.textContent = 'E-ink preview unavailable';
        print.src = artLightbox(image.id);
      } : null;
      print.src = enabled ? `/api/image/${image.id}/eink` : artLightbox(image.id);
    }
    const send = event.target.closest('[data-send-image]');
    if (send) {
      dialog.close();
      sendImageToFrame(send.dataset.sendImage, send);
    }
  });
  dialog.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    move(event.key === 'ArrowLeft' ? -1 : 1);
  });
  if (params.get('print')) openPrint(params.get('print'), true);
}

function fingerprint(direction) {
  const p = direction.profile;
  const voices = direction.species.slice(0, 8).map(species =>
    `<a href="#species/${encodeURIComponent(species.common_name)}"><b>${esc(species.common_name)}</b><span>${num(species.count)} ${species.count === 1 ? 'detection' : 'detections'} · ${esc(species.first_heard)}–${esc(species.last_heard)}</span></a>`).join('');
  return `<section class="studio-fingerprint">
    <div class="eyebrow">The day’s character</div>
    <h3>${esc(p.archetype)}</h3><p>${esc(p.summary)}</p>${tagList(p.tags)}
    <dl class="studio-stats">
      <div><dt>${num(p.species_count)}</dt><dd>Trusted species</dd></div>
      <div><dt>${num(p.detection_count)}</dt><dd>Detections</dd></div>
      <div><dt>${num(p.active_span_hours)}h</dt><dd>Active span</dd></div>
      <div><dt>${Math.round(p.dominant_share * 100)}%</dt><dd>Leading voice</dd></div>
    </dl>
    <div class="studio-chart"><div class="eyebrow">Activity through the day</div>${hourBars(p.hours, {height: 125, label: `Activity on ${direction.day}`})}</div>
    ${voices ? `<details class="studio-notes"><summary>Birds heard</summary><div class="studio-voices">${voices}</div></details>` : ''}
  </section>`;
}

function recommendationCards(direction, stylesByName, previews) {
  return direction.recommendations.slice(0, 3).map(rec => {
    const style = stylesByName.get(rec.name);
    return `<button type="button" class="studio-recommendation" data-choose-style="${attr(rec.name)}" aria-pressed="false">
      ${styleVisual(style, previews.get(rec.name), true)}
      <span class="studio-rec-copy"><small>${esc(style?.collection || 'Art direction')}</small><strong>${esc(nice(rec.name))}</strong><span>${esc(rec.reason)}</span></span>
      <span class="studio-rec-mark" aria-hidden="true"></span>
    </button>`;
  }).join('');
}

function styleOptions(styles) {
  const groups = new Map();
  for (const style of styles) {
    if (!groups.has(style.collection)) groups.set(style.collection, []);
    groups.get(style.collection).push(style);
  }
  return [...groups.entries()].map(([collection, rows]) =>
    `<optgroup label="${attr(collection)}">${rows.map(style => `<option value="${attr(style.name)}">${esc(nice(style.name))}</option>`).join('')}</optgroup>`).join('');
}

function portfolioImages(images) {
  const portfolio = new Map();
  for (const image of images) {
    if (!isFallback(image) && !portfolio.has(image.style)) portfolio.set(image.style, image);
  }
  return portfolio;
}

async function renderReimagine(token, params) {
  const [library, journal, recent] = await Promise.all([
    api('/api/styles'),
    api('/api/journal?limit=366'),
    api('/api/history').catch(() => ({images: []})),
  ]);
  if (!routeIsCurrent(token)) return;
  if (!journal.days.length) {
    app.innerHTML = shell('reimagine', '<div class="studio-empty">The first listening day will appear here as soon as birds are heard.</div>');
    return;
  }
  const requested = params.get('day');
  const initialDay = journal.days.some(row => row.day === requested) ? requested : journal.days[0].day;
  const stylesByName = new Map(library.styles.map(style => [style.name, style]));
  const previews = portfolioImages(recent.images);
  const generationHint = library.key_set
    ? 'This uses one paid image generation and takes about two minutes. The result goes to the archive.'
    : 'Run birdframe set-key for your image provider to enable generation.';
  app.innerHTML = shell('reimagine', `
    <section class="studio-work-head">
      <div><h2>Reimagine a day</h2><p>Start with a listening day and choose a style for a new edition.</p></div>
      <label class="studio-day"><span>Listening day</span><select id="reimagineDay">${journal.days.map(row => `<option value="${attr(row.day)}" ${row.day === initialDay ? 'selected' : ''}>${esc(dateLabel(row.day))} · ${num(row.species)} species</option>`).join('')}</select></label>
    </section>
    <div class="studio-work-layout">
      <div id="directionHost"></div>
      <aside class="studio-create" id="createEdition" hidden aria-labelledby="studioCreateTitle">
        <h3 id="studioCreateTitle">Make an edition</h3>
        <label><span>Style</span><select id="reimagineStyle">${styleOptions(library.styles)}</select></label>
        <p id="selectedStyleStory"></p>
        <button type="button" class="btn" id="makePicture" ${library.key_set ? '' : 'disabled'}>Create edition</button>
        <p id="makeStatus" role="status">${esc(generationHint)}</p>
        <div id="makePreview"></div>
      </aside>
    </div>`);

  const ui = id => app.querySelector('#' + id);
  const host = ui('directionHost');
  const daySelect = ui('reimagineDay');
  const styleSelect = ui('reimagineStyle');
  const create = ui('createEdition');
  const make = ui('makePicture');
  const status = ui('makeStatus');
  const preview = ui('makePreview');
  let direction = null;
  let dayRequest = 0;

  const describeStyle = () => {
    const name = styleSelect.value;
    const style = stylesByName.get(name);
    const rec = direction?.recommendations.find(item => item.name === name);
    ui('selectedStyleStory').textContent = rec?.reason || style?.description || '';
    host.querySelectorAll('[data-choose-style]').forEach(choice =>
      choice.setAttribute('aria-pressed', String(choice.dataset.chooseStyle === name)));
  };
  const loadDay = async day => {
    direction = null;
    create.hidden = true;
    preview.innerHTML = '';
    status.textContent = generationHint;
    host.innerHTML = '<p class="studio-empty" role="status">Reading the listening day…</p>';
    const request = ++dayRequest;
    const selected = () => routeIsCurrent(token) && request === dayRequest;
    let value;
    try { value = await api(`/api/art-direction/${encodeURIComponent(day)}`); }
    catch (error) {
      if (selected()) host.innerHTML = `<div class="studio-empty"><p>${esc(error.message)}</p><button type="button" class="btn secondary" data-retry-day>Try again</button></div>`;
      return;
    }
    if (!selected()) return;
    direction = value;
    const existing = direction.editions.length ? `<section class="studio-existing">
      <h3>Other editions from this day</h3>
      <div>${direction.editions.map(image => `<button type="button" data-lightbox="${artLightbox(image.id)}" data-alt="${attr(altText(image))}" data-caption="${attr(esc(nice(image.style)))}">${artImg(image.id, 160, altText(image))}<span>${esc(nice(image.style))}</span></button>`).join('')}</div>
    </section>` : '';
    const recommendations = direction.recommendations.length ? `<section class="studio-recs">
      <h3>Styles for this day</h3>
      <div>${recommendationCards(direction, stylesByName, previews)}</div>
    </section>` : '';
    host.innerHTML = `${fingerprint(direction)}${direction.species.length ? recommendations : '<p class="studio-empty">No well-supported species are available to picture on this day.</p>'}${existing}`;
    styleSelect.value = direction.recommendations[0]?.name || library.styles[0]?.name || '';
    describeStyle();
    create.hidden = !direction.species.length;
    initChartTooltips(host);
    history.replaceState(null, '', `#pictures/reimagine?day=${encodeURIComponent(day)}`);
  };
  daySelect.addEventListener('change', () => loadDay(daySelect.value));
  styleSelect.addEventListener('change', describeStyle);
  host.addEventListener('click', event => {
    if (event.target.closest('[data-retry-day]')) loadDay(daySelect.value);
    const choice = event.target.closest('[data-choose-style]');
    if (!choice || styleSelect.disabled) return;
    styleSelect.value = choice.dataset.chooseStyle;
    describeStyle();
    if (matchMedia('(max-width: 780px)').matches) create.scrollIntoView({block: 'center'});
  });

  make.addEventListener('click', async () => {
    const day = daySelect.value;
    const style = styleSelect.value;
    daySelect.disabled = styleSelect.disabled = make.disabled = true;
    host.querySelectorAll('[data-choose-style]').forEach(button => { button.disabled = true; });
    preview.innerHTML = '';
    status.textContent = 'Starting the painter…';
    try {
      const requested = await api('/api/generate', formBody({style, day}));
      const busy = requested.status === 'running';
      const started = Date.now();
      while (routeIsCurrent(token) && Date.now() - started < 10 * 60_000) {
        await delay(1800);
        if (!routeIsCurrent(token)) return;
        const job = await api('/api/generate/status').catch(() => null);
        if (!routeIsCurrent(token)) return;
        if (!job || job.state === 'running') {
          status.textContent = busy ? 'The painter is busy with another edition.' : `Painting ${dateLabel(day, 'short')}… ${Math.round((Date.now() - started) / 1000)}s`;
          continue;
        }
        if (busy || job.day && job.day !== day) {
          status.textContent = 'The painter is available again. Select Create edition to start yours.';
        } else if (job.state === 'done') {
          status.textContent = 'Your new edition is ready.';
          preview.innerHTML = `<a class="studio-new-print" href="#pictures/editions?print=${job.image_id}">${artImg(job.image_id, 160, `New ${nice(style)} edition`)}<span>View your new print →</span></a>`;
        } else {
          status.textContent = job.state === 'empty' ? 'No well-supported species are available to picture on this day.' : `Could not generate: ${job.result || job.state}`;
        }
        return;
      }
      status.textContent = 'The painter is taking longer than expected. Check the archive later.';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      daySelect.disabled = styleSelect.disabled = make.disabled = false;
      host.querySelectorAll('[data-choose-style]').forEach(button => { button.disabled = false; });
    }
  });
  await loadDay(initialDay);
}

const paletteClasses = new Map([
  ['British Naturalists', 'herbarium'], ['Decorative Histories', 'ochre'], ['Data Portraits', 'night'],
  ['Story & Folk', 'berry'], ['Material Experiments', 'ink'], ['Print Traditions', 'terracotta'],
]);

function styleVisual(style, image, compact = false) {
  const tone = paletteClasses.get(style?.collection) || 'herbarium';
  const media = style?.has_preview
    ? `<img loading="lazy" src="/api/styles/${encodeURIComponent(style.name)}/preview.png" alt="">`
    : image ? artImg(image.id, compact ? 120 : 240, '') : '';
  return `<span class="studio-style-visual studio-tone-${tone} ${media ? 'has-art' : ''}" aria-hidden="true">
    ${media || `<span class="studio-style-initial">${esc(nice(style?.name).charAt(0))}</span>`}
  </span>`;
}

function styleCard(style, image) {
  return `<article class="studio-style-card" data-style-card data-collection="${attr(style.collection)}" data-search="${attr([nice(style.name), style.description, style.lineage, style.medium, style.palette, ...(style.affinities || [])].join(' ').toLowerCase())}">
    <button type="button" data-open-style="${attr(style.name)}">
      ${styleVisual(style, image)}
      <span class="studio-style-card-top"><span>${esc(style.collection)}</span><span aria-hidden="true">↗</span></span>
      <strong>${esc(nice(style.name))}</strong>
      ${style.pinned ? '<span class="studio-pinned">House style</span>' : ''}
      <span class="studio-style-description">${esc(style.description || style.prompt)}</span>
    </button>
  </article>`;
}

function styleDetail(style, keySet, image) {
  const source = /^https?:\/\//.test(style.source || '') ? `<a href="${attr(style.source)}" target="_blank" rel="noopener">Collection source ↗</a>` : '';
  return `<div class="studio-style-top">
      ${styleVisual(style, image)}
      <div><div class="eyebrow">${esc(style.collection)}</div><h2 id="studioLibraryTitle">${esc(nice(style.name))}</h2><p>${esc(style.description)}</p>
      ${!style.has_preview && image ? '<small>Shown with an edition from your archive.</small>' : ''}</div>
    </div>
    <dl class="studio-style-dna">
      <div><dt>Lineage</dt><dd>${esc(style.lineage || 'Personal studio')}</dd></div>
      <div><dt>Material</dt><dd>${esc(style.medium || 'Mixed media')}</dd></div>
      <div><dt>Palette</dt><dd>${esc(style.palette || 'Led by the listening day')}</dd></div>
      ${style.affinities?.length ? `<div><dt>Best with</dt><dd>${tagList(style.affinities)}</dd></div>` : ''}
    </dl>
    <div class="studio-library-actions">
      <button type="button" class="btn" data-edit-style="${attr(style.name)}">Edit style</button>
      <button type="button" class="btn secondary" data-pin-style="${attr(style.name)}">${style.pinned ? 'Switch to responsive' : 'Use as house style'}</button>
      ${source}
    </div>
    <details class="studio-notes"><summary>Read the full prompt</summary><p class="prompt-copy">${esc(style.prompt)}</p>${style.avoid ? `<h3>Avoid</h3><p>${esc(style.avoid)}</p>` : ''}</details>
    <div class="studio-library-actions studio-library-maintenance">
      <button type="button" class="text-link" data-preview-style="${attr(style.name)}" ${keySet ? '' : 'disabled'}>${style.has_preview ? 'Regenerate example' : 'Generate example'}</button>
      <button type="button" class="text-link danger-link" data-delete-style="${attr(style.name)}">Delete style</button>
      ${keySet ? '' : '<small>Set an image provider key to generate examples.</small>'}
    </div>
    <p class="studio-library-status" role="status"></p>`;
}

function styleEditor(style) {
  return `<h2 id="studioLibraryTitle">${style ? `Edit ${esc(nice(style.name))}` : 'Create a style'}</h2>
  <form class="editor studio-editor" id="styleForm">
    <div class="editor-pair"><label>Name<input name="name" value="${attr(style?.name)}" required></label><label>Collection<input name="collection" value="${attr(style?.collection || 'Personal Studio')}" required></label></div>
    <label>Description<textarea name="description" rows="3">${esc(style?.description)}</textarea></label>
    <label>Historic lineage<input name="lineage" value="${attr(style?.lineage)}"></label>
    <div class="editor-pair"><label>Medium<input name="medium" value="${attr(style?.medium)}"></label><label>Palette<input name="palette" value="${attr(style?.palette)}"></label></div>
    <label>Best with<input name="affinities" value="${attr(style?.affinities?.join(', '))}" placeholder="dawn-heavy, rain, species-rich"></label>
    <label>Collection source<input name="source" type="url" value="${attr(style?.source)}" placeholder="https://…"></label>
    <label>Prompt<textarea name="prompt" rows="6" required>${esc(style?.prompt || 'A distinctive artwork depicting {scene}.')}</textarea><small>Use <code>{scene}</code> where the listening day goes.</small></label>
    <label>Avoid<textarea name="avoid" rows="3">${esc(style?.avoid)}</textarea></label>
    <div class="button-row"><button class="btn" type="submit">Save style</button><button class="btn secondary" type="button" data-close-library>Cancel</button></div>
    <p class="studio-library-status" role="status"></p>
  </form>`;
}

async function renderLibrary(token, previous = {}) {
  const [data, history] = await Promise.all([api('/api/styles'), api('/api/history').catch(() => ({images: []}))]);
  if (!routeIsCurrent(token)) return;
  const previews = portfolioImages(history.images);
  const stylesByName = new Map(data.styles.map(style => [style.name, style]));
  const collections = [...new Set(data.styles.map(style => style.collection))].sort();
  const houseStyle = data.styles.find(style => style.pinned);
  app.innerHTML = shell('library', `
    <section class="studio-director">
      <div><h2>Daily art direction</h2>
        <p>Match the style to the birds, weather, and rhythm of each listening day, or rotate through the collection.</p></div>
      <div>
        <div class="segmented" role="group" aria-label="Daily art direction">
          <button type="button" data-style-mode="responsive" class="${data.mode === 'responsive' ? 'active' : ''}" aria-pressed="${data.mode === 'responsive'}">Responsive</button>
          <button type="button" data-style-mode="rotate" class="${data.mode === 'rotate' ? 'active' : ''}" aria-pressed="${data.mode === 'rotate'}">Rotate styles</button>
        </div>
        ${houseStyle ? `<button type="button" class="text-link studio-house-link" data-open-style="${attr(houseStyle.name)}">House style · ${esc(nice(houseStyle.name))} ↗</button>` : ''}
      </div>
    </section>
    <section class="studio-style-library">
      <div class="studio-section-head"><h2>Style library</h2><button type="button" class="btn" id="newStyle">Create a style</button></div>
      <div class="studio-filters studio-style-filters">
        <label class="studio-filter-search"><span>Search styles</span><input id="styleSearch" type="search" placeholder="Name, medium, or lineage"></label>
        <label><span>Collection</span><select id="collectionFilter"><option value="">All collections</option>${collections.map(value => `<option value="${attr(value)}">${esc(value)}</option>`).join('')}</select></label>
        <span id="styleResult" role="status"></span>
      </div>
      <div class="studio-style-grid" id="styleGrid">${data.styles.map(style => styleCard(style, previews.get(style.name))).join('')}</div>
      <p class="studio-empty" id="styleEmpty" hidden>No styles match these filters.</p>
    </section>
    <dialog class="studio-modal studio-library-modal" id="studioLibraryDialog" aria-labelledby="studioLibraryTitle">
      <button class="studio-close" type="button" aria-label="Close style" data-close-library>×</button>
      <div class="studio-library-content"></div>
    </dialog>`);

  const page = app.querySelector('.pictures-page');
  const search = page.querySelector('#styleSearch');
  const collection = page.querySelector('#collectionFilter');
  const dialog = page.querySelector('#studioLibraryDialog');
  const content = dialog.querySelector('.studio-library-content');
  let editing = null;
  search.value = previous.query || '';
  if (collections.includes(previous.collection)) collection.value = previous.collection;

  const filter = () => {
    const query = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    page.querySelectorAll('[data-style-card]').forEach(card => {
      const visible = query.every(word => card.dataset.search.includes(word))
        && (!collection.value || card.dataset.collection === collection.value);
      card.hidden = !visible;
      if (visible) shown += 1;
    });
    page.querySelector('#styleResult').textContent = `${num(shown)} ${shown === 1 ? 'style' : 'styles'}`;
    page.querySelector('#styleEmpty').hidden = Boolean(shown);
  };
  search.addEventListener('input', filter);
  collection.addEventListener('change', filter);
  filter();

  const refresh = open => renderLibrary(token, {query: search.value, collection: collection.value, open});
  const show = html => {
    content.innerHTML = html;
    dialog.scrollTop = 0;
    if (!dialog.open) dialog.showModal();
    else dialog.querySelector('.studio-close').focus();
  };
  const openDetail = name => {
    const style = stylesByName.get(name);
    if (style) show(styleDetail(style, data.key_set, previews.get(name)));
  };
  const openEditor = style => {
    editing = style?.name || null;
    show(styleEditor(style));
    content.querySelector('[name="name"]').focus();
  };
  if (previous.open) openDetail(previous.open);
  page.querySelector('#newStyle').addEventListener('click', () => openEditor(null));

  dialog.addEventListener('submit', async event => {
    const form = event.target;
    if (form.id !== 'styleForm') return;
    event.preventDefault();
    const body = Object.fromEntries(new FormData(form));
    body.name = body.name.trim();
    body.affinities = body.affinities.split(',').map(item => item.trim()).filter(Boolean);
    const status = form.querySelector('[role="status"]');
    const save = form.querySelector('[type="submit"]');
    save.disabled = true;
    try {
      const result = await api(`/api/styles/${encodeURIComponent(editing || body.name || 'style')}`, {
        method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body),
      });
      await refresh(result.saved);
    } catch (error) { status.textContent = error.message; }
    finally { save.disabled = false; }
  });

  page.addEventListener('click', async event => {
    const open = event.target.closest('[data-open-style]');
    if (open) openDetail(open.dataset.openStyle);
    if (event.target === dialog || event.target.closest('[data-close-library]')) dialog.close();
    const edit = event.target.closest('[data-edit-style]');
    if (edit) openEditor(stylesByName.get(edit.dataset.editStyle));
    const mode = event.target.closest('[data-style-mode]');
    const pin = event.target.closest('[data-pin-style]');
    const preview = event.target.closest('[data-preview-style]');
    const remove = event.target.closest('[data-delete-style]');
    const control = mode || pin || preview || remove;
    if (!control) return;

    const status = content.querySelector('[role="status"]');
    const label = control.textContent;
    control.disabled = true;
    try {
      if (mode) {
        await api(`/api/styles/mode/${mode.dataset.styleMode}`, {method: 'POST'});
        if (routeIsCurrent(token)) toast('Daily art direction updated.');
        await refresh();
      } else if (pin) {
        const style = stylesByName.get(pin.dataset.pinStyle);
        await api(style.pinned ? '/api/styles/unpin' : `/api/styles/${encodeURIComponent(style.name)}/pin`, {method: 'POST'});
        await refresh(dialog.open ? style.name : null);
      } else if (preview) {
        if (!confirm('Generate a style example using one paid image generation?')) return;
        const path = `/api/styles/${encodeURIComponent(preview.dataset.previewStyle)}/preview`;
        preview.textContent = 'Painting example…';
        await api(path, {method: 'POST'});
        for (let i = 0; i < 120; i++) {
          await delay(3000);
          if (!routeIsCurrent(token) || !preview.isConnected) return;
          const job = await api(path + '-status');
          if (job.status === 'generating') continue;
          if (job.status === 'ready') {
            await refresh(dialog.open ? preview.dataset.previewStyle : null);
            return;
          }
          throw new Error(job.detail || 'The example is unavailable for these settings.');
        }
        throw new Error('The painter is still working. Check the library later.');
      } else if (confirm(`Delete the “${nice(remove.dataset.deleteStyle)}” style?`)) {
        await api(`/api/styles/${encodeURIComponent(remove.dataset.deleteStyle)}`, {method: 'DELETE'});
        await refresh();
        if (routeIsCurrent(token)) toast('Style deleted.');
      }
    } catch (error) {
      if (dialog.open && status?.isConnected) status.textContent = error.message;
      else if (routeIsCurrent(token)) toast(error.message);
    } finally {
      control.disabled = false;
      control.textContent = label;
    }
  });
}

export async function renderPictures(token, subpage = 'editions', params = new URLSearchParams()) {
  const page = aliases[subpage] || subpage;
  if (page === 'reimagine') return renderReimagine(token, params);
  if (page === 'library') return renderLibrary(token);
  return renderEditions(token, params);
}
