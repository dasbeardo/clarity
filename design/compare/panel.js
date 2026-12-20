import '../../style.css';
import './panel.css';
import { mountWordmarks } from '../../src/ui/wordmark.js';
import { versions } from './revisions.js';
import { topics } from './topics.js';
import { empty, order, storageKey, readReview, route, parseRoute, summary } from './review.js';
import { player, plot } from './player.js';

const shots = import.meta.glob('./views/*.png', { eager: true, import: 'default', query: '?url' });
const $ = selector => document.querySelector(selector);
const packed = $('#packed');
const media = packed && JSON.parse(packed.textContent);
const base = packed ? '' : location.origin + location.pathname;
let blank;
if (packed) {
  const received = document.documentElement.dataset.review;
  delete document.documentElement.dataset.review;
  // Use the build's blank template, never the DOM with notes or browser extensions.
  blank = media.template.replace('<!--payload-->', () =>
    [packed, $('#review-app'), $('#review-style')].map(tag => tag.outerHTML).join(''));
  if (received && !location.hash) location.hash = received;
  $('#link').hidden = true;
  $('#share').textContent = 'save file with picks';
  $('#privacy').textContent = 'Save a copy to send your picks. When someone opens it they can compare their choices with yours. Only the written summary includes notes.';
  $('#method').textContent = 'This portable copy has screenshots from the builds and the listening test. Open any image for a closer look. The live editor trials need the full site.';
  $('#license').href = 'https://github.com/dasbeardo/clarity/blob/' + versions[2].revision + '/public/h1-LICENSE.txt';
}
function exportPicks() {
  const hash = route(view.key, review.picks);
  const page = blank.replace('<html ', '<html data-review="' + hash + '" ');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([page], {type:'text/html;charset=utf-8'}));
  a.download = 'Clarity review.html';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

const number = i => String(i + 1).padStart(2, '0');
let view, review = empty(), timer;
function notify(message) {
  clearTimeout(timer);
  const status = $('#status');
  (document.querySelector('dialog[open]') || document.body).append(status);
  status.textContent = message;
  timer = setTimeout(() => { status.textContent = ''; }, 2600);
}
async function copy(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    notify(message);
  } catch {
    const manual = $('#manual');
    manual.showModal();
    const field = manual.querySelector('textarea');
    field.value = text;
    field.focus();
    field.select();
  }
}
$('#font-details pre').textContent = packed ? media.licenses : '';
$('#font-details').ontoggle = async e => {
  if (!packed && e.target.open && !$('#font-details pre').textContent) {
    try {
      const r = await fetch('./fonts.txt');
      if (r.ok) $('#font-details pre').textContent = await r.text();
    } catch { notify('Font credits unavailable'); }
  }
};
const trial = player($('#trial'), notify);
const warn = () => { $('#persistence').textContent = 'Browser storage unavailable. Copy your review before closing.'; };
try { review = readReview(localStorage.getItem(storageKey)); } catch { warn(); }
function save() {
  try { localStorage.setItem(storageKey, JSON.stringify(review)); } catch { warn(); }
  updatePicks();
}

function updatePicks() {
  const { key, shared } = view;
  $('#count').textContent = Object.keys(review.picks).length + '/' + order.length;
  document.querySelectorAll('.rail a').forEach((a, i) => {
    const picked = order[i] in review.picks;
    a.classList.toggle('marked', picked);
    a.setAttribute('aria-label', topics[order[i]].label + (picked ? ', reviewed' : ''));
  });
  [...$('#picks').children].forEach((b, i) => b.setAttribute('aria-pressed', review.picks[key] === i));
  $('#notes').textContent = $('#note').hidden ? (review.notes[key] ? 'show note' : 'add note') : 'hide note';
  $('#notes').setAttribute('aria-expanded', !$('#note').hidden);
  $('#received').textContent = view.invalid ? 'Unrecognized review link. Only your own picks are shown.'
    : shared ? 'Shared pick — ' + (topics[key].pick[shared[key]] || 'Open') : '';
}

function showReview() {
  const shared = view.shared;
  const table = $('#table');
  table.classList.toggle('with-shared', !!shared);
  table.innerHTML = '<div><strong>Feature</strong><strong>Yours</strong>' +
    (shared ? '<strong>Shared</strong>' : '') + '</div>';
  for (const key of order) {
    const { label, pick } = topics[key];
    const mine = pick[review.picks[key]];
    const theirs = pick[shared?.[key]];
    const row = document.createElement('a');
    row.href = route(key, shared);
    row.onclick = () => $('#results').close();
    row.innerHTML = `<strong>${label}</strong><span>${mine || '—'}</span>${shared ? `<span>${theirs || '—'}</span>` : ''}`;
    if (mine && theirs) {
      const same = mine === theirs;
      const text = document.createElement('small');
      text.textContent = same ? 'agree' : 'discuss';
      text.className = same ? 'match' : 'differ';
      row.querySelector('strong').append(text);
    }
    if (review.notes[key]?.trim()) {
      const note = document.createElement('p');
      note.textContent = review.notes[key];
      row.append(note);
    }
    table.append(row);
  }
  $('#unshare').hidden = !shared;
  $('#share').disabled = !Object.keys(review.picks).length;
  $('#summary').disabled = $('#share').disabled && !Object.values(review.notes).some(s => s.trim());
  $('#results').showModal();
}

function showSamples(key, topic) {
  const listen = key === 'drive';
  const samples = $('#samples');
  samples.innerHTML = '';
  for (const [i, { id, name }] of versions.entries()) {
    const captionOnly = packed && !listen && i === 2;
    const button = document.createElement(captionOnly ? 'div' : 'button');
    button.className = 'sample ' + id;
    const verb = listen ? 'listen' : (packed ? 'detail' : 'try');
    const preview = listen ? '' : `<img alt="" src="${shots['./views/' + key + '-' + id + '.png']}">`;
    button.innerHTML = `<span class="name">${name}</span>
      <span class="verb">${verb}</span>
      ${i < 2 ? `<span class="preview">${preview}</span>` : ''}
      <span class="detail">${topic.intro[i]}</span>`;
    if (captionOnly) button.querySelector('.verb').remove();
    else if (listen) {
      button.setAttribute('aria-pressed', 'false');
      button.onclick = () => trial.listen(id, button, media?.clips[id]);
    } else if (packed) {
      button.onclick = () => {
        $('#still-title').textContent = name;
        $('#still img').src = button.querySelector('img').src;
        $('#still p').textContent = topic.intro[i];
        $('#still').showModal();
      };
    } else button.onclick = () => trial.open(key, i);
    samples.append(button);
  }
  if (listen) {
    const response = packed ? Promise.resolve(media.response) : fetch('./sound/response.json').then(r => r.json());
    response.then(data => {
      if (view.key !== key) return;
      for (const { id } of versions.slice(0, 2)) $('.' + id + ' .preview').innerHTML = plot(data, id);
    }).catch(() => { if (view.key === key) notify('Response plot unavailable'); });
  }
}

function display() {
  trial.close();
  if ($('#results').open) $('#results').close();
  view = parseRoute(location.hash);
  const { key, shared } = view;
  const topic = topics[key];
  const index = order.indexOf(key);
  document.body.dataset.topic = key;
  document.title = topic.label + ' · Compare · Clarity';
  document.querySelectorAll('.rail a').forEach((a, i) => {
    a.href = route(order[i], shared);
    a.setAttribute('aria-current', i === index ? 'page' : 'false');
  });
  $('.brand').href = route(order[0], shared);
  $('select').value = key;
  $('#prev').href = route(order[(index + order.length - 1) % order.length], shared);
  const next = order[(index + 1) % order.length];
  $('#next').href = route(next, shared);
  $('#title').textContent = topic.title;
  $('#task').textContent = media?.tasks[key] || topic.task;
  showSamples(key, topic);
  $('#hint').textContent = [(!packed || key === 'drive') && topic.hint, key !== 'drive' &&
    (packed ? 'Offline comparison · Select an image to enlarge it.' : 'Trials use temporary scores. Switching or leaving discards edits.')
  ].filter(Boolean).join(' ');
  const patch = key === 'drafts' || key === 'drive';
  const ref = $('#reference');
  ref.href = 'https://github.com/dasbeardo/clarity/blob/' + (patch
    ? 'ba1957b14fdd64369a61bd65b7e1d14a7af67c59/v2/patches/' + key + '.patch'
    : versions[2].revision + '/docs/UNIFIED.md#where-to-look');
  ref.textContent = patch ? 'standalone fix ↗' : 'code map ↗';
  $('#picks').replaceChildren(...topic.pick.map((label, i) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = () => {
      if (review.picks[key] === i) delete review.picks[key];
      else review.picks[key] = i;
      save();
    };
    return button;
  }));
  $('#note').value = review.notes[key] ?? '';
  $('#note').hidden = !$('#note').value;
  const last = index === order.length - 1;
  $('#advance').textContent = last ? 'review →' : (next === 'mapping' ? 'MIDI' : topics[next].label.toLowerCase()) + ' →';
  $('#advance').onclick = last ? showReview : () => { location.hash = route(next, shared); };
  updatePicks();
  window.scrollTo(0, 0);
}

mountWordmarks();
for (const [i, key] of order.entries()) {
  $('.rail').insertAdjacentHTML('beforeend', `<a><small>${number(i)}</small>${topics[key].label}</a>`);
  $('select').add(new Option(number(i) + '   ' + topics[key].label, key));
}
for (const v of versions) {
  $('#sources').insertAdjacentHTML('beforeend', `<li class="${v.id}"><a target="_blank" rel="noopener"
    href="https://github.com/${v.repo}/clarity/tree/${v.revision}">${v.name} · ${v.revision.slice(0, 7)}</a></li>`);
}
$('select').onchange = e => { location.hash = route(e.target.value, view.shared); };
$('#notes').onclick = () => {
  $('#note').hidden = !$('#note').hidden;
  if (!$('#note').hidden) $('#note').focus();
  updatePicks();
};
$('#note').oninput = e => { review.notes[view.key] = e.target.value; save(); };
$('#about').onclick = () => $('#info').showModal();
$('#review').onclick = showReview;
$('#link').onclick = () => copy(base + route(view.key), 'Topic link copied without picks or notes');
$('#share').onclick = packed ? exportPicks : () => copy(base + route(view.key, review.picks), 'Review link copied without notes');
$('#summary').onclick = () => copy(summary(review, base, view.shared), 'Summary copied with notes');
$('#unshare').onclick = () => { location.hash = route(view.key); };
document.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });
window.addEventListener('hashchange', display);
display();
