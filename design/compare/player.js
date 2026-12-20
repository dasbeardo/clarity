import { versions } from './revisions.js';
import { topics } from './topics.js';

function prepare(doc, topic, id) {
  const click = selector => doc.querySelector(selector)?.click();
  if (topic === 'swap') click('.track-select[aria-label="Select track horizon"]');
  if (topic === 'help') click('[data-action="help"]');
  if (topic === 'drafts') {
    click('[data-action="starters"]');
    const search = doc.querySelector('#command-search');
    search.value = 'Open Starter: Dusk';
    search.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
  }
  if (topic === 'mapping' && id !== 'nick') {
    if (doc.documentElement.dataset.layout === 'tabs') click('button[data-pane="panel"]');
    click('button[aria-label^="Learn MIDI for vibrato_depth"]');
  }
  if (id === 'nick' && (topic === 'mapping' || topic === 'record')) {
    if (topic === 'mapping') click('#controller-open');
    else {
      click('[data-action="commands"]');
      const input = doc.querySelector('#command-search');
      input.value = 'record';
      input.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
    }
  }
}

export function player(dialog, notify) {
  const stage = dialog.querySelector('#stage');
  const caption = dialog.querySelector('#instruction');
  const nav = dialog.querySelector('nav');
  let frame, selection, current;
  function dispose() {
    if (current) {
      const { audio, button } = current;
      current = null;
      audio.pause();
      button.setAttribute('aria-pressed', 'false');
    }
    if (frame) {
      try { frame.contentWindow?.stopComparison?.(); }
      finally { frame.remove(); frame = null; }
    }
  }
  function close() {
    dispose();
    if (dialog.open) dialog.close();
  }
  async function listen(id, button, src) {
    const stop = current?.button === button;
    dispose();
    if (stop) return;
    const audio = new Audio(src || './sound/' + id + '.wav');
    current = { audio, button };
    button.setAttribute('aria-pressed', 'true');
    audio.onended = () => { if (current?.audio === audio) dispose(); };
    try { await audio.play(); }
    catch {
      if (current?.audio !== audio) return;
      dispose();
      notify('This clip couldn’t play. Check the connection and try again.');
    }
  }
  function open(topic, index) {
    dispose();
    selection = { topic, index };
    const { id, name } = versions[index];
    const hint = topics[topic].try;
    caption.textContent = Array.isArray(hint) ? hint[index] : hint;
    stage.classList.toggle('phone', topic === 'keys');
    for (const [i, button] of [...nav.children].entries()) button.setAttribute('aria-pressed', i === index);
    if (!dialog.open) dialog.showModal();
    const app = document.createElement('iframe');
    frame = app;
    app.title = name + ' · ' + topics[topic].label;
    app.allow = "microphone 'none'; camera 'none'; midi 'none'";
    app.src = './' + id + '/?topic=' + topic;
    app.onload = () => {
      if (frame !== app) return;
      const doc = app.contentDocument;
      if (!doc?.querySelector('.cm-content') || !app.contentWindow.stopComparison) {
        caption.textContent = 'The instrument couldn’t load. Use reset to retry.';
        return;
      }
      prepare(doc, topic, id);
    };
    stage.append(app);
  }
  versions.forEach(({ id, short }, i) => {
    const button = document.createElement('button');
    button.className = id;
    button.textContent = short;
    button.onclick = () => { if (selection.index !== i) open(selection.topic, i); };
    nav.append(button);
  });
  dialog.querySelector('#reset').onclick = () => open(selection.topic, selection.index);
  dialog.querySelector('#back').onclick = close;
  dialog.oncancel = close;
  window.addEventListener('pagehide', close);
  document.addEventListener('visibilitychange', () => { if (document.hidden) close(); });
  return { close, open, listen };
}

// Linear Hz and dB axes are identical across the two impulse responses.
export function plot(data, id) {
  const x = f => 50 + f / 12000 * 518;
  const y = db => 32 - db * 8;
  const points = data.hz.map((f, i) => x(f).toFixed(1) + ',' + y(data[id][i]).toFixed(1)).join(' ');
  return `<svg viewBox="0 0 600 254" aria-hidden="true">
    <g fill="currentColor" font-size="15">
      ${[0, -10, -20].map(d => `<path d="M50 ${y(d)}h518" stroke="var(--border)"/>
      <text x="40" text-anchor="end" y="${y(d)+5}">${d}</text>`).join('')}
      ${[0, 2, 4, 6, 8, 10, 12].map(k => `<path d="M${x(k*1000)} 14V210" stroke="var(--border)"/>
      <text x="${x(k*1000)}" text-anchor="middle" y="237">${k}${k ? 'k' : ' Hz'}</text>`).join('')}
      <text x="40" y="15" text-anchor="end">dB</text>
    </g>
    <polyline points="${points}" fill="none" stroke="var(--ink)" stroke-width="3"/>
    <circle cx="${x(data.hz[100])}" cy="${y(data[id][100])}" r="6" fill="var(--mark)"/>
    </svg>`;
}
