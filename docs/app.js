import { campuses, categories, matches, normalized, shanghaiDate, dayMs, hasPrivateInfo } from './shared.js';
import { mountUniGun } from './unigun.js';

const $ = (selector, node = document) => node.querySelector(selector);
const $$ = (selector, node = document) => [...node.querySelectorAll(selector)];
const words = JSON.parse($('#translations').textContent);
const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const api = local ? '' : 'https://lost-api.hachile.org';
const keyName = 'tongji-lost-key-v1';
const starsKey = 'tongji-lost-stars-v1';
let favorites = new Set();
const modal = $('#modal');
const body = $('#modal-body');
const languages = $('.languages');
const format = new Intl.DateTimeFormat(document.documentElement.lang, {
  year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Asia/Shanghai'
});
const data = { posts: [], inbox: [], sent: [] };
let notices = [];
let error = '';
let loading = true;
let limit = 12;
let requestVersion = 0;
let currentTab = 'posts';
let backAction;
let toastTimer;
let busy = false;
let token = '';
try { token = localStorage.getItem(keyName) || ''; } catch {}

function icon(name) {
  return `<svg class="icon" aria-hidden="true"><use href="/assets/icons.svg#${name}"></use></svg>`;
}

function icons(node) {
  $$('[data-icon]', node).forEach(el => { el.outerHTML = icon(el.dataset.icon); });
}

function html(text) {
  return String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function toast(message) {
  const box = $('#toast');
  if (modal.open) modal.append(box);
  else document.body.append(box);
  box.textContent = message;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 3600);
}

function message(err) {
  return Object.hasOwn(words, err.message) ? words[err.message] : words.network;
}

async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
    toast(words.copied);
  } catch {
    window.prompt(words.copy, value);
  }
}

function setKey(value) {
  try { localStorage.setItem(keyName, value); } catch { throw Error('storage'); }
  token = value;
}

function ensureKey() {
  if (token) return;
  const random = crypto.getRandomValues(new Uint8Array(32));
  setKey(Array.from(random, n => n.toString(16).padStart(2, '0')).join(''));
}

async function request(path, method = 'GET', payload, key = token) {
  const headers = {};
  if (key) headers.Authorization = 'Bearer ' + key;
  if (payload) headers['Content-Type'] = 'application/json';
  const result = await fetch(api + '/api/' + path, {
    method, headers, body: payload ? JSON.stringify(payload) : undefined, signal: AbortSignal.timeout(20000)
  });
  const json = await result.json();
  if (!result.ok) throw Error(json.error);
  return json;
}

const params = new URLSearchParams(location.search);
const valid = (value, choices, fallback) => choices.includes(value) ? value : fallback;
const filter = {
  query: (params.get('q') || '').slice(0, 70),
  kind: valid(params.get('kind'), ['lost', 'found'], 'all'),
  category: valid(params.get('category'), categories, 'allCat'),
  campus: valid(params.get('campus'), campuses, ''),
  sort: params.get('sort') === 'oldest' ? 'oldest' : 'newest'
};

function currentPage() {
  return valid(location.hash.slice(1), ['mine', 'saved', 'guide'], 'board');
}

function setQuery(name, value) {
  const url = new URL(location.href);
  if (value) url.searchParams.set(name, value);
  else url.searchParams.delete(name);
  history.replaceState(null, '', url);
}

function updateFilters(changes) {
  Object.assign(filter, changes);
  limit = 12;
  const url = new URL(location.href);
  for (const [key, value] of Object.entries(filter)) {
    const param = key === 'query' ? 'q' : key;
    if (['', 'all', 'allCat', 'newest'].includes(value)) url.searchParams.delete(param);
    else url.searchParams.set(param, value);
  }
  history.replaceState(null, '', url);
  $('#query').value = filter.query;
  $('#campus').value = filter.campus;
  $('#sort').value = filter.sort;
  for (const name of ['kind', 'category']) {
    $$('[data-' + name + ']').forEach(el => {
      el.setAttribute('aria-pressed', String(el.dataset[name] === filter[name]));
    });
  }
  render();
}

function showPage() {
  const page = currentPage();
  $$('[data-view]').forEach(el => { el.hidden = el.dataset.view !== page; });
  $$('[data-page]').forEach(el => {
    if (el.dataset.page === page) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
  document.title = words.brand + ' | ' + (page === 'saved' ? words.favorites : words[page]);
  render();
}

function relatedTo(post) {
  return matches(post, notices);
}

function emptyState(text, button = '') {
  return `<div class="empty"><img src="/assets/empty.webp" alt="" width="112" height="112"><p>${text}</p>${button}</div>`;
}

function photo(post) {
  return api + '/api/posts/' + post.id + '/photo';
}

function star(id) {
  const active = favorites.has(id);
  const label = active ? words.unstar : words.bookmark;
  return `<button class="star-button" type="button" data-star="${id}" aria-pressed="${active}"
    aria-label="${html(label)}" title="${html(label)}">${active ? '★' : '☆'}</button>`;
}

function row(post, mine = false) {
  const pic = post.hasPhoto ? photo(post) : '/assets/' + post.category + '.webp';
  const count = mine && currentTab === 'posts' ? data.inbox.filter(c => c.post_id === post.id).length : 0;
  const label = post.closed ? 'closed' : post.kind;
  const date = format.format(new Date(post.day));
  const content = `<button class="row" data-post="${post.id}">
    <span class="thumb ${post.hasPhoto ? 'with-photo' : ''}"><img src="${pic}" alt="" loading="lazy"></span>
    <span class="row-text">
      <span class="row-title"><span class="badge ${label}">${words[label]}</span><strong>${html(post.title)}</strong></span>
      <span class="meta">${icon('MapPin')}${words[post.campus]} / ${html(post.place)}</span>
      <span class="meta">${icon('CalendarDays')}${date}</span>
      ${count ? '<span class="count">' + words.received + ' (' + count + ')</span>' : ''}
    </span>${icon('ChevronRight')}
  </button>`;
  return mine || post.closed ? content : `<div class="public-row">${content}${star(post.id)}</div>`;
}

function render() {
  const page = currentPage();
  if (page === 'guide') return;
  const mine = page === 'mine';
  const results = $(mine ? '#my-list' : page === 'saved' ? '#favorites-list' : '#results');
  if (loading) {
    results.innerHTML = '<p class="wait">' + words.loading + '</p>';
    return;
  }
  if (error) {
    results.innerHTML = emptyState(error, `<button class="text-link" data-action="refresh">${words.retry}</button>`);
    return;
  }
  let items;
  let empty;
  if (page === 'saved') {
    // Closed or expired notices can still be unstarred without accessing private records.
    const visible = new Map(notices.map(post => [post.id, post]));
    items = [...favorites].reverse().map(id => visible.get(id) || {id, unavailable: true});
    empty = emptyState(words.emptyFavorites);
  } else if (mine) {
    items = currentTab === 'posts' ? data.posts : data.sent.map(c => notices.find(p => p.id === c.post_id)).filter(Boolean);
    empty = emptyState(currentTab === 'posts' ? words.noneMine : words.noneClues);
  } else {
    const terms = normalized(filter.query).split(' ').filter(Boolean);
    items = notices.filter(post => {
      if (filter.kind !== 'all' && post.kind !== filter.kind) return false;
      if (filter.campus && post.campus !== filter.campus) return false;
      if (filter.category !== 'allCat' && post.category !== filter.category) return false;
      const text = normalized([post.title, post.place, post.description, words[post.category], words[post.campus]].join(' '));
      return terms.every(term => text.includes(term));
    });
    if (filter.sort === 'oldest') items.reverse();
    const filtered = terms.length || filter.category !== 'allCat' || filter.campus || filter.kind !== 'all';
    empty = filtered ? emptyState(words.noResults, `<button class="text-link" data-action="reset">${words.reset}</button>`) : emptyState(words.empty);
  }
  results.innerHTML = items.length ? items.slice(0, limit).map(p => p.unavailable
    ? `<div class="public-row"><p class="row hint">${words.unavailable}</p>${star(p.id)}</div>`
    : row(p, mine)).join('') : empty;
  if (items.length > limit) results.insertAdjacentHTML('beforeend', `<button class="more text-link" data-action="more">${words.more}</button>`);
}

async function refresh(initial = false) {
  const version = ++requestVersion;
  loading = true;
  error = '';
  render();
  try {
    const [publicData, personal] = await Promise.all([
      request('posts', 'GET', null, ''),
      token ? request('mine') : {posts: [], inbox: [], sent: []}
    ]);
    if (version !== requestVersion) return;
    notices = publicData.posts;
    Object.assign(data, personal);
    $('#indicator').hidden = !data.inbox.length;
  } catch (err) { if (version === requestVersion) error = message(err); }
  if (version !== requestVersion) return;
  loading = false;
  render();
  if (initial && !error && !modal.open) {
    const params = new URLSearchParams(location.search);
    if (params.has('post')) detail(params.get('post'));
    else if (['found', 'lost'].includes(params.get('new'))) compose(params.get('new'));
    else if (params.has('key')) keyDialog();
  }
}

// Keep private credentials out of URLs, including language and share links.
function dialog(title, goBack = null) {
  backAction = goBack;
  $('[data-action="back"]').hidden = !backAction;
  $('#modal-title').textContent = title;
  body.replaceChildren();
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
  $('.modal-inner').scrollTop = 0;
  $('[data-action="dismiss"]').focus({ preventScroll: true });
}

function dismiss() {
  if (busy) return;
  modal.close();
  body.replaceChildren();
  const box = $('#toast');
  if (modal.contains(box)) document.body.append(box);
  for (const key of ['post', 'new', 'key']) setQuery(key, '');
}

async function submit(form, task) {
  if (busy) return;
  busy = true;
  const button = $('[type="submit"]', form);
  button.disabled = true;
  const failure = $('.error', form);
  failure.textContent = '';
  try {
    await task();
  } catch (err) {
    failure.textContent = message(err);
  } finally {
    button.disabled = false;
    busy = false;
  }
}

function submitHandler(form, task) {
  // Keep validation feedback in the selected page language, even on a foreign device.
  form.noValidate = true;
  form.onsubmit = event => {
    event.preventDefault();
    if (!form.checkValidity()) {
      const field = $(':invalid', form);
      $('.error', form).textContent = field.type === 'date' ? words.invalidDay : words.invalid;
      field.focus();
      return;
    }
    submit(form, task);
  };
}

function showClue(clue) {
  const card = document.createElement('div');
  card.className = 'clue';
  card.innerHTML = `<p>${html(clue.note)}</p><div><strong>${html(clue.contact)}</strong><button class="text-link">${words.copy}</button></div>`;
  $('button', card).onclick = () => copy(clue.contact);
  body.append(card);
}

function detail(id, previous = null) {
  const owned = data.posts.find(p => p.id === id);
  const post = owned || notices.find(p => p.id === id);
  if (!post) {
    dismiss();
    toast(words.unavailable);
    return;
  }
  setQuery('post', post.id);
  dialog(words.detail, previous);
  const kind = post.kind;
  const day = kind === 'lost' ? words.lostDay : words.foundDay;
  const label = post.closed ? 'closed' : kind;
  body.innerHTML = `<div class="detail">
    <div class="row-title"><span class="badge ${label}">${words[label]}</span><h3>${html(post.title)}</h3></div>
    <p class="meta">${icon('MapPin')}${words[post.campus]} / ${html(post.place)}</p>
    <p class="meta">${icon('CalendarDays')}${day} ${format.format(new Date(post.day))}</p>
    <p class="meta">${icon('LayoutGrid')}${words[post.category]}</p>
    ${post.description ? '<p class="description">'+html(post.description)+'</p>' : ''}
    ${post.hasPhoto ? '<img class="photo" src="'+photo(post)+'" alt="">' : ''}
  </div><div class="buttons"></div>`;
  const buttons = $('.buttons', body);
  function add(label, action, cls = 'outline', name = '') {
    const button = document.createElement('button');
    button.className = cls;
    button.innerHTML = (name ? icon(name) : '') + label;
    button.onclick = action;
    buttons.append(button);
  }
  const reopen = () => detail(id, previous);
  const sent = data.sent.find(c => c.post_id === id);
  if (owned && !post.closed) {
    const resolve = kind === 'lost' ? words.resolveLost : words.resolveFound;
    add(resolve, () => confirmChange(resolve, words.closeHint, 'posts/'+id, 'PATCH', reopen), 'primary', 'Check');
    add(words.edit, () => compose(kind, post, reopen));
  } else if (!owned && !sent) {
    const reply = kind === 'lost' ? words.replyLost : words.replyFound;
    add(reply, () => replyDialog(post, reply, reopen), 'primary', 'MessageSquare');
  }
  if (!post.closed) add(words.share, () => copy(location.origin + location.pathname + '?post=' + id), 'outline', 'Share2');
  if (!post.closed && notices.some(p => p.id === id)) buttons.insertAdjacentHTML('beforeend', star(id));
  if (owned) add(words.delete, () => confirmChange(words.delete, words.deleteHint, 'posts/'+id, 'DELETE', reopen), 'danger');
  if (post.closed) return;
  if (owned) {
    const clues = data.inbox.filter(clue => clue.post_id === id);
    body.insertAdjacentHTML('beforeend', `<h3 class="section-label">${words.received} (${clues.length})</h3>`);
    if (!clues.length) body.insertAdjacentHTML('beforeend', `<p class="hint">${words.noReplies}</p>`);
    clues.forEach(showClue);
  } else if (sent) {
    body.insertAdjacentHTML('beforeend', `<h3 class="section-label">${words.alreadySent}</h3>`);
    showClue(sent);
    add(words.withdraw, () => confirmChange(words.withdraw, words.withdrawHint, 'clues/'+sent.id, 'DELETE', reopen));
  }
  const related = relatedTo(post);
  if (related.length) {
    body.insertAdjacentHTML('beforeend', `<h3 class="section-label">${words.possible} (${related.length})</h3>`);
    body.insertAdjacentHTML('beforeend', related.map(p => row(p)).join(''));
    $$('[data-post]', body).forEach(button => {
      button.onclick = () => detail(button.dataset.post, () => detail(id));
    });
  }
}

function replyDialog(post, title, reopen) {
  dialog(title, reopen);
  body.append($('#reply').content.cloneNode(true));
  icons(body);
  const form = $('#clue-form');
  const id = crypto.randomUUID();
  submitHandler(form, async () => {
    ensureKey();
    await request('posts/'+post.id+'/clues', 'POST', { id, ...Object.fromEntries(new FormData(form)) });
    await refresh();
    reopen();
    toast(words.alreadySent);
  });
}

function confirmChange(label, hint, url, method, reopen) {
  dialog(label, reopen);
  body.innerHTML = `<form><p>${hint}</p><p class="error" role="alert"></p><div class="form-footer">
    <button type="button" data-action="back" class="outline">${words.cancel}</button>
    <button type="submit" class="primary">${words.confirm}</button>
  </div></form>`;
  submitHandler($('form', body), async () => {
    await request(url, method, method === 'PATCH' ? { close: true } : undefined);
    busy = false;
    dismiss();
    toast(words.saved);
    await refresh();
  });
}

// Re-encode locally so the upload has bounded dimensions and no camera metadata.
async function compress(file) {
  if (file.size > 12 * 1024 * 1024 || !/^image\/(jpeg|png|webp|avif)$/.test(file.type)) throw Error('photoError');
  const image = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1200 / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  for (const quality of [0.84, 0.68, 0.5, 0.32, 0.2]) {
    const url = canvas.toDataURL('image/jpeg', quality);
    if (url.length < 300000) return url;
  }
  throw Error('photoError');
}

function compose(kind, existing = null, reopen = null) {
  dialog(existing ? words.edit : words.publish, reopen);
  if (!existing) setQuery('new', kind);
  body.append($('#compose').content.cloneNode(true));
  icons(body);
  const form = $('#post-form');
  const fields = form.elements;
  const id = existing?.id || crypto.randomUUID();
  const submitButton = $('[type="submit"]', form);
  const preview = $('#preview');
  const removePhoto = $('#remove-photo');
  const upload = $('#file');
  let pendingPhoto = 0;
  let keepPhoto = Boolean(existing?.hasPhoto);
  let picture = '';
  const category = fields.category;

  function setKind(next) {
    kind = next;
    if (!existing) setQuery('new', kind);
    $$('[data-type]', form).forEach(button => button.setAttribute('aria-pressed', String(button.dataset.type === kind)));
    $('#day-label').textContent = kind === 'lost' ? words.lostDay : words.foundDay;
  }
  function updatePhoto() {
    const blocked = category.value === 'card';
    if (blocked) {
      picture = '';
      keepPhoto = false;
      pendingPhoto++;
      submitButton.disabled = busy;
    }
    $('#add-photo').hidden = blocked;
    $('#card-privacy').hidden = !blocked;
    preview.hidden = removePhoto.hidden = !(picture || keepPhoto);
    if (picture) preview.src = picture;
    else if (keepPhoto) preview.src = photo(existing);
    else preview.removeAttribute('src');
  }
  setKind(kind);
  fields.day.max = shanghaiDate();
  fields.day.min = shanghaiDate(Date.now() - 365 * dayMs);
  fields.day.value = shanghaiDate();
  if (existing) {
    $('.switch', form).hidden = true;
    for (const field of ['title','category','campus','place','day','description']) fields[field].value = existing[field];
    submitButton.textContent = words.save;
  } else {
    if (filter.category !== 'allCat') category.value = filter.category;
    fields.campus.value = filter.campus;
    $$('[data-type]', form).forEach(button => { button.onclick = () => setKind(button.dataset.type); });
  }
  updatePhoto();
  category.onchange = updatePhoto;
  upload.onchange = async () => {
    const file = upload.files[0];
    if (!file) return;
    const version = ++pendingPhoto;
    submitButton.disabled = true;
    $('.error', form).textContent = '';
    try {
      const result = await compress(file);
      if (!form.isConnected || version !== pendingPhoto) return;
      picture = result;
      keepPhoto = false;
      updatePhoto();
    } catch { $('.error', form).textContent = words.photoError; }
    finally {
      upload.value = '';
      if (version === pendingPhoto) submitButton.disabled = false;
    }
  };
  removePhoto.onclick = () => {
    pendingPhoto++;
    picture = '';
    keepPhoto = false;
    submitButton.disabled = false;
    updatePhoto();
  };
  submitHandler(form, async () => {
    const input = Object.fromEntries(new FormData(form));
    if ([input.title, input.description, input.place].some(hasPrivateInfo)) throw Error('privateInfo');
    ensureKey();
    await request(existing ? 'posts/'+id : 'posts', existing ? 'PATCH' : 'POST', {
      ...input, id, kind, keepPhoto, photo: picture.split(',')[1]
    });
    setQuery('new', '');
    await refresh();
    if (error) {
      busy = false;
      dismiss();
    } else detail(id);
    toast(existing ? words.saved : words.posted);
  });
}

function keyDialog() {
  setQuery('key', '1');
  dialog(words.key);
  body.innerHTML = `<form>
    <p>${words.keyInfo}</p>
    <button type="button" id="backup" class="outline">${icon('Copy')}${words.backup}</button>
    <label>${words.restore}<input type="password" autocomplete="off" name="newkey" maxlength="64" required></label>
    <p class="hint">${words.restoreHint}</p><p class="error" role="alert"></p>
    <div class="form-footer"><button class="primary" type="submit">${words.restore}</button></div>
  </form>`;
  $('#backup').onclick = () => {
    try { ensureKey(); copy(token); } catch (err) { toast(message(err)); }
  };
  const form = $('form', body);
  submitHandler(form, async () => {
    const next = form.elements.newkey.value.trim();
    if (!/^[a-f0-9]{64}$/.test(next)) throw Error('badKey');
    const history = await request('mine', 'GET', null, next);
    if (!history.posts.length && !history.sent.length) throw Error('badKey');
    setKey(next);
    busy = false;
    dismiss();
    await refresh();
    toast(words.saved);
  });
}

function search() {
  updateFilters({query: $('#query').value.trim()});
  $('.layout').scrollIntoView({block: 'nearest', behavior: 'smooth'});
}

icons(document);
languages.addEventListener('toggle', () => {
  if (!languages.open) return;
  $$('.language-list a').forEach(link => { link.href = link.pathname + location.search + location.hash; });
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && languages.open) {
    languages.open = false;
    $('summary', languages).focus();
  }
});
document.addEventListener('click', event => {
  if (!languages.contains(event.target)) languages.open = false;
  const button = event.target.closest('button');
  if (!button || busy) return;
  const { open, action, category, kind, post, tab } = button.dataset;
  const id = button.dataset.star;
  if (id && (favorites.has(id) || notices.some(p => p.id === id))) {
    account.toggle(id).then(ok => {
      if (!ok) toast($('#unigun .ug-status')?.textContent || words.starError);
    });
    return;
  }
  if (open === 'key') keyDialog();
  else if (open) compose(open === 'new' ? 'lost' : open);
  if (kind) updateFilters({ kind });
  if (category) updateFilters({ category: category === filter.category ? 'allCat' : category });
  if (post && !event.composedPath().includes(modal)) detail(post);
  if (tab) {
    currentTab = tab;
    limit = 12;
    $$('[data-tab]').forEach(el => el.setAttribute('aria-pressed', String(el === button)));
    render();
  }
  if (action === 'dismiss') dismiss();
  if (action === 'back') backAction?.();
  if (action === 'refresh') refresh();
  if (action === 'reset') updateFilters({ query:'', kind:'all', category:'allCat', campus:'', sort:'newest' });
  if (action === 'more') { limit += 12; render(); }
});

$('#search').onsubmit = event => { event.preventDefault(); search(); };
$('#query').oninput = event => {
  if (!event.target.value) updateFilters({ query: '' });
};
$$('.suggest button').forEach(button => {
  button.onclick = () => { $('#query').value = button.textContent; search(); };
});
$('#campus').onchange = event => updateFilters({campus:event.target.value});
$('#sort').onchange = event => updateFilters({sort:event.target.value});
modal.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
modal.addEventListener('click', event => { if (event.target === modal) dismiss(); });
window.addEventListener('hashchange', () => {
  if (modal.open) dismiss();
  limit = 12;
  showPage();
  window.scrollTo(0, 0);
  if (currentPage() !== 'guide') refresh();
});
window.addEventListener('storage', event => {
  if (event.key !== keyName && event.key !== null) return;
  token = localStorage.getItem(keyName) || '';
  dismiss();
  refresh();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !modal.open && !loading && currentPage() !== 'guide') refresh();
});
// UniGun stores public notice IDs only. The management key stays on the device.
const account = mountUniGun({
  site: 'lost', root: $('#unigun'), lang: document.documentElement.lang === 'zh-Hant' ? 'fz' : document.documentElement.lang,
  read: () => JSON.parse(localStorage.getItem(starsKey) || '[]'),
  write: ids => localStorage.setItem(starsKey, JSON.stringify(ids)),
  valid: id => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id),
  onChange(ids, user) {
    favorites = ids;
    $('#favorites-hint').textContent = user ? words.syncedHint : words.guestHint;
    render();
    $$('[data-star]', modal).forEach(button => {
      if (favorites.has(button.dataset.star) !== (button.getAttribute('aria-pressed') === 'true')) {
        button.outerHTML = star(button.dataset.star);
      }
    });
  }
});
updateFilters({});
showPage();
refresh(true);
